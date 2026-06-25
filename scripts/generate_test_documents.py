#!/usr/bin/env python3
from __future__ import annotations

import io
import random
import shutil
import uuid
from dataclasses import dataclass
from datetime import date, timedelta
from pathlib import Path

import qrcode
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen import canvas
from reportlab.platypus import Table, TableStyle


ROOT = Path(__file__).resolve().parents[1]
STORAGE = ROOT / "web-app" / "storage" / "comprobantes"
SEED_SQL = ROOT / "db" / "init" / "02-seed-documents.sql"
RNG = random.Random(20260624)

DVG = {
    "name": "DVG Servicios S.R.L.",
    "cuit": "30-71035868-7",
    "address": "Av. Corrientes 1452, Piso 6 - CABA",
    "iva": "IVA Responsable Inscripto",
}


@dataclass(frozen=True)
class Party:
    name: str
    cuit: str
    address: str
    iva: str = "IVA Responsable Inscripto"


@dataclass(frozen=True)
class Line:
    code: str
    description: str
    qty: float
    unit: str
    price: float


@dataclass(frozen=True)
class Doc:
    id: str
    kind: str
    letter: str
    code: str
    point: str
    number: str
    issued: date
    due: date
    issuer: Party
    recipient: Party
    lines: list[Line]
    path: Path
    cae: str
    status: str
    source_note: str


PROVIDERS = [
    ("Proveedor Integral del Plata S.A.", "Av. Belgrano 742, CABA"),
    ("Nexo Data Center S.A.", "Olga Cossettini 731, CABA"),
    ("Redes Urbanas S.R.L.", "Av. Mitre 1842, Avellaneda"),
    ("Sur Tecnologia Aplicada S.A.", "San Martin 640, Mendoza"),
    ("Pampa Insumos Informaticos S.R.L.", "Bv. San Juan 856, Cordoba"),
    ("Litoral Cableado Estructurado S.A.", "Urquiza 1120, Rosario"),
    ("Austral Seguridad Electronica S.R.L.", "Av. Colon 504, Mar del Plata"),
    ("Andes Cloud Services S.A.", "Belgrano 1221, Neuquen"),
    ("Norte Energia Critica S.R.L.", "Balcarce 430, Salta"),
    ("Ribera Software Factory S.A.", "Alem 882, CABA"),
    ("Delta Logistica Tecnica S.R.L.", "Parque Industrial Tigre, Nave 12"),
    ("Federal Comunicaciones S.A.", "25 de Mayo 344, Tucuman"),
    ("Innova Rack S.R.L.", "Av. La Plata 1345, CABA"),
    ("Metro Fibra Optica S.A.", "Velez Sarsfield 917, Lanus"),
    ("Patagonia Soporte IT S.R.L.", "Moreno 763, Bariloche"),
    ("Soluciones ERP del Centro S.A.", "Rioja 216, Cordoba"),
    ("Tecno Norte Suministros S.R.L.", "San Lorenzo 991, Resistencia"),
    ("Backup Federal S.A.", "Av. Pellegrini 1640, Rosario"),
    ("Control Accesos Argentinos S.R.L.", "Av. Santa Fe 2980, CABA"),
    ("Grupo Infraestructura Digital S.A.", "Corrientes 327, Bahia Blanca"),
    ("Cuyo Redes Seguras S.R.L.", "9 de Julio 1022, San Juan"),
    ("Rio de la Plata Hardware S.A.", "Huergo 949, CABA"),
    ("Prisma Consultoria IT S.R.L.", "Lavalle 438, CABA"),
    ("Data Warehouse Services S.A.", "Ruta Panamericana Km 36, Garin"),
    ("Nodo Sur Telecomunicaciones S.R.L.", "Av. Roca 1410, Trelew"),
    ("Gestion Documental Noroeste S.A.", "Santiago 521, San Miguel de Tucuman"),
    ("Baires Microinformatica S.R.L.", "Av. Cabildo 2210, CABA"),
    ("Servidores del Atlántico S.A.", "Juan B. Justo 2774, Mar del Plata"),
    ("Ciberseguridad Austral S.R.L.", "Alsina 690, Ushuaia"),
    ("Integral UPS y Energia S.A.", "Warnes 1522, CABA"),
]

CLIENTS = [
    Party("Andina Obras S.A.", "30-71234567-1", "Av. Cordoba 836, Piso 9 - CABA"),
    Party("Boreal Logistica S.R.L.", "30-70987654-2", "Av. Alicia Moreau de Justo 1840 - CABA"),
    Party("Cromia Foods S.A.", "30-70112233-6", "Ruta 8 Km 64, Parque Industrial Pilar"),
    Party("Grupo Litoral Retail S.A.", "30-71843620-4", "Peatonal Cordoba 1220, Rosario"),
    Party("San Telmo Hoteles S.A.", "30-71640955-8", "Defensa 852, CABA"),
    Party("Ronda Salud S.R.L.", "30-71420988-9", "Av. Pueyrredon 1740, CABA"),
]

SERVICE_ITEMS = [
    ("SGD-247", "Mesa de ayuda y monitoreo 24x7", "servicio", 820000, 1450000),
    ("NOC-112", "Continuidad operativa y soporte NOC", "servicio", 650000, 1280000),
    ("BKP-044", "Respaldo administrado de repositorio documental", "servicio", 180000, 420000),
    ("INT-018", "Integracion EDI/API con sistema externo", "horas", 28000, 52000),
    ("SEG-731", "Revision de hardening y accesos privilegiados", "servicio", 320000, 790000),
    ("LIC-365", "Licencias colaborativas y correo corporativo", "unidades", 9200, 17500),
    ("SOP-220", "Soporte correctivo presencial", "horas", 26000, 48000),
]

GOODS_ITEMS = [
    ("SRV-2U", "Servidor rack 2U con soporte 36 meses", "unidades", 680000, 1320000),
    ("RTR-900", "Router industrial doble WAN", "unidades", 185000, 390000),
    ("UPS-3K", "UPS online 3KVA con banco externo", "unidades", 420000, 860000),
    ("TOK-USB", "Token criptografico USB", "unidades", 38000, 72000),
    ("SW-48P", "Switch administrable 48 puertos PoE", "unidades", 310000, 690000),
    ("CAM-IP", "Camara IP domo interior", "unidades", 54000, 98000),
    ("ACC-RK", "Kit de rieles y patch cords certificados", "kits", 26000, 61000),
]


def valid_cuit(prefix: str, serial: int) -> str:
    base = f"{prefix}{serial:08d}"[:10]
    weights = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2]
    s = sum(int(d) * w for d, w in zip(base, weights))
    verifier = 11 - (s % 11)
    if verifier == 11:
        verifier = 0
    if verifier == 10:
        return valid_cuit(prefix, serial + 1)
    digits = f"{base}{verifier}"
    return f"{digits[:2]}-{digits[2:10]}-{digits[10]}"


def parties() -> list[Party]:
    return [
        Party(name, valid_cuit("30", 65000000 + idx * 137), address)
        for idx, (name, address) in enumerate(PROVIDERS, start=1)
    ]


def money(value: float) -> str:
    return f"{value:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")


def sql(value) -> str:
    if value is None:
        return "NULL"
    if isinstance(value, (int, float)):
        return str(value)
    if isinstance(value, date):
        value = value.isoformat()
    return "'" + str(value).replace("'", "''") + "'"


def net_total(doc: Doc) -> float:
    return round(sum(line.qty * line.price for line in doc.lines), 2)


def total(doc: Doc) -> float:
    return 0.0 if doc.kind in {"ORDEN DE COMPRA", "REMITO"} else round(net_total(doc) * 1.21, 2)


def qr_image(doc: Doc) -> ImageReader:
    payload = {
        "ver": 1,
        "fecha": doc.issued.isoformat(),
        "cuit": doc.issuer.cuit.replace("-", ""),
        "ptoVta": int(doc.point),
        "tipoCmp": doc.code,
        "nroCmp": int(doc.number),
        "importe": total(doc),
        "moneda": "PES",
        "cae": int(doc.cae),
    }
    img = qrcode.make(str(payload)).convert("RGB")
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    buf.seek(0)
    return ImageReader(buf)


def wrapped(c: canvas.Canvas, text: str, x: float, y: float, width: float, size: int = 8, leading: int = 10) -> float:
    c.setFont("Helvetica", size)
    line = ""
    for word in text.split():
        candidate = f"{line} {word}".strip()
        if c.stringWidth(candidate, "Helvetica", size) <= width:
            line = candidate
        else:
            c.drawString(x, y, line)
            y -= leading
            line = word
    if line:
        c.drawString(x, y, line)
        y -= leading
    return y


def render_pdf(doc: Doc) -> None:
    doc.path.parent.mkdir(parents=True, exist_ok=True)
    c = canvas.Canvas(str(doc.path), pagesize=A4)
    width, height = A4
    margin = 22
    top = height - 52
    half = (width - margin * 2) / 2

    c.setLineWidth(1.2)
    c.rect(margin, height - 52, width - margin * 2, 26)
    c.setFont("Helvetica-Bold", 16)
    c.drawCentredString(width / 2, height - 45, "ORIGINAL")

    c.rect(margin, top - 132, half, 132)
    c.rect(margin + half, top - 132, half, 132)
    c.setFillColor(colors.white)
    c.rect(width / 2 - 37, top - 74, 74, 74, fill=1, stroke=1)
    c.setFillColor(colors.black)
    c.setFont("Helvetica-Bold", 28)
    c.drawCentredString(width / 2, top - 32, doc.letter)
    c.setFont("Helvetica-Bold", 8)
    c.drawCentredString(width / 2, top - 50, f"COD. {doc.code}")

    c.setFont("Helvetica-Bold", 16)
    c.drawCentredString(margin + half / 2, top - 30, doc.issuer.name[:32])
    c.setFont("Helvetica", 9)
    c.drawString(margin + 10, top - 68, f"Razon Social: {doc.issuer.name}")
    c.drawString(margin + 10, top - 84, f"Domicilio Comercial: {doc.issuer.address[:45]}")
    c.drawString(margin + 10, top - 100, f"Condicion frente al IVA: {doc.issuer.iva}")

    c.setFont("Helvetica-Bold", 17)
    c.drawCentredString(margin + half + half / 2, top - 30, doc.kind)
    c.setFont("Helvetica-Bold", 9)
    c.drawString(margin + half + 55, top - 62, f"Punto de Venta: {doc.point}   Comp. Nro: {doc.number}")
    c.setFont("Helvetica", 9)
    c.drawString(margin + half + 55, top - 78, f"Fecha de Emision: {doc.issued.strftime('%d/%m/%Y')}")
    c.drawString(margin + half + 55, top - 94, f"CUIT: {doc.issuer.cuit}")
    c.drawString(margin + half + 55, top - 110, "Ingresos Brutos: Convenio Multilateral")
    c.drawString(margin + half + 55, top - 126, "Inicio de Actividades: 01/03/2017")

    y = top - 155
    c.rect(margin, y, width - margin * 2, 24)
    c.setFont("Helvetica-Bold", 8)
    if doc.kind == "FACTURA":
        c.drawString(margin + 12, y + 8, f"Periodo Facturado Desde: {doc.issued.replace(day=1).strftime('%d/%m/%Y')}")
        c.drawString(margin + 215, y + 8, f"Hasta: {doc.issued.strftime('%d/%m/%Y')}")
        c.drawString(margin + 350, y + 8, f"Fecha de Vto. para el pago: {doc.due.strftime('%d/%m/%Y')}")
    else:
        c.drawString(margin + 12, y + 8, f"Fecha documento: {doc.issued.strftime('%d/%m/%Y')}")
        c.drawString(margin + 220, y + 8, f"Referencia: {doc.source_note[:58]}")

    y -= 62
    c.rect(margin, y, width - margin * 2, 58)
    c.drawString(margin + 12, y + 40, f"CUIT: {doc.recipient.cuit}")
    c.drawString(margin + 165, y + 40, f"Apellido y Nombre / Razon Social: {doc.recipient.name}")
    c.drawString(margin + 12, y + 22, f"Condicion frente al IVA: {doc.recipient.iva}")
    wrapped(c, f"Domicilio: {doc.recipient.address}", margin + 275, y + 22, 270, size=8)
    c.setFont("Helvetica-Bold", 8)
    c.drawString(margin + 12, y + 7, "Condicion de venta: Cuenta corriente")

    data = [["Codigo", "Producto / Servicio", "Cantidad", "U. Medida", "Precio Unit.", "% Bonif", "Subtotal", "IVA", "Subtotal c/IVA"]]
    for line in doc.lines:
        sub = line.qty * line.price
        priced = doc.kind == "FACTURA"
        data.append([
            line.code,
            line.description[:48],
            money(line.qty),
            line.unit,
            money(line.price) if priced else "-",
            "0,00",
            money(sub) if priced else "-",
            "21,00" if priced else "-",
            money(sub * 1.21) if priced else "-",
        ])
    table = Table(data, colWidths=[42, 170, 48, 58, 58, 42, 58, 38, 64])
    table.setStyle(TableStyle([
        ("GRID", (0, 0), (-1, -1), 0.6, colors.black),
        ("BACKGROUND", (0, 0), (-1, 0), colors.lightgrey),
        ("FONT", (0, 0), (-1, 0), "Helvetica-Bold", 7),
        ("FONT", (0, 1), (-1, -1), "Helvetica", 7),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("ALIGN", (2, 1), (-1, -1), "RIGHT"),
    ]))
    _, table_h = table.wrapOn(c, width - margin * 2, 160)
    table.drawOn(c, margin, y - table_h - 10)

    footer_y = 164
    c.rect(margin, footer_y, width - margin * 2, 112)
    c.line(margin + 315, footer_y, margin + 315, footer_y + 112)
    c.setFont("Helvetica-Bold", 9)
    c.drawString(margin + 12, footer_y + 88, "Observaciones")
    wrapped(c, doc.source_note, margin + 12, footer_y + 72, 285, size=8)

    c.setFont("Helvetica-Bold", 8)
    if doc.kind == "FACTURA":
        values = [
            ("Importe Neto Gravado: $", money(net_total(doc))),
            ("IVA 21%: $", money(net_total(doc) * 0.21)),
            ("Importe Otros Tributos: $", "0,00"),
            ("Importe Total: $", money(total(doc))),
        ]
    else:
        values = [
            ("Documento no valido como factura", ""),
            ("Total de referencia:", money(net_total(doc))),
            ("Estado:", doc.status),
        ]
    yy = footer_y + 82
    for label, value in values:
        c.drawRightString(width - 115, yy, label)
        c.drawRightString(width - 34, yy, value)
        yy -= 18

    c.drawImage(qr_image(doc), margin + 10, 46, width=72, height=72, mask="auto")
    c.setFont("Helvetica-BoldOblique", 10)
    c.drawString(margin + 105, 100, "Comprobante Autorizado" if doc.kind == "FACTURA" else "Documento comercial")
    c.setFont("Helvetica-Oblique", 6)
    wrapped(c, "Esta Administracion Federal no se responsabiliza por los datos ingresados en el detalle de la operacion", margin + 105, 84, 245, size=6, leading=8)
    c.setFont("Helvetica-Bold", 8)
    c.drawRightString(width - 155, 101, "CAE Nro:" if doc.kind == "FACTURA" else "Codigo:")
    c.drawString(width - 148, 101, doc.cae)
    c.drawRightString(width - 155, 84, "Fecha de Vto.:")
    c.drawString(width - 148, 84, doc.due.strftime("%d/%m/%Y"))
    c.drawCentredString(width / 2, 35, "Pag 1/1")
    c.showPage()
    c.save()


def choose_lines(kind: str) -> list[Line]:
    pool = GOODS_ITEMS if kind in {"ORDEN DE COMPRA", "REMITO"} else SERVICE_ITEMS + GOODS_ITEMS
    lines = []
    for code, desc, unit, low, high in RNG.sample(pool, RNG.randint(1, 4)):
        qty = RNG.choice([1, 1, 2, 3, 4, 6, 8, 12]) if unit != "horas" else RNG.choice([6, 8, 12, 16, 24, 32])
        price = round(RNG.uniform(low, high) / 1000) * 1000
        lines.append(Line(code, desc, float(qty), unit, float(price)))
    return lines


def build_docs(count: int = 300) -> list[Doc]:
    providers = parties()
    docs: list[Doc] = []
    start = date(2026, 4, 1)
    for i in range(count):
        if i < 210:
            kind, letter, code = "FACTURA", RNG.choice(["A", "A", "A", "B"]), "001"
            issuer = RNG.choice(providers)
            recipient = Party(**DVG) if RNG.random() < 0.7 else RNG.choice(CLIENTS)
            status = RNG.choice(["Registrado", "Pendiente de conciliacion", "Aprobado para pago", "Observado"])
        elif i < 270:
            kind, letter, code = "ORDEN DE COMPRA", "X", "099"
            issuer = RNG.choice(CLIENTS + [Party(**DVG)])
            recipient = RNG.choice(providers)
            status = RNG.choice(["Aprobada", "Pendiente de entrega", "En revision"])
        else:
            kind, letter, code = "REMITO", "R", "091"
            issuer = RNG.choice(providers)
            recipient = RNG.choice(CLIENTS + [Party(**DVG)])
            status = RNG.choice(["Entregado", "Pendiente de recepcion", "Recibido con observaciones"])

        issued = start + timedelta(days=RNG.randint(0, 84))
        due = issued + timedelta(days=RNG.choice([10, 15, 30]))
        point = f"{RNG.randint(1, 8):05d}"
        number = f"{10000 + i:08d}"
        doc_id = str(uuid.uuid5(uuid.NAMESPACE_URL, f"dvg:{kind}:{point}:{number}:{issuer.cuit}:{recipient.cuit}"))
        ym = issued.strftime("%Y/%m")
        filename = f"{doc_id}.pdf"
        path = STORAGE / ym / filename
        cae = str(76000000000000 + i * 137 + RNG.randint(10, 99))
        docs.append(Doc(
            id=doc_id,
            kind=kind,
            letter=letter,
            code=code,
            point=point,
            number=number,
            issued=issued,
            due=due,
            issuer=issuer,
            recipient=recipient,
            lines=choose_lines(kind),
            path=path,
            cae=cae,
            status=status,
            source_note=RNG.choice([
                "Carga realizada por portal de proveedores.",
                "Documento asociado a cuenta corriente comercial.",
                "Pendiente de control administrativo por Mesa de Entradas.",
                "Operacion vinculada a contrato marco de servicios.",
                "Adjunto recibido desde circuito documental homologado.",
            ]),
        ))
    return docs


def sql_seed(docs: list[Doc]) -> str:
    rows = []
    for doc in docs:
        storage_path = "/app/storage/comprobantes/" + doc.path.relative_to(STORAGE).as_posix()
        rows.append(
            "("
            + ", ".join([
                sql(doc.id),
                sql(doc.kind),
                sql(doc.letter),
                sql(doc.point),
                sql(doc.number),
                sql(doc.issued),
                sql(doc.due),
                sql(doc.issuer.name),
                sql(doc.issuer.cuit),
                sql(doc.recipient.name),
                sql(doc.recipient.cuit),
                sql(total(doc) or None),
                sql("ARS"),
                sql(doc.status),
                sql(storage_path),
                sql(doc.path.name),
                sql("seed://repositorio-documental"),
                sql(doc.issuer.name),
                sql(doc.issuer.cuit),
            ])
            + ")"
        )
    return """INSERT INTO documents (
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
  uploaded_by_cuit
) VALUES
""" + ",\n".join(rows) + "\nON CONFLICT (id) DO NOTHING;\n"


def main() -> None:
    if STORAGE.exists():
        shutil.rmtree(STORAGE)
    STORAGE.mkdir(parents=True, exist_ok=True)
    SEED_SQL.parent.mkdir(parents=True, exist_ok=True)

    docs = build_docs(300)
    for doc in docs:
        render_pdf(doc)
    SEED_SQL.write_text(sql_seed(docs), encoding="utf-8")
    print(f"generated {len(docs)} PDFs")


if __name__ == "__main__":
    main()
