/* Reusable Scientific Topic Search Bar component (Storybook CSF3 compatible) */
(function (root) {
  'use strict';

  var SPRITE_URL = '/projects/review-scientific-article/icons/sprite.svg';

  function iconSvg(name, cls) {
    var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', cls || 'rsa-ic');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    var use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', SPRITE_URL + '#' + name);
    svg.appendChild(use);
    return svg;
  }

  function createSearchBar(options) {
    var opts = options || {};
    var onSubmit = typeof opts.onSubmit === 'function' ? opts.onSubmit : null;
    var samples = Array.isArray(opts.samples) ? opts.samples : [
      'CRISPR off-target editing',
      'LLM clinical diagnosis reproducibility',
      'federated learning differential privacy',
      'microplastics human blood cohort',
    ];

    var section = document.createElement('section');
    section.className = 'rsa-search';
    section.setAttribute('aria-labelledby', 'rsaSearchTitle');

    var header = document.createElement('div');
    header.className = 'rsa-search__header';

    var eyebrow = document.createElement('div');
    eyebrow.className = 'rsa-search__eyebrow';
    eyebrow.appendChild(iconSvg('microscope-audit', 'rsa-ic rsa-ic--sm'));
    eyebrow.appendChild(document.createTextNode('Auditoría Científica · Metodología Sampieri 6ª Ed.'));

    var title = document.createElement('h1');
    title.id = 'rsaSearchTitle';
    title.className = 'rsa-search__title';
    title.textContent = opts.title || 'Revisión verificable de artículos científicos.';

    var subtitle = document.createElement('p');
    subtitle.className = 'rsa-search__subtitle';
    subtitle.textContent = opts.subtitle || 'Busca un tema científico para auditar métodos, afirmaciones, trazabilidad de evidencia, reproducibilidad de datos/código y contradicciones entre estudios.';

    header.appendChild(eyebrow);
    header.appendChild(title);
    header.appendChild(subtitle);
    section.appendChild(header);

    var form = document.createElement('form');
    form.className = 'rsa-search__form';
    form.setAttribute('novalidate', '');

    var bar = document.createElement('div');
    bar.className = 'rsa-search__bar';

    var inputWrap = document.createElement('div');
    inputWrap.className = 'rsa-search__input-wrap';
    inputWrap.appendChild(iconSvg('search-lens', 'rsa-ic'));

    var input = document.createElement('input');
    input.type = 'search';
    input.id = 'rsaTopicInput';
    input.name = 'topic';
    input.className = 'rsa-search__input';
    input.placeholder = 'Escribe un tema científico, tecnología médica, algoritmo o pregunta de investigación…';
    input.setAttribute('aria-label', 'Tema científico a investigar');
    input.maxLength = 240;
    if (opts.initialTopic) input.value = String(opts.initialTopic);
    inputWrap.appendChild(input);

    var submitBtn = document.createElement('button');
    submitBtn.type = 'submit';
    submitBtn.className = 'rsa-btn';
    submitBtn.appendChild(iconSvg('microscope-audit', 'rsa-ic rsa-ic--sm'));
    var submitLabel = document.createElement('span');
    submitLabel.textContent = opts.buttonLabel || 'Auditar tema';
    submitBtn.appendChild(submitLabel);

    bar.appendChild(inputWrap);
    bar.appendChild(submitBtn);
    form.appendChild(bar);

    var controls = document.createElement('div');
    controls.className = 'rsa-search__controls';

    var filters = document.createElement('div');
    filters.className = 'rsa-search__filters';

    var approachLabel = document.createElement('label');
    approachLabel.className = 'rsa-search__field';
    approachLabel.appendChild(document.createTextNode('Enfoque Sampieri:'));
    var approachSelect = document.createElement('select');
    approachSelect.className = 'rsa-search__select';
    approachSelect.setAttribute('aria-label', 'Enfoque metodológico Sampieri');
    [
      ['auto', 'Automático (detectar)'],
      ['quantitative', 'Cuantitativo (Deductivo)'],
      ['qualitative', 'Cualitativo (Inductivo)'],
      ['mixed', 'Mixto (DEXPLOS / DITRIAC)'],
    ].forEach(function (pair) {
      var o = document.createElement('option');
      o.value = pair[0];
      o.textContent = pair[1];
      if (opts.initialApproach === pair[0]) o.selected = true;
      approachSelect.appendChild(o);
    });
    approachLabel.appendChild(approachSelect);

    var limitLabel = document.createElement('label');
    limitLabel.className = 'rsa-search__field';
    limitLabel.appendChild(document.createTextNode('Artículos:'));
    var limitSelect = document.createElement('select');
    limitSelect.className = 'rsa-search__select';
    limitSelect.setAttribute('aria-label', 'Cantidad de artículos a auditar');
    [2, 3, 4, 5, 6].forEach(function (n) {
      var o = document.createElement('option');
      o.value = String(n);
      o.textContent = String(n);
      if ((opts.initialLimit || 4) === n) o.selected = true;
      limitSelect.appendChild(o);
    });
    limitLabel.appendChild(limitSelect);

    filters.appendChild(approachLabel);
    filters.appendChild(limitLabel);
    controls.appendChild(filters);

    var sampleWrap = document.createElement('div');
    sampleWrap.className = 'rsa-search__samples';
    samples.forEach(function (sampleText) {
      var chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'rsa-chip';
      chip.textContent = sampleText;
      chip.addEventListener('click', function () {
        input.value = sampleText;
        input.focus();
      });
      sampleWrap.appendChild(chip);
    });
    controls.appendChild(sampleWrap);

    form.appendChild(controls);
    section.appendChild(form);

    // Collapsible AI provider & BYOK API Key panel (Groq default + user-supplied key)
    var aiEndpoint = opts.aiKeyEndpoint || '/review-scientific-article/api/ai-key';
    var defaultModels = {
      groq: 'llama-3.3-70b-versatile',
      openrouter: 'meta-llama/llama-3.3-70b-instruct:free',
      gemini: 'gemini-2.0-flash',
      openai: 'gpt-4o-mini',
      anthropic: 'claude-sonnet-4-20250514',
    };

    var drawer = document.createElement('details');
    drawer.className = 'rsa-ai-drawer';
    if (opts.openAiDrawer) drawer.open = true;

    var summary = document.createElement('summary');
    summary.className = 'rsa-ai-drawer__summary';

    var summaryLeft = document.createElement('span');
    summaryLeft.className = 'rsa-ai-drawer__status';
    summaryLeft.appendChild(iconSvg('code-verify', 'rsa-ic rsa-ic--sm'));
    var statusBadge = document.createElement('span');
    statusBadge.id = 'rsaAiStatusText';
    statusBadge.textContent = 'Motor IA: Groq (llama-3.3-70b-versatile) · puedes añadir tu propia API key';
    summaryLeft.appendChild(statusBadge);

    var summaryRight = document.createElement('span');
    summaryRight.className = 'rsa-ai-drawer__toggle';
    summaryRight.textContent = 'Configurar API Key (Groq / propia)';

    summary.appendChild(summaryLeft);
    summary.appendChild(summaryRight);
    drawer.appendChild(summary);

    var drawerBody = document.createElement('div');
    drawerBody.className = 'rsa-ai-drawer__body';

    var guide = document.createElement('ol');
    guide.className = 'rsa-ai-drawer__steps';

    var step1 = document.createElement('li');
    step1.appendChild(document.createTextNode('Obtén una clave gratuita en '));
    var groqLink = document.createElement('a');
    groqLink.href = 'https://console.groq.com/keys';
    groqLink.target = '_blank';
    groqLink.rel = 'noopener noreferrer';
    groqLink.textContent = 'Groq Console';
    step1.appendChild(groqLink);
    step1.appendChild(document.createTextNode(' (recomendado, modelo '));
    var codeModel = document.createElement('code');
    codeModel.textContent = 'llama-3.3-70b-versatile';
    step1.appendChild(codeModel);
    step1.appendChild(document.createTextNode('), o usa '));
    var orLink = document.createElement('a');
    orLink.href = 'https://openrouter.ai/keys';
    orLink.target = '_blank';
    orLink.rel = 'noopener noreferrer';
    orLink.textContent = 'OpenRouter';
    step1.appendChild(orLink);
    step1.appendChild(document.createTextNode(' / '));
    var gemLink = document.createElement('a');
    gemLink.href = 'https://aistudio.google.com/app/apikey';
    gemLink.target = '_blank';
    gemLink.rel = 'noopener noreferrer';
    gemLink.textContent = 'Google AI Studio';
    step1.appendChild(gemLink);
    step1.appendChild(document.createTextNode('.'));

    var step2 = document.createElement('li');
    step2.textContent = 'Selecciona el proveedor, pega tu API key abajo y pulsa «Guardar clave».';

    var step3 = document.createElement('li');
    step3.textContent = 'Tu clave se cifra en servidor (cookie HttpOnly temporal de 2 h, nunca se guarda en localStorage ni en el repositorio) y puedes quitarla en cualquier momento.';

    guide.appendChild(step1);
    guide.appendChild(step2);
    guide.appendChild(step3);
    drawerBody.appendChild(guide);

    var keyForm = document.createElement('form');
    keyForm.className = 'rsa-ai-drawer__form';
    keyForm.setAttribute('autocomplete', 'off');
    keyForm.setAttribute('novalidate', '');

    var provSelect = document.createElement('select');
    provSelect.className = 'rsa-search__select';
    provSelect.id = 'rsaAiProvider';
    provSelect.setAttribute('aria-label', 'Proveedor de IA');
    [
      ['groq', 'Groq (Recomendado · gratis)'],
      ['openrouter', 'OpenRouter (:free)'],
      ['gemini', 'Google Gemini'],
      ['openai', 'OpenAI'],
      ['anthropic', 'Anthropic Claude'],
    ].forEach(function (pair) {
      var o = document.createElement('option');
      o.value = pair[0];
      o.textContent = pair[1];
      provSelect.appendChild(o);
    });

    var modelInput = document.createElement('input');
    modelInput.type = 'text';
    modelInput.id = 'rsaAiModel';
    modelInput.className = 'rsa-ai-drawer__input';
    modelInput.placeholder = 'Modelo (ej. llama-3.3-70b-versatile)';
    modelInput.value = defaultModels.groq;
    modelInput.setAttribute('aria-label', 'Modelo de IA');
    modelInput.maxLength = 96;

    var keyInput = document.createElement('input');
    keyInput.type = 'password';
    keyInput.id = 'rsaAiKeyInput';
    keyInput.className = 'rsa-ai-drawer__input rsa-ai-drawer__input--key';
    keyInput.placeholder = 'Pega tu API key aquí (ej. gsk_…)';
    keyInput.setAttribute('aria-label', 'Tu API key de IA');
    keyInput.setAttribute('autocomplete', 'new-password');
    keyInput.maxLength = 256;

    var saveKeyBtn = document.createElement('button');
    saveKeyBtn.type = 'submit';
    saveKeyBtn.id = 'rsaAiSaveBtn';
    saveKeyBtn.className = 'rsa-btn';
    saveKeyBtn.textContent = 'Guardar clave';

    var clearKeyBtn = document.createElement('button');
    clearKeyBtn.type = 'button';
    clearKeyBtn.id = 'rsaAiClearBtn';
    clearKeyBtn.className = 'rsa-btn rsa-btn--ghost';
    clearKeyBtn.textContent = 'Quitar clave';
    clearKeyBtn.hidden = true;

    keyForm.appendChild(provSelect);
    keyForm.appendChild(modelInput);
    keyForm.appendChild(keyInput);
    keyForm.appendChild(saveKeyBtn);
    keyForm.appendChild(clearKeyBtn);
    drawerBody.appendChild(keyForm);

    var keyFeedback = document.createElement('p');
    keyFeedback.className = 'rsa-ai-drawer__msg';
    keyFeedback.id = 'rsaAiKeyFeedback';
    keyFeedback.setAttribute('role', 'status');
    keyFeedback.setAttribute('aria-live', 'polite');
    drawerBody.appendChild(keyFeedback);

    drawer.appendChild(drawerBody);
    section.appendChild(drawer);

    provSelect.addEventListener('change', function () {
      modelInput.value = defaultModels[provSelect.value] || '';
      keyInput.placeholder = provSelect.value === 'groq'
        ? 'Pega tu API key de Groq (gsk_…)'
        : 'Pega tu API key aquí';
    });

    function applyAiStatus(info) {
      if (!info || !info.ok) return;
      if (info.hasUserKey) {
        statusBadge.textContent = 'Motor IA: Tu API key (' + info.provider + ' · ' + info.model + ')';
        clearKeyBtn.hidden = false;
        if (info.provider && defaultModels[info.provider]) {
          provSelect.value = info.provider;
        }
        if (info.model) modelInput.value = info.model;
      } else if (info.serverProvider) {
        statusBadge.textContent = 'Motor IA: ' + info.serverProvider + ' (' + info.serverModel + ', servidor) · puedes usar tu propia clave';
        clearKeyBtn.hidden = true;
      } else {
        statusBadge.textContent = 'Motor IA: Respaldo local Sampieri 6ª Ed. · añade tu clave Groq gratis para IA avanzada';
        clearKeyBtn.hidden = true;
      }
    }

    function loadAiStatus() {
      if (opts.disableAiFetch || typeof fetch !== 'function') return;
      fetch(aiEndpoint, { method: 'GET', credentials: 'same-origin', cache: 'no-store' })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (d) { if (d) applyAiStatus(d); })
        .catch(function () {});
    }

    keyForm.addEventListener('submit', async function (event) {
      event.preventDefault();
      var rawKey = keyInput.value.trim();
      if (rawKey.length < 16) {
        keyFeedback.textContent = 'Introduce una API key válida (mínimo 16 caracteres, sin espacios).';
        keyFeedback.className = 'rsa-ai-drawer__msg is-error';
        keyInput.focus();
        return;
      }
      saveKeyBtn.disabled = true;
      keyFeedback.textContent = 'Cifrando y guardando clave en sesión segura…';
      keyFeedback.className = 'rsa-ai-drawer__msg';
      try {
        var res = await fetch(aiEndpoint, {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'XMLHttpRequest',
          },
          body: JSON.stringify({
            provider: provSelect.value,
            model: modelInput.value.trim(),
            apiKey: rawKey,
          }),
        });
        var data = null;
        try { data = await res.json(); } catch (_) { data = null; }
        if (res.ok && data && data.ok) {
          keyInput.value = '';
          applyAiStatus(data);
          keyFeedback.textContent = 'API key guardada y cifrada para esta sesión (' + data.provider + ' · ' + data.model + ').';
          keyFeedback.className = 'rsa-ai-drawer__msg is-ok';
        } else {
          keyFeedback.textContent = (data && data.error) || 'No se pudo guardar la API key.';
          keyFeedback.className = 'rsa-ai-drawer__msg is-error';
        }
      } catch (_) {
        keyFeedback.textContent = 'Error de red al guardar la API key.';
        keyFeedback.className = 'rsa-ai-drawer__msg is-error';
      } finally {
        saveKeyBtn.disabled = false;
      }
    });

    clearKeyBtn.addEventListener('click', async function () {
      clearKeyBtn.disabled = true;
      try {
        var res = await fetch(aiEndpoint, {
          method: 'DELETE',
          credentials: 'same-origin',
          headers: { 'X-Requested-With': 'XMLHttpRequest' },
        });
        var data = null;
        try { data = await res.json(); } catch (_) { data = null; }
        if (res.ok && data && data.ok) {
          applyAiStatus(data);
          keyFeedback.textContent = 'Clave propia eliminada. Se usará la configuración del servidor.';
          keyFeedback.className = 'rsa-ai-drawer__msg';
        }
      } catch (_) {
        keyFeedback.textContent = 'No se pudo eliminar la clave.';
        keyFeedback.className = 'rsa-ai-drawer__msg is-error';
      } finally {
        clearKeyBtn.disabled = false;
      }
    });

    loadAiStatus();

    function setBusy(busy) {
      input.disabled = busy;
      approachSelect.disabled = busy;
      limitSelect.disabled = busy;
      submitBtn.disabled = busy;
      submitLabel.textContent = busy ? 'Auditando…' : (opts.buttonLabel || 'Auditar tema');
    }

    form.addEventListener('submit', function (event) {
      event.preventDefault();
      var topic = input.value.trim();
      if (onSubmit) {
        onSubmit({
          topic: topic,
          approach: approachSelect.value,
          limit: Number(limitSelect.value) || 4,
        });
      }
    });

    if (opts.busy) setBusy(true);

    return {
      element: section,
      setBusy: setBusy,
      setTopic: function (t) { input.value = String(t || ''); },
      focus: function () { input.focus(); },
    };
  }

  root.HashcodRsaIcons = { svg: iconSvg };
  root.HashcodRsaSearchBar = { create: createSearchBar };
})(typeof window !== 'undefined' ? window : globalThis);
