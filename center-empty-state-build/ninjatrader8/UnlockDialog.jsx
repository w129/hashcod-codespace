import React, { useEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { AlertCircle, CheckCircle2, Loader2, X } from 'lucide-react';

export const SHADOW_WHATSAPP_URL =
  'https://wa.me/18294721257?text=' +
  encodeURIComponent(
    'Hola DIKTATCART. Quiero solicitar el código de desbloqueo para Trader Assistant (NinjaTrader 8) en Hashcod Codespace.'
  );

export const PROPGUARD_WHATSAPP_URL =
  'https://wa.me/18294721257?text=' +
  encodeURIComponent(
    'Hola DIKTATCART. Quiero solicitar el código de desbloqueo para PropGuardShield (NinjaTrader 8) en Hashcod Codespace.'
  );

export const V2_WHATSAPP_URL =
  'https://wa.me/18294721257?text=' +
  encodeURIComponent(
    'Hola DIKTATCART. Quiero solicitar el código de desbloqueo para Trader Assistant V2 (NinjaTrader 8) en Hashcod Codespace.'
  );

/**
 * Icon from Charm Icons by Jay Newey
 * https://github.com/jaynewey/charm-icons/blob/main/LICENSE
 */
export function PadlockIcon({ size = 16, className = '' }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 16 16"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      <g
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.5"
      >
        <rect width="10.5" height="7.5" x="2.75" y="6.75" />
        <path d="m4.75 6.25s-1-4.5 3.25-4.5 3.25 4.5 3.25 4.5" />
      </g>
    </svg>
  );
}

/**
 * Canonical platform WhatsApp icon (shared visual mark with NotebookTool / AuthScreen).
 */
export function WhatsAppIcon({ size = 18, className = 'nt8-whatsapp-icon' }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      width={size}
      height={size}
      aria-hidden="true"
      focusable="false"
    >
      <path
        fill="#eceff1"
        d="m20.52 3.449c-2.28-2.204-5.28-3.449-8.475-3.449-9.17 0-14.928 9.935-10.349 17.838l-1.696 6.162 6.335-1.652c2.76 1.491 5.021 1.359 5.716 1.447 10.633 0 15.926-12.864 8.454-20.307z"
      />
      <path
        fill="#4caf50"
        d="m12.067 21.751-.006-.001h-.016c-3.182 0-5.215-1.507-5.415-1.594l-3.75.975 1.005-3.645-.239-.375c-.99-1.576-1.516-3.391-1.516-5.26 0-8.793 10.745-13.19 16.963-6.975 6.203 6.15 1.848 16.875-7.026 16.875z"
      />
      <path
        fill="#fafafa"
        d="m17.507 14.307-.009.075c-.301-.15-1.767-.867-2.04-.966-.613-.227-.44-.036-1.617 1.312-.175.195-.349.21-.646.075-.3-.15-1.263-.465-2.403-1.485-.888-.795-1.484-1.77-1.66-2.07-.293-.506.32-.578.878-1.634.1-.21.049-.375-.025-.524-.075-.15-.672-1.62-.922-2.206-.24-.584-.487-.51-.672-.51-.576-.05-.997-.042-1.368.344-1.614 1.774-1.207 3.604.174 5.55 2.714 3.552 4.16 4.206 6.804 5.114.714.227 1.365.195 1.88.121.574-.091 1.767-.721 2.016-1.426.255-.705.255-1.29.18-1.425-.074-.135-.27-.21-.57-.345z"
      />
    </svg>
  );
}

/**
 * Native <dialog> modal to unlock Trader Assistant & PropGuardShield (9 bars each)
 * via server-side POST /ninjatrader8/unlock.
 */
export function UnlockDialog({
  open,
  onClose,
  onUnlocked,
  targetName = 'Trader Assistant',
  targetFile = 'TraderAssistant.cs',
  whatsappUrl = SHADOW_WHATSAPP_URL,
}) {
  const reduced = useReducedMotion();
  const dialogRef = useRef(null);
  const inputRef = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  const [code, setCode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open && !el.open) {
      setError('');
      setCode('');
      try {
        el.showModal();
      } catch {
        el.setAttribute('open', '');
      }
      setTimeout(() => {
        inputRef.current?.focus();
      }, 20);
    } else if (!open && el.open) {
      el.close();
    }
  }, [open]);

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return undefined;
    const handleCancel = (event) => {
      event.preventDefault();
      closeRef.current?.();
    };
    el.addEventListener('cancel', handleCancel);
    return () => el.removeEventListener('cancel', handleCancel);
  }, []);

  const handleSubmit = async (event) => {
    event.preventDefault();
    const cleaned = code.replace(/\s+/g, '');
    if (!cleaned) {
      setError('Ingresa el código de 6 dígitos.');
      inputRef.current?.focus();
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      const response = await fetch('/ninjatrader8/unlock', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ code: cleaned }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data || !data.ok) {
        setError(
          (data && data.error) ||
            'Código incorrecto. Solicítalo por WhatsApp si no lo tienes.'
        );
        setCode('');
        setTimeout(() => {
          inputRef.current?.focus();
        }, 20);
        return;
      }
      onUnlocked?.({
        bars: Array.isArray(data.bars) ? data.bars : [],
        propGuardBars: Array.isArray(data.propGuardBars) ? data.propGuardBars : [],
      });
    } catch {
      setError('No se pudo verificar el código. Intenta nuevamente.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      id="nt8-unlock-dialog"
      className="nt8-unlock-dialog"
      aria-labelledby="nt8-unlock-title"
      aria-describedby="nt8-unlock-desc"
      onPointerDown={(event) => {
        if (event.target === dialogRef.current) {
          closeRef.current?.();
        }
      }}
    >
      {open ? (
        <motion.div
          className="nt8-unlock-card"
          initial={reduced ? false : { opacity: 0, y: 10, scale: 0.985 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={reduced ? { duration: 0 } : { duration: 0.18, ease: [0.23, 1, 0.32, 1] }}
        >
          <div className="nt8-manual-head">
            <div className="nt8-manual-head-title">
              <span className="nt8-manual-head-icon nt8-unlock-head-icon" aria-hidden="true">
                <PadlockIcon size={18} />
              </span>
              <div>
                <p className="nt8-manual-eyebrow">Acceso protegido · TOTP</p>
                <h2 id="nt8-unlock-title" className="nt8-manual-h2">
                  Desbloquear {targetName}
                </h2>
              </div>
            </div>
            <button
              type="button"
              className="nt8-manual-close"
              aria-label="Cerrar ventana de desbloqueo"
              onClick={() => closeRef.current?.()}
            >
              <X size={18} strokeWidth={1.85} aria-hidden="true" />
            </button>
          </div>

          <form className="nt8-unlock-body" onSubmit={handleSubmit}>
            <p id="nt8-unlock-desc" className="nt8-manual-intro">
              Ingresa el código de 6 dígitos para desbloquear <strong>Copiar</strong>,{' '}
              <strong>Descargar</strong> y la estructura completa de las <strong>9 barras</strong>{' '}
              de <code>{targetFile}</code> (también habilita el otro panel principal).
            </p>

            <label className="nt8-unlock-field" htmlFor="nt8-unlock-code">
              <span>Código de desbloqueo</span>
              <input
                ref={inputRef}
                id="nt8-unlock-code"
                name="code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                spellCheck={false}
                maxLength={12}
                placeholder="000000"
                value={code}
                disabled={submitting}
                onChange={(event) => {
                  const next = event.target.value.replace(/[^\d]/g, '').slice(0, 12);
                  setCode(next);
                  if (error) setError('');
                }}
              />
            </label>

            {error ? (
              <p className="nt8-unlock-error" role="alert">
                <AlertCircle size={15} strokeWidth={2} aria-hidden="true" />
                <span>{error}</span>
              </p>
            ) : null}

            <div className="nt8-unlock-actions">
              <motion.button
                type="submit"
                id="nt8-unlock-submit"
                disabled={submitting || code.length === 0}
                whileTap={reduced ? undefined : { scale: 0.98 }}
                className="nt8-btn nt8-btn--primary nt8-btn--md nt8-unlock-submit"
              >
                {submitting ? (
                  <>
                    <Loader2 size={15} className="nt8-spin" aria-hidden="true" />
                    <span>Verificando…</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 size={15} strokeWidth={2} aria-hidden="true" />
                    <span>Desbloquear</span>
                  </>
                )}
              </motion.button>
            </div>

            <div className="nt8-unlock-help">
              <span>¿No tienes el código?</span>
              <a
                href={whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="nt8-btn nt8-btn--outline nt8-btn--sm nt8-whatsapp-cta"
              >
                <WhatsAppIcon size={16} />
                <span>Solicitar por WhatsApp</span>
              </a>
            </div>
          </form>
        </motion.div>
      ) : null}
    </dialog>
  );
}
