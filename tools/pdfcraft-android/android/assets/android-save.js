// Android WebView does not implement blob: downloads. Keep PdfCraft's native
// document actions, and deliver exports through the system document picker.
(() => {
  const original = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (!this.hasAttribute('download') || !this.href.startsWith('blob:')) {
      return original.call(this);
    }
    const response = fetch(this.href); // upstream may revoke the URL after click()
    deliver(response, this.download).catch(error => window.alert(String(error)));
  };
  async function deliver(response, name) {
    const blob = await (await response).blob();
    if (!AndroidExport.begin(name || 'document.pdf', blob.type || 'application/pdf')) {
      throw new Error('Complete the previous export and retry.');
    }
    try {
      const chunk = 48 * 1024;
      for (let offset = 0; offset < blob.size; offset += chunk) {
        const buffer = new Uint8Array(await blob.slice(offset, offset + chunk).arrayBuffer());
        const encoded = btoa(String.fromCharCode.apply(null, buffer));
        if (!AndroidExport.append(encoded)) throw new Error('Could not write this export.');
      }
      AndroidExport.finish();
    } catch (error) {
      AndroidExport.cancel();
      throw error;
    }
  }
})();
