// Dígito verificador de la cédula de la JCE: Luhn sobre los 10 primeros dígitos (pesos 1, 2, 1, 2…). El servidor lo
// vuelve a comprobar y además consulta la DGII (cedula-verify-lib.php); aquí sirve para avisar al instante.
export function cedulaChecksumOk(value) {
  const d = String(value).replace(/\D/g, '');
  if (d.length !== 11 || /^0+$/.test(d)) return false;
  let sum = 0;
  for (let i = 0; i < 10; i++) { const n = Number(d[i]) * (i % 2 ? 2 : 1); sum += n > 9 ? n - 9 : n; }
  return (10 - sum % 10) % 10 === Number(d[10]);
}

// Línea del pedido con el resultado de la verificación del servidor (dígito verificador + registro de la DGII).
function verificationLine(v) {
  if (!v?.valid) return [];
  if (v.dgii?.status === 'found') return [`Verificación: cédula inscrita en la DGII${v.dgii.state ? ` (${v.dgii.state})` : ''}`];
  if (v.dgii?.status === 'not_found') return ['Verificación: cédula válida, no inscrita como contribuyente en la DGII'];
  return ['Verificación: dígito verificador correcto'];
}

export function formatCedula(value) {
  const d = String(value).replace(/\D/g, '').slice(0, 11);
  return d.length > 10 ? `${d.slice(0, 3)}-${d.slice(3, 10)}-${d.slice(10)}`
    : d.length > 3 ? `${d.slice(0, 3)}-${d.slice(3)}` : d;
}

// Hashcod Pro bundles platform access and the first tokenization; the PSOT certificate, Jupyter MFA and Hashcod Craft are sold apart.
// Sold apart from Hashcod Pro (not in its price): shown under the total with their own price, and listed in the WhatsApp order only
// as information, so the advisor can quote them. The total of the plan never includes them.
export const SEPARATE_EXTRAS = [
  { key: 'psot', label: 'Certificado PSOT', detail: 'Comprobante de registro con Prueba Sellada de Objeto y Tiempo', price: 'US$50–US$250', priceNote: 'primer pago · luego US$2/mes para mantenerlo' },
  { key: 'jupyter', label: 'Jupyter MFA', detail: 'JupyterLab en el navegador con Go Dev Studio y Vim Motion Studio', price: 'US$378 al año' },
  { key: 'craft', label: 'Hashcod Craft', detail: 'Procesador de textos estilo Word, en tu navegador (Toolbook)', price: 'US$256 al año' },
];
// Yearly is twelve months with the existing 20% annual discount. No separate fees apply.
export const PLAN_PRICES = Object.freeze({ monthly: 20, yearly: 192 });

// RaaS: pago por uso en lugar de un precio fijo. Cada herramienta tiene su precio por apertura (de US$0.15 a US$1.49, según lo
// que cuesta servirla: platform-raas-lib.php, raasCatalog), contado en el servidor solo cuando el clic abre la herramienta de
// verdad. Aquí solo se muestra lo que dice el servidor (item.price); RAAS_RATE queda para resúmenes antiguos sin precio por línea.
export const RAAS_RATE = 0.67;
export const RAAS_RANGE = Object.freeze({ min: 0.15, max: 1.49 });
const linePrice = (item, raas) => Number.isFinite(item.price) ? item.price : raas.rate;

// Black Friday: −50 % en Hashcod Pro (mensual, anual y RaaS) desde ya hasta el final del Cyber Monday, lunes 30 de noviembre
// de 2026 a las 23:59 en República Dominicana (UTC−4). Después desaparece sola. Los descuentos de socios se aplican sobre el
// precio ya rebajado (no se suman a este).
export const PROMO = Object.freeze({ id: 'black-friday-2026', label: 'Black Friday', rate: 0.5, startsAt: Date.parse('2026-11-25T04:00:00Z'), endsAt: Date.parse('2026-12-01T04:00:00Z'), until: 'lunes 30 de noviembre' });
export function activePromo(now = Date.now()) { return now < PROMO.endsAt ? PROMO : null; }

export function formatUsd(value, decimals = 0) {
  return 'US$' + Number(value).toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

// A visitor who already subscribed to one of these through Hashcod's referral link may ask for the discount here; it is only a REQUEST, written into
// the WhatsApp message for the advisor to verify in that programme's own dashboard (none of them offers an API to confirm a signup automatically)
// before issuing the code. Discounts from more than one partner add up with no cap: each partner's commission comes from the referred person's own
// spending on that partner's platform, independent of what Hashcod charges here, so stacking never costs Hashcod more than the partners already pay it.
// A partner is either flat (`discount`, one checkbox) or tiered (`plans`, a dropdown): the discount then depends on which plan the visitor is on,
// because the commission Hashcod earns from that partner scales with it too. ElevenLabs tiers below are sized against third-party-reported prices
// (not confirmed on elevenlabs.io) and its 22%/12-month commission: Free $0 (no paid plan, no commission), Starter $6, Creator $22, Pro $99,
// Scale $299, Business $990, Enterprise custom (treated like Business). Review these once real commission data comes in.
export const AFFILIATE_PARTNERS = Object.freeze([
  { key: 'railway', label: 'Railway', discount: 0.15, url: 'https://railway.com?referralCode=SvfQ6F', verifyWhere: 'el panel de referidos de Railway (Earnings)' },
  // monday.com's own page advertises "up to 100%" of the first year, but that is its top volume tier, not a new affiliate's starting rate; 15%
  // matches Railway's baseline until the real tier is known.
  { key: 'monday', label: 'monday.com', discount: 0.15, url: 'https://try.monday.com/fjk6p10uhecr', verifyWhere: 'el panel de afiliados de monday.com' },
  { key: 'elevenlabs', label: 'ElevenLabs', url: 'https://try.elevenlabs.io/cfilfob3rwnw', verifyWhere: 'el panel de afiliados de ElevenLabs (PartnerStack)',
    plans: Object.freeze([
      { key: 'free', label: 'Free', discount: 0 },
      { key: 'starter', label: 'Starter · US$6/mes', discount: 0.05 },
      { key: 'creator', label: 'Creator · US$22/mes', discount: 0.10 },
      { key: 'pro', label: 'Pro · US$99/mes', discount: 0.20 },
      { key: 'scale', label: 'Scale · US$299/mes', discount: 0.30 },
      { key: 'business', label: 'Business · US$990/mes', discount: 0.40 },
      { key: 'enterprise', label: 'Enterprise', discount: 0.40 },
    ]) },
  // Flat at 10%: the owner's Higgsfield affiliate panel confirms Bronze tier (the starting tier). It rises with cumulative referral revenue
  // (Silver 12% at $2,500+, Gold 15% at $5,000+, Platinum 20% at $25,000+, Diamond 25% at $100,000+); update this once a higher tier is reached.
  { key: 'higgsfield', label: 'Higgsfield AI', discount: 0.10, url: 'https://higgsfield.ai?fpr=emil-enmanuel-16e9e8', verifyWhere: 'el panel de afiliados de Higgsfield AI' },
  // 15% as a conservative placeholder, same baseline used for monday.com above: the real commission tier
  // for this NordVPN account (offer_id=15 / aff_id=158920) isn't confirmed yet, so this matches Railway's
  // baseline rather than guessing at NordVPN's (often-advertised, but not account-specific) higher rates.
  // Lower this if the real tier, once checked in the panel, turns out to be less.
  { key: 'nordvpn', label: 'NordVPN', discount: 0.15, url: 'https://go.nordvpn.net/aff_c?offer_id=15&aff_id=158920&url_id=902', verifyWhere: 'el panel de afiliados de NordVPN' },
]);

/** The partner's own rate: `discount` for a flat partner, or the matching plan's `discount` for a tiered one (0 / not found if no plan or unknown). */
export function partnerDiscount(partner, value) {
  if (!partner.plans) return value ? partner.discount : 0;
  const plan = partner.plans.find(p => p.key === value);
  return plan ? plan.discount : 0;
}
function partnerLine(partner, value) {
  const plan = partner.plans ? partner.plans.find(p => p.key === value) : null;
  const rate = partnerDiscount(partner, value);
  const what = partner.plans ? `${partner.label} ${plan ? plan.label : value}` : partner.label;
  return `Descuento ${what} (${rate * 100}%): solicitado, pendiente de verificar en ${partner.verifyWhere}`;
}

/**
 * @param partners {Object} partner key -> true (flat partner) or a plan key (tiered partner), e.g. {railway: true, elevenlabs: 'creator'}.
 * @param raas {Object|null} the server's current-month RaaS summary ({month, rate, items, totalClicks, totalUsd}) when the RaaS tab is
 *   selected, or null otherwise. RaaS is usage billing, not a subscription: affiliate discounts don't apply to it.
 */
export function checkoutOrder({ yearly = false, raas = null, rd = true, cedula = '', fiscal = false, reference = '', partners = {}, verification = null, now = Date.now() } = {}) {
  const identity = formatCedula(cedula);
  const plan = raas ? raas.totalUsd : (yearly ? PLAN_PRICES.yearly : PLAN_PRICES.monthly);
  const active = raas ? [] : AFFILIATE_PARTNERS.filter(p => partners[p.key] && partnerDiscount(p, partners[p.key]) > 0);
  const discountRate = active.reduce((sum, p) => sum + partnerDiscount(p, partners[p.key]), 0);
  const promo = activePromo(now);
  const promoted = promo ? Math.round(plan * (1 - promo.rate) * 100) / 100 : plan;
  const total = discountRate > 0 ? Math.round(promoted * (1 - discountRate) * 100) / 100 : promoted;
  const planAmount = formatUsd(plan, 2), amount = formatUsd(total, 2);
  const promoLines = promo ? [`${promo.label}: −${promo.rate * 100}% (hasta el ${promo.until})`] : [];
  const digits = identity.replace(/\D/g, '');
  // Válida si cumple el dígito verificador o si la DGII la tiene inscrita (cédulas antiguas que no lo cumplen).
  const verified = verification && verification.cedula === identity ? verification : null;
  const identityOk = !rd || (digits.length === 11 && (cedulaChecksumOk(digits) || verified?.valid === true));
  const valid = raas ? identityOk && raas.totalClicks > 0 : identityOk;
  const message = raas ? [
    'Hola, quiero pagar mi consumo de Hashcod RaaS (pago por uso).',
    `Mes: ${raas.month}`,
    'Tarifa: precio por herramienta',
    ...raas.items.map(i => `${i.label}: ${i.count} × ${formatUsd(linePrice(i, raas), 2)} = ${formatUsd(i.usd, 2)}`),
    `Total de acciones: ${raas.totalClicks}`,
    ...promoLines,
    `Total: ${amount}`,
    `País de facturación: ${rd ? 'República Dominicana' : 'Otro país'}`,
    ...(rd && identity ? [`Cédula: ${identity}`, ...verificationLine(verified)] : []),
    `Comprobante fiscal: ${fiscal ? 'Sí' : 'No'}`,
    ...(reference ? [`Referencia de activación: ${reference}`] : []),
  ].join('\n') : [
    'Hola, quiero suscribirme a Hashcod Pro.',
    `Plan: ${yearly ? 'Anual' : 'Mensual'}`,
    `Período: ${yearly ? '1 año' : '1 mes'}`,
    ...(yearly ? ['Descuento anual: 20%'] : []),
    `Suscripción: ${planAmount}`,
    ...promoLines,
    'Primera tokenización: incluida',
    ...active.map(p => partnerLine(p, partners[p.key])),
    `Total: ${amount}`,
    `País de facturación: ${rd ? 'República Dominicana' : 'Otro país'}`,
    ...(rd && identity ? [`Cédula: ${identity}`, ...verificationLine(verified)] : []),
    `Comprobante fiscal: ${fiscal ? 'Sí' : 'No'}`,
    ...(reference ? [`Referencia de activación: ${reference}`] : []),
  ].join('\n');
  return {
    amount, planAmount, total, valid, promo,
    partners: Object.fromEntries(active.map(p => [p.key, partners[p.key]])),
    raasItems: raas ? raas.items : [],
    href: valid ? `https://wa.me/18294721257?text=${encodeURIComponent(message)}` : undefined,
  };
}

const REFERENCE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

// Reads the client's pasted WhatsApp order and returns the activation reference and plan, if present.
export function parseOrderMessage(text) {
  const source = typeof text === 'string' ? text.slice(0, 4000) : '';
  const labeled = source.match(/Referencia de activaci[oó]n:\s*(\S+)/i);
  const found = (labeled && labeled[1].match(REFERENCE)) || source.match(REFERENCE);
  const plan = source.match(/Plan:\s*(Anual|Mensual)/i);
  const partners = {};
  for (const p of AFFILIATE_PARTNERS) {
    const m = source.match(new RegExp(`Descuento ${p.label}(?:\\s+(.+?))?\\s*\\(\\d`, 'i'));
    if (!m) continue;
    if (!p.plans) { partners[p.key] = true; continue; }
    const found = p.plans.find(pl => pl.label.toLowerCase() === (m[1] || '').trim().toLowerCase());
    if (found) partners[p.key] = found.key;
  }
  return {
    reference: found ? found[0].toLowerCase() : '',
    plan: plan ? (plan[1].toLowerCase() === 'anual' ? 'yearly' : 'monthly') : '',
    partners,
  };
}

export function activationMessage(code) {
  return `Hola, tu pago de Hashcod Pro fue confirmado. Tu código de activación es: ${code}\nIntrodúcelo en "Código de verificación del pago" para activar tu suscripción. Caduca en 15 minutos y solo funciona en la sesión donde hiciste el pedido.`;
}

