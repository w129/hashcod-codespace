'use strict';
(() => {
  const $ = id => document.getElementById(id);
  let csrf = '', busy = false, state = null;
  const params = new URLSearchParams(location.search);
  const utm = /^[a-zA-Z0-9_-]{1,40}$/.test(params.get('utm_source') || '') ? params.get('utm_source') : 'directo';
  const invitation = /^[a-zA-Z0-9_-]{20,128}$/.test(params.get('invite') || '') ? params.get('invite') : undefined;
  async function api(action, data = {}) {
    const response = await fetch('/api/fundador', action ? {method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf},body:JSON.stringify({action,...data})} : {credentials:'same-origin',cache:'no-store'});
    const result = await response.json().catch(() => null);
    if (!response.ok || !result?.ok) throw new Error(result?.error || 'No podemos completar esta acción ahora. Inténtalo de nuevo.');
    if (typeof result.csrfToken === 'string') csrf = result.csrfToken;
    return result;
  }
  function render(result) {
    state = result;
    const offer = result.offer;
    if (!offer || !Number.isInteger(offer.used) || offer.used < 0 || offer.used > 50 || offer.total !== 50) throw new Error('La disponibilidad aún no está confirmada.');
    $('occupied').textContent = String(offer.used);
    $('seats').value = offer.used; $('seats').hidden = false;
    $('availability').textContent = offer.available ? 'Plazas disponibles según el servidor.' : !offer.open ? 'La oferta fundador está cerrada.' : offer.used === 50 ? 'Las 50 plazas fundador ya se asignaron.' : 'Hay pagos pendientes de activación. Consulta la disponibilidad con el asesor.';
    const founderActive = result.subscription?.founder === true && result.subscription?.active === true;
    const quotedFounder = typeof result.requestedFounder === 'boolean' ? result.requestedFounder : offer.available || founderActive;
    $('price-value').textContent = quotedFounder ? 'US$10' : 'US$20'; $('saving').hidden = !quotedFounder;
    $('pay').textContent = quotedFounder ? 'Pagar por WhatsApp ↗' : 'Consultar Hashcod Pro por WhatsApp ↗';
    $('pay').disabled = false; $('redeem-button').disabled = false; $('trial').disabled = false;
    $('purchase-status').textContent = founderActive ? 'Tu renovación conserva el precio fundador mientras sigas activo.' : quotedFounder ? 'Mensual · Fundador US$10. El clic no reserva una plaza.' : 'Precio normal: US$20/mes. Consulta el plan anual con el asesor.';
    $('invite-panel').hidden = !founderActive;
  }
  async function refresh() {
    try { render(await api()); }
    catch (error) { $('occupied').textContent = '—'; $('seats').hidden = true; $('availability').textContent = 'No se pudo consultar el cupo. No mostramos cifras sin confirmar.'; $('purchase-status').textContent = error.message; $('pay').disabled = true; }
  }
  $('trial').addEventListener('click', async () => {
    if (busy) return;
    busy = true; $('trial').disabled = true;
    try { await api('trial'); location.assign('/'); }
    catch (error) { $('purchase-status').textContent = error.message; $('trial').disabled = false; }
    finally { busy = false; }
  });
  $('pay').addEventListener('click', async () => {
    if (busy) return;
    const popup = window.open('about:blank', '_blank');
    if (popup) popup.opener = null;
    busy = true; $('pay').disabled = true;
    try {
      const result = await api('register', {utm_source:utm,...(invitation ? {invite:invitation} : {})});
      const url = new URL(result.whatsappUrl);
      if (url.protocol !== 'https:' || url.hostname !== 'wa.me') throw new Error('El enlace de pago no está disponible.');
      if (popup) popup.location.replace(url.href); else location.assign(url.href);
      $('purchase-status').textContent = 'Pedido preparado. El asesor confirma el precio y el pago. Tu plaza se asigna al activar el código.';
    } catch (error) { popup?.close(); $('purchase-status').textContent = error.message; }
    finally { busy = false; $('pay').disabled = false; }
  });
  $('redeem').addEventListener('submit', async event => {
    event.preventDefault();
    if (busy || !$('redeem').reportValidity()) return;
    busy = true; $('redeem-button').disabled = true;
    try { await api('redeem',{code:$('code').value}); $('code').value = ''; $('redeem-status').textContent = 'Hashcod Pro está activo. Puedes volver a la plataforma.'; await refresh(); }
    catch(error) { $('redeem-status').textContent = error.message; }
    finally { busy = false; $('redeem-button').disabled = false; }
  });
  $('create-invite').addEventListener('click', async () => {
    $('create-invite').disabled = true;
    try {
      const result = await api('invite');
      if (typeof result.invitationUrl !== 'string') throw new Error('No se pudo crear la invitación.');
      $('invite-link').value = result.invitationUrl; $('invite-link').hidden = false;
      $('invite-status').textContent = 'Copia este enlace para compartirlo. No reserva una plaza.';
    } catch(error) { $('invite-status').textContent = error.message; }
    finally { $('create-invite').disabled = false; }
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !busy) refresh(); });
  setInterval(() => { if (!document.hidden && !busy) refresh(); }, 60000);
  refresh();
})();
