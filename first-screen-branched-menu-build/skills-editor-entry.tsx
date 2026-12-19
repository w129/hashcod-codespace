// MCSI skill-creation a pantalla completa en su propia página (/skills-editor, skills-editor-page.php): el MISMO componente de la
// pantalla principal (CodeEditor.jsx, docs/CODE_EDITOR.md), con sus archivos guardados en este navegador (mismo localStorage, así
// los archivos son los mismos en los dos sitios) y su cobro RaaS (US$1.00 una vez por pestaña, en el primer cambio real).
// Jupyter MFA lo abre en una pestaña desde la tarjeta «MCSI skill-creation» de «Other» (jupyter-lite/extensions/hashcod-formats).
import React from 'react';
import { createRoot } from 'react-dom/client';
import CodeEditor from './CodeEditor';
import HfmIcon from './code-editor/HfmIcon';
import './BranchedMenu.css';
import './skills-editor-page.css';

class Boundary extends React.Component<{ children?: React.ReactNode }, { failed: boolean }> {
  constructor(props) { super(props); this.state = { failed: false }; }
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    return this.state.failed
      ? <p className="hsk-page-error" role="alert">No se pudo abrir el MCSI skill-creation. Recarga la página.</p>
      : this.props.children;
  }
}

const node = document.getElementById('hashcodSkillsEditorMount');
if (node && node.dataset.reactMounted !== 'true') {
  node.dataset.reactMounted = 'true';
  createRoot(node).render(<>
    <header className="hsk-page-head">
      <span className="hsk-page-mark"><HfmIcon /></span>
      <h1>MCSI skill-creation</h1>
      <p>Los mismos archivos que en la pantalla principal · se guardan en este navegador</p>
    </header>
    <main className="hsk-page-main"><Boundary><CodeEditor /></Boundary></main>
  </>);
}
