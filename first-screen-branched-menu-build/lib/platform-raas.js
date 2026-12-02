/*
 * Reads the visitor's current-month RaaS summary (platform-raas-lib.php) without recording anything —
 * the actual billable clicks are recorded from ToolbookPanel.jsx (center-empty-state-build), a
 * different bundle; both talk to the same backend under the same visitor cookie.
 */
export async function fetchRaasSummary() {
  try {
    const response = await fetch('/api/platform-raas', {
      method: 'GET', credentials: 'same-origin', cache: 'no-store',
      headers: { 'X-Requested-With': 'XMLHttpRequest' },
    });
    const data = await response.json();
    // Only a well-formed summary reaches the UI: a missing list or total must not break the first screen.
    if (!response.ok || !data?.ok || !Array.isArray(data.items) || !Number.isFinite(data.totalUsd)) return null;
    return data;
  } catch {
    return null;
  }
}

/*
 * RaaS del Editor de skills (clave «m-skills», US$1.00 en raasCatalog): se cobra una vez por pestaña, en el primer cambio
 * que la persona hace de verdad en un archivo (escribir, pegar, formatear). Verlo o abrir la vista amplia no cobra; recargar la
 * misma pestaña tampoco (sessionStorage). Si la red falla, ese uso no se cobra y el siguiente cambio lo vuelve a intentar.
 */
const SKILLS_KEY = 'm-skills', SKILLS_FLAG = 'hashcodRaasCharged:m-skills';
let skillsState = '';   // '' | 'sending' | 'done'
export function recordSkillsEditorUse() {
  if (skillsState) return;
  try { if (sessionStorage.getItem(SKILLS_FLAG)) { skillsState = 'done'; return; } } catch { /* sin almacenamiento: vale la marca en memoria */ }
  skillsState = 'sending';
  fetch('/api/platform-raas', {
    method: 'POST', credentials: 'same-origin', cache: 'no-store',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
    body: JSON.stringify({ button: SKILLS_KEY }),
  }).then(response => {
    if (!response.ok) { skillsState = ''; return; }
    skillsState = 'done';
    try { sessionStorage.setItem(SKILLS_FLAG, '1'); } catch { /* sin almacenamiento */ }
    window.dispatchEvent(new CustomEvent('hashcod:raas-recorded', { detail: { button: SKILLS_KEY } }));
  }).catch(() => { skillsState = ''; });
}
