const form = document.querySelector("#import-form");
const submitBtn = document.querySelector("#submit-btn");
const resultCard = document.querySelector("#result");
const resultTitle = document.querySelector("#result-title");
const resultBadge = document.querySelector("#result-badge");
const resultMeta = document.querySelector("#result-meta");
const resultOutput = document.querySelector("#result-output");
const urlInput = document.querySelector("#document-url");
const fileInput = document.querySelector("#document-file");
const sourceModeInputs = [...document.querySelectorAll('input[name="source-mode"]')];

init();

function init() {
  sourceModeInputs.forEach((input) => {
    input.addEventListener("change", updateSourceMode);
  });
  form.addEventListener("reset", () => {
    window.setTimeout(updateSourceMode, 0);
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    await importDocument(collectForm());
  });
  updateSourceMode();
}

function collectForm() {
  const mode = sourceMode();
  return {
    sourceMode: mode,
    url: mode === "url" ? value("#document-url") : "",
    file: mode === "file" ? fileInput?.files?.[0] || null : null,
    razonSocial: value("#razon-social"),
    cuit: value("#cuit"),
    tipoComprobante: value("#tipo-comprobante"),
    puntoVenta: value("#punto-venta"),
    numero: value("#numero"),
    fechaEmision: value("#fecha-emision")
  };
}

function sourceMode() {
  return sourceModeInputs.find((input) => input.checked)?.value || "url";
}

function updateSourceMode() {
  const mode = sourceMode();
  document.querySelectorAll("[data-source-panel]").forEach((panel) => {
    panel.classList.toggle("is-hidden", panel.dataset.sourcePanel !== mode);
  });
  document.querySelectorAll(".source-option").forEach((option) => {
    const input = option.querySelector("input");
    option.classList.toggle("is-active", Boolean(input?.checked));
  });

  if (urlInput) {
    urlInput.required = mode === "url";
    urlInput.disabled = mode !== "url";
  }
  if (fileInput) {
    fileInput.required = mode === "file";
    fileInput.disabled = mode !== "file";
  }
}

function value(selector) {
  return document.querySelector(selector)?.value.trim() || "";
}

async function importDocument(payload) {
  submitBtn.disabled = true;
  submitBtn.textContent = "Procesando...";
  setEmptyResult("Procesando solicitud", processingMessage(payload));

  try {
    const response = await fetch("/import-document", buildRequestOptions(payload));
    const data = await response.json();
    renderResult(data, payload);
  } catch (error) {
    renderError();
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = "Importar y registrar";
  }
}

function processingMessage(payload) {
  if (payload.sourceMode === "file") {
    return "Subiendo el archivo adjunto para registrar el comprobante.";
  }
  return "Descargando el comprobante desde el origen indicado.";
}

function buildRequestOptions(payload) {
  const { file, sourceMode, ...fields } = payload;

  if (sourceMode === "file") {
    const formData = new FormData();
    Object.entries(fields).forEach(([key, currentValue]) => {
      formData.append(key, currentValue);
    });
    if (file) {
      formData.append("document-file", file);
    }
    return {
      method: "POST",
      body: formData
    };
  }

  return {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(fields)
  };
}

function renderResult(data, sent) {
  if (data.ok) {
    renderSuccess(data, sent);
    return;
  }

  // Mensajes de error/validación en lenguaje del cliente (sin jerga de seguridad).
  let title = "No pudimos registrar el comprobante";
  let message = data.message || "Revisá los datos e intentá nuevamente.";
  const isFileUpload = sent.sourceMode === "file";

  if (data.status === "rejected") {
    title = "Revisá los datos del comprobante";
  } else if (data.status === "blocked") {
    title = "No pudimos procesar el origen indicado";
    message = "El enlace del documento no pudo procesarse. Verificá la URL e intentá nuevamente.";
  } else {
    title = isFileUpload ? "No pudimos cargar el archivo" : "No pudimos acceder al documento";
    message = isFileUpload
      ? "No se pudo cargar el archivo adjunto. Verificá el archivo e intentá nuevamente."
      : "No se pudo descargar el documento desde el enlace indicado. Verificá la URL e intentá nuevamente.";
  }

  resultCard.className = "doc-result warn";
  resultTitle.textContent = title;
  resultBadge.className = "badge amber";
  resultBadge.textContent = "Sin registrar";
  resultMeta.classList.add("is-hidden");
  resultOutput.textContent = message;
}

function renderSuccess(data, sent) {
  const reg = data.registro || {};

  resultCard.className = "doc-result ok";
  resultTitle.textContent = "Comprobante registrado";
  resultBadge.className = "badge green";
  resultBadge.textContent = "Registrado";

  const meta = [
    ["Cliente", reg.razonSocial || sent.razonSocial || "—"],
    ["CUIT", reg.cuit || sent.cuit || "—"],
    ["Comprobante", reg.comprobante || buildComprobanteLabel(sent)],
    ["Origen", reg.origen || fallbackOrigin(sent)],
    ["Fecha de registro", reg.fecha || "—"],
    ["N° de trámite", reg.tramite || "—"],
    ["Estado", reg.estado || "Registrado"]
  ];

  resultMeta.classList.remove("is-hidden");
  resultMeta.innerHTML = meta
    .map(([k, v]) => `<div class="row"><span class="lbl">${escapeHtml(k)}</span><span class="val">${escapeHtml(v)}</span></div>`)
    .join("");

  const tramite = reg.tramite ? ` Guardá el N° de trámite ${reg.tramite} para futuras consultas.` : "";
  resultOutput.textContent =
    `Recibimos tu comprobante y quedó asociado a tu cuenta (CUIT ${reg.cuit || sent.cuit || "—"}). ` +
    `Vas a poder verlo reflejado en tu próxima conciliación.${tramite}`;
}

function fallbackOrigin(sent) {
  if (sent.sourceMode === "file") {
    return sent.file?.name || "Archivo adjunto";
  }
  return sent.url || "—";
}

function buildComprobanteLabel(sent) {
  const parts = [];
  if (sent.tipoComprobante) parts.push(sent.tipoComprobante);
  if (sent.puntoVenta || sent.numero) {
    parts.push(`N° ${sent.puntoVenta || "----"}-${sent.numero || "--------"}`);
  }
  return parts.length ? parts.join(" · ") : "—";
}

function renderError() {
  resultCard.className = "doc-result warn";
  resultTitle.textContent = "Error de comunicación";
  resultBadge.className = "badge amber";
  resultBadge.textContent = "Error";
  resultMeta.classList.add("is-hidden");
  resultOutput.textContent = "No se pudo contactar el servicio de importación. Verifique el estado del servicio.";
}

function setEmptyResult(title, text) {
  resultCard.className = "doc-result is-empty";
  resultTitle.textContent = title;
  resultBadge.className = "badge gray";
  resultBadge.textContent = "En curso";
  resultMeta.classList.add("is-hidden");
  resultOutput.textContent = text;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}
