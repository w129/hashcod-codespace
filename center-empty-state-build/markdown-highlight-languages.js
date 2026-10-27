export const HIGHLIGHT_LANGUAGES = [
  ['markdown', 'Markdown'], ['plain', 'Texto'], ['javascript', 'JavaScript'], ['typescript', 'TypeScript'], ['jsx', 'JSX'], ['tsx', 'TSX'],
  ['html', 'HTML'], ['css', 'CSS'], ['json', 'JSON'], ['yaml', 'YAML'], ['python', 'Python'], ['bash', 'Bash'], ['sql', 'SQL'],
  ['ruby', 'Ruby'], ['go', 'Go'], ['rust', 'Rust'], ['java', 'Java'], ['c', 'C'], ['cpp', 'C++'],
  ['d', 'D · Rainbow'], ['scheme', 'Scheme · Rainbow'], ['smalltalk', 'Smalltalk · Rainbow'],
].map(([id, label]) => ({ id, label }));
const ids = new Set(HIGHLIGHT_LANGUAGES.map(item => item.id));
const aliases = { md: 'markdown', txt: 'plain', text: 'plain', plaintext: 'plain', js: 'javascript', ts: 'typescript', py: 'python', sh: 'bash', shell: 'bash', yml: 'yaml', markup: 'html', xml: 'html', rb: 'ruby', 'c++': 'cpp' };
export function normalizeHighlightLanguage(language) {
  if (typeof language !== 'string' || language.length > 40) return 'plain';
  const value = language.trim().toLowerCase();
  return ids.has(value) ? value : Object.hasOwn(aliases, value) ? aliases[value] : 'plain';
}
