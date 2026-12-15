// Cálculo de tamaño de Risk Control Cash (manual, sección 5.3 y capa 2).
// El mismo criterio está en TraderAssistant.cs. Redondeo hacia abajo.
function rccSize(input) {
  const stop = Math.floor(Number(input.stopPoints) || 0);
  const point = Number(input.pointValue);
  const rr = Number(input.rr);
  const limits = input.limits !== false;
  const notes = [];
  const fail = (reason) => ({
    contracts: 0,
    riskMoney: 0,
    rewardMoney: 0,
    stopPointsUsed: stop,
    notes: [],
    blocked: true,
    reason: reason
  });

  if (stop < 1) return fail('Define un stop mayor que 0 ticks.');
  if (!(point > 0)) return fail('El instrumento no reporta valor de tick.');

  let qty;
  if (input.mode === 'risk') {
    const money = (Number(input.balance) || 0) * (Number(input.riskPct) || 0) / 100;
    if (!(money > 0)) return fail('El riesgo calculado es 0.');
    const perContract = stop * point;
    qty = Math.floor(money / perContract);
    if (qty < 1) {
      return fail('Ni 1 unidad cabe en el riesgo: $' + perContract.toFixed(2) + ' por unidad supera el limite.');
    }
  } else {
    qty = Math.floor(Number(input.qty) || 0);
    if (qty < 1) qty = 1;
  }

  if (input.forex) {
    const step = Math.max(1, Math.floor(Number(input.forexStep) || 1000));
    qty = Math.floor(qty / step) * step;
    if (qty < 1) return fail('Sin cantidad operable');
  }

  const maxOrder = Math.floor(Number(input.maxPerOrder) || 0);
  const maxPos = Math.floor(Number(input.maxPosition) || 0);
  const openQty = Math.max(0, Math.floor(Number(input.openQty) || 0));
  if (limits && maxOrder > 0 && qty > maxOrder) {
    qty = maxOrder;
    notes.push('Recortado al tope por orden (' + maxOrder + ').');
  }
  if (limits && maxPos > 0) {
    const room = maxPos - openQty;
    if (room < 1) return fail('Ya estas en el tope de posicion (' + maxPos + ').');
    if (qty > room) {
      qty = room;
      notes.push('Recortado al tope de posicion (' + maxPos + ').');
    }
  }

  const margin = Number(input.marginPerContract) || 0;
  const power = Number(input.buyingPower);
  if (margin > 0 && power >= 0 && Number.isFinite(power)) {
    const room = Math.floor(power / margin);
    if (room < 1) return fail('Margen insuficiente.');
    if (qty > room) {
      qty = room;
      notes.push('Recortado por margen disponible.');
    }
  }

  let stopUsed = stop;
  const maxLoss = Number(input.maxLoss) || 0;
  if (limits && input.capStop && maxLoss > 0) {
    const left = maxLoss + Math.min(Number(input.dayPnl) || 0, 0);
    if (left <= 0) return fail('Sin margen: ya agotaste el límite de pérdida del día.');
    const affordable = Math.floor(left / (point * qty));
    const minStop = Number(input.minStop) > 0 ? Number(input.minStop) : stop * 0.25;
    if (affordable < minStop) {
      return fail('Te quedan $' + left.toFixed(2) + ' del límite diario: no dan ni para un stop de ' + minStop + ' puntos.');
    }
    if (affordable < stop) {
      stopUsed = affordable;
      notes.push('Stop ajustado a ' + stopUsed + ' puntos: te quedan $' + left.toFixed(2) + ' del límite diario.');
    }
  }

  const riskMoney = qty * stopUsed * point;
  const rewardMoney = input.target === false ? 0 : qty * stop * point * (Number.isFinite(rr) ? rr : 0);
  return {
    contracts: qty,
    riskMoney: riskMoney,
    rewardMoney: rewardMoney,
    stopPointsUsed: stopUsed,
    notes: notes,
    blocked: false,
    reason: ''
  };
}

if (typeof module !== 'undefined' && module.exports) module.exports = { rccSize };
