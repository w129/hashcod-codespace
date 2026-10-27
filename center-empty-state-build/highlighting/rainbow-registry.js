// Adapter for the original Rainbow.extend grammar API; no DOM hooks or nested workers.
export const patterns = Object.create(null);
export const inheritenceMap = Object.create(null);
export default {
  extend(language, languagePatterns, inherits) {
    if (!inheritenceMap[language]) inheritenceMap[language] = inherits;
    patterns[language] = languagePatterns.concat(patterns[language] || []);
  },
};
