import React, { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AFFILIATE_PARTNERS, checkoutOrder, formatCedula, formatUsd, partnerDiscount, PLAN_PRICES } from './checkout-data';
import CodecPreview from './CodecPreview';
import CheckoutFaq from './CheckoutFaq';
import HashcodLogo from './HashcodLogo';
import './entry-checkout.css';

function Brand() {
  return <div className="hco-brand"><HashcodLogo className="hco-brand-logo" /></div>;
}
function WhatsappIcon() {
  return <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38a9.9 9.9 0 004.74 1.21h.01c5.46 0 9.91-4.45 9.91-9.91 0-2.65-1.03-5.14-2.9-7.01A9.82 9.82 0 0012.04 2zm0 18.15h-.01a8.2 8.2 0 01-4.19-1.15l-.3-.18-3.12.82.83-3.04-.2-.31a8.2 8.2 0 01-1.26-4.38c0-4.54 3.7-8.24 8.25-8.24 2.2 0 4.27.86 5.82 2.42a8.18 8.18 0 012.41 5.83c0 4.54-3.7 8.23-8.23 8.23zm4.52-6.16c-.25-.12-1.47-.72-1.69-.81-.23-.08-.39-.12-.56.12-.17.25-.64.81-.78.97-.14.17-.29.19-.54.06-.25-.12-1.05-.39-2-1.23-.74-.66-1.23-1.47-1.38-1.72-.14-.25-.02-.38.11-.5.11-.11.25-.29.37-.43.12-.14.17-.25.25-.41.08-.17.04-.31-.02-.43-.06-.12-.56-1.34-.76-1.84-.2-.48-.41-.42-.56-.43h-.48c-.17 0-.43.06-.66.31-.22.25-.86.85-.86 2.07 0 1.22.89 2.4 1.01 2.56.12.17 1.75 2.67 4.23 3.74.59.26 1.05.41 1.41.52.59.19 1.13.16 1.56.1.48-.07 1.47-.6 1.67-1.18.21-.58.21-1.07.14-1.18-.06-.1-.22-.16-.47-.28z" /></svg>;
}
function DominicanFlag() {
  return <svg width="24" height="16" viewBox="0 0 24 16" aria-hidden="true"><rect width="24" height="16" fill="#fff" /><rect width="10" height="6.5" fill="#002D62" /><rect x="14" width="10" height="6.5" fill="#CE1126" /><rect y="9.5" width="10" height="6.5" fill="#CE1126" /><rect x="14" y="9.5" width="10" height="6.5" fill="#002D62" /></svg>;
}
// Official Railway mark (simpleicons.org); the referral link earns Hashcod a commission but never changes the price or the account above it.
function RailwayIcon() {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false"><path d="M.113 10.27A13.026 13.026 0 000 11.48h18.23c-.064-.125-.15-.237-.235-.347-3.117-4.027-4.793-3.677-7.19-3.78-.8-.034-1.34-.048-4.524-.048-1.704 0-3.555.005-5.358.01-.234.63-.459 1.24-.567 1.737h9.342v1.216H.113v.002zm18.26 2.426H.009c.02.326.05.645.094.961h16.955c.754 0 1.179-.429 1.315-.96zm-17.318 4.28s2.81 6.902 10.93 7.024c4.855 0 9.027-2.883 10.92-7.024H1.056zM11.988 0C7.5 0 3.593 2.466 1.531 6.108l4.75-.005v-.002c3.71 0 3.849.016 4.573.047l.448.016c1.563.052 3.485.22 4.996 1.364.82.621 2.007 1.99 2.712 2.965.654.902.842 1.94.396 2.934-.408.914-1.289 1.458-2.353 1.458H.391s.099.42.249.886h22.748A12.026 12.026 0 0024 12.005C24 5.377 18.621 0 11.988 0z" /></svg>;
}
// Official ElevenLabs wordmark (logo the owner supplied). It already spells the name, so the button shows no separate text label next to it.
// Same rule as Railway: the link only may earn a commission; it never changes the price or the account above it.
function ElevenLabsIcon() {
  return <svg viewBox="0 0 694 90" fill="currentColor" aria-hidden="true" focusable="false"><path d="M248.261 22.1901H230.466L251.968 88.5124H271.123L292.625 22.1901H274.83L261.365 72.1488L248.261 22.1901Z" /><path d="M0 0H18.413V88.5124H0V0Z" /><path d="M36.5788 0H54.9917V88.5124H36.5788V0Z" /><path d="M73.1551 0H127.652V14.7521H91.568V35.8264H125.181V50.5785H91.568V73.7603H127.652V88.5124H73.1551V0Z" /><path d="M138.896 0H156.32V88.5124H138.896V0Z" /><path d="M166.824 55.2893C166.824 31.1157 178.811 20.7025 197.471 20.7025C216.131 20.7025 226.759 30.9917 226.759 55.5372V59.5041H184.001C184.619 73.8843 188.944 78.719 197.224 78.719C203.773 78.719 207.851 74.876 208.593 68.1818H226.017C224.905 82.8099 212.795 90 197.224 90C177.452 90 166.824 79.4628 166.824 55.2893ZM209.582 47.9752C208.717 35.8264 204.515 31.8595 197.224 31.8595C189.933 31.8595 185.36 35.9504 184.125 47.9752H209.582Z" /><path d="M295.962 55.2893C295.962 31.1157 307.949 20.7025 326.609 20.7025C345.269 20.7025 355.897 30.9917 355.897 55.5372V59.5041H313.139C313.757 73.8843 318.082 78.719 326.362 78.719C332.911 78.719 336.989 74.876 337.731 68.1818H355.155C354.043 82.8099 341.932 90 326.362 90C306.589 90 295.962 79.4628 295.962 55.2893ZM338.719 47.9752C337.854 35.8264 333.653 31.8595 326.362 31.8595C319.071 31.8595 314.498 35.9504 313.263 47.9752H338.719Z" /><path d="M438.443 0H456.856V73.7603H491.457V88.5124H438.443V0Z" /><path fillRule="evenodd" clipRule="evenodd" d="M495.783 55.2893C495.783 30 507.399 20.7025 522.352 20.7025C529.766 20.7025 536.563 24.9174 539.282 29.3802V22.1901H557.077V88.5124H539.776V80.7025C537.181 85.9091 529.89 90 521.857 90C506.04 90 495.783 79.8347 495.783 55.2893ZM526.924 33.719C535.574 33.719 540.27 40.2893 540.27 55.2893C540.27 70.2893 535.574 76.9835 526.924 76.9835C518.274 76.9835 513.331 70.2893 513.331 55.2893C513.331 40.2893 518.274 33.719 526.924 33.719Z" /><path fillRule="evenodd" clipRule="evenodd" d="M587.847 80.7025V88.5124H570.547V0H587.971V29.3802C590.937 24.7934 597.857 20.7025 605.272 20.7025C619.854 20.7025 631.47 30 631.47 55.2893C631.47 80.5785 620.101 90 604.901 90C596.869 90 590.319 85.9091 587.847 80.7025ZM600.329 33.843C608.979 33.843 613.922 40.2893 613.922 55.2893C613.922 70.2893 608.979 76.9835 600.329 76.9835C591.678 76.9835 586.982 70.2893 586.982 55.2893C586.982 40.2893 591.678 33.843 600.329 33.843Z" /><path d="M638.638 68.8017H656.062C656.309 75.7438 660.016 79.0909 666.566 79.0909C673.115 79.0909 676.823 76.1157 676.823 70.9091C676.823 66.1983 673.981 64.4628 667.802 62.9752L662.488 61.6116C647.412 57.7686 639.873 53.6777 639.873 41.157C639.873 28.6364 651.49 20.7025 666.319 20.7025C681.148 20.7025 692.394 26.5289 692.888 40.2893H675.463C675.093 34.2149 671.385 31.6116 666.072 31.6116C660.758 31.6116 657.05 34.2149 657.05 39.1736C657.05 43.7603 660.016 45.4959 665.207 46.7355L670.644 48.0992C684.979 51.6942 694 55.2893 694 68.6777C694 82.0661 682.137 90 666.072 90C648.647 90 639.008 83.4297 638.638 68.8017Z" /><path d="M384.072 49.4628C384.072 39.0496 389.015 33.3471 396.677 33.3471C402.979 33.3471 406.563 37.314 406.563 45.8678V88.5124H423.987V43.1405C423.987 27.7686 415.337 20.7025 402.732 20.7025C394.205 20.7025 387.162 25.0413 384.072 30.7438V22.1901H366.401V88.5124H384.072V49.4628Z" /></svg>;
}
const PARTNER_ICON = { railway: RailwayIcon, elevenlabs: ElevenLabsIcon };
const PARTNER_WORDMARK = { elevenlabs: true };   // true: the icon already spells the name, so the button shows no separate text label

export default function EntryCheckout({ onEnter, onVerify, reference = '', busy = false, error = '' }) {
  const [yearly, setYearly] = useState(false), [rd, setRd] = useState(true);
  const [cedula, setCedula] = useState(''), [fiscal, setFiscal] = useState(false), [partners, setPartners] = useState({});
  const [otp, setOtp] = useState(''), [otpMessage, setOtpMessage] = useState('');
  const root = useRef(null), back = useRef(null), identity = useRef(null);
  const order = checkoutOrder({ yearly, rd, cedula, fiscal, reference, partners });
  const setPartner = (key, value) => setPartners(ps => ({ ...ps, [key]: value }));
  const discounted = Object.keys(order.partners).length > 0;
  async function verify() {
    setOtpMessage('');
    try { await onVerify(otp); setOtp(''); }
    catch (e) { setOtpMessage(e.message); }
  }
  useLayoutEffect(() => {
    const oldFocus = document.activeElement;
    const targets = [...document.querySelectorAll('body > main, body > footer, .code-access-root')];
    const prior = targets.map(n => n.inert);
    targets.forEach(n => { n.inert = true; });
    document.body.classList.add('hco-open'); back.current?.focus();
    return () => {
      document.body.classList.remove('hco-open');
      targets.forEach((n, i) => { n.inert = prior[i]; });
      oldFocus?.focus?.();
    };
  }, []);
  const keyDown = event => {
    if (event.key === 'Escape') { event.preventDefault(); if (!busy) onEnter(); return; }
    if (event.key !== 'Tab') return;
    const nodes = [...root.current.querySelectorAll('button,input,a[href]')].filter(n => !n.disabled && n.offsetParent !== null);
    if (event.shiftKey && document.activeElement === nodes[0]) { event.preventDefault(); nodes.at(-1)?.focus(); }
    else if (!event.shiftKey && document.activeElement === nodes.at(-1)) { event.preventDefault(); nodes[0]?.focus(); }
  };
  return createPortal(<div id="hashcodEntryCheckout" className="hco-backdrop">
    <section ref={root} className="hco-checkout" role="dialog" aria-modal="true" aria-labelledby="hco-title" onKeyDown={keyDown}>
      <aside className="hco-summary" aria-label="Resumen de la suscripción">
        <div className="hco-header"><button ref={back} type="button" aria-label="Volver" className="hco-back" onClick={onEnter} disabled={busy}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6" /></svg>
        </button><Brand /></div>
        <div className="hco-pricing">
          <div className="hco-pricing-head"><span>Suscribirse a Hashcod Pro</span>
            <div className="hco-partner-links">{AFFILIATE_PARTNERS.map(p => { const Icon = PARTNER_ICON[p.key]; return <a key={p.key} className="hco-railway" href={p.url} target="_blank" rel="noopener noreferrer" aria-label={`${p.label} (enlace de Hashcod)`} title={p.label}><Icon />{!PARTNER_WORDMARK[p.key] && <span>{p.label}</span>}</a>; })}</div>
          </div>
          <div>{discounted && <s className="hco-price-was">{order.planAmount}</s>}<strong>{order.amount}</strong><span>{yearly ? 'por año' : 'por mes'}</span></div>
          <p className="hco-first-payment">Incluye primera tokenización y certificado PSOT</p>
          {AFFILIATE_PARTNERS.map(p => p.plans
            ? <div key={p.key} className="hco-railway-plan"><label htmlFor={`hco-plan-${p.key}`}>Ya me suscribí a {p.label}: ¿con qué plan?</label>
                <select id={`hco-plan-${p.key}`} value={partners[p.key] || ''} onChange={e => setPartner(p.key, e.target.value || undefined)}>
                  <option value="">No me he suscrito</option>
                  {p.plans.map(pl => <option key={pl.key} value={pl.key}>{pl.label} (−{pl.discount * 100}%)</option>)}
                </select></div>
            : <label key={p.key} className="hco-railway-discount"><input type="checkbox" checked={!!partners[p.key]} onChange={e => setPartner(p.key, e.target.checked || undefined)} />
                Ya me suscribí a {p.label} con este enlace (−{p.discount * 100}%)</label>)}
          {discounted && <p className="hco-railway-note">El asesor comprueba tu registro en el panel correspondiente antes de confirmar el precio con descuento.</p>}
        </div>
        <div className="hco-billing" role="group" aria-label="Facturación">
          <button type="button" aria-pressed={!yearly} onClick={() => setYearly(false)}>Mensual</button>
          <button type="button" aria-pressed={yearly} onClick={() => setYearly(true)}>Anual · −20%</button>
        </div>
        <div className="hco-totals"><div><span><strong>Hashcod Pro</strong><small>Acceso completo a la plataforma, IA y almacenamiento en la nube</small></span><span>{order.planAmount}</span></div>
          <div><span><strong>Primera tokenización</strong><small>Incluida en Hashcod Pro</small></span><span>Incluida</span></div>
          <div className="hco-totals-note"><span><strong>Certificado PSOT</strong><small>Comprobante de registro incluido en Hashcod Pro</small></span><span>Incluido</span></div>
          {AFFILIATE_PARTNERS.filter(p => order.partners[p.key]).map(p => <div key={p.key}><span><strong>Descuento {p.label}</strong><small>El asesor lo confirma antes de emitir el código</small></span><span>−{partnerDiscount(p, order.partners[p.key]) * 100}%</span></div>)}
          <div><strong>Total a pagar hoy</strong><strong>{order.amount}</strong></div></div>
        <div className="hco-benefits"><strong>Qué incluye</strong><ul><li>Acceso a la Toolbook</li><li>Permiso de IA y Prueba Sellada de Objeto y Tiempo (PSOT)</li><li>Uso de las Herramientas</li><li>+20 solicitudes /mes <small>(25 solicitudes al mes)</small></li></ul></div>
        <CodecPreview />
        <CheckoutFaq />
        <div className="hco-summary-footer"><span>Cancela cuando quieras</span><span aria-hidden="true">·</span><span>Confirmación directa por WhatsApp</span></div>
      </aside>
      <div className="hco-form"><div className="hco-form-inner">
        <h1 id="hco-title">Pagar por WhatsApp</h1>
        <div className="hco-field"><label htmlFor="hco-cedula">Número de cédula</label>
          <input ref={identity} id="hco-cedula" inputMode="numeric" autoComplete="off" maxLength={13} placeholder="000-0000000-0" value={cedula} aria-describedby="hco-cedula-hint" aria-invalid={rd && cedula.length > 0 && !order.valid} onChange={e => setCedula(formatCedula(e.target.value))} />
          <small id="hco-cedula-hint">{rd ? order.valid ? 'Formato completo: 11 dígitos. No verifica tu identidad.' : 'Requerida para facturar en RD: 11 dígitos.' : 'No se requiere para otro país; no se incluye en el mensaje.'}</small>
        </div>
        <div className="hco-field" role="group" aria-label="País de facturación"><span>País de facturación</span><div className="hco-choice">
          <button type="button" aria-pressed={rd} onClick={() => setRd(true)}><DominicanFlag />República Dominicana</button>
          <button type="button" aria-pressed={!rd} onClick={() => setRd(false)}>Otro país</button>
        </div></div>
        <ol className="hco-steps">{[
          'Pulsa el botón: se abre WhatsApp con tu pedido ya escrito (plan, período, país y total).',
          'Envía el mensaje. Un asesor de Hashcod te responde con las instrucciones de pago.',
          'Al confirmar tu pago, el asesor te envía un código. Valídalo aquí para activar tu suscripción.',
        ].map((text, i) => <li key={text}><span>{i + 1}</span><p>{text}</p></li>)}</ol>
        <a className="hco-pay" href={reference ? order.href : undefined} aria-disabled={!order.valid || !reference} target="_blank" rel="noopener noreferrer" onClick={e => { if (!order.valid || !reference) { e.preventDefault(); identity.current?.focus(); } }}><WhatsappIcon />Pagar {order.amount} por WhatsApp</a>
        <div className="hco-verification hco-field"><label htmlFor="hco-otp">Código de verificación del pago</label>
          <p>Después de pagar, el asesor te enviará por WhatsApp un código de 6 dígitos. Escríbelo aquí para activar tu suscripción. Caduca en 15 minutos y solo funciona en esta sesión.</p>
          <input id="hco-otp" inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="······" value={otp} onChange={e => { setOtp(e.target.value.replace(/\D/g, '').slice(0, 6)); setOtpMessage(''); }} />
          <button type="button" className="hco-verify" disabled={otp.length !== 6 || busy || !reference} onClick={verify}>{busy ? 'Verificando…' : 'Verificar pago'}</button>
          <span className="hco-otp-status" role="status">{otpMessage || (otp.length > 0 && otp.length < 6 ? `Faltan ${6 - otp.length} dígitos.` : '')}</span>
        </div>
        <div className="hco-field hco-fiscal" role="group" aria-label="Comprobante fiscal"><span>¿Quieres comprobante fiscal?</span><div className="hco-choice">
          <button type="button" aria-pressed={fiscal} onClick={() => setFiscal(true)}>Sí</button>
          <button type="button" aria-pressed={!fiscal} onClick={() => setFiscal(false)}>No</button>
        </div><small>{fiscal ? 'Se solicitará con tu pedido. El asesor te pedirá por WhatsApp los datos para emitirlo.' : 'Se emitirá solo el recibo de pago, sin comprobante fiscal.'}</small></div>
        <div className="hco-divider"><span />o<span /></div>
        <button type="button" className="hco-free" onClick={onEnter} disabled={busy}>{busy ? 'Entrando…' : 'Entrar Gratis'}</button>
        <p className="hco-free-note">El acceso gratuito permite explorar la presentación y los planes. Toolbook, herramientas, nube y PSOT requieren un código de pago válido.</p>
        {error && <p className="hco-error" role="alert">{error}</p>}
        <p className="hco-knowledge">¿No tienes dinero para pagar? ¡Paga con tu conocimiento en el área de software!</p>
        <p className="hco-privacy">La cédula se pide para la coordinación de facturación y solo se incluye en el mensaje de WhatsApp si seleccionas República Dominicana. No se guarda en la plataforma. No pedimos datos de tarjeta y nunca compartas contraseñas por WhatsApp.</p>
        <a className="hco-policy" href="/privacy" target="_blank" rel="noopener noreferrer">Use and Privacy Policy</a>
        <div className="hco-domain"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></svg>hashcodcodespace.dev</div>
        <div className="hco-business"><span>RNC: <strong>402-0936929-3</strong></span><span>Registro Mercantil: <strong>3323LV-PF</strong></span></div>
      </div></div>
    </section>
  </div>, document.body);
}

