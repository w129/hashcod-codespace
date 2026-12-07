/* Reusable 7-Section Scientific Article Audit Report Card (Sampieri 6th Ed. · Storybook CSF3 compatible) */
(function (root) {
  'use strict';

  function icon(name, cls) {
    if (root.HashcodRsaIcons && typeof root.HashcodRsaIcons.svg === 'function') {
      return root.HashcodRsaIcons.svg(name, cls);
    }
    return document.createTextNode('');
  }

  function safeUrl(raw) {
    var s = String(raw || '').trim();
    if (/^https?:\/\//i.test(s)) return s;
    return '';
  }

  function verdictMeta(verdict) {
    var v = String(verdict || '').toLowerCase();
    if (v.indexOf('no respaldada') !== -1) {
      return { icon: 'verdict-unsupported', cls: 'rsa-badge rsa-badge--err' };
    }
    if (v.indexOf('parcialmente') !== -1) {
      return { icon: 'verdict-partial', cls: 'rsa-badge rsa-badge--warn' };
    }
    if (v.indexOf('respaldada') !== -1) {
      return { icon: 'verdict-supported', cls: 'rsa-badge rsa-badge--ok' };
    }
    return { icon: 'verdict-unevaluable', cls: 'rsa-badge rsa-badge--muted' };
  }

  function decisionBadgeClass(decision) {
    var d = String(decision || '').toLowerCase();
    if (d.indexOf('aceptar') !== -1) return 'rsa-badge rsa-badge--ok';
    if (d.indexOf('rechazar') !== -1) return 'rsa-badge rsa-badge--err';
    return 'rsa-badge rsa-badge--warn';
  }

  function buildSubbox(title, items, emptyText) {
    var box = document.createElement('div');
    box.className = 'rsa-subbox';
    var h = document.createElement('h4');
    h.textContent = title;
    box.appendChild(h);

    var ul = document.createElement('ul');
    ul.className = 'rsa-list';
    var arr = Array.isArray(items) && items.length ? items : [emptyText || 'Ninguno registrado.'];
    arr.forEach(function (it) {
      var li = document.createElement('li');
      li.textContent = String(it);
      ul.appendChild(li);
    });
    box.appendChild(ul);
    return box;
  }

  function createArticleAuditCard(article) {
    var art = article || {};
    var rep = art.report || {};
    var sampieri = rep.sampieri || {};
    var rec = rep.recommendation || {};

    var card = document.createElement('article');
    card.className = 'rsa-report';
    card.setAttribute('aria-label', 'Informe de revisión ' + (art.articleId || ''));

    // Header
    var header = document.createElement('header');
    header.className = 'rsa-report__header';

    var badges = document.createElement('div');
    badges.className = 'rsa-report__badges';

    var idBadge = document.createElement('span');
    idBadge.className = 'rsa-badge';
    idBadge.appendChild(icon('article-doc', 'rsa-ic rsa-ic--sm'));
    idBadge.appendChild(document.createTextNode((art.articleId || 'ART') + ' · ' + (art.externalId || art.source || '')));
    badges.appendChild(idBadge);

    if (art.year) {
      var yearBadge = document.createElement('span');
      yearBadge.className = 'rsa-badge rsa-badge--muted';
      yearBadge.textContent = String(art.year) + (art.citedBy ? ' · ' + art.citedBy + ' citas' : '');
      badges.appendChild(yearBadge);
    }

    if (rec.decision) {
      var decBadge = document.createElement('span');
      decBadge.className = decisionBadgeClass(rec.decision);
      decBadge.textContent = rec.decision + (rec.confidence ? ' (' + rec.confidence + '% conf.)' : '');
      badges.appendChild(decBadge);
    }
    header.appendChild(badges);

    var h2 = document.createElement('h2');
    h2.className = 'rsa-report__title';
    h2.textContent = art.title || 'Artículo sin título';
    header.appendChild(h2);

    var byline = document.createElement('p');
    byline.className = 'rsa-report__byline';
    var authorsText = Array.isArray(art.authors) && art.authors.length ? art.authors.join(', ') : 'Autores no especificados';
    byline.appendChild(document.createTextNode(authorsText + (art.venue ? ' · ' + art.venue : '')));
    var linkUrl = safeUrl(art.url);
    if (linkUrl) {
      byline.appendChild(document.createTextNode(' · '));
      var extLink = document.createElement('a');
      extLink.href = linkUrl;
      extLink.target = '_blank';
      extLink.rel = 'noopener noreferrer';
      extLink.textContent = art.openAccess ? 'Abrir fuente (Open Access) ↗' : 'Ver registro fuente ↗';
      byline.appendChild(extLink);
    }
    header.appendChild(byline);
    card.appendChild(header);

    // Sampieri 6th Ed. Classification Strip
    var dl = document.createElement('dl');
    dl.className = 'rsa-sampieri-grid';
    [
      ['Enfoque (Sampieri 6ª Ed.)', sampieri.approach || 'No determinado'],
      ['Alcance', sampieri.scope || 'No especificado'],
      ['Diseño metodológico', sampieri.design || 'No especificado'],
      ['Muestreo', sampieri.sampling || 'No especificado'],
    ].forEach(function (pair) {
      var cell = document.createElement('div');
      cell.className = 'rsa-sampieri-cell';
      var dt = document.createElement('dt');
      dt.textContent = pair[0];
      var dd = document.createElement('dd');
      dd.textContent = pair[1];
      cell.appendChild(dt);
      cell.appendChild(dd);
      dl.appendChild(cell);
    });
    card.appendChild(dl);

    // 1. Resumen (<= 150 palabras)
    var s1 = document.createElement('section');
    s1.className = 'rsa-report__section';
    var h1 = document.createElement('h3');
    h1.appendChild(icon('article-doc', 'rsa-ic rsa-ic--sm'));
    h1.appendChild(document.createTextNode('1. Resumen (≤ 150 palabras)'));
    var p1 = document.createElement('p');
    p1.className = 'rsa-report__summary';
    p1.textContent = rep.summary || 'Sin resumen sintetizado.';
    s1.appendChild(h1);
    s1.appendChild(p1);
    card.appendChild(s1);

    // 2. Afirmaciones principales (numeradas)
    var s2 = document.createElement('section');
    s2.className = 'rsa-report__section';
    var h2s = document.createElement('h3');
    h2s.appendChild(icon('microscope-audit', 'rsa-ic rsa-ic--sm'));
    h2s.appendChild(document.createTextNode('2. Afirmaciones principales'));
    var ol2 = document.createElement('ol');
    ol2.className = 'rsa-list';
    (Array.isArray(rep.mainClaims) && rep.mainClaims.length ? rep.mainClaims : ['Sin afirmaciones extraídas.']).forEach(function (c) {
      var li = document.createElement('li');
      li.textContent = String(c);
      ol2.appendChild(li);
    });
    s2.appendChild(h2s);
    s2.appendChild(ol2);
    card.appendChild(s2);

    // 3. Verificación de la evidencia (con veredicto y ubicación exacta)
    var s3 = document.createElement('section');
    s3.className = 'rsa-report__section';
    var h3s = document.createElement('h3');
    h3s.appendChild(icon('evidence-pin', 'rsa-ic rsa-ic--sm'));
    h3s.appendChild(document.createTextNode('3. Verificación de la evidencia y trazabilidad'));
    s3.appendChild(h3s);

    var evList = document.createElement('div');
    evList.className = 'rsa-evidence-list';
    (Array.isArray(rep.evidenceVerification) ? rep.evidenceVerification : []).forEach(function (ev) {
      var item = document.createElement('div');
      item.className = 'rsa-evidence-item';

      var top = document.createElement('div');
      top.className = 'rsa-evidence-item__top';

      var meta = verdictMeta(ev.verdict);
      var vBadge = document.createElement('span');
      vBadge.className = meta.cls;
      vBadge.appendChild(icon(meta.icon, 'rsa-ic rsa-ic--sm'));
      vBadge.appendChild(document.createTextNode(
        (ev.verdict || 'No se puede evaluar') + (ev.sampieriGrade ? ' · ' + ev.sampieriGrade : '')
      ));
      top.appendChild(vBadge);

      var loc = document.createElement('span');
      loc.className = 'rsa-evidence-item__loc';
      loc.appendChild(icon('evidence-pin', 'rsa-ic rsa-ic--sm'));
      loc.appendChild(document.createTextNode(ev.location || (art.articleId || 'ART')));
      top.appendChild(loc);

      var claimP = document.createElement('p');
      claimP.className = 'rsa-evidence-item__claim';
      claimP.textContent = (ev.claimNumber ? '#' + ev.claimNumber + ' · ' : '') + (ev.claim || '');

      var ratP = document.createElement('p');
      ratP.className = 'rsa-evidence-item__rationale';
      ratP.textContent = ev.rationale || '';

      item.appendChild(top);
      item.appendChild(claimP);
      item.appendChild(ratP);
      evList.appendChild(item);
    });
    s3.appendChild(evList);
    card.appendChild(s3);

    // 4. Verificación de datos y código
    var s4 = document.createElement('section');
    s4.className = 'rsa-report__section';
    var h4s = document.createElement('h3');
    h4s.appendChild(icon('code-verify', 'rsa-ic rsa-ic--sm'));
    h4s.appendChild(document.createTextNode('4. Verificación de datos y código'));
    s4.appendChild(h4s);

    var dcv = rep.dataAndCodeVerification || {};
    var tri = document.createElement('div');
    tri.className = 'rsa-tri-grid';
    tri.appendChild(buildSubbox('Verificados', dcv.verified, 'Sin elementos verificados directamente.'));
    tri.appendChild(buildSubbox('Fallos / Alertas', dcv.failed, 'Sin fallos directos registrados en esta capa.'));
    tri.appendChild(buildSubbox('No ejecutables', dcv.notExecutable, 'Sin bloqueos de ejecución registrados.'));
    s4.appendChild(tri);

    if (Array.isArray(art.githubLinks) && art.githubLinks.length) {
      var ghWrap = document.createElement('div');
      ghWrap.className = 'rsa-report__badges';
      art.githubLinks.forEach(function (g) {
        var u = safeUrl(g.url);
        if (!u) return;
        var a = document.createElement('a');
        a.className = 'rsa-badge';
        a.href = u;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.appendChild(icon('github-repo', 'rsa-ic rsa-ic--sm'));
        a.appendChild(document.createTextNode(g.repo || u));
        ghWrap.appendChild(a);
      });
      s4.appendChild(ghWrap);
    }
    card.appendChild(s4);

    // 5. Detección de carencias (problemas documentados vs información faltante)
    var s5 = document.createElement('section');
    s5.className = 'rsa-report__section';
    var h5s = document.createElement('h3');
    h5s.appendChild(icon('gap-warning', 'rsa-ic rsa-ic--sm'));
    h5s.appendChild(document.createTextNode('5. Detección de carencias'));
    s5.appendChild(h5s);

    var gaps = rep.gaps || {};
    var split = document.createElement('div');
    split.className = 'rsa-split-grid';
    split.appendChild(buildSubbox('Problemas documentados (Banderas rojas)', gaps.documentedProblems, 'Sin problemas documentados.'));
    split.appendChild(buildSubbox('Información faltante', gaps.missingInformation, 'Sin omisiones críticas detectadas.'));
    s5.appendChild(split);
    card.appendChild(s5);

    // 6. Preguntas para los autores
    var s6 = document.createElement('section');
    s6.className = 'rsa-report__section';
    var h6s = document.createElement('h3');
    h6s.appendChild(icon('author-questions', 'rsa-ic rsa-ic--sm'));
    h6s.appendChild(document.createTextNode('6. Preguntas para los autores'));
    var ol6 = document.createElement('ol');
    ol6.className = 'rsa-list';
    (Array.isArray(rep.authorQuestions) && rep.authorQuestions.length ? rep.authorQuestions : ['Sin preguntas registradas.']).forEach(function (q) {
      var li = document.createElement('li');
      li.textContent = String(q);
      ol6.appendChild(li);
    });
    s6.appendChild(h6s);
    s6.appendChild(ol6);
    card.appendChild(s6);

    // 7. Recomendación + nivel de confianza
    var s7 = document.createElement('section');
    s7.className = 'rsa-report__section';
    var h7s = document.createElement('h3');
    h7s.appendChild(icon('verdict-supported', 'rsa-ic rsa-ic--sm'));
    h7s.appendChild(document.createTextNode('7. Recomendación editorial'));
    s7.appendChild(h7s);

    var recBox = document.createElement('div');
    recBox.className = 'rsa-recommendation';

    var decDiv = document.createElement('div');
    decDiv.className = 'rsa-recommendation__decision';
    var decStrong = document.createElement('strong');
    decStrong.textContent = rec.decision || 'Revisión mayor';
    var decRat = document.createElement('p');
    decRat.className = 'rsa-evidence-item__rationale';
    decRat.textContent = rec.rationale || '';
    decDiv.appendChild(decStrong);
    decDiv.appendChild(decRat);

    var confVal = Math.max(0, Math.min(100, Number(rec.confidence) || 60));
    var confDiv = document.createElement('div');
    confDiv.className = 'rsa-recommendation__confidence';
    var confLabel = document.createElement('span');
    confLabel.style.fontSize = '0.82rem';
    confLabel.style.fontWeight = '600';
    confLabel.textContent = 'Confianza: ' + confVal + '%';
    var confBar = document.createElement('div');
    confBar.className = 'rsa-confidence-bar';
    var confFill = document.createElement('span');
    confFill.style.width = confVal + '%';
    confBar.appendChild(confFill);
    confDiv.appendChild(confLabel);
    confDiv.appendChild(confBar);

    recBox.appendChild(decDiv);
    recBox.appendChild(confDiv);
    s7.appendChild(recBox);
    card.appendChild(s7);

    return { element: card };
  }

  root.HashcodRsaArticleAuditCard = { create: createArticleAuditCard };
})(typeof window !== 'undefined' ? window : globalThis);
