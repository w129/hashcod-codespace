#!/usr/bin/env python3
"""Print the CCS page for the Hashcod server. Does not start a listener."""
from __future__ import annotations

import os
import runpy
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent

# A previous local cache must not replace the bundles this server ships.
os.environ["HOME"] = str(ROOT / "data_storage" / "ccs-home")
Path(os.environ["HOME"]).mkdir(parents=True, exist_ok=True)

ns = runpy.run_path(str(HERE / "prcom.py"), run_name="ccs_render")
entry = {
    "index": 1,
    "hash": "4d532b00fd1bb31a8ea924ccec9921dd315989eb",
    "author": "Brian Karrer",
    "subject": "demo commit",
    "url": "https://github.com/user/demo.git",
}
raw = """commit 4d532b00fd1bb31a8ea924ccec9921dd315989eb
Author: Brian Karrer <briankarrer@example.com>
Date:   Sun Dec 13 16:00:00 2026 +0000

    demo commit

diff --git a/app.py b/app.py
index 1111111..2222222 100644
--- a/app.py
+++ b/app.py
@@ -1,3 +1,4 @@
 print('hi')
+print('more')
"""
ip = ns["commit_to_ipv6"](entry["url"], entry["hash"])
coffee, meta = ns["build_commit_coffeescript"](entry, raw, ipv6_addr=ip)
payload = {
    "row": 1,
    "hash": entry["hash"],
    "ipv6": ip,
    "repo": "demo",
    "url": entry["url"],
    "author": entry["author"],
    "subject": entry["subject"],
    "eer_type": meta["eer_type"],
    "filename": meta["filename"],
    "aes_gcm_hash": meta["gcm"]["yaml_hash"],
    "coffeescript": coffee,
    "yaml": "commit: demo\n",
    "bars": ns["_compute_commit_code_bars"](raw),
    "socket_family": "AF_INET6",
    "tls_enabled": True,
}
# Do not point mcsi_runtime at the repo root: the renderer would copy the whole tree into its cache.
# The PHP page inlines the editor files this server already serves.
sys.stdout.write(ns["render_ipv6_react_page"](payload))
