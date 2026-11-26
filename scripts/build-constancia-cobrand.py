#!/usr/bin/env python3
"""Logotipo de OpencriptG para el certificado PSOT (assets/constancia/opencriptg.png y el icono solo, opencriptg-mark.png), al lado del de Hashcod Codespace.

Dos líneas, como el de Hashcod: el icono original de OpencriptG (opencriptg-web/web/opencriptg-mark.png, blanco) teñido de negro,
«OpencriptG» y debajo «Laboratorio criptográfico». Fondo transparente, a la misma altura que assets/constancia/logo.png (154 px).
  python3 scripts/build-constancia-cobrand.py      (Pillow y la fuente Inter)
"""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
H, INK, SOFT = 154, (11, 12, 14, 255), (82, 82, 88, 255)


def font(name, size):
    for base in ("/usr/share/fonts/opentype/inter/", "/usr/share/fonts/truetype/inter/"):
        if Path(base + name).exists():
            return ImageFont.truetype(base + name, size)
    raise SystemExit(f"falta la fuente {name} (Inter)")


mark = Image.open(ROOT / "opencriptg-web/web/opencriptg-mark.png").convert("RGBA")
mark = mark.crop(mark.getbbox())
mh = 118
mark = mark.resize((round(mark.width * mh / mark.height), mh), Image.LANCZOS)
ink = Image.new("RGBA", mark.size, INK)
ink.putalpha(mark.getchannel("A"))
big, small = font("Inter-Bold.otf", 78), font("Inter-Medium.otf", 33)
d = ImageDraw.Draw(Image.new("RGBA", (1, 1)))
nb, sb = d.textbbox((0, 0), "OpencriptG", font=big), d.textbbox((0, 0), "Laboratorio criptográfico", font=small)
x0 = ink.width + 26
w = x0 + max(nb[2] - nb[0], sb[2] - sb[0]) + 6
img = Image.new("RGBA", (w, H), (255, 255, 255, 0))
img.alpha_composite(ink, (0, (H - mh) // 2))
d = ImageDraw.Draw(img)
d.text((x0 - nb[0], 14 - nb[1]), "OpencriptG", font=big, fill=INK)
d.text((x0 - sb[0], 108 - sb[1]), "Laboratorio criptográfico", font=small, fill=SOFT)
img.save(ROOT / "assets/constancia/opencriptg.png", optimize=True)
# el icono solo (ficha «Emitida desde el laboratorio OpencriptG» de la página 1)
icon = Image.new("RGBA", (mh + 8, mh + 8), (255, 255, 255, 0))
icon.alpha_composite(ink, ((mh + 8 - ink.width) // 2, 4))
icon.save(ROOT / "assets/constancia/opencriptg-mark.png", optimize=True)
print("listo:", img.size, icon.size)
