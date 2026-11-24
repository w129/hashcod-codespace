"""Reconstruct the exact signed Android editors from the pinned official web ZIPs."""

import argparse
import base64
import hashlib
import json
from pathlib import Path
import shutil
import struct
import tempfile
import urllib.request
import zipfile

ROOT = Path(__file__).resolve().parent
APPS = {
    "wordcraft": ("WordCraft", "0.18.1", "docx", "3daa7c2d1f209a7eeb2527fcefa3fe31e875848fb1970d68f54edae55fe0bc9f"),
    "gridcraft": ("GridCraft", "0.19.1", "xlsx", "48c5d1b101befebb3c5ba3b7a14914f01c3207934813ed07dc4251b7ae116a78"),
}


def digest(path):
    with path.open("rb") as data:
        return hashlib.file_digest(data, "sha256").hexdigest()


def verify_web(app, archive):
    if digest(archive) != APPS[app][3]:
        raise ValueError(f"Unexpected {app} web archive SHA-256")


def prepare(app, wrapper, stage, archive):
    label, version, extension, _ = APPS[app]
    verify_web(app, archive)
    mime = {
        "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    }[extension]
    (stage / "AndroidManifest.xml").write_text(
        (wrapper / "AndroidManifest.xml").read_text(encoding="utf-8")
        .replace("dev.hashcodcodespace.pdfcraft", f"dev.hashcodcodespace.{app}")
        .replace('android:versionCode="2101"', 'android:versionCode="1"')
        .replace('android:versionName="0.21.1"', f'android:versionName="{version}"')
        .replace('android:label="PdfCraft" android:icon="@drawable/pdfcraft"', f'android:label="{label}"'),
        encoding="utf-8",
    )
    (stage / "MainActivity.java").write_text(
        (wrapper / "MainActivity.java").read_text(encoding="utf-8")
        .replace("0.21.1", version)
        .replace("PdfCraft", label)
        .replace("pdfcraft", app)
        .replace('ORIGIN + "/index.html"', 'ORIGIN + "/index.html?webgl"')
        .replace("document.pdf", f"document.{extension}")
        .replace("pdf-export-", f"{app}-export-")
        .replace('else if (name.endsWith(".js"))', 'else if (name.endsWith(".ico")) mime = "image/x-icon";\n'
                 '            else if (name.endsWith(".js"))'),
        encoding="utf-8",
    )
    (stage / "android-save.js").write_text(
        (wrapper / "assets/android-save.js").read_text(encoding="utf-8")
        .replace("PdfCraft", label)
        .replace("document.pdf", f"document.{extension}")
        .replace("application/pdf", mime),
        encoding="utf-8",
    )


def split(app, apk, archive):
    verify_web(app, archive)
    with zipfile.ZipFile(apk) as entries, apk.open("rb") as data:
        entry = entries.getinfo(f"assets/{app}-web.zip")
        if entry.compress_type != zipfile.ZIP_STORED or entry.file_size != archive.stat().st_size:
            raise ValueError("A signed APK must contain the original web archive verbatim")
        if hashlib.sha256(entries.read(entry)).hexdigest() != APPS[app][3]:
            raise ValueError("Signed APK contains an unexpected web archive")
        data.seek(entry.header_offset + 26)
        name_size, extra_size = struct.unpack("<HH", data.read(4))
        start = entry.header_offset + 30 + name_size + extra_size
        data.seek(0)
        prefix = data.read(start)
        data.seek(start + entry.file_size)
        suffix = data.read()
    return {
        "sha256": digest(apk),
        "prefix": base64.b64encode(prefix).decode("ascii"),
        "suffix": base64.b64encode(suffix).decode("ascii"),
    }


def build(app, output, local_web=None):
    label, version, _, _ = APPS[app]
    release = json.loads((ROOT / f"{app}-release.json").read_text(encoding="utf-8"))
    if output.is_file() and digest(output) == release["sha256"]:
        return
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output.parent) as directory:
        work = Path(directory)
        archive = local_web or work / "web.zip"
        if local_web is None:
            url = f"https://github.com/storytold/{app}/releases/download/v{version}/{app}-web-{version}.zip"
            request = urllib.request.Request(url, headers={"User-Agent": f"Hashcod-{label}/{version}"})
            with urllib.request.urlopen(request, timeout=120) as source, archive.open("wb") as destination:
                shutil.copyfileobj(source, destination)
        verify_web(app, archive)
        apk = work / output.name
        with apk.open("wb") as destination, archive.open("rb") as original:
            destination.write(base64.b64decode(release["prefix"], validate=True))
            shutil.copyfileobj(original, destination)
            destination.write(base64.b64decode(release["suffix"], validate=True))
        if digest(apk) != release["sha256"]:
            raise ValueError(f"Reconstructed {label} APK SHA-256 mismatch")
        apk.replace(output)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("app", choices=APPS)
    parser.add_argument("output", type=Path)
    parser.add_argument("--web-zip", type=Path)
    args = parser.parse_args()
    build(args.app, args.output, args.web_zip)
