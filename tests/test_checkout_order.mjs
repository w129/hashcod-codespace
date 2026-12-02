import assert from 'node:assert/strict';
import { AFFILIATE_PARTNERS, checkoutOrder, parseOrderMessage, SEPARATE_EXTRAS } from '../center-empty-state-build/checkout-data.js';
import * as checkout from '../center-empty-state-build/checkout-data.js';
const realNow = Date.now; Date.now = () => Date.parse('2027-01-15T12:00:00Z');   // precios normales (sin Black Friday)

// RaaS es el único plan desde el 2 de diciembre de 2026: los planes fijos Mensual (US$20) y Anual (US$192) ya no existen.
assert.equal(checkout.PLAN_PRICES, undefined, 'no fixed plan prices are exported any more');
assert.equal(checkout.partnerDiscount, undefined, 'partner discounts went away with the fixed plans');
assert.deepEqual(SEPARATE_EXTRAS.map(x => x.key), ['psot', 'jupyter'], 'only PSOT and Jupyter MFA are sold apart');
assert.ok(AFFILIATE_PARTNERS.every(p => p.url.startsWith('https://') && !('discount' in p) && !('plans' in p)), 'partner links stay, without discounts');

const reference = '11111111-1111-4111-8111-111111111111';
const usage = { month: '2027-01', rate: 0.67, totalClicks: 4, totalUsd: 2.46, items: [
  { key: '1-1', label: 'Cuaderno de IA', count: 2, price: 0.79, usd: 1.58 },
  { key: 'm-sherlock', label: 'Sherlock', count: 1, price: 0.59, usd: 0.59 },
  { key: '1-4', label: 'drawDB', count: 1, price: 0.29, usd: 0.29 } ] };   // el resumen del servidor (/api/platform-raas)
for (const rd of [true, false]) {
  // Con consumo: se paga lo usado, herramienta por herramienta.
  const order = checkoutOrder({ raas: usage, rd, cedula: '00112345673', fiscal: true, reference });
  assert.equal(order.total, 2.46); assert.equal(order.amount, 'US$2.46'); assert.equal(order.valid, true); assert.equal(order.activation, false);
  const message = new URL(order.href).searchParams.get('text');
  assert.match(message, /^Hola, quiero pagar mi consumo de Hashcod RaaS \(pago por uso\)\.\nPlan: RaaS \(pago por uso\)\nMes: 2027-01/);
  assert.match(message, /Cuaderno de IA: 2 × US\$0\.79 = US\$1\.58\nSherlock: 1 × US\$0\.59 = US\$0\.59\ndrawDB: 1 × US\$0\.29 = US\$0\.29\nTotal de acciones: 4\nTotal: US\$2\.46/);
  assert.doesNotMatch(message, /Mensual|Anual|US\$20\b|US\$192|Suscripción|Descuento|PSOT|Jupyter MFA/);
  assert.equal(message.includes('Cédula: 001-1234567-3'), rd);
  assert.match(message, /Comprobante fiscal: Sí/);
  assert.deepEqual(parseOrderMessage(message), { reference, plan: 'monthly', raas: true }, 'a RaaS order grants the 30-day access period');

  // Sin consumo: el pedido pide ACTIVAR Hashcod Pro con RaaS, por US$0.00 (antes no se podía pedir nada sin un plan fijo).
  for (const empty of [null, { month: '2027-01', rate: 0.67, items: [], totalClicks: 0, totalUsd: 0 }]) {
    const start = checkoutOrder({ raas: empty, rd, cedula: '00112345673', reference });
    assert.equal(start.valid, true); assert.equal(start.activation, true); assert.equal(start.amount, 'US$0.00');
    const text = new URL(start.href).searchParams.get('text');
    assert.match(text, /^Hola, quiero activar Hashcod Pro con RaaS \(pago por uso\)\.\nPlan: RaaS \(pago por uso\)/);
    assert.match(text, /Total de acciones: 0\nTotal: US\$0\.00/);
    assert.match(text, new RegExp(`Referencia de activación: ${reference}`));
    assert.deepEqual(parseOrderMessage(text), { reference, plan: 'monthly', raas: true });
  }
}
// Pedidos antiguos pegados en el panel de pagos: Mensual da 30 días y Anual 365; uno de RaaS sin la línea «Plan:» también son 30 días.
assert.equal(parseOrderMessage(`Plan: Mensual\nReferencia de activación: ${reference}`).plan, 'monthly');
assert.equal(parseOrderMessage(`Plan: Anual\nReferencia de activación: ${reference}`).plan, 'yearly');
assert.deepEqual(parseOrderMessage(`Hola, quiero pagar mi consumo de Hashcod RaaS (pago por uso).\nReferencia de activación: ${reference}`), { reference, plan: 'monthly', raas: true });
assert.deepEqual(parseOrderMessage('hola'), { reference: '', plan: '', raas: false });
for (const cedula of ['', '0011234567']) {
  const order = checkoutOrder({ cedula, raas: usage });
  assert.equal(order.valid, false);
  assert.equal(order.href, undefined, 'Incomplete RD identity must still block the WhatsApp draft');
}
assert.equal(checkoutOrder({ rd: false }).valid, true);
console.log('Checkout order: RaaS as the only plan (pay what you used, or activate for US$0.00), old orders still parsed, identity privacy/validation and activation reference OK');

// Cédula dominicana: dígito verificador de la JCE y resultado del servidor (DGII) en el pedido.
import { cedulaChecksumOk } from '../center-empty-state-build/checkout-data.js';
assert.equal(cedulaChecksumOk('402-0936929-3'), true);
assert.equal(cedulaChecksumOk('00112345673'), true);
assert.equal(cedulaChecksumOk('00112345678'), false);
assert.equal(cedulaChecksumOk('00000000000'), false);
assert.equal(checkoutOrder({ cedula: '00112345678' }).valid, false, 'un dígito verificador incorrecto bloquea el pago');
const old = { valid: true, cedula: '001-1234567-8', checksum: false, dgii: { status: 'found', name: 'Ana P.', state: 'ACTIVO' } };
const accepted = checkoutOrder({ cedula: '00112345678', verification: old, reference: '11111111-2222-3333-4444-555555555555' });
assert.equal(accepted.valid, true, 'una cédula inscrita en la DGII vale aunque no cumpla el dígito verificador');
assert.ok(decodeURIComponent(accepted.href).includes('Verificación: cédula inscrita en la DGII (ACTIVO)'));
assert.equal(checkoutOrder({ cedula: '00112345678', verification: { ...old, cedula: '001-1234567-9' } }).valid, false, 'la verificación de otra cédula no cuenta');
const notFound = checkoutOrder({ cedula: '00112345673', verification: { valid: true, cedula: '001-1234567-3', checksum: true, dgii: { status: 'not_found' } }, reference: '11111111-2222-3333-4444-555555555555' });
assert.ok(decodeURIComponent(notFound.href).includes('no inscrita como contribuyente'));
assert.ok(!decodeURIComponent(notFound.href).includes('Ana'), 'el nombre nunca va en el mensaje');
console.log('Cédula dominicana: verificación correcta.');

// Black Friday: −50 % hasta el final del lunes 30 de noviembre de 2026 (hora de RD); luego, precios normales.
import { activePromo, PROMO } from '../center-empty-state-build/checkout-data.js';
const during = Date.parse('2026-11-27T15:00:00Z'), lastMinute = Date.parse('2026-12-01T03:59:00Z'), after = PROMO.endsAt;
const ref = '11111111-2222-3333-4444-555555555555';
assert.ok(activePromo(during) && activePromo(lastMinute), 'activa durante el Black Friday y hasta las 23:59 del lunes en RD');
assert.equal(activePromo(after), null, 'termina sola el 1 de diciembre a las 00:00 en RD');
const bfOrder = checkoutOrder({ rd: false, reference: ref, now: during, raas: { month: '2026-11', rate: 0.67, items: [{ key: 'x', label: 'X', count: 10, price: 0.67, usd: 6.7 }], totalClicks: 10, totalUsd: 6.7 } });
assert.equal(bfOrder.total, 3.35, 'RaaS: −50 % durante el Black Friday');
const bfMsg = decodeURIComponent(bfOrder.href);
assert.ok(bfMsg.includes('Black Friday: −50% (hasta el lunes 30 de noviembre)') && bfMsg.includes('Total: US$3.35'), 'el pedido de WhatsApp indica la promoción y el total rebajado');
assert.equal(checkoutOrder({ rd: false, reference: ref, now: after, raas: { month: '2026-12', rate: 0.67, items: [{ key: 'x', label: 'X', count: 10, price: 0.67, usd: 6.7 }], totalClicks: 10, totalUsd: 6.7 } }).total, 6.7, 'después, precio normal');
assert.ok(!decodeURIComponent(checkoutOrder({ rd: false, reference: ref, now: during }).href).includes('Black Friday'), 'una activación sin consumo no menciona la promoción');
Date.now = realNow;
console.log('Black Friday: −50 % correcto.');
