import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Bot, CirclePause, CirclePlay, PlugZap } from 'lucide-react';
import './webmcp-status.css';

const labels = { hashcod_get_view: 'Observar interfaz', hashcod_click: 'Activar control', hashcod_fill: 'Rellenar campo', hashcod_attach_file: 'Adjuntar archivo', hashcod_scroll: 'Desplazar vista', hashcod_open_tool: 'Abrir herramienta', hashcod_backend_status: 'Consultar estado', hashcod_command_inspect: 'Consultar Hashcod Command', hashcod_command_prepare: 'Preparar comando', hashcod_command_execute: 'Iniciar comando', hashcod_command_cancel: 'Cancelar comando' };
const read = () => window.HashcodWebMCP?.status() || { nativeAvailable: false, nativeRegistered: false, paused: false, error: null };

export default function WebMCPStatus() {
  const [status, setStatus] = useState(read);
  const details = useRef(null);
  useEffect(() => {
    const update = () => setStatus(read());
    const pauseKey = event => {
      if (event.isTrusted && event.ctrlKey && event.altKey && event.key.toLowerCase() === 'p' && window.HashcodWebMCP) {
        event.preventDefault();
        window.HashcodWebMCP.setPaused(!window.HashcodWebMCP.status().paused);
      }
    };
    window.addEventListener('hashcod:webmcp-status', update);
    window.addEventListener('keydown', pauseKey, true);
    update();
    return () => { window.removeEventListener('hashcod:webmcp-status', update); window.removeEventListener('keydown', pauseKey, true); };
  }, []);
  const bridge = Boolean(window.HashcodWebMCP);
  return createPortal(<details ref={details} className="hwm-status" data-webmcp-control>
    <summary aria-label="Conexión y control de IA" title="Pausar o reanudar: Ctrl+Alt+P"><Bot size={17} aria-hidden="true" /><span>Control IA</span><i data-active={bridge && !status.paused ? 'true' : 'false'} /></summary>
    <section aria-label="Estado del acceso de IA" onKeyDown={event => { if (event.key === 'Escape' && details.current) { details.current.open = false; details.current.querySelector('summary')?.focus(); } }}>
      <header><PlugZap size={18} aria-hidden="true" /><strong>Conectar un asistente</strong></header>
      <p>La IA puede observar la interfaz y actuar con los permisos de la cuenta abierta.</p>
      <dl><div><dt>Interfaz</dt><dd>{!bridge ? 'No disponible' : status.paused ? 'Pausada' : 'Disponible'}</dd></div>
        <div><dt>WebMCP nativo</dt><dd>{status.nativeRegistered ? 'Conectado al navegador' : status.nativeAvailable ? 'No registrado' : 'No disponible en este navegador'}</dd></div>
        <div><dt>Vista por capturas</dt><dd>Con el servidor MCP visual</dd></div></dl>
      <p>Para conectar un cliente MCP, usa el servidor <code>mcp/hashcod-agent</code> del repositorio. Exa añade búsqueda web cuando se configura.</p>
      <a href="/api/ai-access" target="_blank" rel="noopener noreferrer">Ver guía de conexión para IA ↗</a>
      {status.lastCall && <p className="hwm-last" role="status">Última acción: <span>{labels[status.lastCall.tool] || 'Herramienta'}</span> · {status.lastCall.success ? 'Completada' : 'No completada'}</p>}
      {status.error && <p className="hwm-error" role="status">El registro nativo no está disponible. Puedes usar el servidor MCP visual.</p>}
      <button type="button" disabled={!bridge} onClick={() => window.HashcodWebMCP.setPaused(!status.paused)}>
        {status.paused ? <CirclePlay size={16} aria-hidden="true" /> : <CirclePause size={16} aria-hidden="true" />}{status.paused ? 'Reanudar acceso de IA' : 'Pausar acceso de IA'}</button>
      <p className="hwm-last">Atajo para pausar o reanudar: Ctrl+Alt+P.</p>
    </section>
  </details>, document.body);
}

