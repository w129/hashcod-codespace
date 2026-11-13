"""Tests of the server extension: adapters report honestly (no runtime here), inputs are validated, real operations stay off,
no shell is used, credentials are redacted, projects round-trip, and the HTTP API needs Jupyter's authentication."""
import json
import os
import subprocess

import pytest

from container_network_studio import security
from container_network_studio.adapters import CniEnvAdapter, DokployAdapter, PodmanAdapter
from container_network_studio.services import Projects, runtime_status

pytest_plugins = ["pytest_jupyter.jupyter_server"]


@pytest.fixture
def jp_server_config(tmp_path):
    return {"ServerApp": {"jpserver_extensions": {"container_network_studio": True}}, "ContainerNetworkStudio": {"projects_dir": str(tmp_path / "p")}}


@pytest.fixture(autouse=True)
def audit_log(tmp_path, monkeypatch):
    monkeypatch.setenv("CNS_AUDIT_LOG", str(tmp_path / "audit.log"))
    return tmp_path / "audit.log"


def test_validation():
    assert security.valid_name("red-1") == "red-1"
    for bad in ["", "../x", "a b", "-x", "x" * 80, None, 3]:
        with pytest.raises(security.Refused):
            security.valid_name(bad)
    for bad in ["../a.cnsnet.json", "a.json", "a/b.cnsnet.json"]:
        with pytest.raises(security.Refused):
            security.valid_project(bad)


def test_run_refuses_paths_and_never_uses_a_shell(monkeypatch):
    with pytest.raises(security.Refused):
        security.run(["/bin/sh", "-c", "id"])
    seen = {}
    monkeypatch.setattr(security.shutil, "which", lambda n: "/usr/bin/" + n)
    def fake(argv, **kw):
        seen.update(argv=argv, **kw)
        return subprocess.CompletedProcess(argv, 0, "ok", "")
    monkeypatch.setattr(security.subprocess, "run", fake)
    assert security.run(["podman", "network", "ls"]) == (0, "ok", "")
    assert seen["shell"] is False and seen["argv"] == ["/usr/bin/podman", "network", "ls"] and seen["timeout"] > 0


def test_redact():
    assert "abc123" not in security.redact('{"token": "abc123", "x": 1}')
    assert "s3cr3t" not in security.redact("Authorization=s3cr3t")


def test_adapters_without_runtime(monkeypatch, tmp_path):
    monkeypatch.setattr("shutil.which", lambda n: None)
    p = PodmanAdapter().describe()
    assert p.available is False and "podman" in p.errors[0] and p.networks == []
    d = DokployAdapter("http://insecure").describe()
    assert d.available is False and "https" in d.errors[0]
    assert DokployAdapter("").describe().errors[0].startswith("Dokploy no está configurado")


def test_podman_adapter_parses_real_format(monkeypatch):
    out = json.dumps([{"name": "podman", "driver": "bridge", "subnets": [{"subnet": "10.88.0.0/16", "gateway": "10.88.0.1"}]}])
    monkeypatch.setattr("shutil.which", lambda n: "/usr/bin/" + n)
    monkeypatch.setattr("container_network_studio.adapters.run", lambda argv, **k: (0, "4.9.3", "") if argv[1] == "version" else (0, out, ""))
    p = PodmanAdapter().describe()
    assert p.available and p.version == "4.9.3" and p.networks == [{"name": "podman", "driver": "bridge", "subnets": ["10.88.0.0/16"]}]


def test_cni_env_reads_configs_only(tmp_path, monkeypatch):
    monkeypatch.setattr("platform.system", lambda: "Linux")
    conf, bins = tmp_path / "net.d", tmp_path / "bin"
    conf.mkdir(); bins.mkdir()
    (conf / "10-studio.conflist").write_text(json.dumps({"cniVersion": "1.0.0", "name": "studio", "plugins": [{"type": "bridge", "ipam": {"type": "host-local", "ranges": [[{"subnet": "10.89.0.0/24"}]]}}]}))
    b = bins / "bridge"; b.write_text("#!/bin/false\n"); b.chmod(0o755)
    i = CniEnvAdapter(str(conf), str(bins)).describe()
    assert i.available and i.networks[0]["name"] == "studio" and i.networks[0]["subnets"] == ["10.89.0.0/24"]
    assert any(c.startswith("plugins:bridge") for c in i.capabilities)


def test_real_operations_off_by_default(monkeypatch):
    monkeypatch.setattr("shutil.which", lambda n: None)
    s = runtime_status(False)
    assert s["realOperationsEnabled"] is False and not any("diagnose" in a["operations"] for a in s["adapters"])


def test_projects_round_trip(tmp_path):
    store = Projects(str(tmp_path))
    assert store.write("mi-red.cnsnet.json", {"schema": "hashcod.cns/topology", "version": 1, "name": "x"}) == "mi-red.cnsnet.json"
    assert store.list() == ["mi-red.cnsnet.json"] and store.read("mi-red.cnsnet.json")["name"] == "x"
    with pytest.raises(security.Refused):
        store.write("x.cnsnet.json", {"schema": "otra"})


async def test_http_api(jp_fetch, audit_log, monkeypatch):
    monkeypatch.setattr("shutil.which", lambda n: None)
    r = await jp_fetch("cns", "api", "runtime")
    data = json.loads(r.body)
    assert data["realOperationsEnabled"] is False and {a["name"] for a in data["adapters"]} == {"podman", "containerd", "cni", "dokploy"}
    from tornado.httpclient import HTTPClientError
    with pytest.raises(HTTPClientError) as e:
        await jp_fetch("cns", "api", "diagnose", method="POST", body="{}")
    assert e.value.code == 403
    r = await jp_fetch("cns", "api", "projects", "a.cnsnet.json", method="PUT", body=json.dumps({"schema": "hashcod.cns/topology", "version": 1, "name": "a"}))
    assert json.loads(r.body)["saved"] == "a.cnsnet.json"
    r = await jp_fetch("cns", "api", "projects")
    assert json.loads(r.body)["projects"] == ["a.cnsnet.json"]
    with pytest.raises(HTTPClientError) as e:
        await jp_fetch("cns", "api", "projects", "..%2Fx.cnsnet.json", method="PUT", body="{}")
    assert e.value.code in (400, 404)
    lines = [json.loads(x) for x in audit_log.read_text().splitlines()]
    assert {"runtime", "diagnose", "project-write"} <= {x["operation"] for x in lines}


async def test_http_requires_authentication(jp_fetch):
    from tornado.httpclient import HTTPClientError
    with pytest.raises(HTTPClientError) as e:
        await jp_fetch("cns", "api", "runtime", headers={"Authorization": "token wrong"})
    assert e.value.code == 403
