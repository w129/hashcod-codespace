(function () {
  const form = document.querySelector('#calc');
  if (!form || typeof rccSize !== 'function') return;

  const money = (value) => '$' + (Math.round(value * 100) / 100).toLocaleString('en-US', { maximumFractionDigits: 2 });
  const read = (name) => form.elements[name].value;
  const out = document.querySelector('#projection');
  const prices = document.querySelector('#prices');
  const notes = document.querySelector('#notes');

  function paint() {
    const mode = form.querySelector('[aria-pressed="true"]').dataset.mode;
    const result = rccSize({
      mode: mode,
      qty: read('qty'),
      balance: read('balance'),
      riskPct: read('risk'),
      stopPoints: read('stop'),
      pointValue: read('point'),
      rr: read('rr'),
      target: true,
      limits: true,
      maxPerOrder: read('maxOrder'),
      maxPosition: read('maxPos'),
      openQty: 0,
      capStop: true,
      maxLoss: read('maxLoss'),
      minStop: 0,
      dayPnl: 0
    });
    if (result.blocked) {
      out.textContent = 'Sin cantidad operable';
      notes.textContent = result.reason;
      prices.hidden = true;
      return;
    }
    const price = Number(read('price'));
    const stop = result.stopPointsUsed;
    const rr = Number(read('rr'));
    out.textContent = result.contracts + ' contratos';
    notes.textContent = 'Arriesgas ' + money(result.riskMoney) + ' · ganas ' + money(result.rewardMoney) + ' si llega el objetivo · ' + stop + ' puntos de stop'
      + (result.notes.length ? '. ' + result.notes.join(' ') : '');
    if (price > 0) {
      prices.hidden = false;
      prices.querySelector('[data-entry]').textContent = price.toLocaleString('en-US');
      prices.querySelector('[data-stop]').textContent = (price - stop).toLocaleString('en-US');
      prices.querySelector('[data-target]').textContent = (price + Number(read('stop')) * rr).toLocaleString('en-US');
    }
  }

  form.addEventListener('submit', (event) => event.preventDefault());
  form.addEventListener('input', paint);
  form.querySelectorAll('[data-mode]').forEach((button) => {
    button.addEventListener('click', () => {
      form.querySelectorAll('[data-mode]').forEach((other) => other.setAttribute('aria-pressed', other === button ? 'true' : 'false'));
      paint();
    });
  });

  const quoteButton = document.querySelector('#quote');
  const quoteStatus = document.querySelector('#quote-status');
  quoteButton.addEventListener('click', async () => {
    quoteButton.disabled = true;
    quoteStatus.textContent = 'Buscando precio…';
    try {
      const symbol = read('symbol');
      const response = await fetch('/ninjatrader8/quote?symbol=' + encodeURIComponent(symbol), { headers: { 'Accept': 'application/json' } });
      const data = await response.json();
      if (!data.ok) throw new Error(data.error || 'Sin precio');
      form.elements.price.value = data.price;
      quoteStatus.textContent = data.symbol + ' · ' + data.source;
      paint();
    } catch (error) {
      quoteStatus.textContent = error.message || 'No se pudo leer el precio';
    } finally {
      quoteButton.disabled = false;
    }
  });

  async function copyText(text, button) {
    try {
      await navigator.clipboard.writeText(text);
    } catch (error) {
      const area = document.createElement('textarea');
      area.value = text;
      document.body.appendChild(area);
      area.select();
      document.execCommand('copy');
      area.remove();
    }
    const previous = button.textContent;
    button.textContent = 'Copiado';
    window.setTimeout(() => { button.textContent = previous; }, 1400);
  }

  document.querySelectorAll('[data-copy-file]').forEach((button) => {
    button.addEventListener('click', async () => {
      button.disabled = true;
      try {
        const response = await fetch(button.getAttribute('data-copy-file'));
        if (!response.ok) throw new Error('status');
        await copyText(await response.text(), button);
      } catch (error) {
        button.textContent = 'No se pudo copiar';
      } finally {
        button.disabled = false;
      }
    });
  });

  document.querySelectorAll('[data-copy-block]').forEach((button) => {
    button.addEventListener('click', () => {
      const pre = button.closest('.bar').querySelector('pre');
      copyText(pre.textContent, button);
    });
  });

  paint();
})();
