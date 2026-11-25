#!/usr/bin/env python3
"""Hoja de OpencriptG para WordCraft: un .docx en blanco con el logotipo de OpencriptG (icono + nombre) en el encabezado.

Lo abre OpencriptG en WordCraft cada vez que se empieza una hoja (src/wordcraft.ts). El encabezado se repite en todas las páginas y
sale también en el PDF que se envía al buzón de una cuenta.
  python3 tools/wordcraft-hoja/build.py        → web/wordcraft-hoja/hoja-opencriptg.docx y lockup.png
Necesita Pillow, python-docx y la fuente Inter (Bold y Regular). El icono es web/opencriptg-mark.png (blanco), teñido de negro.
"""
import datetime
import io
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont
from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Pt, RGBColor

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "web" / "wordcraft-hoja"
INK = (11, 12, 14)          # casi negro, como el fondo del programa
SOFT = (110, 114, 122)      # «by Hashcod», gris como .brand-by


def font(name, size):
    for base in ("/usr/share/fonts/opentype/inter/", "/usr/share/fonts/truetype/inter/"):
        p = Path(base + name)
        if p.exists():
            return ImageFont.truetype(str(p), size)
    raise SystemExit(f"falta la fuente {name} (Inter)")


def lockup() -> bytes:
    """Icono + «OpencriptG» + «by Hashcod» en una sola imagen nítida (a 3×), como la marca de la barra superior."""
    s = 3
    mark = Image.open(ROOT / "web" / "opencriptg-mark.png").convert("RGBA")
    mark = mark.crop(mark.getbbox())
    mh = 44 * s
    mark = mark.resize((round(mark.width * mh / mark.height), mh), Image.LANCZOS)
    ink = Image.new("RGBA", mark.size, INK + (255,))
    ink.putalpha(mark.getchannel("A"))
    big, small = font("Inter-Bold.otf", 30 * s), font("Inter-Regular.otf", 17 * s)
    name, by = "OpencriptG", "by Hashcod"
    d = ImageDraw.Draw(Image.new("RGBA", (1, 1)))
    nb, bb = d.textbbox((0, 0), name, font=big), d.textbbox((0, 0), by, font=small)
    gap, gap2 = 12 * s, 9 * s
    w = ink.width + gap + (nb[2] - nb[0]) + gap2 + (bb[2] - bb[0]) + 2 * s
    img = Image.new("RGBA", (w, mh), (255, 255, 255, 0))
    img.alpha_composite(ink, (0, 0))
    x = ink.width + gap
    base = mh // 2 + (nb[3] - nb[1]) // 2           # misma línea base para el nombre y «by Hashcod»
    d = ImageDraw.Draw(img)
    d.text((x - nb[0], base - nb[3]), name, font=big, fill=INK + (255,))
    x += nb[2] - nb[0] + gap2
    d.text((x - bb[0], base - bb[3]), by, font=small, fill=SOFT + (255,))
    buf = io.BytesIO()
    img.save(buf, "PNG", optimize=True)
    return buf.getvalue()


def bottom_rule(paragraph):
    pPr = paragraph._p.get_or_add_pPr()
    bdr = OxmlElement("w:pBdr")
    b = OxmlElement("w:bottom")
    for k, v in (("w:val", "single"), ("w:sz", "6"), ("w:space", "6"), ("w:color", "D4D4D8")):
        b.set(qn(k), v)
    bdr.append(b)
    pPr.append(bdr)


def hoja(png: bytes) -> bytes:
    doc = Document()
    sec = doc.sections[0]
    sec.page_width, sec.page_height = Cm(21.59), Cm(27.94)                       # carta, como en la República Dominicana
    sec.left_margin = sec.right_margin = Cm(2.5)
    sec.top_margin, sec.bottom_margin, sec.header_distance = Cm(3.2), Cm(2.5), Cm(1.2)
    normal = doc.styles["Normal"]
    normal.font.name, normal.font.size, normal.font.color.rgb = "Calibri", Pt(11), RGBColor(0x1F, 0x20, 0x24)
    head = sec.header.paragraphs[0]
    head.alignment = WD_ALIGN_PARAGRAPH.LEFT
    logo = head.add_run().add_picture(io.BytesIO(png), height=Cm(0.95))
    logo._inline.docPr.set("descr", "OpencriptG")                              # la marca que busca src/wordcraft.ts
    bottom_rule(head)
    if not doc.paragraphs:
        doc.add_paragraph("")                                                    # el cursor empieza aquí, bajo el logotipo
    cp = doc.core_properties                                                     # fijo: el archivo no cambia de un build a otro
    cp.author = cp.last_modified_by = "OpencriptG"
    cp.title = "Hoja de OpencriptG"
    cp.created = cp.modified = datetime.datetime(2026, 11, 25, 0, 0, 0)
    cp.revision = 1
    buf = io.BytesIO()
    doc.save(buf)
    return buf.getvalue()


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    png = lockup()
    (OUT / "lockup.png").write_bytes(png)
    (OUT / "hoja-opencriptg.docx").write_bytes(hoja(png))
    print("listo:", OUT / "hoja-opencriptg.docx")
