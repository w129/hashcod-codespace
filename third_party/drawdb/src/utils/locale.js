// Hashcod: i18next may detect a language tag that Intl rejects (e.g. "en-US@POSIX" on some systems). luxon's setLocale() then throws a
// RangeError while rendering dates and the editor goes blank, so dates use a tag Intl accepts.
export function dateLocale(language) {
  try {
    new Intl.DateTimeFormat(language);
    return language;
  } catch {
    return "en-US";
  }
}
