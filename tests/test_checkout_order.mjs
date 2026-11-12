import assert from 'node:assert/strict';
import { AFFILIATE_PARTNERS, checkoutOrder, parseOrderMessage, partnerDiscount } from '../center-empty-state-build/checkout-data.js';
const RAILWAY = AFFILIATE_PARTNERS.find(p => p.key === 'railway'), MONDAY = AFFILIATE_PARTNERS.find(p => p.key === 'monday'), ELEVENLABS = AFFILIATE_PARTNERS.find(p => p.key === 'elevenlabs'), HIGGSFIELD = AFFILIATE_PARTNERS.find(p => p.key === 'higgsfield');
const ELEVENLABS_PRO = ELEVENLABS.plans.find(p => p.key === 'pro');

const reference = '11111111-1111-4111-8111-111111111111';
for (const [yearly, expected] of [[false, 20], [true, 192]]) {
  for (const rd of [true, false]) {
    const order = checkoutOrder({ yearly, rd, cedula: '00112345678', fiscal: true, reference });
    assert.equal(order.total, expected, 'All included benefits must share the selected subscription price');
    assert.equal(order.amount, `US$${expected}.00`);
    assert.equal(order.valid, true);
    const message = new URL(order.href).searchParams.get('text');
    assert.match(message, /Primera tokenización: incluida/);
    // the PSOT certificate, Jupyter MFA and Hashcod Craft are sold apart: never «included» in the Pro order
    assert.doesNotMatch(message, /PSOT|Jupyter MFA|Hashcod Craft/);
    assert.match(message, new RegExp(`Total: US\\$${expected}\\.00`));
    assert.doesNotMatch(message, /RD\$|2,000|aparte|variables/);
    assert.equal(message.includes('Cédula: 001-1234567-8'), rd);
    assert.match(message, /Comprobante fiscal: Sí/);
    assert.deepEqual(parseOrderMessage(message), { reference, plan: yearly ? 'yearly' : 'monthly', partners: {} });
  }
}

// Affiliate discounts: only a REQUEST (no partner offers an API to confirm a signup), written into the message for the advisor to verify before
// issuing the code. Railway is flat; ElevenLabs is tiered by plan (its commission scales with what the referral actually pays). More than one
// partner stacks with no cap: each partner's commission is independent of what Hashcod charges here.
{
  const plain = checkoutOrder({ reference, rd: false });
  assert.deepEqual(plain.partners, {});
  const discounted = checkoutOrder({ reference, rd: false, partners: { railway: true } });
  assert.deepEqual(discounted.partners, { railway: true });
  assert.equal(discounted.total, 20 * (1 - RAILWAY.discount));
  assert.equal(discounted.amount, 'US$17.00');
  assert.equal(discounted.planAmount, 'US$20.00', 'the itemised Hashcod Pro line keeps the full price; only the total is discounted');
  const message = new URL(discounted.href).searchParams.get('text');
  assert.match(message, /Descuento Railway \(15%\): solicitado, pendiente de verificar en el panel de referidos de Railway \(Earnings\)/);
  assert.match(message, /Total: US\$17\.00/);
  assert.deepEqual(parseOrderMessage(message).partners, { railway: true });
  const yearlyDiscounted = checkoutOrder({ reference, rd: false, yearly: true, partners: { railway: true } });
  assert.equal(yearlyDiscounted.amount, 'US$163.20', 'the discount also applies to the yearly plan, after the annual 20%');
  assert.deepEqual(parseOrderMessage('Plan: Mensual').partners, {}, 'no mention of any discount means none was requested');

  // ElevenLabs: the discount depends on the plan chosen. Free gives 0% (no commission on it, so it does not count as "active").
  const free = checkoutOrder({ reference, rd: false, partners: { elevenlabs: 'free' } });
  assert.equal(free.total, 20); assert.deepEqual(free.partners, {}, 'Free carries no discount and is not reported as an active partner');
  const pro = checkoutOrder({ reference, rd: false, partners: { elevenlabs: 'pro' } });
  assert.equal(partnerDiscount(ELEVENLABS, 'pro'), ELEVENLABS_PRO.discount);
  assert.equal(pro.total, 20 * (1 - ELEVENLABS_PRO.discount));
  const proMessage = new URL(pro.href).searchParams.get('text');
  assert.match(proMessage, new RegExp(`Descuento ElevenLabs Pro · US\\$99/mes \\(${ELEVENLABS_PRO.discount * 100}%\\): solicitado, pendiente de verificar en el panel de afiliados de ElevenLabs \\(PartnerStack\\)`));
  assert.deepEqual(parseOrderMessage(proMessage).partners, { elevenlabs: 'pro' });
  assert.equal(checkoutOrder({ reference, rd: false, partners: { elevenlabs: 'not-a-real-plan' } }).total, 20, 'an unknown plan key is ignored, never discounted');

  const both = checkoutOrder({ reference, rd: false, partners: { railway: true, elevenlabs: 'creator' } });
  const ELEVENLABS_CREATOR = ELEVENLABS.plans.find(p => p.key === 'creator');
  assert.equal(both.total, 20 * (1 - (RAILWAY.discount + ELEVENLABS_CREATOR.discount)), 'two partners stack');
  const bothMessage = new URL(both.href).searchParams.get('text');
  assert.match(bothMessage, /Descuento Railway/); assert.match(bothMessage, /Descuento ElevenLabs Creator/);
  assert.deepEqual(parseOrderMessage(bothMessage).partners, { railway: true, elevenlabs: 'creator' });
  // Railway + ElevenLabs Business: 15% + 40% = 55%, with no cap to limit it.
  const uncapped = checkoutOrder({ reference, rd: false, partners: { railway: true, elevenlabs: 'business' } });
  const ELEVENLABS_BUSINESS = ELEVENLABS.plans.find(p => p.key === 'business');
  assert.equal(uncapped.total, 20 * (1 - (RAILWAY.discount + ELEVENLABS_BUSINESS.discount)));
  assert.equal(uncapped.amount, 'US$9.00');

  // monday.com: flat 15%, same shape as Railway, stacks with the others.
  const monday = checkoutOrder({ reference, rd: false, partners: { monday: true } });
  assert.equal(monday.total, 20 * (1 - MONDAY.discount));
  assert.equal(monday.amount, 'US$17.00');
  assert.match(new URL(monday.href).searchParams.get('text'), /Descuento monday\.com \(15%\): solicitado, pendiente de verificar en el panel de afiliados de monday\.com/);
  assert.deepEqual(parseOrderMessage(new URL(monday.href).searchParams.get('text')).partners, { monday: true });
  // All three at once: 15% + 15% + 20% (Pro) = 50%, no cap involved, matches the sum exactly.
  const three = checkoutOrder({ reference, rd: false, partners: { railway: true, monday: true, elevenlabs: 'pro' } });
  assert.equal(three.total, 10, '15% + 15% + 20% = 50%, the plain sum with no cap');

  // Higgsfield: flat 10% (Bronze tier, the owner's confirmed starting rate), same shape as Railway/monday.com, stacks with the others.
  const higgsfield = checkoutOrder({ reference, rd: false, partners: { higgsfield: true } });
  assert.equal(higgsfield.total, 20 * (1 - HIGGSFIELD.discount));
  assert.equal(higgsfield.amount, 'US$18.00');
  assert.match(new URL(higgsfield.href).searchParams.get('text'), /Descuento Higgsfield AI \(10%\): solicitado, pendiente de verificar en el panel de afiliados de Higgsfield AI/);
  assert.deepEqual(parseOrderMessage(new URL(higgsfield.href).searchParams.get('text')).partners, { higgsfield: true });
  // All four at once: 15% + 15% + 20% + 10% = 60%, no cap.
  const four = checkoutOrder({ reference, rd: false, partners: { railway: true, monday: true, elevenlabs: 'pro', higgsfield: true } });
  assert.equal(four.total, 8, '15% + 15% + 20% + 10% = 60%, the plain sum with no cap');
}
for (const cedula of ['', '0011234567']) {
  const order = checkoutOrder({ cedula });
  assert.equal(order.valid, false);
  assert.equal(order.href, undefined, 'Incomplete RD identity must still block the WhatsApp draft');
}
assert.equal(checkoutOrder({ rd: false }).valid, true);
console.log('Checkout order: bundled monthly/yearly totals, included benefits, identity privacy/validation and activation reference OK');
