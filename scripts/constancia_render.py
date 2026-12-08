#!/usr/bin/env python3
"""Renders a Hashcod asset constancia (A4, 2 pages, plus the certificate codes from page 3 when it has any) and embeds the .cod package.

Reads one JSON request on stdin, writes the PDF to stdout. No network, no secrets.
The PDF follows the PDF/A-3b structure: every font embedded, sRGB output intent, XMP identification and the
.cod attached as an Associated File (AFRelationship=Data). It has not been checked with veraPDF in CI.
"""
import base64
import io
import json
import sys
from pathlib import Path

from PIL import ImageCms
from pypdf import PdfReader, PdfWriter
from pypdf.generic import (ArrayObject, DecodedStreamObject, DictionaryObject, NameObject, NumberObject,
                           TextStringObject, create_string_object)
from reportlab.graphics.barcode import qrencoder
from reportlab.graphics.barcode.code128 import Code128
from reportlab.lib.pagesizes import A4
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.pdfmetrics import stringWidth
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas

ROOT = Path(__file__).resolve().parent.parent / "assets" / "constancia"
W, H = A4
INK, MUTED, LINE = (0.07, 0.07, 0.08), (0.38, 0.38, 0.40), (0.84, 0.84, 0.82)
NAVY, PAPER, PALE, GUILL = (0.11, 0.19, 0.42), (0.988, 0.985, 0.972), (0.953, 0.958, 0.972), (0.78, 0.82, 0.90)
import hashlib
import math

for name, file in (("Serif", "DejaVuSerif.ttf"), ("Serif-Bold", "DejaVuSerif-Bold.ttf"), ("Mono", "DejaVuSansMono.ttf"),
                   ("Mono-Bold", "DejaVuSansMono-Bold.ttf"), ("Sans", "DejaVuSans.ttf")):
    pdfmetrics.registerFont(TTFont(name, str(ROOT / "fonts" / file)))


def wrap(text, font, size, width):
    """Greedy word wrap; words longer than the line (hashes, URLs) are broken by character."""
    lines, current = [], ""
    for word in str(text).split(" "):
        candidate = (current + " " + word).strip()
        if stringWidth(candidate, font, size) <= width:
            current = candidate
            continue
        if current:
            lines.append(current)
        current = ""
        while stringWidth(word, font, size) > width:
            cut = len(word)
            while cut > 1 and stringWidth(word[:cut], font, size) > width:
                cut -= 1
            lines.append(word[:cut])
            word = word[cut:]
        current = word
    if current:
        lines.append(current)
    return lines or [""]


def text_block(c, x, y, text, font, size, width, leading=None, color=INK):
    leading = leading or size * 1.35
    c.setFont(font, size)
    c.setFillColorRGB(*color)
    for line in wrap(text, font, size, width):
        c.drawString(x, y, line)
        y -= leading
    return y


def draw_seal(c, ops, x, y, size):
    """Deterministic seal (ops come from constanciaSealOps in constancia-lib.php), 200x200 units -> `size` points."""
    k = size / 200.0
    c.saveState()
    c.setStrokeColorRGB(0.07, 0.07, 0.07)
    c.setFillColorRGB(0.07, 0.07, 0.07)
    c.setLineCap(1)
    X = lambda v: x + v * k
    Y = lambda v: y + size - v * k
    for op in ops:
        kind = op[0]
        if kind == "c":
            c.setLineWidth(op[4] * k)
            c.circle(X(op[1]), Y(op[2]), op[3] * k, stroke=1, fill=0)
        elif kind == "l":
            c.setLineWidth(op[5] * k)
            c.line(X(op[1]), Y(op[2]), X(op[3]), Y(op[4]))
        elif kind == "p":
            c.setLineWidth(op[2] * k)
            path = c.beginPath()
            for i, (px, py) in enumerate(op[1]):
                (path.moveTo if i == 0 else path.lineTo)(X(px), Y(py))
            path.close()
            c.drawPath(path, stroke=1, fill=0)
        elif kind == "r":
            c.rect(X(op[1]), Y(op[2] + op[4]), op[3] * k, op[4] * k, stroke=0, fill=1)
    c.restoreState()


def draw_qr(c, url, x, y, size):
    """Black on pure white, error correction Q (no logo in the centre), 4-module quiet zone, nothing behind it.
    Drawn module by module (renderPDF would pull in a non-embedded standard font, which PDF/A forbids)."""
    qr = qrencoder.QRCode(None, qrencoder.QRErrorCorrectLevel.Q)
    qr.addData(url)
    qr.make()
    border = 4
    box = size / (qr.getModuleCount() + 2 * border)
    c.saveState()
    c.setFillColorRGB(1, 1, 1)
    c.rect(x, y, size, size, stroke=0, fill=1)
    c.setFillColorRGB(0, 0, 0)
    for r, row in enumerate(qr.modules):
        for col, dark in enumerate(row):
            if dark:
                c.rect(x + (col + border) * box, y + size - (r + border + 1) * box, box + .05, box + .05, stroke=0, fill=1)
    c.restoreState()


def guilloche(c, seed, x0, y0, w, h):
    """Banknote-style ribbon unique to this certificate: overlapping sine waves whose phases and frequencies come from the
    fingerprint, so a copied page from another constancia never matches. Light strokes only, nothing behind text or codes."""
    rnd = hashlib.sha512(("guilloche:" + seed).encode()).digest()
    c.saveState()
    c.setStrokeColorRGB(*GUILL); c.setLineWidth(.32)
    steps = 220
    for k in range(9):
        f1, f2 = 2 + rnd[k] % 5, 7 + rnd[k + 9] % 9
        p1, p2 = rnd[k + 18] / 255 * 2 * math.pi, rnd[k + 27] / 255 * 2 * math.pi
        amp = h * (.30 + (rnd[k + 36] % 20) / 100)
        path = c.beginPath()
        for i in range(steps + 1):
            t = i / steps
            y = y0 + h / 2 + amp * math.sin(2 * math.pi * f1 * t + p1) * math.cos(math.pi * f2 * t / 3 + p2)
            (path.moveTo if i == 0 else path.lineTo)(x0 + w * t, y)
        c.drawPath(path, stroke=1, fill=0)
    c.restoreState()


def microprint(c, text, x0, x1, y):
    """Security microtext (3.4 pt): reads as a thin line to the eye, as the fingerprint under a loupe; photocopies blur it."""
    c.saveState()
    c.setFont("Mono", 3.4); c.setFillColorRGB(*MUTED)
    unit = text + " · "
    width = stringWidth(unit, "Mono", 3.4)
    line = unit * (int((x1 - x0) / max(width, 1)) + 1)
    while stringWidth(line, "Mono", 3.4) > x1 - x0: line = line[:-1]
    c.drawString(x0, y, line)
    c.restoreState()


def frame(c, page, total, req):
    """Paper, double border, shared brand header (Hashcod Codespace | OpencriptG), the certificate's own guilloché ribbon and
    the microprinted footer. Same on every page."""
    c.setFillColorRGB(*PAPER); c.rect(0, 0, W, H, stroke=0, fill=1)
    c.setStrokeColorRGB(*NAVY); c.setLineWidth(.9); c.rect(18, 18, W - 36, H - 36, stroke=1, fill=0)
    c.setStrokeColorRGB(*LINE); c.setLineWidth(.4); c.rect(22.5, 22.5, W - 45, H - 45, stroke=1, fill=0)
    # header: the two marks, a hairline between them, and the number on the right
    lh = 30
    lw = lh * 778 / 154
    c.drawImage(str(ROOT / "logo.png"), 44, H - 76, width=lw, height=lh, mask="auto")
    c.setStrokeColorRGB(*LINE); c.setLineWidth(.6); c.line(44 + lw + 13, H - 78, 44 + lw + 13, H - 44)
    oh = 26
    c.drawImage(str(ROOT / "opencriptg.png"), 44 + lw + 26, H - 74, width=oh * 593 / 154, height=oh, mask="auto")
    c.setFillColorRGB(*NAVY); c.setFont("Sans", 6.2)
    c.drawRightString(W - 44, H - 50, "NÚMERO DE CONSTANCIA")
    c.setFillColorRGB(*INK); c.setFont("Mono-Bold", 12.5)
    c.drawRightString(W - 44, H - 66, req["number"])
    c.setFillColorRGB(*MUTED); c.setFont("Mono", 6.2)
    c.drawRightString(W - 44, H - 77, "PSOT · " + str(req.get("template") or "psot-constancia"))
    guilloche(c, req["fingerprint"], 30, H - 106, W - 60, 16)
    c.setStrokeColorRGB(*NAVY); c.setLineWidth(1.1); c.line(30, H - 88, W - 30, H - 88)
    # footer
    microprint(c, f"HASHCOD CODESPACE · OPENCRIPTG · {req['number']} · {req['fingerprint']}", 44, W - 44, 54)
    c.setFont("Mono", 7.2); c.setFillColorRGB(*MUTED)
    c.drawString(44, 40, f"{req['number']} | huella: {req['fingerprint'][:24]}…")
    c.drawRightString(W - 44, 40, f"Página {page} de {total}")


def card(c, x, y_top, w, h):
    c.saveState()
    c.setFillColorRGB(1, 1, 1)
    c.setStrokeColorRGB(*LINE)
    c.setLineWidth(.8)
    c.roundRect(x, y_top - h, w, h, 10, stroke=1, fill=1)
    c.restoreState()


def fit_font(text, font, size, width, floor=5.2):
    """The largest size (down to floor) at which text fits in width."""
    while size > floor and stringWidth(text, font, size) > width: size -= .2
    return size


def integrity_strip(c, x, y_top, w, items):
    """The integrity properties this constancia has, as one card split into equal columns (3 to 5): a check, a title and a
    detail in each. The width is shared, never summed, so the strip can't run past the margin whatever the number of items."""
    h = 34
    card(c, x, y_top, w, h)
    col = w / len(items)
    for i, (title, detail) in enumerate(items):
        cx = x + i * col
        if i:
            c.setStrokeColorRGB(*LINE); c.setLineWidth(.4); c.line(cx, y_top - 8, cx, y_top - h + 8)
        c.saveState()
        c.setFillColorRGB(.93, .965, .945); c.setStrokeColorRGB(.55, .75, .62); c.setLineWidth(.5)
        c.circle(cx + 15, y_top - h / 2, 6.2, stroke=1, fill=1)
        c.setFillColorRGB(.10, .45, .25); c.setFont("Sans", 7.4)
        c.drawCentredString(cx + 15, y_top - h / 2 - 2.6, "✓")
        c.restoreState()
        tw = col - 30
        c.setFillColorRGB(*INK); c.setFont("Sans", fit_font(title, "Sans", 7.4, tw))
        c.drawString(cx + 26, y_top - 14.5, title)
        c.setFillColorRGB(*MUTED); c.setFont("Mono", fit_font(detail, "Mono", 6.2, tw))
        c.drawString(cx + 26, y_top - 25, detail)
    return h


def page_one(c, req):
    frame(c, 1, req["_pages"], req)
    lab = req.get("laboratory") or None
    c.setFillColorRGB(*INK); c.setFont("Serif-Bold", 20)
    c.drawCentredString(W / 2, H - 136, "Constancia de Integridad de Activo de IA")
    c.setFont("Serif", 10); c.setFillColorRGB(*MUTED)
    c.drawCentredString(W / 2, H - 153, "Constancia de Registro Criptográfico" + (" · emitida desde el laboratorio OpencriptG" if lab else ""))
    y = text_block(c, 58, H - 178, "Hashcod Codespace deja constancia técnica de que el activo descrito a continuación fue registrado "
                   "criptográficamente y asociado a una huella hash, un sello temporal y una declaración de titularidad para fines de "
                   "verificación posterior.", "Serif", 9.2, W - 116, 12.4)

    # data grid: two columns, the asset hash across the full width
    cells = [("Titular", req["holderName"], False), ("Activo registrado", req["assetName"], False),
             ("Tipo de activo", req["assetTypeLabel"], False), ("Versión", req["version"], False),
             ("Sello temporal (UTC)", req["genTimeUtc"], False), ("Sello temporal (Rep. Dominicana)", req["genTimeAst"], False),
             ("Fuente del sello de tiempo (TSA)", req["tsaSource"], False), ("ID de la llave firmante", req["keyId"], True)]
    gx, gw, pad = 58, W - 116, 14
    colw = (gw - 2 * pad - 16) / 2
    rows = [cells[i:i + 2] for i in range(0, len(cells), 2)]
    heights = []
    for row in rows:
        lines = max(len(wrap(v, "Mono" if m else "Serif", 8.2 if m else 9.6, colw)) for _, v, m in row)
        heights.append(13 + lines * 12 + 8)
    digest_lines = wrap(req["digest"][:32] + "…" + req["digest"][-32:], "Mono", 8, gw - 2 * pad)
    total = sum(heights) + 13 + len(digest_lines) * 11 + 14 + 10
    top = y - 8
    card(c, gx, top, gw, total)
    yy = top - 12
    for row, rh in zip(rows, heights):
        for j, (label, value, mono) in enumerate(row):
            x = gx + pad + j * (colw + 16)
            c.setFont("Sans", 6.4); c.setFillColorRGB(*NAVY); c.drawString(x, yy - 4, label.upper())
            text_block(c, x, yy - 17, value, "Mono" if mono else "Serif", 8.2 if mono else 9.6, colw, 12)
        yy -= rh
        c.setStrokeColorRGB(*LINE); c.setLineWidth(.4); c.line(gx + pad, yy + 4, gx + gw - pad, yy + 4)
    c.setFont("Sans", 6.4); c.setFillColorRGB(*NAVY); c.drawString(gx + pad, yy - 6, (req["digestLabel"] + " (abreviado)").upper())
    text_block(c, gx + pad, yy - 19, req["digest"][:32] + "…" + req["digest"][-32:], "Mono", 8, gw - 2 * pad, 11)
    y = top - total - 14

    # integrity properties of this constancia (facts at issuance; the live state is online)
    items = [("Firma digital", "Ed25519 · eddsa-jcs-2022"), ("Sello de tiempo", "RFC 3161 · TSA"), ("Libro de registro", "solo-anexión, encadenado")]
    if req.get("anchorsOk", 0) >= 2: items.append(("Anclaje externo", "2.ª TSA independiente"))
    if req.get("contentCredentialB64"): items.append(("Credencial", "de contenido firmada"))
    y -= integrity_strip(c, 58, y + 6, W - 116, items) + 8

    # laboratory: OpencriptG issuance and its DVC-FP/1 fingerprint of the asset digest
    if lab:
        dvc = lab.get("dvc") or {}
        codes = req.get("codes") or []
        kinds = {"qr": "QR", "text": "texto", "barcode": "Code 128"}
        rows_lab = []
        if dvc.get("id"): rows_lab.append(("Huella vectorial del activo (DVC-FP/1)", dvc["id"], True))
        if dvc.get("merkle"): rows_lab.append(("Raíz Merkle DVC", dvc["merkle"][:32] + "…", True))
        rows_lab.append(("Códigos del certificado", (f"{len(codes)} · " + ", ".join(dict.fromkeys(kinds.get(x.get('kind'), '') for x in codes)) + " · página 3") if codes else "Sin códigos", False))
        lh_ = 28 + len(rows_lab) * 13
        card(c, 58, y, W - 116, lh_)
        c.saveState(); c.setFillColorRGB(*PALE); c.roundRect(58.4, y - lh_ + .4, 74, lh_ - .8, 10, stroke=0, fill=1); c.restoreState()
        c.drawImage(str(ROOT / "opencriptg-mark.png"), 58 + 17, y - lh_ / 2 - 20, width=40, height=40, mask="auto")
        tx = 146
        c.setFont("Serif-Bold", 10); c.setFillColorRGB(*INK)
        c.drawString(tx, y - 17, f"Emitida desde el laboratorio OpencriptG {lab.get('version', '')} · PSOT")
        yy = y - 31
        for label, value, mono in rows_lab:
            c.setFont("Sans", 6.6); c.setFillColorRGB(*NAVY); c.drawString(tx, yy, label)
            c.setFont("Mono-Bold" if mono else "Serif", 8 if mono else 8.8); c.setFillColorRGB(*INK)
            c.drawString(tx + 150, yy, value)
            yy -= 13
        y -= lh_ + 14

    # verification block: QR | text | seal, each in its own column so they never overlap
    block_h = 150
    block_top = y                                   # right after the content: no empty band above it
    if y - block_h < 100: sys.stderr.write(f"page one overflow: the verification block ends at y={y - block_h:.0f}\n")
    card(c, 58, block_top, W - 116, block_h)
    c.setFont("Serif-Bold", 11); c.setFillColorRGB(*INK)
    c.drawString(78, block_top - 22, "Bloque de verificación")
    draw_qr(c, req["qrUrl"], 74, block_top - block_h + 14, 104)
    tx, tw = 192, 218
    yy = text_block(c, tx, block_top - 44, "Verificación pública:", "Serif", 8.5, tw, 11)
    yy = text_block(c, tx, yy, req["verifyUrl"], "Mono", 6.8, tw, 9.5)
    yy = text_block(c, tx, yy - 6, "Comando de verificación:", "Serif", 8.5, tw, 11)
    yy = text_block(c, tx, yy, "hcod verify " + req["number"], "Mono-Bold", 8.5, tw, 11)
    yy = text_block(c, tx, yy - 6, "Estado vigente: consultar en la verificación en línea (una constancia puede revocarse después de impresa).", "Serif", 7.4, tw, 10, MUTED)
    seal = 92
    draw_seal(c, req["sealOps"], W - 58 - 18 - seal, block_top - block_h + 24, seal)
    c.setFont("Serif", 6.6); c.setFillColorRGB(*MUTED)   # centrado bajo el sello y siempre dentro de la tarjeta
    cap = "Sello visual único de esta huella"
    cx = min(W - 58 - 18 - seal / 2, W - 58 - 10 - stringWidth(cap, "Serif", 6.6) / 2)
    c.drawCentredString(cx, block_top - block_h + 12, cap)
    text_block(c, 58, block_top - block_h - 16, "Esta constancia prueba la existencia, integridad y autoría declarada del activo registrado; no sustituye registros ante ONAPI u ONDA.",
               "Serif", 7.8, W - 116, 10.5, MUTED)


def page_two(c, req):
    frame(c, 2, req["_pages"], req)
    c.setFont("Serif-Bold", 16); c.setFillColorRGB(*INK)
    c.drawString(58, H - 132, "Anexo técnico de verificación")
    fields = [("Número de constancia", req["number"], True), ("DID del emisor", req["issuerDid"], True), ("ID de la llave firmante", req["keyVm"], True),
              ("ID de la credencial", req["credentialId"], True), ("URL pública de verificación", req["verifyUrl"], True), ("Comando CLI", "hcod verify " + req["number"], True),
              (req["digestLabel"] + " completo", req["digest"], True), ("Huella de la constancia (SHA-512 de la credencial firmada)", req["fingerprint"], True),
              ("Fuente del sello de tiempo (TSA)", f"{req['tsaSource']} · {req['tsaUrl']} · genTime {req['genTimeUtc']}", True),
              ("Uso de IA en la creación", req["aiUseLabel"], False)]
    # Free text (up to 500 characters) would push the declared scope into the QR code and the seal: the annex
    # keeps one line and points to the full, signed text in the credential and on the verification page.
    def one_line(text, limit=84):
        text = " ".join(str(text).split())
        return text if len(text) <= limit else text[:limit - 17].rstrip() + "… (ver en línea)"
    prov = req.get("aiProvenance") or {}
    if prov.get("generator"):  # same row as the AI use: saves a field so the scope still clears the QR code
        fields[-1] = ("Uso de IA en la creación · modelo o herramienta (declarado y firmado)", f"{req['aiUseLabel']} · {one_line(prov['generator'], 120)}", False)
    if prov.get("humanContribution"): fields.append(("Aporte humano", one_line(prov["humanContribution"]), False))
    if (prov.get("promptDigest") or {}).get("value"): fields.append(("Huella del prompt (SHA-512; el prompt no se guarda)", prov["promptDigest"]["value"], True))
    if req.get("aiProvenanceFiles"):
        n = req["aiProvenanceFiles"]
        fields.append(("Lote de creaciones de IA", f"{n} archivo{'s' if n != 1 else ''} con procedencia propia firmada (ver en línea)", False))
    lab = req.get("laboratory") or {}
    if lab:
        dvc = lab.get("dvc") or {}
        fields.append(("Laboratorio emisor · huella vectorial DVC-FP/1 del activo (bytes, base canónica 2/4)",
                       f"OpencriptG {lab.get('version', '')} · {lab.get('tool', 'PSOT')}" + (f" · {dvc['id']} · Merkle {dvc.get('merkle', '')[:24]}…" if dvc.get("id") else ""), True))
    if req.get("license"): fields.append(("Licencia", req["license"], False))
    if req.get("description"): fields.append(("Descripción breve", one_line(req["description"]), False))
    # With AI provenance the annex carries up to three more fields: tighten the rhythm so the declared scope
    # still ends above the QR code and the seal (bottom block starts at y = 176).
    compact = len(fields) > 11
    if compact:  # number and CLI command share a row; the DID is the prefix of the key id (same information, fewer rows)
        fields = [f for f in fields if f[0] not in ("Comando CLI", "DID del emisor")]
        fields[0] = ("Número de constancia · comando CLI", f"{req['number']} · hcod verify {req['number']}", True)
        fields = [("ID de la llave firmante (DID del emisor # llave)", f[1], True) if f[0] == "ID de la llave firmante" else f for f in fields]
    label_gap, leading, after = (11, 9.8, 3.5) if compact else (12, 10.5, 5)
    y = H - 156
    for label, value, mono in fields:
        c.setFont("Serif-Bold", 8.5); c.setFillColorRGB(*NAVY)
        c.drawString(62, y, label)
        y = text_block(c, 76, y - label_gap, value, "Mono" if mono else "Serif", 7.4 if mono else 9, W - 62 - 76 - 50, leading)
        c.setStrokeColorRGB(*LINE); c.setLineWidth(.4); c.line(62, y + 3, W - 62, y + 3)
        y -= after
    y -= 2
    c.setFont("Serif-Bold", 11); c.setFillColorRGB(*INK)
    c.drawString(62, y, "Alcance declarado de la constancia")
    body_size, body_leading = (8.6, 11.2) if compact else (8.8, 12)
    y = text_block(c, 62, y - 15, "La constancia hace constar, dentro del sistema de verificación Hashcod, que el activo quedó asociado al identificador indicado, a una "
                   "huella hash SHA-512, a un sello temporal de una autoridad RFC 3161 y a una declaración de autoría o titularidad aportada por el solicitante. "
                   "La comprobación del valor probatorio depende de la verificación del registro, la consistencia del hash y la validación de los datos asociados.",
                   "Serif", body_size, 430, body_leading)
    y = text_block(c, 62, y - 6, "Estado vigente: consultar en la verificación en línea. Una constancia puede revocarse después de impresa.", "Serif-Bold", body_size, 430, body_leading)
    y = text_block(c, 62, y - 6, "Declaración del solicitante: " + req["declaration"], "Serif", 7.6 if compact else 8, 430, 10 if compact else 11, MUTED)
    if y < 180: sys.stderr.write(f"annex overflow: text ends at y={y:.0f}\n")
    draw_qr(c, req["qrUrl"], 62, 88, 88)
    draw_seal(c, req["sealOps"], W - 62 - 88, 88, 88)
    text_block(c, 164, 140, ("Este PDF lleva incrustados el paquete .cod (credencial firmada, token RFC 3161, anclajes y manifiesto)"
               + (" y la credencial de contenido (origen digital y procedencia de IA, firmada)" if req.get("contentCredentialB64") else "")
               + ": quien reciba solo el PDF conserva toda la prueba. Escanea el QR o ejecuta el comando para verificarla."), "Sans", 7, 250, 9.5, MUTED)


CODE_KINDS = {"qr": "Código QR", "barcode": "Código de barras · Code 128", "text": "Código de texto"}


def draw_code128(c, value, x, y, width, height):
    """Code 128 drawn bar by bar (no human-readable text from reportlab: it would use a non-embedded font)."""
    probe = Code128(value, barHeight=height, barWidth=1, humanReadable=False, quiet=False)
    bar = min(1.6, width / probe.width)
    code = Code128(value, barHeight=height, barWidth=bar, humanReadable=False, quiet=False)
    c.saveState()
    c.setFillColorRGB(0, 0, 0)
    code.drawOn(c, x + (width - code.width) / 2, y)
    c.restoreState()


CODES_TOP, CODES_FLOOR, CODES_GAP = H - 180, 64, 12


def code_wide(code):
    """A Code 128 and a long QR (over 240 characters: a dense symbol) take the whole row, so their modules stay large enough to scan."""
    return code.get("kind") == "barcode" or (code.get("kind") == "qr" and len(str(code.get("value", ""))) > 240)


def code_height(code):
    if code.get("kind") == "text":   # as tall as its text (13 lines at most), never a tall empty box
        lines = sum(len(wrap(part, "Mono", 7.6, (W - 116 - CODES_GAP) / 2 - 44)) for part in str(code.get("value", "")).split("\n"))
        return max(96, min(216, 78 + min(lines, 13) * 10))
    return 112 if code.get("kind") == "barcode" else 250 if code_wide(code) else 196


def row_height(codes, r):
    return max(code_height(codes[k]) for k in r)


def code_pages(codes):
    """Rows of codes (two half-width cards or one full-width card), split into pages: nothing is shrunk below its readable size;
    what does not fit continues on the next page."""
    rows, i = [], 0
    while i < len(codes):
        if code_wide(codes[i]): rows.append([i]); i += 1
        elif i + 1 < len(codes) and not code_wide(codes[i + 1]): rows.append([i, i + 1]); i += 2
        else: rows.append([i]); i += 1
    pages, current, used = [], [], 0
    room = CODES_TOP - CODES_FLOOR
    for r in rows:
        h = row_height(codes, r) + (CODES_GAP if current else 0)
        if current and used + h > room: pages.append(current); current, used, h = [], 0, row_height(codes, r)
        current.append(r); used += h
    if current: pages.append(current)
    return pages


def draw_qsl_card(c, qsl, x, y_top, cw, ch):
    """Draws the signed QSL / SIL-188 horizontal vector lines card on page 3 with a 24-bq graph grid."""
    card(c, x, y_top, cw, ch)
    label = str(qsl.get("label") or "")
    formula = str(qsl.get("formula") or "")
    status = "Validado (V)" if str(qsl.get("status") or "V") == "V" else "Denegado (D)"
    norm = qsl.get("norm", 0)
    phase = qsl.get("phaseRad", 0)
    fp = str(qsl.get("vectorFp") or "")[:16]
    grid_n = max(12, int(qsl.get("gridBlocks") or 24))
    tracks = [t for t in (qsl.get("tracks") or []) if isinstance(t, list)]

    c.setFont("Serif-Bold", 7); c.setFillColorRGB(*NAVY)
    c.drawString(x + 14, y_top - 18, "LÍNEAS QSL · SISTEMA SIL-188 (VECTORIAL C4)")
    c.setFont("Mono-Bold", 7.5); c.setFillColorRGB(*INK)
    c.drawRightString(x + cw - 14, y_top - 18, "ETIQUETA: " + label)

    # Subtle 24-column graph paper box
    gx, gw = x + 14, cw - 28
    gy_top, gh = y_top - 28, ch - 60
    gy_bot = gy_top - gh
    c.saveState()
    c.setFillColorRGB(.975, .975, .968); c.setStrokeColorRGB(*LINE); c.setLineWidth(.5)
    c.roundRect(gx, gy_bot, gw, gh, 6, stroke=1, fill=1)
    # Graph paper vertical & horizontal rulings
    c.setStrokeColorRGB(.90, .90, .88); c.setLineWidth(.35)
    col_w = (gw - 16) / float(grid_n)
    for col in range(grid_n + 1):
        xx = gx + 8 + col * col_w
        c.line(xx, gy_bot + 4, xx, gy_top - 4)
    row_count = max(2, len(tracks))
    for r in range(1, row_count):
        yy = gy_bot + (gh * r) / float(row_count)
        c.line(gx + 6, yy, gx + gw - 6, yy)

    # Horizontal QSL vector line tracks (thick crisp obsidian bars)
    c.setStrokeColorRGB(*INK); c.setLineWidth(2.6); c.setLineCap(1)
    pad_y = 14
    span_y = max(12, gh - 2 * pad_y)
    for idx, segs in enumerate(tracks):
        ty = gy_top - pad_y - (span_y * idx / float(max(1, len(tracks) - 1))) if len(tracks) > 1 else gy_bot + gh / 2.0
        for seg in segs:
            if not isinstance(seg, list) or len(seg) != 2:
                continue
            s_bq, e_bq = float(seg[0]), float(seg[1])
            x1 = gx + 8 + max(0.0, min(float(grid_n), s_bq)) * col_w + 1.5
            x2 = gx + 8 + max(0.0, min(float(grid_n), e_bq)) * col_w - 1.5
            if x2 > x1:
                c.line(x1, ty, x2, ty)
    c.restoreState()

    # Mathematical metadata & SIL-188 formula footer
    c.setFont("Mono-Bold", 7.2); c.setFillColorRGB(*INK)
    c.drawString(x + 14, y_top - ch + 20, f"SIL-188: {formula}   ·   Estado: {status}")
    c.setFont("Mono", 5.9); c.setFillColorRGB(*MUTED)
    c.drawString(x + 14, y_top - ch + 9, f"||z||2 = {norm}  ·  Phi(z) = {phase} rad  ·  Vector FP {fp}  ·  {grid_n} bq")


def page_codes(c, req, rows, page):
    """Codes chosen in OpencriptG › PSOT (signed in credentialSubject.codes), in their order, from page 3 on."""
    frame(c, page, req["_pages"], req)
    codes = req["codes"]
    c.setFont("Serif-Bold", 16); c.setFillColorRGB(*INK)
    c.drawString(58, H - 132, "Códigos del certificado" + (" (continuación)" if page > 3 else ""))
    text_block(c, 58, H - 150, "Estos códigos forman parte de la credencial firmada de la constancia " + req["number"] + ": "
               "cualquier cambio rompe la firma. Pueden comprobarse en la verificación en línea.", "Serif", 9, W - 116, 12, MUTED)
    full = W - 116
    y_top = CODES_TOP
    for r in rows:
        ch = row_height(codes, r)
        cw = full if len(r) == 1 and code_wide(codes[r[0]]) else (full - CODES_GAP) / 2
        for slot, idx in enumerate(r):
            draw_code_card(c, codes[idx], idx, len(codes), 58 + slot * (cw + CODES_GAP), y_top, cw, ch)
        y_top -= ch + CODES_GAP
    qsl = req.get("qsl")
    if page == 3 and isinstance(qsl, dict) and qsl.get("tracks"):
        qsl_h = min(148, max(108, y_top - CODES_FLOOR))
        if y_top - qsl_h >= CODES_FLOOR - 4:
            draw_qsl_card(c, qsl, 58, y_top, full, qsl_h)


ORIGINS = {"catalogo": "Catálogo OpencriptG", "historial": "Historial de OpencriptG", "manual": "Escrito a mano"}


def draw_code_card(c, code, i, total, x, y_top, cw, ch):
    card(c, x, y_top, cw, ch)
    kind, value = code.get("kind"), str(code.get("value", ""))
    # provenance from the laboratory (signed) and the SHA-256 of the value, on the card's last line
    src = code.get("source") or {}
    prov = " · ".join(v for v in (ORIGINS.get(src.get("origin"), ""), src.get("type", ""), src.get("std", "")) if v)
    sha = hashlib.sha256(value.encode("utf-8")).hexdigest()
    c.setFont("Mono", 5.8); c.setFillColorRGB(*MUTED)
    c.drawString(x + 14, y_top - ch + 8, wrap((prov + " · " if prov else "") + "SHA-256 " + sha[:24] + "…", "Mono", 5.8, cw - 28)[0])
    ch -= 9
    c.setFont("Serif-Bold", 7); c.setFillColorRGB(*NAVY)
    c.drawString(x + 14, y_top - 18, CODE_KINDS.get(kind, kind).upper())
    c.setFont("Mono", 7); c.drawRightString(x + cw - 14, y_top - 18, f"{i + 1}/{total}")
    label = code.get("label") or ""
    c.setFont("Serif-Bold", 10); c.setFillColorRGB(*INK)
    if label:
        c.drawString(x + 14, y_top - 33, wrap(label, "Serif-Bold", 10, cw - 28)[0])
    body_top = y_top - (44 if label else 30)
    inner_w, bottom = cw - 28, y_top - ch + 12
    if kind == "qr":
        size = max(40, min(body_top - bottom - 24, inner_w * .62, 190))
        draw_qr(c, value, x + (cw - size) / 2, body_top - size, size)
        lines = wrap(" · ".join(x.strip() for x in value.split("\n") if x.strip()), "Mono", 6.4, inner_w)
        if len(lines) > 2: lines = lines[:2]; lines[1] = lines[1][:-1] + "…"
        yy = body_top - size - 9
        c.setFont("Mono", 6.4); c.setFillColorRGB(*MUTED)
        for line in lines: c.drawCentredString(x + cw / 2, yy, line); yy -= 8
    elif kind == "barcode":
        bh = max(24, min(56, body_top - bottom - 22))
        draw_code128(c, value, x + 14, body_top - 4 - bh, inner_w, bh)
        c.setFont("Mono-Bold", 9); c.setFillColorRGB(*INK)
        c.drawCentredString(x + cw / 2, body_top - bh - 18, wrap(value, "Mono-Bold", 9, inner_w)[0])
    else:
        lines = []
        for part in value.split("\n"): lines.extend(wrap(part, "Mono", 7.6, inner_w - 16))
        room = max(1, int((body_top - bottom - 20) / 10))
        if len(lines) > room: lines = lines[:room]; lines[-1] = lines[-1][:-1] + "…"
        box_h = max(46, len(lines) * 10 + 18)                 # el recuadro se ajusta al texto
        c.saveState()
        c.setFillColorRGB(.965, .965, .955); c.setStrokeColorRGB(*LINE); c.setLineWidth(.5)
        c.roundRect(x + 14, body_top - 4 - box_h, inner_w, box_h, 6, stroke=1, fill=1)
        c.restoreState()
        c.setFont("Mono", 7.6); c.setFillColorRGB(*INK)
        yy = body_top - 18
        for line in lines: c.drawString(x + 22, yy, line); yy -= 10


def finish(raw_pdf, req):
    """Adds PDF/A-3b structure: XMP, sRGB output intent, trailer ID, and the .cod (plus the content credential) as Associated Files."""
    reader = PdfReader(io.BytesIO(raw_pdf))
    writer = PdfWriter(clone_from=reader)
    # attachments: the .cod (always) and the signed content credential (sidecar manifest) when the caller sends it
    files = [(f"{req['number']}.cod", base64.b64decode(req["codB64"]), "/application/octet-stream", "/Data",
              "Paquete de verificación Hashcod (credencial firmada, token RFC 3161, anclajes)")]
    if req.get("contentCredentialB64"):
        files.append((f"{req['number']}.content-credential.json", base64.b64decode(req["contentCredentialB64"]), "/application/json", "/Supplement",
                      "Credencial de contenido firmada (inspirada en C2PA): huella del archivo, origen digital, procedencia de IA y constancia"))
    specs = []
    for fname, data, subtype, relationship, desc in sorted(files, key=lambda f: f[0]):
        stream = DecodedStreamObject()
        stream.set_data(data)
        stream.update({NameObject("/Type"): NameObject("/EmbeddedFile"), NameObject("/Subtype"): NameObject(subtype),
                       NameObject("/Params"): DictionaryObject({NameObject("/Size"): NumberObject(len(data))})})
        stream_ref = writer._add_object(stream)
        spec = DictionaryObject({NameObject("/Type"): NameObject("/Filespec"), NameObject("/F"): TextStringObject(fname), NameObject("/UF"): TextStringObject(fname),
                                 NameObject("/Desc"): TextStringObject(desc), NameObject("/AFRelationship"): NameObject(relationship),
                                 NameObject("/EF"): DictionaryObject({NameObject("/F"): stream_ref, NameObject("/UF"): stream_ref})})
        specs.append((fname, writer._add_object(spec)))
    root = writer._root_object
    root[NameObject("/AF")] = ArrayObject([ref for _, ref in specs])
    names = ArrayObject()
    for fname, ref in specs: names.extend([TextStringObject(fname), ref])
    root[NameObject("/Names")] = DictionaryObject({NameObject("/EmbeddedFiles"): DictionaryObject({NameObject("/Names"): names})})

    icc = ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes()
    profile = DecodedStreamObject()
    profile.set_data(icc)
    profile.update({NameObject("/N"): NumberObject(3)})
    root[NameObject("/OutputIntents")] = ArrayObject([DictionaryObject({
        NameObject("/Type"): NameObject("/OutputIntent"), NameObject("/S"): NameObject("/GTS_PDFA1"),
        NameObject("/OutputConditionIdentifier"): create_string_object("sRGB IEC61966-2.1"),
        NameObject("/Info"): create_string_object("sRGB IEC61966-2.1"), NameObject("/DestOutputProfile"): writer._add_object(profile)})])

    title = f"Constancia de Integridad de Activo de IA {req['number']}"
    created = req["genTimeUtc"].replace(" UTC", "").replace(" ", "T") + "Z"
    xmp = f"""<?xpacket begin="﻿" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
<rdf:Description rdf:about="" xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:pdf="http://ns.adobe.com/pdf/1.3/">
<pdfaid:part>3</pdfaid:part><pdfaid:conformance>B</pdfaid:conformance>
<dc:title><rdf:Alt><rdf:li xml:lang="x-default">{title}</rdf:li></rdf:Alt></dc:title>
<dc:creator><rdf:Seq><rdf:li>Hashcod Codespace</rdf:li></rdf:Seq></dc:creator>
<xmp:CreateDate>{created}</xmp:CreateDate><xmp:ModifyDate>{created}</xmp:ModifyDate><xmp:CreatorTool>Hashcod constancia-render</xmp:CreatorTool>
<pdf:Producer>ReportLab + pypdf</pdf:Producer>
</rdf:Description></rdf:RDF></x:xmpmeta>
<?xpacket end="w"?>""".encode("utf-8")
    meta = DecodedStreamObject()
    meta.set_data(xmp)
    meta.update({NameObject("/Type"): NameObject("/Metadata"), NameObject("/Subtype"): NameObject("/XML")})
    root[NameObject("/Metadata")] = writer._add_object(meta)
    root[NameObject("/Lang")] = TextStringObject("es-DO")
    writer.add_metadata({"/Title": title, "/Author": "Hashcod Codespace", "/Producer": "ReportLab + pypdf",
                         "/CreationDate": "D:" + created.replace("-", "").replace(":", "").replace("T", "").replace("Z", "") + "Z",
                         "/ModDate": "D:" + created.replace("-", "").replace(":", "").replace("T", "").replace("Z", "") + "Z"})
    out = io.BytesIO()
    writer.write(out)
    return out.getvalue()


def main():
    req = json.load(sys.stdin)
    req["codes"] = [x for x in (req.get("codes") or []) if isinstance(x, dict) and x.get("value")]
    req["_code_pages"] = code_pages(req["codes"][:6]) if req["codes"] else []
    req["_pages"] = 2 + len(req["_code_pages"])
    buffer = io.BytesIO()
    c = canvas.Canvas(buffer, pagesize=A4, initialFontName="Serif", invariant=1, pageCompression=1, lang="es-DO")
    page_one(c, req)
    c.showPage()
    page_two(c, req)
    c.showPage()
    for n, rows in enumerate(req["_code_pages"]):
        page_codes(c, req, rows, 3 + n)
        c.showPage()
    c.save()
    sys.stdout.buffer.write(finish(buffer.getvalue(), req))


if __name__ == "__main__":
    main()
