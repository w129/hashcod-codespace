/* Hashcod mini neural net viewer: <hashcod-neural-viewer api="/api/neural/estado"></hashcod-neural-viewer>
 * Draws the 9-node / 16-edge graph and its 8 regions (integral of the weighted node values along each boundary) with the weights the server reports.
 * Geometry = config/neural-topology.json. Text is set with textContent only. */
(function () {
  'use strict';
  var NS = 'http://www.w3.org/2000/svg';
  var NODOS = [
    { id: 0, x: 185, y: 30, label: 'N0 (Repo)' }, { id: 1, x: 45, y: 65, label: 'N1 (Periodo)' }, { id: 2, x: 330, y: 85, label: 'N2 (Duración)' },
    { id: 3, x: 235, y: 120, label: 'N3 (Editor)' }, { id: 4, x: 115, y: 180, label: 'N4 (Ejecuciones)' }, { id: 5, x: 390, y: 205, label: 'N5 (Deploy)' },
    { id: 6, x: 65, y: 325, label: 'N6 (Errores)' }, { id: 7, x: 245, y: 260, label: 'N7 (Latencia)' }, { id: 8, x: 140, y: 400, label: 'N8 (Cierre)' }];
  var ARISTAS = [[0,1],[0,2],[0,3],[1,3],[2,3],[1,4],[3,4],[1,6],[3,7],[2,5],[4,7],[5,7],[4,6],[6,7],[6,8],[7,8]];
  var REGIONES = [['I1_Superior_Izq',150,72],['I2_Superior_Der',245,78],['I3_Centro_Alto_Izq',130,125],['I4_Lateral_Izq',72,190],
    ['I5_Nucleo_Central',195,185],['I6_Lateral_Der_Railway',300,175],['I7_Centro_Bajo',140,255],['I8_Punta_Inferior',150,330]];

  function el(tag, attrs, text) {
    var e = document.createElementNS(NS, tag); Object.keys(attrs || {}).forEach(function (k) { e.setAttribute(k, attrs[k]); });
    if (text !== undefined) e.textContent = text; return e;
  }

  function render(svg, estado) {
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    var desglose = (estado && estado.evaluacion_actual && estado.evaluacion_actual.desglose_secuencia_grupos) || {};
    var pesos = (estado && estado.pesos_nodos) || [1, 1, 1, 1, 1, 1, 1, 1, 1];
    ARISTAS.forEach(function (ab) {
      var a = NODOS[ab[0]], b = NODOS[ab[1]];
      svg.appendChild(el('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, stroke: '#58a6ff', 'stroke-width': 2.5, 'stroke-opacity': 0.65 }));
    });
    REGIONES.forEach(function (r) {
      var d = desglose[r[0]], v = d && typeof d.salida_activada === 'number' ? d.salida_activada : 0;
      var g = el('g', { transform: 'translate(' + r[1] + ',' + r[2] + ')' });
      g.appendChild(el('text', { 'text-anchor': 'middle', fill: v >= 0 ? '#3fb950' : '#f85149', 'font-size': 20, 'font-weight': 'bold', 'font-family': 'serif' }, '∫'));
      g.appendChild(el('text', { y: 14, 'text-anchor': 'middle', fill: '#8b949e', 'font-size': 9 }, v.toFixed(2)));
      svg.appendChild(g);
    });
    NODOS.forEach(function (n) {
      var w = typeof pesos[n.id] === 'number' ? pesos[n.id] : 1;
      var g = el('g', { transform: 'translate(' + n.x + ',' + n.y + ')' });
      g.appendChild(el('circle', { r: Math.max(6, Math.min(12, Math.abs(w) * 7)), fill: '#1f6feb', stroke: '#ffffff', 'stroke-width': 2 }));
      g.appendChild(el('text', { y: -12, 'text-anchor': 'middle', fill: '#c9d1d9', 'font-size': 10 }, n.label));
      svg.appendChild(g);
    });
  }

  class HashcodNeuralViewer extends HTMLElement {
    connectedCallback() {
      if (this._ready) return; this._ready = true;
      var root = this.attachShadow ? this.attachShadow({ mode: 'open' }) : this;
      var wrap = document.createElement('div'); wrap.style.cssText = 'background:#0d1117;padding:16px;border-radius:12px;color:#e6edf3;max-width:440px;font:13px system-ui,sans-serif';
      var head = document.createElement('div'); head.style.cssText = 'display:flex;justify-content:space-between;margin-bottom:8px';
      var title = document.createElement('strong'); title.textContent = 'Hashcod Integral Net';
      this._steps = document.createElement('span'); this._steps.textContent = 'Pasos aprendidos: 0';
      head.appendChild(title); head.appendChild(this._steps);
      var svg = el('svg', { viewBox: '0 0 430 430', width: '100%', role: 'img', 'aria-label': 'Topología de la mini red neuronal' }); svg.style.cssText = 'background:#161b22;border-radius:8px';
      this._svg = svg; this._pred = document.createElement('div'); this._pred.style.cssText = 'margin-top:8px;font-size:12px;text-align:center;color:#58a6ff';
      this._pred.textContent = 'Predicción global del sistema: 0';
      wrap.appendChild(head); wrap.appendChild(svg); wrap.appendChild(this._pred); root.appendChild(wrap);
      render(svg, null); this._load(); var self = this;
      this._timer = setInterval(function () { if (document.visibilityState === 'visible') self._load(); }, 5000);
    }
    disconnectedCallback() { clearInterval(this._timer); this._ready = false; }
    _load() {
      var self = this, url = this.getAttribute('api') || '/api/neural/estado';
      fetch(url, { credentials: 'same-origin', headers: { Accept: 'application/json' } })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (d) {
          if (!d || !d.ok) return; render(self._svg, d);
          self._steps.textContent = 'Pasos aprendidos: ' + (d.pasos_entrenados | 0);
          var p = d.evaluacion_actual && d.evaluacion_actual.prediccion_global; self._pred.textContent = 'Predicción global del sistema: ' + (typeof p === 'number' ? p.toFixed(2) : '0');
        }).catch(function () {});
    }
  }
  if (!customElements.get('hashcod-neural-viewer')) customElements.define('hashcod-neural-viewer', HashcodNeuralViewer);
})();
