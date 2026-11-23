"""Restore the exact signed release using the pinned upstream runtime and its APK wrapper."""

import base64
import hashlib
import json
from pathlib import Path
import shutil
import struct
import sys
import tarfile
import tempfile
import urllib.request
import zipfile

ROOT = Path(__file__).resolve().parent
RUNTIME_VERSION = "b12651"
RUNTIME_SHA256 = "db5bea99872af1bbdde729bfc98fb3060dd58af24ae15270af82523992673381"
RUNTIME_URL = (
    f"https://github.com/ggml-org/llama.cpp/releases/download/{RUNTIME_VERSION}/"
    f"llama-{RUNTIME_VERSION}-bin-android-arm64.tar.gz"
)


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def split(apk):
    """Record the signed APK bytes outside ZIP_STORED copies of the upstream ELF files."""
    parts = []
    with zipfile.ZipFile(apk) as entries, apk.open("rb") as data:
        cursor = 0
        for entry in sorted(entries.infolist(), key=lambda item: item.header_offset):
            if not entry.filename.startswith("lib/") or not entry.filename.endswith(".so"):
                continue
            if entry.compress_type != zipfile.ZIP_STORED:
                raise ValueError(f"APK must store native entries verbatim: {entry.filename}")
            data.seek(entry.header_offset + 26)
            name_length, extra_length = struct.unpack("<HH", data.read(4))
            offset = entry.header_offset + 30 + name_length + extra_length
            name = Path(entry.filename).name
            upstream_name = "llama-mtmd-cli" if name == "libhashcod-ocr.so" else name
            data.seek(cursor)
            parts.append({"wrapper": base64.b64encode(data.read(offset - cursor)).decode(), "runtime": upstream_name})
            cursor = offset + entry.file_size
        data.seek(cursor)
        parts.append({"wrapper": base64.b64encode(data.read()).decode()})
    return {"sha256": digest(apk), "parts": parts}


def materialize(output, local_runtime=None):
    release = json.loads((ROOT / "release.json").read_text(encoding="utf-8"))
    if output.is_file() and digest(output) == release["sha256"]:
        return
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output.parent) as directory:
        work = Path(directory)
        archive = local_runtime or work / "runtime.tar.gz"
        if local_runtime is None:
            request = urllib.request.Request(RUNTIME_URL, headers={"User-Agent": "Hashcod-Unlimited-OCR"})
            with urllib.request.urlopen(request, timeout=120) as response, archive.open("wb") as file:
                shutil.copyfileobj(response, file)
        if digest(archive) != RUNTIME_SHA256:
            raise ValueError("Unexpected SHA-256 for the llama.cpp Android runtime")

        apk = work / "unlimited-ocr.apk"
        with tarfile.open(archive, "r:gz") as runtime, apk.open("wb") as file:
            for part in release["parts"]:
                file.write(base64.b64decode(part["wrapper"], validate=True))
                if "runtime" in part:
                    with runtime.extractfile(f"llama-{RUNTIME_VERSION}/{part['runtime']}") as binary:
                        shutil.copyfileobj(binary, file)
        if digest(apk) != release["sha256"]:
            raise ValueError("Reconstructed Unlimited-OCR APK SHA-256 mismatch")
        apk.replace(output)


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "split":
        print(json.dumps(split(Path(sys.argv[2])), indent=2))
    elif len(sys.argv) in (2, 3):
        materialize(Path(sys.argv[1]), Path(sys.argv[2]) if len(sys.argv) == 3 else None)
    else:
        raise SystemExit("Usage: materialize.py OUTPUT_APK [RUNTIME_TAR_GZ] | materialize.py split SIGNED_APK")
