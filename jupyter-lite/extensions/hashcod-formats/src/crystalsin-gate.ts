import { Dialog, showDialog } from '@jupyterlab/apputils';
import { Widget } from '@lumino/widgets';

const endpoint = '/api/crystalsin-access';
type Access = { authorized?: boolean; challenge?: string; error?: string };

async function request(query = '', payload?: { challenge: string; signature: string }): Promise<Access> {
  const response = await fetch(endpoint + query, {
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
    const data = await request('?challenge=1');
    if (data.authorized) return true;
    const challenge = data.challenge;
    if (!challenge) throw new Error('El servidor no entregó un reto.');
    const node = document.createElement('div');
    const instructions = document.createElement('p');
    instructions.textContent = 'Descarga el reto. Ejecuta python crystalsin_firma.py firmar reto.bin y pega la firma Base64.';
    const download = document.createElement('button');
    download.type = 'button';
    download.textContent = 'Descargar reto.bin';
    download.onclick = () => {
      const url = URL.createObjectURL(new Blob([challenge], { type: 'application/octet-stream' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'reto.bin';
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    };
    const input = document.createElement('textarea');
    input.setAttribute('aria-label', 'Firma ML-DSA-87 en Base64');
    input.placeholder = 'Pega la firma Base64';
    input.maxLength = 6500;
    node.append(instructions, download, input);
    const result = await showDialog({
      title: 'Desbloquear Crystalsin',
      body: new Widget({ node }),
      buttons: [Dialog.cancelButton(), Dialog.okButton({ label: 'Verificar firma' })]
    });
    if (!result.button.accept) return false;
    if (!(await request('', { challenge, signature: input.value.trim() })).authorized) {
      throw new Error('La firma no autorizó el acceso.');
    }
    return true;
  } catch (error) {
    await showDialog({ title: 'Crystalsin bloqueado', body: error instanceof Error ? error.message : String(error),
      buttons: [Dialog.okButton()] });
    return false;
  }
}
