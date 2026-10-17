import assert from 'node:assert/strict';
import { checkoutOrder, parseOrderMessage, RAILWAY_DISCOUNT } from '../center-empty-state-build/checkout-data.js';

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
    assert.deepEqual(parseOrderMessage(message), { reference, plan: yearly ? 'yearly' : 'monthly', railwayDiscount: false });
  }
}

// Railway discount: only a request (no API confirms it), written into the message for the advisor to verify before issuing the code.
{
  const plain = checkoutOrder({ reference, rd: false });
  assert.equal(plain.railwayDiscount, false);
  const discounted = checkoutOrder({ reference, rd: false, railway: true });
  assert.equal(discounted.railwayDiscount, true);
  assert.equal(discounted.total, 20 * (1 - RAILWAY_DISCOUNT));
  assert.equal(discounted.amount, 'US$17.00');
  assert.equal(discounted.planAmount, 'US$20.00', 'the itemised Hashcod Pro line keeps the full price; only the total is discounted');
  const message = new URL(discounted.href).searchParams.get('text');
  assert.match(message, /Descuento Railway \(15%\): solicitado, pendiente de verificar en el panel de referidos/);
  assert.match(message, /Total: US\$17\.00/);
  assert.equal(parseOrderMessage(message).railwayDiscount, true);
  const yearlyDiscounted = checkoutOrder({ reference, rd: false, yearly: true, railway: true });
  assert.equal(yearlyDiscounted.amount, 'US$163.20', 'the discount also applies to the yearly plan, after the annual 20%');
  assert.equal(parseOrderMessage('Plan: Mensual').railwayDiscount, false, 'no mention of the discount means none was requested');
}
for (const cedula of ['', '0011234567']) {
  const order = checkoutOrder({ cedula });
  assert.equal(order.valid, false);
  assert.equal(order.href, undefined, 'Incomplete RD identity must still block the WhatsApp draft');
}
assert.equal(checkoutOrder({ rd: false }).valid, true);
console.log('Checkout order: bundled monthly/yearly totals, included benefits, identity privacy/validation and activation reference OK');
