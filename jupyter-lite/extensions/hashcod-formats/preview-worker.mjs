let files = Object.create(null);
let runtime;
let queue = Promise.resolve();
async function php() {
  const [{ PHP, loadPHPRuntime }, loader] = await Promise.all([
    import('@php-wasm/universal'), import('./php-runtime.mjs')
  ]);
  const vm = new PHP(await loadPHPRuntime(loader));
  vm.mkdir('/workspace');
  for (const [path, source] of Object.entries(files)) {
    const target = '/workspace/' + path;
    const parent = target.slice(0, target.lastIndexOf('/'));
    if (!vm.isDir(parent)) vm.mkdir(parent);
    vm.writeFile(target, source);
  }
  return vm;
}

self.onmessage = ({ data }) => {
  if (data.files) { files = data.files; return; }
  queue = queue.then(async () => {
    const { id } = data;
    try {
      if (typeof data.typescript === 'string') {
        const ts = (await import('typescript')).default;
        const compiled = ts.transpileModule(data.typescript, {
          compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext }
        });
        self.postMessage({ id, text: compiled.outputText });
        return;
      }
      const url = new URL(data.url, 'https://preview.invalid/');
      const path = decodeURIComponent(url.pathname.slice(1));
      if (url.origin !== 'https://preview.invalid' || !Object.hasOwn(files, path)) {
        self.postMessage({ id, status: 404, text: 'Archivo PHP no disponible.', type: 'text/plain' });
        return;
      }
      const vm = await (runtime ??= php());
      const options = {
        scriptPath: '/workspace/' + path,
        relativeUri: url.pathname + url.search,
        method: data.method,
        headers: { 'content-type': typeof data.type === 'string' ? data.type.slice(0, 240) : 'text/plain' },
        body: data.body,
        $_SERVER: { DOCUMENT_ROOT: '/workspace' }
      };
      const result = await vm.run(options);
      if (result.errors) throw new Error(String(result.errors).slice(0, 2000));
      const type = result.headers['content-type']?.[0] || 'text/html';
      self.postMessage({ id, status: result.httpStatusCode, text: result.text.slice(0, 2_000_000), type });
    } catch (error) {
      self.postMessage({ id, error: error instanceof Error ? error.message : 'No se pudo ejecutar la vista previa.' });
    }
  });
};
