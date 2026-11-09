#!/usr/bin/env python3
"""Apply the reviewed Hashcod integration to the pinned Floci UI checkout."""
import pathlib
import re
import shutil
import sys

HERE = pathlib.Path(__file__).resolve().parent


def replace_once(text, before, after, path):
    if text.count(before) != 1:
        raise RuntimeError(f"Upstream changed: expected exactly one anchor in {path}")
    return text.replace(before, after, 1)


def patch(root):
    # Avoid eagerly buffering a whole remote object before the preview byte limit.
    for adapter in ["adapter-azure/AzureStorageAdapter.ts", "adapter-gcp/GcpStorageAdapter.ts"]:
        path = pathlib.Path(root) / "packages/api/src" / adapter
        path.write_text(replace_once(path.read_text(), "body: await res.arrayBuffer(),",
                                    "body: res.body ?? new Uint8Array(),", path))
    frontend = pathlib.Path(root) / "packages/frontend"
    src = frontend / "src"

    def edit(relative, before, after):
        path = frontend / relative
        path.write_text(replace_once(path.read_text(), before, after, relative))

    edit("vite.config.ts", "  plugins: [react()],", "  base: '/cloud-services/',\n  plugins: [react()],")
    edit("src/App.tsx", "<BrowserRouter>", "<BrowserRouter basename=\"/cloud-services\">")
    edit("src/api/api.ts", 'export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? "/api";',
         'export const API_BASE_URL = "/cloud-services/api";')
    http = src / "api/HttpClient.ts"
    text = http.read_text()
    if text.count("fetch(url, ") != 2:
        raise RuntimeError("Upstream changed: review every HttpClient transport")
    http.write_text('import {workspaceFetch} from "@/lib/hashcodWorkspace";\n' + text.replace("fetch(url, ", "workspaceFetch(url, "))
    image = src / "components/ImagePreviewModal.tsx"
    image.write_text('import {workspaceFetch} from "@/lib/hashcodWorkspace";\n' +
                     replace_once(image.read_text(), "fetch(src, {signal})", "workspaceFetch(src, {signal})", image))
    text = image.read_text()
    text = replace_once(text, "                src={src}",
                        r"                src={/\.(?:png|jpe?g)$/i.test(name) ? `${src}&hashcod_thumbnail=768` : src}", image)
    image.write_text(text)
    download = src / "api/cloudProxyClient.ts"
    text = download.read_text()
    text = replace_once(text, 'return `${API_BASE_URL}${path}?key=${encodeURIComponent(\n    key,\n  )}&account=${encodeURIComponent(getAccountId())}`;',
                        'return workspaceDownloadUrl(`${API_BASE_URL}${path}?key=${encodeURIComponent(key)}`);', download)
    text = replace_once(text, 'import { ACCOUNT_HEADER, getAccountId } from "@/lib/accountStore";',
                        'import { ACCOUNT_HEADER } from "@/lib/accountStore";', download)
    download.write_text('import {workspaceDownloadUrl} from "@/lib/hashcodWorkspace";\n' + text)
    edit("src/components/DynamicResourceView.tsx", '''  const deletionPending = deleteMut.isPending || deleteMultipleMut.isPending;
  const canEmptyBucket =
    storageTarget !== undefined &&
    canUseRuntime &&
    capabilityEnabled(emptyCapability) &&
    !emptyMut.isPending &&
    !deletionPending &&
    !objectWritesPending;''',
         "  // Bulk deletion needs an asynchronous job beyond the bounded gateway timeout.\n  const canEmptyBucket = false;")
    edit("src/components/DynamicResourceView.tsx", '''                      title={
                        !storageTarget
                          ? "Select a bucket to empty it."
                          : objectWritesPending
                            ? "Waiting for object writes to this bucket to finish."
                            : emptyCapability.reason
                      }''',
         '''                      title="El vaciado masivo requiere un trabajo asíncrono y no está disponible en esta integración."''')
    edit("src/components/DynamicResourceView.tsx", "if (storageTarget) setEmptyConfirm(storageTarget);",
         "if (canEmptyBucket && storageTarget) setEmptyConfirm(storageTarget);")
    shutil.copyfile(HERE / "workspace.ts", src / "lib/hashcodWorkspace.ts")
    shutil.copyfile(HERE / "hashcod-monochrome.css", src / "hashcod-monochrome.css")
    edit("src/main.tsx", "import './index.css'", "import './index.css'\nimport './hashcod-monochrome.css'")

    # An AWS account namespace is not an authentication boundary. One immutable
    # namespace is used inside each separately provisioned Hashcod workspace.
    (src / "lib/accountStore.ts").write_text("""export const DEFAULT_ACCOUNT_ID = '000000000000';
export const ACCOUNT_HEADER = 'x-floci-account-id';
export function isAccountId(value: string | null | undefined): value is string { return value === DEFAULT_ACCOUNT_ID; }
export function getAccountId(): string { return DEFAULT_ACCOUNT_ID; }
export function getRecents(): string[] { return [DEFAULT_ACCOUNT_ID]; }
export function setAccountId(id: string): boolean { return id === DEFAULT_ACCOUNT_ID; }
export function useAccountId(): string { return DEFAULT_ACCOUNT_ID; }
export function useAccountRecents(): string[] { return getRecents(); }
""")
    (src / "lib/useTheme.ts").write_text("""export type Theme = 'dark' | 'light' | 'system';
export const THEME_ORDER: Theme[] = ['dark'];
export function useTheme() {
  return {theme: 'dark' as Theme, resolvedTheme: 'dark' as const, setTheme: (_theme: Theme) => {}, cycle: () => {}};
}
""")
    (src / "components/ThemeToggle.tsx").write_text("export function ThemeToggle() { return null; }\n")
    settings = src / "pages/SettingsPage.tsx"
    text = settings.read_text()
    text = replace_once(text, "import {AccountSwitcher} from '@/components/AccountSwitcher'\n", "", settings)
    text = replace_once(text, "<AccountSwitcher/>", '<span className="settings-fixed">Entorno privado de tu cuenta de Hashcod</span>', settings)
    text = replace_once(text, "import {useTheme} from '@/lib/useTheme'\n", "", settings)
    text = replace_once(text, "    const {theme, setTheme} = useTheme()\n", "", settings)
    text, count = re.subn(r'<div className="settings-toggle-group" role="radiogroup" aria-label="Theme">.*?</div>',
                         '<span className="settings-fixed">Oscuro · blanco y negro</span>', text, flags=re.S)
    if count != 1:
        raise RuntimeError("Upstream changed: review appearance settings")
    text = text.replace("Choose light, dark, or your system preference", "Diseño de Hashcod Cloud Services")
    settings.write_text(text)

    layout = src / "components/Layout.tsx"
    text = layout.read_text()
    for line in ["import flociWhite from '@/assets/floci-white.svg'\n", "import flociBlack from '@/assets/floci-black.svg'\n",
                 "import flociMarkWhite from '@/assets/floci-mark-white.svg'\n", "import flociMarkBlack from '@/assets/floci-mark-black.svg'\n",
                 "import {useTheme} from '@/lib/useTheme'\n", "    const {resolvedTheme} = useTheme()\n", "    const isDark = resolvedTheme === 'dark'\n"]:
        text = replace_once(text, line, "", layout)
    before = '''                        <img className="brand-logo" src={isDark ? flociWhite : flociBlack} alt="Floci"/>
                        <img className="brand-mark" src={isDark ? flociMarkWhite : flociMarkBlack} alt="" aria-hidden="true"/>
                        <p>Any Cloud. Locally.</p>'''
    after = '''                        <div className="hashcod-cloud-brand">
                            <svg viewBox="0 0 512 512" fill="none" aria-hidden="true">
                                <path d="M128 344H80C60.118 344 44 327.882 44 308V104C44 84.118 60.118 68 80 68H432C451.882 68 468 84.118 468 104V308C468 327.882 451.882 344 432 344H384" stroke="currentColor" strokeWidth="34" strokeLinecap="round" strokeLinejoin="round"/>
                                <path d="M247.5 278.5C251.2 272.1 260.8 272.1 264.5 278.5L380.5 448.2C384.5 454.9 379.7 460 372 460H140C132.3 460 127.5 454.9 131.5 448.2L247.5 278.5Z" fill="currentColor"/>
                            </svg>
                            <span className="hashcod-cloud-wordmark"><strong>Hashcod</strong><span>Cloud Services</span></span>
                        </div>
                        <p className="hashcod-cloud-subtitle">Entorno de desarrollo aislado</p>'''
    text = replace_once(text, before, after, layout)
    text = replace_once(text, "const connectionTarget = data?.endpoint ?? activeCloud", "const connectionTarget = activeCloud.toUpperCase()", layout)
    text = replace_once(text, "Floci DevTools · Local", "Hashcod · Compatible con Floci", layout)
    # BrowserRouter removes its basename; compare it with the same relative
    # pathname when preserving an in-flight topbar search transition.
    text = text.replace("window.location.pathname", "(window.location.pathname.replace(/^\\/cloud-services(?=\\/|$)/, '') || '/')")
    layout.write_text(text)

    html = frontend / "index.html"
    text = html.read_text().replace('<html lang="en">', '<html lang="es" data-theme="dark">')
    text, count = re.subn(r'    <script>.*?</script>\n', '', text, flags=re.S)
    if count != 1:
        raise RuntimeError("Upstream changed: expected one inline theme boot script")
    text = re.sub(r'    <link rel="preconnect"[^>]+>\n', '', text)
    text = re.sub(r'    <link\s+href="https://fonts.googleapis.com/.*?/>\n', '', text, flags=re.S)
    text = replace_once(text, '<title>Floci UI</title>', '<title>Hashcod Cloud Services</title>', html)
    text = text.replace('Floci UI — Any Cloud. Locally. The local cloud console for Floci.', 'Hashcod Cloud Services: entornos de desarrollo compatibles con AWS, Azure y Google Cloud.')
    text = replace_once(text, 'href="/src/assets/floci-black.svg"', 'href="%BASE_URL%hashcod-mark.svg"', html)
    html.write_text(text)
    public = frontend / "public"
    public.mkdir(exist_ok=True)
    shutil.copyfile(HERE / "hashcod-mark.svg", public / "hashcod-mark.svg")

    # New transport surfaces need explicit review instead of escaping the gateway.
    allowed = {"api/HttpClient.ts", "components/ImagePreviewModal.tsx", "lib/hashcodWorkspace.ts"}
    for path in src.rglob("*"):
        if path.suffix not in (".ts", ".tsx") or ".test." in path.name:
            continue
        content = path.read_text()
        if re.search(r'(?<![\w.])fetch\(', content) and path.relative_to(src).as_posix() not in allowed:
            raise RuntimeError(f"Review new upstream fetch transport: {path}")
        if re.search(r'new (?:WebSocket|EventSource)|XMLHttpRequest\(', content):
            raise RuntimeError(f"Review new upstream transport: {path}")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("Usage: patch-upstream.py PATH_TO_PINNED_FLOCI_UI")
    patch(pathlib.Path(sys.argv[1]))

