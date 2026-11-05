import React, { useId, useRef, useState } from 'react';
import { sendCodeToFiles } from './code-to-files';
import './code-to-files.css';

export default function CodeToFilesButton({ code, filename, disabled = false, onAccepted }) {
  const [error, setError] = useState('');
  const sending = useRef(false);
  const errorId = useId();
  function send() {
    if (disabled || sending.current) return;
    sending.current = true;
    setError('');
    try {
      sendCodeToFiles({ code, filename });
      onAccepted?.();
    } catch (failure) {
      setError(failure.message || 'No se pudo enviar este bloque a Files.');
    } finally { sending.current = false; }
  }
  return <>
    <button type="button" className="hatch-code-to-files" aria-label={`Enviar ${filename} a Files`} title={`Enviar ${filename} a Files`} disabled={disabled} onClick={send} aria-describedby={error ? errorId : undefined}>
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path d="M12 0C5.047 0 0 2.523 0 6v12c0 2.001 1.689 3.813 4.634 4.971L6 23.508V9.359C4.009 8.722 1.865 7.228 2 6c0-1.932 4.019-4 10-4s10 2.068 10 4c.136 1.227-2.01 2.722-4 3.359v14.149l1.366-.537C22.31 21.813 24 20.001 24 18V6c0-3.477-5.047-6-12-6M4 10.703v9.757c-1.273-.735-2-1.61-2-2.46V9.518a10 10 0 0 0 2 1.185M22 18c0 .85-.727 1.726-2 2.46v-9.757a10 10 0 0 0 2-1.185zM8 10h3v2h-1v1H8zm2 6h1v2H8v-3h2zm4-1h2v3h-3.25v-2H14zm-1-5h3v3h-2v-1h-1z" fill="currentColor" />
      </svg>
    </button>
    {error && <span id={errorId} className="hatch-code-to-files-error" role="alert">{error}</span>}
  </>;
}
