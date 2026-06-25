const form = document.querySelector("#import-form");
const submitBtn = document.querySelector("#submit-btn");
const resultCard = document.querySelector("#result");
const resultTitle = document.querySelector("#result-title");
const resultBadge = document.querySelector("#result-badge");
const resultMeta = document.querySelector("#result-meta");
const resultOutput = document.querySelector("#result-output");

init();

function init() {
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    await importDocument(collectForm());
  });
}

function collectForm() {
  return {
    url: value("#document-url"),
    razonSocial: value("#razon-social"),
    cuit: value("#cuit"),
    tipoComprobante: value("#tipo-comprobante"),
    puntoVenta: value("#punto-venta"),
    numero: value("#numero"),
    fechaEmision: value("#fecha-emision")
  };
}

function value(selector) {
  return document.querySelector(selector)?.value.trim() || "";
}

async function importDocument(payload) {
  submitBtn.disabled = true;
  submitBtn.textContent = "Procesando...";
  setEmptyResult("Procesando solicitud", "Descargando el comprobante desde el origen indicado.");

  try {
    const response = await fetch("/import-document", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    const data = await response.json();
    renderResult(data, payload);
  } catch (error) {
    renderError();
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = "Importar y registrar";
  }
}

function renderResult(data, sent) {
  if (data.ok) {
    renderSuccess(data, sent);
    return;
  }

  // Mensajes de error/validación en lenguaje del cliente (sin jerga de seguridad).
  let title = "No pudimos registrar el comprobante";
  let message = data.message || "Revisá los datos e intentá nuevamente.";

  if (data.status === "rejected") {
    title = "Revisá los datos del comprobante";
  } else if (data.status === "blocked") {
    title = "No pudimos procesar el origen indicado";
    message = "El enlace del documento no pudo procesarse. Verificá la URL e intentá nuevamente.";
  } else {
    title = "No pudimos acceder al documento";
    message = "No se pudo descargar el documento desde el enlace indicado. Verificá la URL e intentá nuevamente.";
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
