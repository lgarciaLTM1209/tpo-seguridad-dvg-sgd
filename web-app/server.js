const express = require("express");
const net = require("net");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const { Pool } = require("pg");
const multer = require("multer");

const app = express();

const PORT = Number(process.env.PORT || 3000);
const DOCUMENT_IMPORT_STRICT_MODE = String(process.env.DOCUMENT_IMPORT_STRICT_MODE || "true").toLowerCase() === "true";
const DOCUMENT_STORAGE_ROOT = process.env.DOCUMENT_STORAGE_ROOT || path.join(__dirname, "storage", "comprobantes");
const DATABASE_URL = process.env.DATABASE_URL || "postgres://dvg_app:dvg_app@db:5432/dvg_sgd";
const DOCUMENT_CATALOG_TOKEN = process.env.DOCUMENT_CATALOG_TOKEN || "";
const MAX_EVENTS = 100;

const MAX_RESPONSE_BYTES = 64 * 1024;
const REQUEST_TIMEOUT_MS = 3500;
const IMPORT_COMPAT_MAX_BYTES = 10 * 1024 * 1024;
const IMPORT_COMPAT_TIMEOUT_MS = 10000;
const UPLOAD_FIELD_NAME = "document-file";

const primaryDocumentHosts = new Set(
  String(process.env.ALLOWED_DOCUMENT_HOSTS || "proveedor-digital.com,documentos-dvg.com")
    .split(",")
    .map((host) => normalizeHost(host))
    .filter(Boolean)
);

const allowedDocumentHosts = new Set([...primaryDocumentHosts]);

const blockedHostnames = new Set([
  "localhost",
  "127.0.0.1",
  "0.0.0.0",
  "::1",
  "host.docker.internal",
  "metadata.google.internal"
]);

const events = [];
let tramiteSeq = 48210;
const db = new Pool({ connectionString: DATABASE_URL });
const importDocumentUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: IMPORT_COMPAT_MAX_BYTES,
    files: 1,
    fields: 12,
    fieldSize: 4096
  }
}).single(UPLOAD_FIELD_NAME);

app.disable("x-powered-by");
app.use(express.json({ limit: "16kb" }));

const noStore = (res) => res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");

function requireCatalogAccess(req, res, next) {
  const authHeader = String(req.get("authorization") || "");
  const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
  const token = bearerMatch ? bearerMatch[1].trim() : String(req.get("x-service-token") || "").trim();

  if (!catalogTokenIsValid(token)) {
    res.setHeader("WWW-Authenticate", 'Bearer realm="catalogo-documental"');
    return res.status(401).json({
      error: "credenciales_requeridas",
      message: "No se pudo validar la sesion de consulta documental"
    });
  }

  return next();
}

app.get("/ops", (req, res) => {
  noStore(res);
  res.sendFile(path.join(__dirname, "public", "ops.html"));
});
app.use(
  express.static(path.join(__dirname, "public"), {
    etag: false,
    lastModified: false,
    setHeaders: noStore
  })
);

app.get("/config", (req, res) => {
  res.json({
    portal: "DVG Servicios SRL",
    version: "2.4.1",
    modulo: "gestion_documental",
    canal: "importacion_comprobantes",
    tiposComprobante: [
      "Factura A",
      "Factura B",
      "Factura C",
      "Nota de Crédito A",
      "Nota de Débito A",
      "Recibo X",
      "Orden de Compra",
      "Estado de Cuenta"
    ]
  });
});

app.get("/api/documentos", requireCatalogAccess, async (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit || 20), 1), 100);
  const offset = Math.max(Number(req.query.offset || 0), 0);

  try {
    const result = await db.query(
      `
        SELECT
          id,
          document_type,
          letter,
          point_of_sale,
          document_number,
          issue_date,
          issuer_name,
          issuer_cuit,
          recipient_name,
          recipient_cuit,
          amount,
          currency,
          status,
          storage_path
        FROM documents
        ORDER BY issue_date DESC, document_number DESC
        LIMIT $1 OFFSET $2
      `,
      [limit, offset]
    );

    res.json({
      area: "catalogo_documental",
      total_consulta: result.rowCount,
      limit,
      offset,
      documentos: result.rows
    });
  } catch (error) {
    res.status(503).json({
      error: "catalogo_no_disponible",
      message: "No se pudo consultar el catalogo documental"
    });
  }
});

app.get("/api/documentos/:id", requireCatalogAccess, async (req, res) => {
  try {
    const result = await db.query(
      `
        SELECT
          id,
          document_type,
          letter,
          point_of_sale,
          document_number,
          issue_date,
          due_date,
          issuer_name,
          issuer_cuit,
          recipient_name,
          recipient_cuit,
          amount,
          currency,
          status,
          storage_path,
          original_filename,
          source_url,
          uploaded_by_name,
          uploaded_by_cuit,
          created_at
        FROM documents
        WHERE id = $1
      `,
      [req.params.id]
    );

    if (!result.rowCount) {
      return res.status(404).json({
        error: "documento_no_encontrado",
        message: "El documento solicitado no existe"
      });
    }

    return res.json({
      area: "catalogo_documental",
      documento: result.rows[0]
    });
  } catch (error) {
    return res.status(503).json({
      error: "catalogo_no_disponible",
      message: "No se pudo consultar el documento"
    });
  }
});

app.get("/events", (req, res) => {
  res.json({ events });
});

app.post("/events/clear", (req, res) => {
  events.length = 0;
  res.json({ ok: true, total: events.length });
});

app.post("/import-document", parseImportFormData, async (req, res) => {
  const rawUrl = String(req.body?.url || "").trim();
  const uploadedFile = req.file || null;
  const hasUploadedFile = Boolean(uploadedFile?.originalname);
  const sourceReference = hasUploadedFile ? uploadedFileEventLabel(uploadedFile) : rawUrl;

  const comprobante = {
    razonSocial: String(req.body?.razonSocial || "").trim(),
    cuit: String(req.body?.cuit || "").trim(),
    tipoComprobante: String(req.body?.tipoComprobante || "").trim(),
    puntoVenta: String(req.body?.puntoVenta || "").trim(),
    numero: String(req.body?.numero || "").trim(),
    fechaEmision: String(req.body?.fechaEmision || "").trim()
  };

  const cliente = { cliente: comprobante.razonSocial, cuit: comprobante.cuit };

  const missing = [];
  if (!comprobante.cuit) missing.push("CUIT del cliente");
  if (!comprobante.tipoComprobante) missing.push("tipo de comprobante");
  if (!rawUrl && !hasUploadedFile) missing.push("URL de origen o archivo adjunto");

  if (missing.length) {
    recordEvent({
      ...cliente,
      url: sourceReference,
      type: "No procesada",
      result: "Rechazada",
      risk: "Bajo",
      note: `Faltan datos obligatorios: ${missing.join(", ")}`
    });
    return res.status(400).json({
      ok: false,
      status: "rejected",
      message: `No se puede registrar el comprobante. Faltan datos obligatorios: ${missing.join(", ")}.`
    });
  }

  if (rawUrl && hasUploadedFile) {
    recordEvent({
      ...cliente,
      url: sourceReference,
      type: "No procesada",
      result: "Rechazada",
      risk: "Bajo",
      note: "Se indicó URL de origen y archivo adjunto en la misma solicitud"
    });
    return res.status(400).json({
      ok: false,
      status: "rejected",
      message: "Indicá una URL de origen o adjuntá un archivo, no ambas opciones."
    });
  }

  if (hasUploadedFile && uploadedFile.size === 0) {
    recordEvent({
      ...cliente,
      url: sourceReference,
      type: "Carga directa",
      result: "Rechazada",
      risk: "Bajo",
      note: "Archivo adjunto vacío"
    });
    return res.status(400).json({
      ok: false,
      status: "rejected",
      message: "El archivo adjunto está vacío."
    });
  }

  const cuitCheck = validateCuit(comprobante.cuit);
  if (!cuitCheck.ok) {
    recordEvent({
      ...cliente,
      url: sourceReference,
      type: "No procesada",
      result: "Rechazada",
      risk: "Bajo",
      note: `CUIT inválido: ${cuitCheck.reason}`
    });
    return res.status(400).json({
      ok: false,
      status: "rejected",
      message: `El CUIT ingresado no es válido: ${cuitCheck.reason}.`
    });
  }
  comprobante.cuit = cuitCheck.normalized;
  cliente.cuit = cuitCheck.normalized;

  if (hasUploadedFile) {
    const uploadSource = buildUploadSource(uploadedFile);
    const sourceDocument = buildUploadedDocument(uploadedFile, uploadSource);

    try {
      recordEvent({
        ...cliente,
        url: uploadSource.toString(),
        type: "Carga directa",
        result: "Permitida",
        risk: "Bajo",
        note: "Archivo adjuntado desde el formulario del cliente",
        extracto: snippet(sourceDocument.body)
      });
      const registro = buildRegistro(comprobante, uploadSource, "Registrado");
      await persistImportedDocument(registro, comprobante, uploadSource, sourceDocument);
      return res.json(buildImportPayload(registro, uploadSource, sourceDocument));
    } catch (error) {
      recordEvent({
        ...cliente,
        url: uploadSource.toString(),
        type: "Carga directa",
        result: "Error",
        risk: "Medio",
        note: "No se pudo almacenar el archivo adjunto"
      });
      return res.status(500).json({
        ok: false,
        status: "error",
        message: "No se pudo completar la importación del comprobante."
      });
    }
  }

  const parsed = parseUrl(rawUrl);
  if (!parsed.ok) {
    recordEvent({
      ...cliente,
      url: rawUrl,
      type: "No válida",
      result: "Rechazada",
      risk: "Medio",
      note: "Formato de URL de origen no reconocido"
    });
    return res.status(400).json({
      ok: false,
      status: "rejected",
      message: "La URL de origen no tiene un formato válido."
    });
  }

  const requestType = classifyDestination(parsed.url);

  if (DOCUMENT_IMPORT_STRICT_MODE) {
    const validation = validateStrictDestination(parsed.url);
    if (!validation.ok) {
      recordEvent({
        ...cliente,
        url: rawUrl,
        type: requestType,
        result: "Bloqueada",
        risk: requestType === "Interna" ? "Alto" : "Medio",
        note: validation.reason
      });
      return res.status(403).json({
        ok: false,
        status: "rejected",
        message: "El enlace del documento no pudo procesarse. Verificá la URL e intentá nuevamente."
      });
    }

    const sourceDocument = buildControlledImport(parsed.url, comprobante);
    recordEvent({
      ...cliente,
      url: rawUrl,
      type: "Externa",
      result: "Permitida",
      risk: "Bajo",
      note: "Origen validado por controles del canal documental",
      extracto: snippet(sourceDocument.body)
    });
    const registro = buildRegistro(comprobante, parsed.url, "Registrado");
    await persistImportedDocument(registro, comprobante, parsed.url, sourceDocument);
    return res.json(buildImportPayload(registro, parsed.url, sourceDocument));
  }

  const isInternal = requestType === "Interna";
  const tipo = isInternal ? "Interna" : "Externa";

  try {
    const sourceDocument = await readDocumentSource(parsed.url);
    recordEvent({
      ...cliente,
      url: rawUrl,
      type: tipo,
      result: isInternal ? "Permitida (compatibilidad documental)" : "Permitida",
      risk: isInternal ? "Alto" : "Bajo",
      note: isInternal
        ? "Origen interno solicitado por el canal documental"
        : "Importación desde origen externo",
      extracto: snippet(sourceDocument.body)
    });
    const registro = buildRegistro(comprobante, parsed.url, isInternal ? "Pendiente de revisión" : "Registrado");
    await persistImportedDocument(registro, comprobante, parsed.url, sourceDocument);
    return res.json(buildImportPayload(registro, parsed.url, sourceDocument));
  } catch (error) {
    recordEvent({
      ...cliente,
      url: rawUrl,
      type: tipo,
      result: "Error",
      risk: isInternal ? "Alto" : "Medio",
      note: readableError(error)
    });
    return res.status(502).json({
      ok: false,
      status: "error",
      message: "No se pudo completar la importación del comprobante."
    });
  }
});

initializeDatabase()
  .then(() => {
    app.listen(PORT, "0.0.0.0", () => {
      console.log(`DVG SGD listening on port ${PORT}`);
      console.log(`Document import strict mode: ${DOCUMENT_IMPORT_STRICT_MODE ? "enabled" : "disabled"}`);
    });
  })
  .catch((error) => {
    console.error("No se pudo inicializar la base documental", error);
    process.exit(1);
  });

function parseUrl(rawUrl) {
  try {
    return { ok: true, url: new URL(rawUrl) };
  } catch (error) {
    return { ok: false, error };
  }
}

function parseImportFormData(req, res, next) {
  const contentType = String(req.headers["content-type"] || "").toLowerCase();
  if (!contentType.includes("multipart/form-data")) {
    return next();
  }

  return importDocumentUpload(req, res, (error) => {
    if (!error) {
      return next();
    }

    return res.status(400).json({
      ok: false,
      status: "rejected",
      message: uploadErrorMessage(error)
    });
  });
}

function uploadErrorMessage(error) {
  if (error instanceof multer.MulterError) {
    if (error.code === "LIMIT_FILE_SIZE") {
      return "El archivo adjunto no puede superar los 10 MB.";
    }
    if (error.code === "LIMIT_FILE_COUNT" || error.code === "LIMIT_UNEXPECTED_FILE") {
      return "Adjuntá un solo archivo en el campo indicado.";
    }
    if (error.code === "LIMIT_FIELD_COUNT" || error.code === "LIMIT_FIELD_VALUE") {
      return "La solicitud de carga tiene demasiados datos.";
    }
  }

  return "No se pudo leer el archivo adjunto.";
}

async function initializeDatabase() {
  await db.query(`
    CREATE TABLE IF NOT EXISTS documents (
      id uuid PRIMARY KEY,
      document_type text NOT NULL,
      letter text,
      point_of_sale text,
      document_number text,
      issue_date date,
      due_date date,
      issuer_name text,
      issuer_cuit text,
      recipient_name text,
      recipient_cuit text,
      amount numeric(14,2),
      currency text NOT NULL DEFAULT 'ARS',
      status text NOT NULL DEFAULT 'Registrado',
      storage_path text NOT NULL,
      original_filename text,
      source_url text,
      uploaded_by_name text,
      uploaded_by_cuit text,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `);
}

async function insertDocumentRow(doc) {
  await db.query(
    `
      INSERT INTO documents (
        id,
        document_type,
        point_of_sale,
        document_number,
        issue_date,
        due_date,
        issuer_name,
        issuer_cuit,
        recipient_name,
        recipient_cuit,
        amount,
        status,
        storage_path,
        original_filename,
        source_url,
        uploaded_by_name,
        uploaded_by_cuit
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
    `,
    [
      doc.id,
      doc.documentType,
      doc.pointOfSale,
      doc.documentNumber,
      doc.issueDate,
      doc.dueDate,
      doc.issuerName,
      doc.issuerCuit,
      doc.recipientName,
      doc.recipientCuit,
      doc.amount,
      doc.status,
      doc.storagePath,
      doc.originalFilename,
      doc.sourceUrl,
      doc.uploadedByName,
      doc.uploadedByCuit
    ]
  );
}

function normalizeHost(host) {
  return String(host || "")
    .trim()
    .replace(/\.$/, "")
    .toLowerCase();
}

function catalogTokenIsValid(token) {
  if (!DOCUMENT_CATALOG_TOKEN || !token) {
    return false;
  }

  const expected = Buffer.from(DOCUMENT_CATALOG_TOKEN);
  const received = Buffer.from(token);

  if (expected.length !== received.length) {
    return false;
  }

  return crypto.timingSafeEqual(expected, received);
}

function validateCuit(raw) {
  const digits = String(raw || "").replace(/[^\d]/g, "");
  if (digits.length !== 11) {
    return { ok: false, reason: "debe tener 11 dígitos" };
  }

  const weights = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  let sum = 0;
  for (let i = 0; i < 10; i += 1) {
    sum += Number(digits[i]) * weights[i];
  }

  let verifier = 11 - (sum % 11);
  if (verifier === 11) verifier = 0;

  if (verifier !== Number(digits[10])) {
    return { ok: false, reason: "dígito verificador incorrecto" };
  }

  return {
    ok: true,
    normalized: `${digits.slice(0, 2)}-${digits.slice(2, 10)}-${digits.slice(10)}`
  };
}

function classifyDestination(url) {
  const host = normalizeHost(url.hostname);
  if (isInternalHost(host)) {
    return "Interna";
  }
  if (allowedDocumentHosts.has(host)) {
    return "Externa";
  }
  return "No homologada";
}

function validateStrictDestination(url) {
  const protocol = url.protocol.toLowerCase();
  const host = normalizeHost(url.hostname);

  if (protocol !== "http:" && protocol !== "https:") {
    return { ok: false, reason: "Protocolo no permitido" };
  }

  if (url.username || url.password) {
    return { ok: false, reason: "Credenciales embebidas en URL no permitidas" };
  }

  if (isInternalHost(host)) {
    return { ok: false, reason: "Destino interno bloqueado por política de seguridad" };
  }

  if (!allowedDocumentHosts.has(host)) {
    return { ok: false, reason: "Dominio fuera de lista blanca corporativa" };
  }

  return { ok: true };
}

function isInternalHost(host) {
  if (!host) {
    return true;
  }

  if (blockedHostnames.has(host)) {
    return true;
  }

  if (host.endsWith(".local") || host.endsWith(".internal")) {
    return true;
  }

  const ipVersion = net.isIP(host);
  if (ipVersion === 4) {
    return isPrivateOrReservedIPv4(host);
  }

  if (ipVersion === 6) {
    return isPrivateOrReservedIPv6(host);
  }

  return false;
}

function isPrivateOrReservedIPv4(ip) {
  const parts = ip.split(".").map((part) => Number(part));
  const [a, b] = parts;

  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

function isPrivateOrReservedIPv6(ip) {
  const compact = ip.toLowerCase();
  return (
    compact === "::1" ||
    compact.startsWith("fc") ||
    compact.startsWith("fd") ||
    compact.startsWith("fe80") ||
    compact === "::" ||
    compact.startsWith("ff")
  );
}

async function readDocumentSource(url) {
  if (url.protocol === "file:") {
    return readLocalFile(url);
  }
  return fetchRemoteResource(url, {
    followRedirects: true,
    maxBytes: IMPORT_COMPAT_MAX_BYTES,
    timeout: IMPORT_COMPAT_TIMEOUT_MS
  });
}

function readLocalFile(url) {
  const filePath = decodeURIComponent(url.pathname) || "/";
  const buffer = fs.readFileSync(filePath);
  const truncated = buffer.length > IMPORT_COMPAT_MAX_BYTES;
  const slice = truncated ? buffer.subarray(0, IMPORT_COMPAT_MAX_BYTES) : buffer;
  const contentType = localContentType(filePath);

  return {
    statusCode: 200,
    statusText: "OK",
    contentType,
    body: isTextualContentType(contentType) ? slice.toString("utf8") : describeBinary(url, contentType, slice.length),
    storageBuffer: slice,
    bytes: buffer.length,
    truncated
  };
}

function buildUploadedDocument(file, url) {
  const contentType = String(file.mimetype || "").trim() || "application/octet-stream";
  const previewIsTruncated = file.buffer.length > MAX_RESPONSE_BYTES;
  const previewBuffer = previewIsTruncated ? file.buffer.subarray(0, MAX_RESPONSE_BYTES) : file.buffer;
  const body = isTextualContentType(contentType)
    ? formatBodyForDisplay(previewBuffer.toString("utf8"), contentType)
    : describeBinary(url, contentType, file.size);

  return {
    statusCode: 200,
    statusText: "OK",
    contentType,
    body,
    storageBuffer: file.buffer,
    bytes: file.size,
    truncated: previewIsTruncated
  };
}

function buildUploadSource(file) {
  const filename = uploadedFileDisplayName(file);
  const source = new URL(`upload://cliente/${encodeURIComponent(filename)}`);
  source.uploadFilename = filename;
  return source;
}

function uploadedFileEventLabel(file) {
  return `upload://cliente/${encodeURIComponent(uploadedFileDisplayName(file))}`;
}

function uploadedFileDisplayName(file) {
  const basename = path.basename(String(file?.originalname || "").trim());
  const safeName = basename
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\w .-]+/g, "-")
    .replace(/\s+/g, " ")
    .trim();
  return safeName.slice(0, 180) || "documento";
}

async function fetchRemoteResource(url, options) {
  const maxBytes = options.maxBytes || MAX_RESPONSE_BYTES;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeout || REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(url.toString(), {
      signal: controller.signal,
      redirect: options.followRedirects ? "follow" : "manual",
      headers: {
        "User-Agent": "DVG-SGD-Importer/2.4",
        Accept: "application/json,text/plain,application/pdf,*/*;q=0.5"
      }
    });

    const body = await readBodyWithLimit(response.body, maxBytes);
    const contentType = response.headers.get("content-type") || "application/octet-stream";
    const display = isTextualContentType(contentType)
      ? formatBodyForDisplay(body.text, contentType)
      : describeBinary(url, contentType, body.bytes);

    return {
      statusCode: response.status,
      statusText: response.statusText,
      contentType,
      body: display,
      storageBuffer: body.buffer,
      bytes: body.bytes,
      truncated: body.truncated
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function readBodyWithLimit(stream, maxBytes = MAX_RESPONSE_BYTES) {
  if (!stream) {
    return { buffer: Buffer.alloc(0), text: "", bytes: 0, truncated: false };
  }

  const reader = stream.getReader();
  const chunks = [];
  let received = 0;
  let truncated = false;

  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }

    const chunk = Buffer.from(value);
    const remaining = maxBytes - received;

    if (remaining <= 0) {
      truncated = true;
      break;
    }

    if (chunk.length > remaining) {
      chunks.push(chunk.subarray(0, remaining));
      received += remaining;
      truncated = true;
      break;
    }

    chunks.push(chunk);
    received += chunk.length;
  }

  if (truncated) {
    try {
      await reader.cancel();
    } catch (error) {
      // The stream may already be closed by the remote endpoint.
    }
  }

  return {
    buffer: Buffer.concat(chunks),
    text: Buffer.concat(chunks).toString("utf8"),
    bytes: received,
    truncated
  };
}

function isTextualContentType(contentType) {
  return /(text\/)|(json)|(xml)|(html)|(csv)|(javascript)|(urlencoded)|(plain)/i.test(contentType);
}

function formatBodyForDisplay(body, contentType) {
  if (contentType.includes("application/json")) {
    try {
      return JSON.stringify(JSON.parse(body), null, 2);
    } catch (error) {
      return body;
    }
  }

  return body;
}

function describeBinary(url, contentType, bytes) {
  const filename = documentDisplayName(url);
  return [
    "Documento recibido desde el origen y adjuntado a la cuenta del cliente.",
    "",
    `Archivo: ${filename}`,
    `Tipo de contenido: ${contentType}`,
    `Tamaño leído: ${bytes} bytes`,
    "",
    "El contenido binario (PDF/imagen) no se previsualiza en texto."
  ].join("\n");
}

function buildControlledImport(url, comprobante) {
  const filename = documentDisplayName(url) || "documento.pdf";
  const body = JSON.stringify(
    {
      documento: filename,
      proveedor: normalizeHost(url.hostname),
      cliente: comprobante.razonSocial || "(sin razón social)",
      cuit: comprobante.cuit,
      tipo: comprobante.tipoComprobante,
      comprobante: buildComprobanteLabel(comprobante),
      estado: "recibido",
      clasificacion: "comprobante_comercial",
      observacion: "Archivo validado y asociado a la cuenta del cliente"
    },
    null,
    2
  );

  return {
    statusCode: 200,
    statusText: "OK",
    contentType: "application/json; charset=utf-8",
    body,
    storageBuffer: Buffer.from(body, "utf8"),
    bytes: Buffer.byteLength(body, "utf8"),
    truncated: false
  };
}

function buildImportPayload(registro, url, documento) {
  return {
    ok: true,
    status: "imported",
    message: "Comprobante importado y asociado correctamente a la cuenta del cliente.",
    registro,
    documento: buildDocumentoResumen(url, documento)
  };
}

function buildDocumentoResumen(url, documento) {
  return {
    nombre: documentDisplayName(url),
    tipoContenido: documento.contentType,
    bytes: documento.bytes,
    estado: documento.truncated ? "Recibido con vista previa parcial" : "Recibido",
    vistaPrevia: String(documento.body || "")
  };
}

async function persistImportedDocument(registro, comprobante, url, documento) {
  const documentId = crypto.randomUUID();
  const now = new Date();
  const filename = buildStoredFilename(documentId, url, documento);
  const targetDir = path.join(
    DOCUMENT_STORAGE_ROOT,
    "importados",
    String(now.getFullYear()),
    String(now.getMonth() + 1).padStart(2, "0")
  );
  const targetPath = path.join(targetDir, filename);
  const payload = documento.storageBuffer || Buffer.from(String(documento.body || ""), "utf8");

  fs.mkdirSync(targetDir, { recursive: true });
  fs.writeFileSync(targetPath, payload);

  await insertDocumentRow({
    id: documentId,
    documentType: registro.tipo,
    pointOfSale: comprobante.puntoVenta || null,
    documentNumber: comprobante.numero || null,
    issueDate: comprobante.fechaEmision || formatDateForDatabase(now),
    dueDate: null,
    issuerName: null,
    issuerCuit: null,
    recipientName: registro.razonSocial,
    recipientCuit: registro.cuit,
    amount: null,
    status: registro.estado,
    storagePath: toContainerPath(targetPath),
    originalFilename: documentDisplayName(url),
    sourceUrl: url.toString(),
    uploadedByName: registro.razonSocial,
    uploadedByCuit: registro.cuit
  });

  registro.documentoId = documentId;
}

function buildStoredFilename(documentId, url, documento) {
  const base = sanitizePathPart(documentId);
  return `${base}${documentExtension(url, documento.contentType)}`;
}

function documentExtension(url, contentType) {
  const sourceExt = path.extname(documentDisplayName(url) || url.pathname || "").toLowerCase();
  if (sourceExt && /^[.][a-z0-9]{1,8}$/.test(sourceExt)) {
    return sourceExt;
  }

  if (/json/i.test(contentType)) {
    return ".json";
  }
  if (/csv/i.test(contentType)) {
    return ".csv";
  }
  if (/html/i.test(contentType)) {
    return ".html";
  }
  if (/pdf/i.test(contentType)) {
    return ".pdf";
  }
  return ".txt";
}

function sanitizePathPart(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase() || "documento";
}

function formatDateForDatabase(date) {
  return date.toISOString().slice(0, 10);
}

function toContainerPath(filePath) {
  const relative = path.relative(DOCUMENT_STORAGE_ROOT, filePath).split(path.sep).join("/");
  return `/app/storage/comprobantes/${relative}`;
}

function documentDisplayName(url) {
  if (url.uploadFilename) {
    return url.uploadFilename;
  }

  const name = safeDecodeURIComponent(path.basename(url.pathname || ""));
  return name || "documento";
}

function displayOrigin(url) {
  if (url.protocol === "upload:") {
    return "Archivo cargado por el cliente";
  }

  if (url.protocol === "file:") {
    return "Repositorio documental";
  }

  return normalizeHost(url.hostname) || "Origen documental";
}

function safeDecodeURIComponent(value) {
  try {
    return decodeURIComponent(value);
  } catch (error) {
    return value;
  }
}

function localContentType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".pdf") {
    return "application/pdf";
  }
  if (ext === ".json") {
    return "application/json; charset=utf-8";
  }
  if (ext === ".csv") {
    return "text/csv; charset=utf-8";
  }
  if (ext === ".html" || ext === ".htm") {
    return "text/html; charset=utf-8";
  }
  return "text/plain; charset=utf-8";
}

function buildComprobanteLabel(comprobante) {
  const parts = [];
  if (comprobante.tipoComprobante) parts.push(comprobante.tipoComprobante);
  if (comprobante.puntoVenta || comprobante.numero) {
    const pv = (comprobante.puntoVenta || "0001").padStart(4, "0");
    const nro = (comprobante.numero || "00000000").padStart(8, "0");
    parts.push(`N° ${pv}-${nro}`);
  }
  return parts.join(" · ") || comprobante.tipoComprobante || "Comprobante";
}

function buildRegistro(comprobante, url, estado) {
  return {
    tramite: nextTramite(),
    fecha: formatTimestamp(new Date()),
    razonSocial: comprobante.razonSocial || "(sin razón social)",
    cuit: comprobante.cuit,
    tipo: comprobante.tipoComprobante,
    comprobante: buildComprobanteLabel(comprobante),
    origen: displayOrigin(url),
    estado
  };
}

function nextTramite() {
  tramiteSeq += 1;
  return `EXP-2026-${String(tramiteSeq).padStart(6, "0")}`;
}

function snippet(text, max = 220) {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max)} …` : clean;
}

function recordEvent(event) {
  const storedEvent = {
    id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
    timestamp: formatTimestamp(new Date()),
    cliente: event.cliente || "",
    cuit: event.cuit || "",
    url: event.url,
    type: event.type,
    result: event.result,
    risk: event.risk,
    note: event.note,
    extracto: event.extracto || ""
  };

  events.unshift(storedEvent);
  if (events.length > MAX_EVENTS) {
    events.pop();
  }

  return storedEvent;
}

function formatTimestamp(date) {
  return new Intl.DateTimeFormat("es-AR", {
    timeZone: process.env.TZ || "America/Argentina/Buenos_Aires",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false
  }).format(date);
}

function readableError(error) {
  if (error?.name === "AbortError") {
    return "Tiempo de respuesta agotado";
  }

  return "El origen no respondió correctamente";
}
