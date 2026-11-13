"""Input validation and process limits shared by the handlers and adapters. Nothing from the browser ever reaches a shell:
programs run with a fixed argv list (no ``shell=True``), a time limit, an output cap and a global concurrency limit."""
from __future__ import annotations

import re
import shutil
import subprocess
import threading

NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$")
PROJECT_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}\.cnsnet\.json$")
MAX_OUTPUT = 1_000_000
MAX_BODY = 1_000_000
_slots = threading.BoundedSemaphore(2)


class Refused(Exception):
    """A request the server will not carry out (bad input, disabled operation, busy)."""

    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.status = status


def valid_name(value: object) -> str:
    if not isinstance(value, str) or not NAME_RE.match(value):
        raise Refused("Nombre no válido.")
    return value


def valid_project(value: object) -> str:
    if not isinstance(value, str) or not PROJECT_RE.match(value) or ".." in value:
        raise Refused("Nombre de proyecto no válido (nombre.cnsnet.json).")
    return value


def run(argv: list[str], timeout: float = 8.0) -> tuple[int, str, str]:
    """Runs a FIXED program found on PATH. argv[0] must be a bare program name; every argument is a constant of the adapter."""
    if not argv or "/" in argv[0] or "\\" in argv[0]:
        raise Refused("Programa no permitido.", 500)
    exe = shutil.which(argv[0])
    if not exe:
        raise Refused(f"{argv[0]} no está instalado.", 404)
    if not _slots.acquire(timeout=2):
        raise Refused("Demasiadas consultas a la vez; inténtalo de nuevo.", 429)
    try:
        p = subprocess.run([exe, *argv[1:]], capture_output=True, text=True, timeout=timeout, check=False, shell=False)  # noqa: S603
        return p.returncode, p.stdout[:MAX_OUTPUT], p.stderr[:4000]
    except subprocess.TimeoutExpired as e:
        raise Refused(f"{argv[0]} no respondió en {timeout:.0f} s.", 504) from e
    finally:
        _slots.release()


SECRET_RE = re.compile(r"(?i)(token|password|secret|authorization|api[_-]?key)(['\"]?\s*[:=]\s*['\"]?)([^'\"\s,}]+)")


def redact(text: str) -> str:
    """Removes credentials from text that may end up in a log or an answer."""
    return SECRET_RE.sub(lambda m: m.group(1) + m.group(2) + "***", text or "")
