import './dashboard.css';
import './search-bar.js';
import './collection-summary.js';

export default {
  title: 'Dashboard/CollectionSummary',
  parameters: { layout: 'padded' },
};

export const FullSynthesis = {
  render: () => {
    const wrap = document.createElement('div');
    wrap.style.display = 'grid';
    wrap.style.gap = '1.25rem';
    wrap.appendChild(window.HashcodRsaCollectionSummary.create({
      articleCount: 4,
      collectionSummary: {
        contradictoryFindings: ['ART-01 reporta ganancia de sensibilidad (+8.4%), mientras ART-03 documenta degradación (-4.1%) en validación externa.'],
        sharedDataStudies: ['Dataset compartido "MIMIC-IV" referenciado en: ART-01, ART-03.'],
        additionalEvidenceNeeded: ['Ensayo prospectivo multicéntrico con muestreo probabilístico y código reproducible con semillas fijadas.'],
      },
    }).element);
    wrap.appendChild(window.HashcodRsaCollectionSummary.createToolkit({
      githubToolkit: [
        { repo: 'Future-House/paper-qa', url: 'https://github.com/Future-House/paper-qa', role: 'RAG científico', coverage: 'Trazabilidad de pasajes y citas.' },
        { repo: 'grobidOrg/grobid', url: 'https://github.com/grobidOrg/grobid', role: 'Parser TEI-XML', coverage: 'Extracción de secciones, tablas y datasets.' },
      ],
    }).element);
    return wrap;
  },
};
