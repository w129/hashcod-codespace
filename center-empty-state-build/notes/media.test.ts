// bun test notes/   (desde center-empty-state-build)
import { describe, expect, test } from 'bun:test';
import { attachmentType, dataUrlBytes, dataUrlToBlob, readAttachment, MAX_ATTACH_BYTES } from './media';

describe('adjuntos', () => {
  test('tipo MIME limpio o binario genérico', () => {
    expect(attachmentType('application/pdf')).toBe('application/pdf');
    expect(attachmentType('text/plain; charset=utf-8')).toBe('text/plain');
    expect(attachmentType('')).toBe('application/octet-stream');
    expect(attachmentType('x/<script>')).toBe('application/octet-stream');
  });

  test('data URL ↔ Blob y tamaño', async () => {
    const url = 'data:application/pdf;base64,QUJDRA==';
    expect(dataUrlBytes(url)).toBe(4);
    const blob = dataUrlToBlob(url, 'application/octet-stream');
    expect(blob?.type).toBe('application/octet-stream');
    expect(await blob?.text()).toBe('ABCD');
    expect(dataUrlToBlob('data:text/html,<b>')).toBeNull();
  });

  test('leer un archivo y un audio como los acepta el motor', async () => {
    const file = new File(['hola'], 'nota.txt', { type: 'text/plain;charset=utf-8' });
    expect(await readAttachment(file, 'file')).toBe('data:text/plain;base64,aG9sYQ==');
    const mp3 = new File([new Uint8Array([1, 2, 3])], 'voz.mp3', { type: 'audio/mp3' });
    expect(await readAttachment(mp3, 'audio')).toBe('data:audio/mpeg;base64,AQID');
    await expect(readAttachment(new File(['x'], 'a.exe', { type: 'application/x-msdownload' }), 'audio')).rejects.toThrow('Formato de audio');
    const big = new File([new Uint8Array(MAX_ATTACH_BYTES + 1)], 'grande.bin');
    await expect(readAttachment(big, 'file')).rejects.toThrow('3 MB');
  });
});
