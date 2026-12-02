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

// RaaS with their own price (owner decision, 2026-12-02): charged by the server and added to the month's RaaS total when they happen —
// each PSOT certificate issued to the account (constancia.php) and each entry to Jupyter MFA, open to every account (jupyter-app.php).
// The prices themselves live in platform-raas-lib.php (raasCatalog: «psot-cert», «m-jupyter»). Hashcod Craft comes with Hashcod Pro.
export const SEPARATE_EXTRAS = [
  { key: 'psot', label: 'Certificado PSOT', detail: 'Comprobante de registro con Prueba Sellada de Objeto y Tiempo', price: 'US$67', priceNote: 'por certificado emitido a tu cuenta' },
  { key: 'jupyter', label: 'Jupyter MFA', detail: 'JupyterLab en el navegador con Go Dev Studio y Vim Motion Studio, abierto a todas las cuentas', price: 'US$20', priceNote: 'por entrada (30 min)' },
];

// RaaS: el único plan desde el 2 de diciembre de 2026 (se retiraron Mensual US$20 y Anual US$192): pago por uso. Cada herramienta tiene su precio por apertura (de US$0.15 a US$1.49, según lo
// que cuesta servirla: platform-raas-lib.php, raasCatalog), contado en el servidor solo cuando el clic abre la herramienta de
// verdad. Aquí solo se muestra lo que dice el servidor (item.price); RAAS_RATE queda para resúmenes antiguos sin precio por línea.
export const RAAS_RATE = 0.67;
// max: the dearest tool per use (Hashcod Craft); upTo: the range shown under the price, «US$0.15–100.00 por herramienta» (owner, 2026-12-02)
export const RAAS_RANGE = Object.freeze({ min: 0.15, max: 3.00, upTo: 100 });
const linePrice = (item, raas) => Number.isFinite(item.price) ? item.price : raas.rate;

// Black Friday: −50 % en Hashcod Pro (RaaS) desde ya hasta el final del Cyber Monday, lunes 30 de noviembre
// de 2026 a las 23:59 en República Dominicana (UTC−4). Después desaparece sola. Los descuentos de socios se aplican sobre el
// precio ya rebajado (no se suman a este).
export const PROMO = Object.freeze({ id: 'black-friday-2026', label: 'Black Friday', rate: 0.5, startsAt: Date.parse('2026-11-25T04:00:00Z'), endsAt: Date.parse('2026-12-01T04:00:00Z'), until: 'lunes 30 de noviembre' });
export function activePromo(now = Date.now()) { return now < PROMO.endsAt ? PROMO : null; }

export function formatUsd(value, decimals = 0) {
  return 'US$' + Number(value).toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

// Hashcod's referral links, shown at the top of the checkout. A link may earn Hashcod a commission; it never changes the price. The
// partner discounts they used to unlock applied only to the fixed Mensual/Anual plans, retired with them on 2026-12-02 (RaaS has none).
export const AFFILIATE_PARTNERS = Object.freeze([
  { key: 'railway', label: 'Railway', url: 'https://railway.com?referralCode=SvfQ6F' },
  { key: 'monday', label: 'monday.com', url: 'https://try.monday.com/fjk6p10uhecr' },
  { key: 'elevenlabs', label: 'ElevenLabs', url: 'https://try.elevenlabs.io/cfilfob3rwnw' },
  { key: 'higgsfield', label: 'Higgsfield AI', url: 'https://higgsfield.ai?fpr=emil-enmanuel-16e9e8' },
  { key: 'nordvpn', label: 'NordVPN', url: 'https://go.nordvpn.net/aff_c?offer_id=15&aff_id=158920&url_id=902' },
]);

const EMPTY_RAAS = Object.freeze({ month: '', rate: RAAS_RATE, items: [], totalClicks: 0, totalUsd: 0 });

/**
 * The WhatsApp order for Hashcod Pro under RaaS, the only plan: the client pays what they used this month, tool by tool.
 * With no usage yet the order asks to ACTIVATE Hashcod Pro under RaaS (total US$0.00): the advisor activates the account and the
 * tools are billed as they are used. The activation gives 30 days of access, renewed with each monthly payment.
 * @param raas {Object|null} the server's current-month RaaS summary ({month, rate, items, totalClicks, totalUsd}); null while loading.
 */
export function checkoutOrder({ raas = null, rd = true, cedula = '', fiscal = false, reference = '', verification = null, now = Date.now() } = {}) {
  const usage = raas || EMPTY_RAAS;
  const identity = formatCedula(cedula);
  const plan = usage.totalUsd;
  const promo = activePromo(now);
  const total = promo ? Math.round(plan * (1 - promo.rate) * 100) / 100 : plan;
  const planAmount = formatUsd(plan, 2), amount = formatUsd(total, 2);
  const digits = identity.replace(/\D/g, '');
  // Válida si cumple el dígito verificador o si la DGII la tiene inscrita (cédulas antiguas que no lo cumplen).
  const verified = verification && verification.cedula === identity ? verification : null;
  const valid = !rd || (digits.length === 11 && (cedulaChecksumOk(digits) || verified?.valid === true));
  const activation = usage.totalClicks === 0;
  const message = [
    activation ? 'Hola, quiero activar Hashcod Pro con RaaS (pago por uso).' : 'Hola, quiero pagar mi consumo de Hashcod RaaS (pago por uso).',
    'Plan: RaaS (pago por uso)',
    ...(usage.month ? [`Mes: ${usage.month}`] : []),
    'Tarifa: precio por herramienta',
    ...usage.items.map(i => `${i.label}: ${i.count} × ${formatUsd(linePrice(i, usage), 2)} = ${formatUsd(i.usd, 2)}`),
    `Total de acciones: ${usage.totalClicks}`,
    ...(promo && !activation ? [`${promo.label}: −${promo.rate * 100}% (hasta el ${promo.until})`] : []),
    `Total: ${amount}`,
    `País de facturación: ${rd ? 'República Dominicana' : 'Otro país'}`,
    ...(rd && identity ? [`Cédula: ${identity}`, ...verificationLine(verified)] : []),
    `Comprobante fiscal: ${fiscal ? 'Sí' : 'No'}`,
    ...(reference ? [`Referencia de activación: ${reference}`] : []),
  ].join('\n');
  return {
    amount, planAmount, total, valid, promo, activation,
    raasItems: usage.items,
    href: valid ? `https://wa.me/18294721257?text=${encodeURIComponent(message)}` : undefined,
  };
}

const REFERENCE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

// Reads the client's pasted WhatsApp order and returns the activation reference and the access period to grant. RaaS orders (the only
// plan now) and the retired Mensual grant 30 days ('monthly'); an old Anual order still reads as 365 days ('yearly').
export function parseOrderMessage(text) {
  const source = typeof text === 'string' ? text.slice(0, 4000) : '';
  const labeled = source.match(/Referencia de activaci[oó]n:\s*(\S+)/i);
  const found = (labeled && labeled[1].match(REFERENCE)) || source.match(REFERENCE);
  const plan = source.match(/Plan:\s*(Anual|Mensual|RaaS)/i);
  const raas = plan ? plan[1].toLowerCase() === 'raas' : /Hashcod RaaS|con RaaS/i.test(source);
  return {
    reference: found ? found[0].toLowerCase() : '',
    plan: plan ? (plan[1].toLowerCase() === 'anual' ? 'yearly' : 'monthly') : raas ? 'monthly' : '',
    raas,
  };
}

export function activationMessage(code) {
  return `Hola, tu pago de Hashcod Pro (RaaS, pago por uso) fue confirmado. Tu código de activación es: ${code}\nIntrodúcelo en "Código de verificación del pago" para activar tu cuenta. Caduca en 15 minutos y solo funciona en la sesión donde hiciste el pedido.`;
}

