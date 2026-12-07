/* Scientific Audit Dashboard controller — mounts modular Storybook components against /review-scientific-article/api/research */
(function (root) {
  'use strict';

  var ENDPOINT = '/review-scientific-article/api/research';

  function exportMarkdown(payload) {
    var lines = [];
    lines.push('# Informe de Auditoría Científica — ' + (payload.topic || ''));
    lines.push('');
    lines.push('- **Metodología:** ' + (payload.methodology || 'Sampieri 6ª Ed.'));
    lines.push('- **Motor:** ' + (payload.engine || ''));
    lines.push('- **Fuentes consultadas:** ' + (payload.sourcesQueried || []).join(', '));
    lines.push('');

    if (payload.aiSynthesis) {
      lines.push('## Búsqueda y síntesis hecha por IA');
      if (payload.aiSynthesis.headline) lines.push('**' + payload.aiSynthesis.headline + '**');
      if (payload.aiSynthesis.overview) lines.push(payload.aiSynthesis.overview);
      (payload.aiSynthesis.keyTakeaways || []).forEach(function (x) { lines.push('- ' + x); });
      lines.push('');
    }

    if (Array.isArray(payload.aiDiscoveredArticles) && payload.aiDiscoveredArticles.length) {
      lines.push('## Artículos científicos buscados por la IA');
      payload.aiDiscoveredArticles.forEach(function (a) {
        lines.push('- **' + a.title + '** (' + (a.year || 's/f') + ', ' + (a.venue || '') + ') [' + (a.verificationStatus || 'IA') + '] — ' + (a.whyRelevant || ''));
      });
      lines.push('');
    }

    var cs = payload.collectionSummary || {};
    lines.push('## Resumen de la colección');
    lines.push('### Hallazgos contradictorios');
    (cs.contradictoryFindings || []).forEach(function (x) { lines.push('- ' + x); });
    lines.push('### Estudios que comparten datos o referencias');
    (cs.sharedDataStudies || []).forEach(function (x) { lines.push('- ' + x); });
    lines.push('### Evidencia adicional necesaria');
    (cs.additionalEvidenceNeeded || []).forEach(function (x) { lines.push('- ' + x); });
    lines.push('');

    (payload.articles || []).forEach(function (art) {
      var rep = art.report || {};
      lines.push('---');
      lines.push('## ' + art.articleId + ' · ' + art.title);
      lines.push('- **ID externo:** ' + (art.externalId || '') + ' | **Año:** ' + (art.year || 's/f') + ' | **Fuente:** ' + (art.source || ''));
      if (rep.sampieri) {
        lines.push('- **Sampieri 6ª Ed.:** ' + rep.sampieri.approach + ' · ' + rep.sampieri.scope + ' · ' + rep.sampieri.design);
      }
      lines.push('');
      lines.push('### 1. Resumen');
      lines.push(rep.summary || '');
      lines.push('');
      lines.push('### 2. Afirmaciones principales');
      (rep.mainClaims || []).forEach(function (c, i) { lines.push((i + 1) + '. ' + c); });
      lines.push('');
      lines.push('### 3. Verificación de la evidencia');
      (rep.evidenceVerification || []).forEach(function (ev) {
        lines.push('- **[' + ev.verdict + ' · ' + (ev.sampieriGrade || '') + ']** (' + ev.location + '): ' + ev.claim + ' — ' + ev.rationale);
      });
      lines.push('');
      lines.push('### 4. Verificación de datos y código');
      var dcv = rep.dataAndCodeVerification || {};
      lines.push('- **Verificados:** ' + (dcv.verified || []).join(' | '));
      lines.push('- **Fallos:** ' + (dcv.failed || []).join(' | '));
      lines.push('- **No ejecutables:** ' + (dcv.notExecutable || []).join(' | '));
      lines.push('');
      lines.push('### 5. Detección de carencias');
      var g = rep.gaps || {};
      lines.push('- **Problemas documentados:** ' + (g.documentedProblems || []).join(' | '));
      lines.push('- **Información faltante:** ' + (g.missingInformation || []).join(' | '));
      lines.push('');
      lines.push('### 6. Preguntas para los autores');
      (rep.authorQuestions || []).forEach(function (q, i) { lines.push((i + 1) + '. ' + q); });
      lines.push('');
      lines.push('### 7. Recomendación');
      if (rep.recommendation) {
        lines.push('**' + rep.recommendation.decision + '** (Confianza: ' + rep.recommendation.confidence + '%) — ' + rep.recommendation.rationale);
      }
      lines.push('');
    });

    var blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'scientific-audit-' + String(payload.topic || 'report').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40) + '.md';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  function initDashboard() {
    var searchMount = document.getElementById('rsaSearchMount');
    var statusBanner = document.getElementById('rsaStatusBanner');
    var emptyState = document.getElementById('rsaEmptyState');
    var resultsWrap = document.getElementById('rsaResults');
    var metaStrip = document.getElementById('rsaMetaStrip');
    var aiSearchMount = document.getElementById('rsaAiSearchMount');
    var aiArticlesMount = document.getElementById('rsaAiArticlesMount');
    var collectionMount = document.getElementById('rsaCollectionMount');
    var articleListMount = document.getElementById('rsaArticleList');
    var toolkitMount = document.getElementById('rsaToolkitMount');
    var reportMount = document.getElementById('rsaReportMount');
    var exportBtn = document.getElementById('rsaExportBtn');

    if (!searchMount || !root.HashcodRsaSearchBar) return;

    var latestPayload = null;
    var activeIndex = 0;

    function showBanner(text, isError) {
      if (!statusBanner) return;
      statusBanner.textContent = text;
      statusBanner.className = 'rsa-status-banner' + (isError ? ' rsa-status-banner--error' : '');
      statusBanner.setAttribute('role', isError ? 'alert' : 'status');
      statusBanner.hidden = !text;
    }

    function renderSelectedArticle() {
      if (!latestPayload || !Array.isArray(latestPayload.articles) || !latestPayload.articles.length) return;
      var art = latestPayload.articles[activeIndex] || latestPayload.articles[0];

      var tabs = articleListMount.querySelectorAll('.rsa-article-tab');
      tabs.forEach(function (t, idx) {
        t.classList.toggle('is-active', idx === activeIndex);
        t.setAttribute('aria-selected', idx === activeIndex ? 'true' : 'false');
      });

      reportMount.innerHTML = '';
      var card = root.HashcodRsaArticleAuditCard.create(art);
      reportMount.appendChild(card.element);
    }

    function renderResults(payload) {
      latestPayload = payload;
      activeIndex = 0;
      if (exportBtn) exportBtn.disabled = !(payload.articles && payload.articles.length);

      if (!payload.articles || !payload.articles.length) {
        resultsWrap.hidden = true;
        emptyState.hidden = false;
        showBanner('No se encontraron artículos con resumen para "' + payload.topic + '". Intenta con términos en inglés o más generales.', false);
        return;
      }

      emptyState.hidden = true;
      resultsWrap.hidden = false;
      showBanner('', false);

      metaStrip.innerHTML = '';
      var leftMeta = document.createElement('span');
      leftMeta.textContent = 'Tema: "' + payload.topic + '" · ' + payload.articles.length + ' artículos · Fuentes: ' + (payload.sourcesQueried || []).join(', ');
      var rightMeta = document.createElement('span');
      rightMeta.className = 'rsa-badge rsa-badge--muted';
      rightMeta.textContent = 'Motor: ' + (payload.engine || 'Sampieri 6ª Ed.');
      metaStrip.appendChild(leftMeta);
      metaStrip.appendChild(rightMeta);

      if (aiSearchMount && typeof root.HashcodRsaCollectionSummary.createAiSearch === 'function') {
        aiSearchMount.innerHTML = '';
        aiSearchMount.appendChild(root.HashcodRsaCollectionSummary.createAiSearch({
          aiSynthesis: payload.aiSynthesis,
          aiStatus: payload.aiStatus,
          engine: payload.engine,
        }).element);
      }

      if (aiArticlesMount && typeof root.HashcodRsaCollectionSummary.createAiDiscovered === 'function') {
        aiArticlesMount.innerHTML = '';
        aiArticlesMount.appendChild(root.HashcodRsaCollectionSummary.createAiDiscovered({
          articles: payload.aiDiscoveredArticles || [],
        }).element);
      }

      collectionMount.innerHTML = '';
      collectionMount.appendChild(root.HashcodRsaCollectionSummary.create({
        collectionSummary: payload.collectionSummary,
        articleCount: payload.articles.length,
      }).element);

      toolkitMount.innerHTML = '';
      toolkitMount.appendChild(root.HashcodRsaCollectionSummary.createToolkit({
        githubToolkit: payload.githubToolkit,
        topicRepos: payload.topicRepos,
      }).element);

      articleListMount.innerHTML = '';
      payload.articles.forEach(function (art, idx) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'rsa-article-tab' + (idx === 0 ? ' is-active' : '');
        btn.setAttribute('role', 'tab');
        btn.setAttribute('aria-selected', idx === 0 ? 'true' : 'false');

        var idRow = document.createElement('div');
        idRow.className = 'rsa-article-tab__id';
        var idSpan = document.createElement('span');
        idSpan.textContent = art.articleId + ' · ' + art.source;
        var yrSpan = document.createElement('span');
        yrSpan.textContent = art.year ? String(art.year) : 's/f';
        idRow.appendChild(idSpan);
        idRow.appendChild(yrSpan);

        var titleSpan = document.createElement('span');
        titleSpan.className = 'rsa-article-tab__title';
        titleSpan.textContent = art.title;

        var metaRow = document.createElement('div');
        metaRow.className = 'rsa-article-tab__meta';
        var rec = (art.report && art.report.recommendation) || {};
        var samp = (art.report && art.report.sampieri) || {};
        metaRow.textContent = [samp.approach, rec.decision, rec.confidence ? rec.confidence + '% conf.' : ''].filter(Boolean).join(' · ');

        btn.appendChild(idRow);
        btn.appendChild(titleSpan);
        btn.appendChild(metaRow);
        btn.addEventListener('click', function () {
          activeIndex = idx;
          renderSelectedArticle();
        });
        articleListMount.appendChild(btn);
      });

      renderSelectedArticle();
    }

    var searchBar = root.HashcodRsaSearchBar.create({
      onSubmit: async function (query) {
        if (!query.topic || query.topic.length < 3) {
          showBanner('Escribe un tema científico de al menos 3 caracteres para iniciar la auditoría.', true);
          searchBar.focus();
          return;
        }
        searchBar.setBusy(true);
        showBanner('Consultando OpenAlex, arXiv y GitHub y ejecutando auditoría metodológica Sampieri 6ª Ed.…', false);
        try {
          var res = await fetch(ENDPOINT, {
            method: 'POST',
            credentials: 'same-origin',
            headers: {
              'Content-Type': 'application/json',
              'X-Requested-With': 'XMLHttpRequest',
            },
            body: JSON.stringify(query),
          });
          var data = null;
          try { data = await res.json(); } catch (_) { data = null; }
          if (res.status === 401) {
            window.location.assign('/review-scientific-article/access');
            return;
          }
          if (!res.ok || !data || !data.ok) {
            showBanner((data && data.error) || 'No se pudo completar la auditoría en este momento.', true);
            return;
          }
          renderResults(data);
        } catch (_) {
          showBanner('Error de red al consultar el servidor de auditoría científica.', true);
        } finally {
          searchBar.setBusy(false);
        }
      },
    });

    searchMount.appendChild(searchBar.element);

    if (exportBtn) {
      exportBtn.addEventListener('click', function () {
        if (latestPayload) exportMarkdown(latestPayload);
      });
    }

    var logoutBtn = document.getElementById('rsaLogoutBtn');
    if (logoutBtn) {
      logoutBtn.addEventListener('click', async function () {
        logoutBtn.disabled = true;
        try {
          await fetch('/review-scientific-article/api/topt', {
            method: 'DELETE',
            credentials: 'same-origin',
            headers: { 'X-Requested-With': 'XMLHttpRequest' },
          });
        } catch (_) {
          // Redirect regardless so the user leaves the dashboard view cleanly
        }
        window.location.assign('/review-scientific-article');
      });
    }
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', initDashboard, { once: true });
    } else {
      initDashboard();
    }
  }
})(typeof window !== 'undefined' ? window : globalThis);
