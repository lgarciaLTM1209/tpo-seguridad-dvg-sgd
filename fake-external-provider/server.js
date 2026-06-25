const express = require("express");

const app = express();
const PORT = Number(process.env.PORT || 5000);

app.disable("x-powered-by");

app.get("/health", (req, res) => {
  res.json({
    service: "Portal de Facturación - Proveedor homologado",
    status: "online"
  });
});

app.get("/factura123.pdf", (req, res) => {
  res.type("text/plain; charset=utf-8").send(
    renderFactura({
      titulo: "FACTURA",
      letra: "A",
      codigo: "01",
      puntoVenta: "0001",
      numero: "00004821",
      fecha: "12/06/2026",
      emisor: "Proveedor Integral del Plata S.A.",
      cuitEmisor: "30-65491233-2",
      iibb: "901-234567-8",
      inicio: "01/03/2009",
      receptor: "Andina Obras S.A.",
      cuitReceptor: "30-71234567-1",
      condicion: "IVA Responsable Inscripto",
      concepto: "Servicios de infraestructura administrada - Junio 2026",
      neto: "205.454,55",
      iva: "43.145,45",
      total: "248.600,00",
      cae: "76123498765432",
      vtoCae: "22/06/2026"
    })
  );
});

app.get("/estado-cuenta.pdf", (req, res) => {
  res.type("text/plain; charset=utf-8").send(
    renderEstadoCuenta({
      numero: "EC-2026-0642",
      periodo: "Mayo 2026",
      fecha: "01/06/2026",
      emisor: "DVG Servicios SRL",
      cuitEmisor: "30-71035868-7",
      receptor: "Boreal Logística S.R.L.",
      cuitReceptor: "30-70987654-2",
      saldoAnterior: "0,00",
      debitos: "91.200,00",
      creditos: "0,00",
      saldoFinal: "91.200,00",
      estado: "Pendiente de revisión administrativa"
    })
  );
});

app.get("/orden-compra.pdf", (req, res) => {
  res.type("text/plain; charset=utf-8").send(
    [
      "PROVEEDOR INTEGRAL DEL PLATA S.A.",
      "ORDEN DE COMPRA  N° OC-2026-001190",
      "========================================",
      "Fecha: 03/06/2026",
      "Proveedor: DVG Servicios SRL  ·  CUIT 30-71035868-7",
      "Entrega: Casa Central - Av. Corrientes 1234, CABA",
      "----------------------------------------",
      "Detalle:",
      "  2  Servidor rack 2U - soporte 36m         $ 1.420.000,00",
      "  1  Migración y puesta en marcha           $   310.000,00",
      "----------------------------------------",
      "Total autorizado: $ 1.730.000,00",
      "Condición de pago: 30 días fecha factura",
      "Estado: Aprobada"
    ].join("\n")
  );
});

app.use((req, res) => {
  res.status(404).type("text/plain; charset=utf-8").send("Documento no encontrado");
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Document provider listening on port ${PORT}`);
});

function renderFactura(d) {
  return [
    "================================================================",
    `   ${d.emisor}`,
    `   ${d.titulo}  "${d.letra}"        COD. ${d.codigo}`,
    "================================================================",
    `Punto de Venta: ${d.puntoVenta}        Comp. Nro: ${d.numero}`,
    `Fecha de Emisión: ${d.fecha}`,
    "----------------------------------------------------------------",
    `Emisor:   ${d.emisor}`,
    `CUIT:     ${d.cuitEmisor}      Ing. Brutos: ${d.iibb}`,
    `Inicio de actividades: ${d.inicio}`,
    "----------------------------------------------------------------",
    `Cliente:  ${d.receptor}`,
    `CUIT:     ${d.cuitReceptor}`,
    `Cond. IVA: ${d.condicion}`,
    "----------------------------------------------------------------",
    "Detalle:",
    `   ${d.concepto}`,
    "----------------------------------------------------------------",
    `   Neto Gravado:        $ ${d.neto}`,
    `   IVA 21%:             $ ${d.iva}`,
    `   IMPORTE TOTAL:       $ ${d.total}`,
    "----------------------------------------------------------------",
    `CAE N°: ${d.cae}      Vto. CAE: ${d.vtoCae}`,
    "Comprobante autorizado - Documento generado electrónicamente.",
    "================================================================"
  ].join("\n");
}

function renderEstadoCuenta(d) {
  return [
    "================================================================",
    "   ESTADO DE CUENTA",
    `   Comprobante: ${d.numero}`,
    "================================================================",
    `Período: ${d.periodo}        Fecha de corte: ${d.fecha}`,
    "----------------------------------------------------------------",
    `Emisor:   ${d.emisor}  ·  CUIT ${d.cuitEmisor}`,
    `Cliente:  ${d.receptor}  ·  CUIT ${d.cuitReceptor}`,
    "----------------------------------------------------------------",
    `   Saldo anterior:      $ ${d.saldoAnterior}`,
    `   Débitos del período: $ ${d.debitos}`,
    `   Créditos:            $ ${d.creditos}`,
    `   SALDO FINAL:         $ ${d.saldoFinal}`,
    "----------------------------------------------------------------",
    `Estado: ${d.estado}`,
    "================================================================"
  ].join("\n");
}
