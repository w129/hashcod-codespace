/* Reusable Collection Summary & GitHub Audit Toolkit component (Storybook CSF3 compatible) */
(function (root) {
  'use strict';

  function icon(name, cls) {
    if (root.HashcodRsaIcons && typeof root.HashcodRsaIcons.svg === 'function') {
      return root.HashcodRsaIcons.svg(name, cls);
    }
    return document.createTextNode('');
  }

  function buildListBox(heading, items) {
    var box = document.createElement('div');
    box.className = 'rsa-collection__box';
    var h = document.createElement('h3');
    h.textContent = heading;
    box.appendChild(h);

    var ul = document.createElement('ul');
    ul.className = 'rsa-list';
    var list = Array.isArray(items) && items.length ? items : ['Sin hallazgos adicionales registrados en esta consulta.'];
    list.forEach(function (entry) {
      var li = document.createElement('li');
      li.textContent = String(entry);
      ul.appendChild(li);
    });
    box.appendChild(ul);
    return box;
  }

  function createCollectionSummary(options) {
    var opts = options || {};
    var summary = opts.collectionSummary || {};

    var section = document.createElement('section');
    section.className = 'rsa-collection';
    section.setAttribute('aria-label', 'Resumen de la colección');

    var head = document.createElement('div');
    head.className = 'rsa-section-head';

    var title = document.createElement('h2');
    title.className = 'rsa-section-title';
    title.appendChild(icon('collection-synthesis', 'rsa-ic'));
    title.appendChild(document.createTextNode('Resumen de la colección'));
    head.appendChild(title);

    if (opts.articleCount) {
      var badge = document.createElement('span');
      badge.className = 'rsa-badge';
      badge.textContent = opts.articleCount + ' artículos auditados · Sampieri 6ª Ed.';
      head.appendChild(badge);
    }
    section.appendChild(head);

    var grid = document.createElement('div');
    grid.className = 'rsa-collection__grid';
    grid.appendChild(buildListBox('Hallazgos contradictorios', summary.contradictoryFindings));
    grid.appendChild(buildListBox('Estudios con datos o citas compartidas', summary.sharedDataStudies));
    grid.appendChild(buildListBox('Evidencia adicional necesaria', summary.additionalEvidenceNeeded));
    section.appendChild(grid);

    return { element: section };
  }

  function createGithubToolkit(options) {
    var opts = options || {};
    var curated = Array.isArray(opts.githubToolkit) ? opts.githubToolkit : [];
    var topicRepos = Array.isArray(opts.topicRepos) ? opts.topicRepos : [];

    var box = document.createElement('aside');
    box.className = 'rsa-toolkit';
    box.setAttribute('aria-label', 'Repositorios GitHub para auditoría y reproducibilidad');

    var h = document.createElement('h3');
    h.appendChild(icon('github-repo', 'rsa-ic rsa-ic--sm'));
    h.appendChild(document.createTextNode('Repositorios GitHub de verificación'));
    box.appendChild(h);

    curated.forEach(function (tool) {
      var item = document.createElement('div');
      item.className = 'rsa-repo-item';
      var a = document.createElement('a');
      a.href = tool.url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = tool.repo;
      var desc = document.createElement('span');
      desc.textContent = (tool.role ? tool.role + ' — ' : '') + (tool.coverage || '');
      item.appendChild(a);
      item.appendChild(desc);
      box.appendChild(item);
    });

    if (topicRepos.length) {
      var h2 = document.createElement('h3');
      h2.style.marginTop = '0.5rem';
      h2.appendChild(icon('code-verify', 'rsa-ic rsa-ic--sm'));
      h2.appendChild(document.createTextNode('Código relacionado al tema'));
      box.appendChild(h2);

      topicRepos.forEach(function (repo) {
        var item = document.createElement('div');
        item.className = 'rsa-repo-item';
        var a = document.createElement('a');
        a.href = repo.url;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.textContent = repo.repo + (repo.stars ? ' ★ ' + repo.stars : '');
        var desc = document.createElement('span');
        desc.textContent = (repo.language ? '[' + repo.language + '] ' : '') + (repo.description || 'Repositorio público relacionado.');
        item.appendChild(a);
        item.appendChild(desc);
        box.appendChild(item);
      });
    }

    return { element: box };
  }

  function createAiSearchSummary(options) {
    var opts = options || {};
    var syn = opts.aiSynthesis || {};
    var status = opts.aiStatus || {};

    var section = document.createElement('section');
    section.className = 'rsa-ai-card';
    section.setAttribute('aria-label', 'Búsqueda y síntesis hecha por IA');

    var head = document.createElement('div');
    head.className = 'rsa-section-head';

    var title = document.createElement('h2');
    title.className = 'rsa-section-title';
    title.appendChild(icon('microscope-audit', 'rsa-ic'));
    title.appendChild(document.createTextNode('Búsqueda y síntesis hecha por IA'));
    head.appendChild(title);

    var badge = document.createElement('span');
    if (status.usedAi) {
      badge.className = 'rsa-badge rsa-badge--ok';
      badge.appendChild(icon('verdict-supported', 'rsa-ic rsa-ic--sm'));
      badge.appendChild(document.createTextNode('IA activa · ' + (opts.engine || status.provider || 'Groq')));
    } else {
      badge.className = 'rsa-badge rsa-badge--warn';
      badge.appendChild(icon('verdict-partial', 'rsa-ic rsa-ic--sm'));
      badge.appendChild(document.createTextNode('Modo respaldo local · Sampieri 6ª Ed.'));
    }
    head.appendChild(badge);
    section.appendChild(head);

    if (syn.headline) {
      var h3 = document.createElement('h3');
      h3.className = 'rsa-ai-card__headline';
      h3.textContent = String(syn.headline);
      section.appendChild(h3);
    }

    if (syn.overview) {
      var p = document.createElement('p');
      p.className = 'rsa-ai-card__overview';
      p.textContent = String(syn.overview);
      section.appendChild(p);
    }

    if (status.notice) {
      var notice = document.createElement('p');
      notice.className = 'rsa-ai-card__notice';
      notice.textContent = String(status.notice);
      section.appendChild(notice);
    }

    var grid = document.createElement('div');
    grid.className = 'rsa-split-grid';
    grid.appendChild(buildListBox('Hallazgos clave de la búsqueda', syn.keyTakeaways));
    grid.appendChild(buildListBox('Estrategia y fuentes analizadas', syn.searchStrategy));
    section.appendChild(grid);

    return { element: section };
  }

  function createAiDiscoveredArticles(options) {
    var opts = options || {};
    var items = Array.isArray(opts.articles) ? opts.articles : [];

    var section = document.createElement('section');
    section.className = 'rsa-collection';
    section.setAttribute('aria-label', 'Artículos científicos buscados por la IA');

    var head = document.createElement('div');
    head.className = 'rsa-section-head';

    var title = document.createElement('h2');
    title.className = 'rsa-section-title';
    title.appendChild(icon('search-lens', 'rsa-ic'));
    title.appendChild(document.createTextNode('Artículos científicos buscados por la IA'));
    head.appendChild(title);

    var badge = document.createElement('span');
    badge.className = 'rsa-badge rsa-badge--muted';
    badge.textContent = items.length + ' fuentes complementarias (fuera de OpenAlex/arXiv)';
    head.appendChild(badge);
    section.appendChild(head);

    if (!items.length) {
      var emptyP = document.createElement('p');
      emptyP.className = 'rsa-ai-card__overview';
      emptyP.textContent = 'No se propusieron artículos adicionales en esta búsqueda.';
      section.appendChild(emptyP);
      return { element: section };
    }

    var grid = document.createElement('div');
    grid.className = 'rsa-ai-articles-grid';

    items.forEach(function (art) {
      var card = document.createElement('article');
      card.className = 'rsa-ai-article';

      var top = document.createElement('div');
      top.className = 'rsa-report__badges';

      var verBadge = document.createElement('span');
      verBadge.className = art.verified ? 'rsa-badge rsa-badge--ok' : 'rsa-badge rsa-badge--muted';
      verBadge.appendChild(icon(art.verified ? 'verdict-supported' : 'evidence-pin', 'rsa-ic rsa-ic--sm'));
      verBadge.appendChild(document.createTextNode(art.verificationStatus || 'Propuesto por IA'));
      top.appendChild(verBadge);

      if (art.approachSampieri) {
        var appBadge = document.createElement('span');
        appBadge.className = 'rsa-badge';
        appBadge.textContent = String(art.approachSampieri);
        top.appendChild(appBadge);
      }

      if (art.year) {
        var yrBadge = document.createElement('span');
        yrBadge.className = 'rsa-badge rsa-badge--muted';
        yrBadge.textContent = String(art.year);
        top.appendChild(yrBadge);
      }
      card.appendChild(top);

      var h3 = document.createElement('h3');
      h3.className = 'rsa-ai-article__title';
      var href = /^https?:\/\//i.test(String(art.url || '')) ? String(art.url) : '';
      if (href) {
        var a = document.createElement('a');
        a.href = href;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.textContent = (art.title || 'Artículo sin título') + ' ↗';
        h3.appendChild(a);
      } else {
        h3.textContent = art.title || 'Artículo sin título';
      }
      card.appendChild(h3);

      var meta = document.createElement('p');
      meta.className = 'rsa-ai-article__meta';
      var authors = Array.isArray(art.authors) && art.authors.length ? art.authors.join(', ') : 'Autores por verificar';
      meta.textContent = authors + (art.venue ? ' · ' + art.venue : '') + (art.doi ? ' · DOI: ' + art.doi : '');
      card.appendChild(meta);

      if (art.whyRelevant) {
        var why = document.createElement('p');
        why.className = 'rsa-ai-article__text';
        var b1 = document.createElement('strong');
        b1.textContent = 'Por qué lo seleccionó la IA: ';
        why.appendChild(b1);
        why.appendChild(document.createTextNode(String(art.whyRelevant)));
        card.appendChild(why);
      }

      if (art.keyFinding) {
        var kf = document.createElement('p');
        kf.className = 'rsa-ai-article__text';
        var b2 = document.createElement('strong');
        b2.textContent = 'Hallazgo principal: ';
        kf.appendChild(b2);
        kf.appendChild(document.createTextNode(String(art.keyFinding)));
        card.appendChild(kf);
      }

      grid.appendChild(card);
    });

    section.appendChild(grid);
    return { element: section };
  }

  root.HashcodRsaCollectionSummary = {
    create: createCollectionSummary,
    createAiSearch: createAiSearchSummary,
    createAiDiscovered: createAiDiscoveredArticles,
    createToolkit: createGithubToolkit,
  };
})(typeof window !== 'undefined' ? window : globalThis);
