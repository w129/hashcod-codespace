export function contact(body: any) {
  const email = typeof body.email === 'string' ? body.email.trim() : '';
  const phone = typeof body.phone === 'string' ? body.phone.trim() : '';
  if (email.length > 254 || !/^[^\s@\x00-\x1f\x7f]+@[^\s@\x00-\x1f\x7f]+\.[^\s@\x00-\x1f\x7f]+$/.test(email)) throw Object.assign(new Error('Introduce un correo válido.'), { status: 400 });
  const digits = phone.replace(/\D/g, '');
  if (phone.length > 32 || !/^\+?[\d ()-]+$/.test(phone) || digits.length < 7 || digits.length > 15) throw Object.assign(new Error('Introduce un teléfono válido con código de país.'), { status: 400 });
  return { email, phone };
}
export function adminKey(value: unknown) {
  if (typeof value !== 'string' || !value.trim() || value.length > 8192 || value.includes('\0')) throw Object.assign(new Error('Clave incorrecta.'), { status: 403 });
  return value.trim();
}

export function statusUpdate(body: any) {
  const states = ['pending', 'in_progress', 'delayed', 'awaiting_payment', 'completed'];
  if (typeof body.id !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(body.id))
    throw Object.assign(new Error('Solicitud incorrecta.'), { status: 400 });
  if (!states.includes(body.status) || ![...states, 'under_review', 'certified', 'rejected'].includes(body.expectedStatus))
    throw Object.assign(new Error('Estado de solicitud incorrecto.'), { status: 400 });
  return { id: body.id, status: body.status, expectedStatus: body.expectedStatus };
}

/**
 * Optional AI provenance declared with a tokenization request (same shape as the constancia's): how AI was used,
 * the model or tool, the human contribution and the SHA-512 of the prompt (hashed in the browser; the prompt
 * never travels). Returns null when nothing is declared or no AI was used.
 */
export function aiProvenance(body: any) {
  const raw = body?.aiProvenance;
  if (raw == null) return null;
  const bad = () => { throw Object.assign(new Error('Revisa la procedencia de IA.'), { status: 400 }); };
  if (typeof raw !== 'object' || Array.isArray(raw)) bad();
  const aiUse = raw.aiUse;
  if (!['none', 'assisted', 'generated'].includes(aiUse)) bad();
  if (aiUse === 'none') return null;
  const text = (value: unknown, max: number) => {
    if (value == null || value === '') return '';
    if (typeof value !== 'string') bad();
    const clean = (value as string).replace(/[\x00-\x1f\x7f]/g, ' ').trim();
    if (clean.length > max) bad();
    return clean;
  };
  const out: Record<string, unknown> = { aiUse };
  const generator = text(raw.generator, 120), human = text(raw.humanContribution, 500);
  const prompt = text(raw.promptSha512, 128).toLowerCase();
  if (prompt && !/^[a-f0-9]{128}$/.test(prompt)) bad();
  if (generator) out.generator = generator;
  if (human) out.humanContribution = human;
  if (prompt) out.promptDigest = { alg: 'SHA-512', value: prompt };
  return out;
}

/** Request id + constancia number for the admin-only link action. */
export function constanciaLink(body: any) {
  if (typeof body.id !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(body.id))
    throw Object.assign(new Error('Solicitud incorrecta.'), { status: 400 });
  if (typeof body.constancia !== 'string' || !/^HC-\d{4}-\d{6}$/.test(body.constancia))
    throw Object.assign(new Error('Número de constancia incorrecto.'), { status: 400 });
  return { id: body.id, constancia: body.constancia };
}
