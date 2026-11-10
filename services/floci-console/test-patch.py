#!/usr/bin/env python3
"""Integration checks against an unmodified checkout of the pinned Floci UI."""
import importlib.util
import pathlib
import shutil
import sys
import tempfile

here = pathlib.Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("hashcod_floci_patch", here / "patch-upstream.py")
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
if len(sys.argv) != 2:
    raise SystemExit("Usage: test-patch.py PATH_TO_UNMODIFIED_PINNED_FLOCI_UI")

with tempfile.TemporaryDirectory() as temporary:
    root = pathlib.Path(temporary) / "upstream"
    shutil.copytree(sys.argv[1], root, ignore=shutil.ignore_patterns("node_modules", "dist", ".git"))
    module.patch(root)
    frontend = root / "packages/frontend"
    source = frontend / "src"
    for adapter in ["adapter-azure/AzureStorageAdapter.ts", "adapter-gcp/GcpStorageAdapter.ts"]:
        assert 'body: res.body ?? new Uint8Array(),' in (root / 'packages/api/src' / adapter).read_text()
    html = (frontend / "index.html").read_text()
    assert '<title>Hashcod Cloud Services</title>' in html
    assert 'data-theme="dark"' in html
    assert '<script>' not in html and 'fonts.googleapis.com' not in html
    assert 'base: \'/cloud-services/\'' in (frontend / "vite.config.ts").read_text()
    assert 'basename="/cloud-services"' in (source / "App.tsx").read_text()
    assert '"/cloud-services/api"' in (source / "api/api.ts").read_text()
    http = (source / "api/HttpClient.ts").read_text()
    assert http.count("workspaceFetch(url,") == 2
    download = (source / "api/cloudProxyClient.ts").read_text()
    assert 'workspaceDownloadUrl(`${API_BASE_URL}${path}?key=' in download
    assert '&account=' not in download
    assert 'workspaceFetch(src, {signal})' in (source / "components/ImagePreviewModal.tsx").read_text()
    image = (source / "components/ImagePreviewModal.tsx").read_text()
    assert '${src}&hashcod_thumbnail=768' in image
    assert 'href={src}' in image  # Download still retrieves the original.
    assert '<AccountSwitcher/>' not in (source / "pages/SettingsPage.tsx").read_text()
    assert 'localStorage' not in (source / "lib/accountStore.ts").read_text()
    assert 'Hashcod' in (source / "components/Layout.tsx").read_text()
    assert 'M128 344H80' in (source / "components/Layout.tsx").read_text()
    assert 'const connectionTarget = activeCloud.toUpperCase()' in (source / "components/Layout.tsx").read_text()
    resource_view = (source / "components/DynamicResourceView.tsx").read_text()
    assert 'const canEmptyBucket = false;' in resource_view
    assert 'if (canEmptyBucket && storageTarget) setEmptyConfirm(storageTarget);' in resource_view
    try:
        module.patch(root)
    except RuntimeError:
        pass
    else:
        raise AssertionError("Patching changed/already-patched upstream must fail closed")
print("PASS: pinned-source base path, API and download binding, CSP, branding, fixed account, drift guard")

