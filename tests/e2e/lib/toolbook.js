'use strict';
// La Toolbook es una tooldock (docs/TOOLDOCK.md): las herramientas de la plataforma están en su botón «Herramientas».
// openToolbookTools(page) abre ese menú (si no está abierto) para que `.htb-slot--tool[data-slot="…"]` esté en pantalla.
async function openToolbookTools(page, { timeout = 30000 } = {}) {
  const panel = page.locator('[data-testid="tooldock-tools-panel"]');
  if (await panel.isVisible().catch(() => false)) return panel;
  const button = page.locator('[data-testid="tooldock-tools"]').first();
  await button.waitFor({ timeout });
  await button.click();
  await panel.waitFor({ timeout });
  return panel;
}
module.exports = { openToolbookTools };
