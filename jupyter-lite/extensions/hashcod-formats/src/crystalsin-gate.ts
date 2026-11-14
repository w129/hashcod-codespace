import { Dialog, showDialog } from '@jupyterlab/apputils';
import { Widget } from '@lumino/widgets';

const endpoint = '/api/crystalsin-access';
type Access = { authorized?: boolean; error?: string };

async function request(payload?: { key: string }): Promise<Access> {
  const response = await fetch(endpoint, {
    credentials: 'same-origin', cache: 'no-store',
    ...(payload ? {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
      body: JSON.stringify(payload)
    } : {})
  });
  const data = await response.json().catch(() => null) as Access | null;
  if (!response.ok || !data) throw new Error(data?.error || 'Crystalsin: HTTP ' + response.status);
  return data;
}

export async function requireCrystalsinAccess(): Promise<void> {
  if (!(await request()).authorized) throw new Error('La sesión de Crystalsin caducó. Vuelve a abrir la herramienta.');
}

export async function unlockCrystalsin(): Promise<boolean> {
  try {
    const data = await request();
    if (data.authorized) return true;
    const node = document.createElement('div');
    const instructions = document.createElement('p');
    instructions.textContent = 'Pega el contenido completo de tu archivo de clave.';
    const input = document.createElement('textarea');
    input.setAttribute('aria-label', 'Clave de Crystalsin');
    input.spellcheck = false;
    input.autocomplete = 'off';
    input.style.setProperty('-webkit-text-security', 'disc');
    input.placeholder = 'Pega tu clave';
    input.maxLength = 24000;
    node.append(instructions, input);
    const result = await showDialog({
      title: 'Desbloquear Crystalsin',
      body: new Widget({ node }),
      buttons: [Dialog.cancelButton(), Dialog.okButton({ label: 'Entrar' })]
    });
    if (!result.button.accept) return false;
    const key = input.value;
    input.value = '';
    if (!key.trim()) return false;
    if (!(await request({ key })).authorized) throw new Error('La clave no autorizó el acceso.');
    return true;
  } catch (error) {
    await showDialog({ title: 'Crystalsin bloqueado', body: error instanceof Error ? error.message : String(error),
      buttons: [Dialog.okButton()] });
    return false;
  }
}
