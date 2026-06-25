const eventsBody = document.querySelector("#events-body");
const clearEventsButton = document.querySelector("#clear-events");
const kpiOk = document.querySelector("#kpi-ok");
const kpiBlock = document.querySelector("#kpi-block");
const kpiAlto = document.querySelector("#kpi-alto");
const kpiUpdate = document.querySelector("#kpi-update");

initOps();

function initOps() {
  refreshEvents();
  window.setInterval(refreshEvents, 3000);

  clearEventsButton.addEventListener("click", async () => {
    await fetch("/events/clear", { method: "POST" });
    await refreshEvents();
  });
}

async function refreshEvents() {
  try {
    const response = await fetch("/events");
    const payload = await response.json();
    renderEvents(payload.events || []);
  } catch (error) {
    /* se reintenta en el próximo ciclo */
  }
}

function renderEvents(events) {
  updateKpis(events);

  if (!events.length) {
    eventsBody.innerHTML = '<tr class="empty-row"><td colspan="8">Sin eventos registrados.</td></tr>';
    return;
  }

  eventsBody.innerHTML = events
    .map((event) => {
      const riskClass = `risk-${String(event.risk || "medio").toLowerCase()}`;
      const cliente = event.cliente
        ? `${escapeHtml(event.cliente)}${event.cuit ? `<br><span class="mono">${escapeHtml(event.cuit)}</span>` : ""}`
        : event.cuit
          ? `<span class="mono">${escapeHtml(event.cuit)}</span>`
          : "—";
      return `
        <tr>
          <td>${escapeHtml(event.timestamp)}</td>
          <td>${cliente}</td>
          <td class="mono">${escapeHtml(event.url || "—")}</td>
          <td>${escapeHtml(event.type)}</td>
          <td>${escapeHtml(event.result)}</td>
          <td><span class="risk ${riskClass}">${escapeHtml(event.risk)}</span></td>
          <td>${escapeHtml(event.note)}</td>
          <td class="mono">${event.extracto ? escapeHtml(event.extracto) : "—"}</td>
        </tr>
      `;
    })
    .join("");
}

function updateKpis(events) {
  const ok = events.filter((e) => String(e.result || "").toLowerCase().includes("permitida")).length;
  const blocked = events.filter((e) => {
    const r = String(e.result || "").toLowerCase();
    return r.includes("bloqueada") || r.includes("rechazada") || r.includes("error");
  }).length;
  const alto = events.filter((e) => String(e.risk || "").toLowerCase() === "alto").length;

  if (kpiOk) kpiOk.textContent = String(ok);
  if (kpiBlock) kpiBlock.textContent = String(blocked);
  if (kpiAlto) kpiAlto.textContent = String(alto);
  if (kpiUpdate) {
    kpiUpdate.textContent = new Date().toLocaleTimeString("es-AR", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit"
    });
  }
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}
