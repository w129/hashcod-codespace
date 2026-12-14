#!/usr/bin/env python3
"""La terminal CCS publica la página IPv6 en el alias del dominio, sin socket local."""
import importlib.util
import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "tools" / "ccs" / "#!prcom.py"


def load_prcom():
    sys.path.insert(0, str(SCRIPT.parent))
    spec = importlib.util.spec_from_file_location("ccs_prcom", SCRIPT)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def test_alias_publish():
    mod = load_prcom()
    with tempfile.TemporaryDirectory() as tmp:
        os.environ["CCS_IPV6_ALIAS"] = "https://hashcodcodespace.dev/ipv6"
        os.environ["CCS_IPV6_DIR"] = tmp
        entry = {
            "index": 1,
            "hash": "abc1234",
            "url": "https://github.com/user/demo.git",
            "author": "Ada",
            "subject": "feat: ipv6 en el dominio",
        }
        info = mod.launch_external_ipv6_server(entry, "+print('hi')", open_browser=True, use_https=True)
        assert info["pid"] == 0, info
        assert info["url"].startswith("https://hashcodcodespace.dev/ipv6/fd"), info["url"]
        assert info["socket_family"] == "alias hashcodcodespace.dev/ipv6"
        page = Path(info["state_path"], "page.html").read_text(encoding="utf-8")
        assert 'aria-label="OpencriptG"' in page
        assert 'src="/admin/opencriptg/"' in page
        assert "hashcodSkillsEditorMount" in page
        assert "/components/skills-editor.bundle.js" in page
        assert page.find("hashcodSkillsEditorMount") < page.find('aria-label="OpencriptG"')
        assert f'/ipv6/{info["ipv6"]}/favicon.svg' in page
        assert f'/ipv6/{info["ipv6"]}/api/transfers' in page
        assert Path(info["state_path"], "commit.coffee").read_text(encoding="utf-8").find("runCommit = ->") >= 0
        rows = json.loads((Path(tmp) / "index.json").read_text(encoding="utf-8"))
        assert rows[0]["ipv6"] == info["ipv6"]
        assert rows[0]["path"] == f'/ipv6/{info["ipv6"]}'
    print("alias ok", info["url"])


def test_admin_help():
    env = os.environ.copy()
    env.update({
        "CCS_ADMIN": "1",
        "CCS_PLAIN": "1",
        "CCS_IPV6_ALIAS": "https://hashcodcodespace.dev/ipv6",
        "CCS_IPV6_DIR": "/tmp/ccs-unused",
    })
    proc = subprocess.run(
        [sys.executable, str(SCRIPT)],
        input="help\n",
        text=True,
        capture_output=True,
        env=env,
        timeout=60,
        cwd=str(ROOT),
    )
    assert proc.returncode == 0, proc.stderr
    assert "ipv6 #" in proc.stdout, proc.stdout[:500]
    print("help ok")


if __name__ == "__main__":
    test_alias_publish()
    test_admin_help()
