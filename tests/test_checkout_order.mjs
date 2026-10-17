import assert from 'node:assert/strict';
import { AFFILIATE_PARTNERS, checkoutOrder, MAX_PARTNER_DISCOUNT, parseOrderMessage } from '../center-empty-state-build/checkout-data.js';
const RAILWAY = AFFILIATE_PARTNERS.find(p => p.key === 'railway'), ELEVENLABS = AFFILIATE_PARTNERS.find(p => p.key === 'elevenlabs');

const reference = '11111111-1111-4111-8111-111111111111';
for (const [yearly, expected] of [[false, 20], [true, 192]]) {
  for (const rd of [true, false]) {
    const order = checkoutOrder({ yearly, rd, cedula: '00112345678', fiscal: true, reference });
    assert.equal(order.total, expected, 'All included benefits must share the selected subscription price');
    assert.equal(order.amount, `US$${expected}.00`);
    assert.equal(order.valid, true);
    const message = new URL(order.href).searchParams.get('text');
    assert.match(message, /Primera tokenización: incluida/);
    assert.match(message, /Certificado PSOT: incluido/);
    assert.match(message, new RegExp(`Total: US\\$${expected}\\.00`));
    assert.doesNotMatch(message, /RD\$|2,000|aparte|variables/);
    assert.equal(message.includes('Cédula: 001-1234567-8'), rd);
    assert.match(message, /Comprobante fiscal: Sí/);
    assert.deepEqual(parseOrderMessage(message), { reference, plan: yearly ? 'yearly' : 'monthly', partners: [] });
  }
}

// Affiliate discounts: only a REQUEST (no partner offers an API to confirm a signup), written into the message for the advisor to verify before
// issuing the code. More than one partner stacks, capped at MAX_PARTNER_DISCOUNT.
{
  const plain = checkoutOrder({ reference, rd: false });
  assert.deepEqual(plain.partners, []);
  const discounted = checkoutOrder({ reference, rd: false, partners: ['railway'] });
  assert.deepEqual(discounted.partners, ['railway']);
  assert.equal(discounted.total, 20 * (1 - RAILWAY.discount));
  assert.equal(discounted.amount, 'US$17.00');
  assert.equal(discounted.planAmount, 'US$20.00', 'the itemised Hashcod Pro line keeps the full price; only the total is discounted');
  const message = new URL(discounted.href).searchParams.get('text');
  assert.match(message, /Descuento Railway \(15%\): solicitado, pendiente de verificar en el panel de referidos de Railway \(Earnings\)/);
  assert.match(message, /Total: US\$17\.00/);
  assert.deepEqual(parseOrderMessage(message).partners, ['railway']);
  const yearlyDiscounted = checkoutOrder({ reference, rd: false, yearly: true, partners: ['railway'] });
  assert.equal(yearlyDiscounted.amount, 'US$163.20', 'the discount also applies to the yearly plan, after the annual 20%');
  assert.deepEqual(parseOrderMessage('Plan: Mensual').partners, [], 'no mention of any discount means none was requested');

  const elevenlabs = checkoutOrder({ reference, rd: false, partners: ['elevenlabs'] });
  assert.equal(elevenlabs.total, 20 * (1 - ELEVENLABS.discount));
  assert.match(new URL(elevenlabs.href).searchParams.get('text'), /Descuento ElevenLabs \(15%\): solicitado, pendiente de verificar en el panel de afiliados de ElevenLabs \(PartnerStack\)/);

  const both = checkoutOrder({ reference, rd: false, partners: ['railway', 'elevenlabs'] });
  assert.equal(both.total, 20 * (1 - (RAILWAY.discount + ELEVENLABS.discount)), 'two partners stack');
  const bothMessage = new URL(both.href).searchParams.get('text');
  assert.match(bothMessage, /Descuento Railway/); assert.match(bothMessage, /Descuento ElevenLabs/);
  assert.deepEqual(parseOrderMessage(bothMessage).partners.sort(), ['elevenlabs', 'railway']);
  assert(RAILWAY.discount + ELEVENLABS.discount <= MAX_PARTNER_DISCOUNT, 'the two known partners never need the safety cap yet');
}
for (const cedula of ['', '0011234567']) {
  const order = checkoutOrder({ cedula });
  assert.equal(order.valid, false);
  assert.equal(order.href, undefined, 'Incomplete RD identity must still block the WhatsApp draft');
}
assert.equal(checkoutOrder({ rd: false }).valid, true);
console.log('Checkout order: bundled monthly/yearly totals, included benefits, identity privacy/validation and activation reference OK');
