import './dashboard.css';
import './search-bar.js';
import './article-audit-card.js';

export default {
  title: 'Dashboard/ArticleAuditCard',
  parameters: { layout: 'padded' },
};

const sampleArticle = {
  articleId: 'ART-01',
  externalId: 'DOI:10.1000/sample-2025',
  source: 'OpenAlex',
  year: 2025,
  venue: 'Journal of Reproducible Methods',
  authors: ['A. Morales', 'L. Chen'],
  citedBy: 42,
  openAccess: true,
  url: 'https://example.org/paper',
  githubLinks: [{ repo: 'org/sample-repro', url: 'https://github.com/org/sample-repro' }],
  report: {
    sampieri: {
      approach: 'Cuantitativo',
      scope: 'Correlacional',
      design: 'No experimental transversal (n = 310)',
      sampling: 'No probabilístico por conveniencia',
      redFlags: ['Afirmación causal formulada sobre diseño transversal (OVERCLAIMED).'],
    },
    summary: 'Estudio observacional que evalúa modelos diagnósticos en 310 casos clínicos retrospectivos y reporta una mejora del 8.4% en sensibilidad respecto a la línea base.',
    mainClaims: [
      'El modelo propuesto mejora la sensibilidad diagnóstica en un 8.4% frente al protocolo estándar.',
      'Los resultados son generalizables a hospitales de atención primaria.',
    ],
    evidenceVerification: [
      {
        claimNumber: 1,
        claim: 'El modelo mejora la sensibilidad diagnóstica en un 8.4%.',
        verdict: 'Parcialmente respaldada',
        sampieriGrade: 'SUPPORTED',
        location: 'ART-01 · Tabla 2, p. 6; src/eval.py:112',
        rationale: 'La diferencia numérica coincide con la Tabla 2, pero falta intervalo de confianza del 95%.',
      },
      {
        claimNumber: 2,
        claim: 'Los resultados son generalizables a hospitales de atención primaria.',
        verdict: 'No respaldada',
        sampieriGrade: 'OVERCLAIMED',
        location: 'ART-01 · Discusión, p. 11',
        rationale: 'Muestra no probabilística de un solo centro (Sampieri 6ª Ed.): impide generalización estadística.',
      },
    ],
    dataAndCodeVerification: {
      verified: ['Repositorio GitHub accesible con script src/eval.py y métricas agregadas.'],
      failed: ['Sin semillas aleatorias fijadas para reproducir la partición train/test.'],
      notExecutable: ['Dataset clínico privado no disponible para re-ejecución independiente.'],
    },
    gaps: {
      documentedProblems: ['Sobredimensionamiento causal/generalización en muestra no probabilística.'],
      missingInformation: ['Intervalos de confianza, matriz de confusión completa y protocolo de anonimización.'],
    },
    authorQuestions: [
      '¿Pueden reportar tamaños del efecto e IC 95% y acotar la generalización al ámbito muestral real?',
    ],
    recommendation: {
      decision: 'Revisión mayor',
      confidence: 82,
      rationale: 'Hallazgo prometedor pero requiere corregir afirmaciones causales/generalizadoras y añadir validación externa.',
    },
  },
};

export const MajorRevisionReport = {
  render: () => {
    const wrap = document.createElement('div');
    wrap.appendChild(window.HashcodRsaArticleAuditCard.create(sampleArticle).element);
    return wrap;
  },
};
