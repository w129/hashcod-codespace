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
