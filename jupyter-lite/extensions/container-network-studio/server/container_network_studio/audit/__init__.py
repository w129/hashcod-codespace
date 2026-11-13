"""Append-only audit log (JSON lines) of what the server extension did: who (Jupyter user name), when, which operation and the
outcome. Credentials are never written (security.redact)."""
from __future__ import annotations

import json
import os
import threading
import time
from pathlib import Path

from ..security import redact

_lock = threading.Lock()


def audit_path() -> Path:
    from jupyter_core.paths import jupyter_data_dir
    return Path(os.environ.get("CNS_AUDIT_LOG") or Path(jupyter_data_dir()) / "container-network-studio" / "audit.log")


def record(user: str, operation: str, outcome: str, **detail: object) -> None:
    line = {"at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "user": user, "operation": operation, "outcome": outcome,
            **{k: redact(str(v)) for k, v in detail.items()}}
    p = audit_path()
    with _lock:
        p.parent.mkdir(parents=True, exist_ok=True)
        with p.open("a", encoding="utf-8") as f:
            f.write(json.dumps(line, ensure_ascii=False) + "\n")
