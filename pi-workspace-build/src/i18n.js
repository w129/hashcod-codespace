// PI-Desktop's own catalogs (vendor/pi-desktop/i18n): English, plus Spanish for this platform. Same i18next setup as its renderer.
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { flattenCatalog } from '../vendor/pi-desktop/i18n/locale-info';
import { en } from '../vendor/pi-desktop/i18n/en/index';
import { es } from '../vendor/pi-desktop/i18n/es/index';

const lng = (document.documentElement.lang || navigator.language || 'es').toLowerCase().startsWith('en') ? 'en' : 'es';
i18n.use(initReactI18next).init({
  lng, fallbackLng: 'en', interpolation: { escapeValue: false },
  resources: { en: { translation: flattenCatalog(en) }, es: { translation: flattenCatalog(es) } },
  initImmediate: false,
});
document.documentElement.lang = lng;
export default i18n;
