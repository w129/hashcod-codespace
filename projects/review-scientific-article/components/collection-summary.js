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

  root.HashcodRsaCollectionSummary = {
    create: createCollectionSummary,
    createToolkit: createGithubToolkit,
  };
})(typeof window !== 'undefined' ? window : globalThis);
