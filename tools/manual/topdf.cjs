const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch(); const p = await b.newPage();
  await p.goto('file://' + __dirname + '/manual.html', { waitUntil: 'load' });
  await p.pdf({ path: __dirname + '/Manual-Hashcod-Codespace.pdf', format: 'A4', printBackground: true, preferCSSPageSize: true, displayHeaderFooter: true,
    headerTemplate: '<div></div>',
    footerTemplate: '<div style="width:100%;font:8px system-ui;color:#8a8a85;padding:0 15mm;display:flex;justify-content:space-between"><span>Manual de Hashcod Codespace · DIKTATCART</span><span><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>' });
  await b.close();
})();
