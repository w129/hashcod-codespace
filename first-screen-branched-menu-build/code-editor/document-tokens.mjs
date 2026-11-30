// Exact BPE token count of the raw document, including Markdown syntax and code.
// The encoding is explicitly selected; special-token-looking strings are ordinary text.
export const TOKEN_ENCODING = 'o200k_base';
export async function countDocumentTokens(doc) {
  if (typeof doc !== 'string') throw new TypeError('Expected document text');
  if (doc.length === 0) return 0;
  const { countTokens } = await import('gpt-tokenizer/encoding/o200k_base');
  return countTokens(doc, { disallowedSpecial: new Set() });
}
