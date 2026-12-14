import React, { useEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { AlertTriangle, CheckCircle2, FolderOpen, Terminal, Wrench, X } from 'lucide-react';
import { AnimatedSegmentedControl, CopyButton } from './AnimateUi.jsx';

const NT8_INDICATORS_PATH = 'Documentos\\NinjaTrader 8\\bin\\Custom\\Indicators\\';

const METHOD_OPTIONS = [
  { value: 'paste', label: 'Opción 1 · Copiar y pegar' },
  { value: 'file', label: 'Opción 2 · Descargar .cs' },
];

/**
 * Icon from Vadivam by Praveen Juge
 * https://github.com/praveenjuge/vadivam/blob/main/LICENSE
 */
export function ManualIcon({ size = 18, className = '' }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden="true"
      className={className}
    >
      <path
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="2"
        d="M18 18c0 2.4.352 4-1.598 4H5.75c-.413 0-.75-.373-.75-.833V5.556C5 3 5.7 2 8.2 2h9.2c1.236 0 1.6.486 1.6 1.778V16.3c0 1.106-.282 1.584-1 1.7H7.25C5.925 18 5 19.25 5 20.5"
      />
    </svg>
  );
}

/**
 * Interactive step-by-step installation manual for NinjaTrader 8 scripts.
 * Uses native <dialog> (showModal) for top-layer focus trapping, Escape handling,
 * and zero runtime <style> injection under strict nonce CSP.
 */
export function ManualDialog({ open, onClose, scriptCount = 204 }) {
  const reduced = useReducedMotion();
  const dialogRef = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const [method, setMethod] = useState('paste');

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open && !el.open) {
      try {
        el.showModal();
      } catch {
        el.setAttribute('open', '');
      }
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

  return (
    <dialog
      ref={dialogRef}
      id="nt8-manual-dialog"
      className="nt8-manual-dialog"
      aria-labelledby="nt8-manual-title"
      aria-describedby="nt8-manual-desc"
      onPointerDown={(event) => {
        if (event.target === dialogRef.current) {
          closeRef.current?.();
        }
      }}
    >
      {open ? (
        <motion.div
          className="nt8-manual-card"
          initial={reduced ? false : { opacity: 0, y: 10, scale: 0.985 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={reduced ? { duration: 0 } : { duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
        >
          <div className="nt8-manual-head">
            <div className="nt8-manual-head-title">
              <span className="nt8-manual-head-icon" aria-hidden="true">
                <ManualIcon size={20} />
              </span>
              <div>
                <p className="nt8-manual-eyebrow">Manual NinjaTrader 8 · {scriptCount} scripts</p>
                <h2 id="nt8-manual-title" className="nt8-manual-h2">
                  Cómo pegar y compilar los scripts
                </h2>
              </div>
            </div>
            <button
              type="button"
              className="nt8-manual-close"
              aria-label="Cerrar manual"
              onClick={() => closeRef.current?.()}
            >
              <X size={18} strokeWidth={1.85} aria-hidden="true" />
            </button>
          </div>

          <div className="nt8-manual-body">
            <p id="nt8-manual-desc" className="nt8-manual-intro">
              Sigue cualquiera de las dos opciones para instalar <strong>ShadowRiskControl</strong>{' '}
              (<code>RiskControlCash.cs</code>) o cualquiera de los indicadores <code>Rcc*.cs</code>{' '}
              en tu NinjaTrader 8.
            </p>

            {/* Key rule callout */}
            <div className="nt8-manual-callout" role="note">
              <AlertTriangle size={18} strokeWidth={1.9} className="nt8-manual-callout-icon" aria-hidden="true" />
              <div>
                <p className="nt8-manual-callout-title">
                  Se pegan en <strong>Indicators (Indicadores)</strong>, NO en Strategies (Estrategias)
                </p>
                <p className="nt8-manual-callout-text">
                  Todos los {scriptCount} scripts heredan de{' '}
                  <code>NinjaTrader.NinjaScript.Indicators.Indicator</code>. Si los pegas en{' '}
                  <code>Strategies</code>, NinjaTrader dará error al compilar.
                </p>
              </div>
            </div>

            {/* Method switcher */}
            <div className="nt8-manual-tabs">
              <AnimatedSegmentedControl
                layoutId="nt8-manual-method-pill"
                value={method}
                onChange={setMethod}
                options={METHOD_OPTIONS}
                ariaLabel="Método de instalación en NinjaTrader 8"
              />
            </div>

            {method === 'paste' ? (
              <ol className="nt8-manual-steps">
                <li>
                  <span className="nt8-manual-step-badge">01</span>
                  <div>
                    <strong>Abre el NinjaScript Editor</strong>
                    <p>
                      En el <strong>Control Center</strong> de NinjaTrader 8 ve al menú superior:{' '}
                      <code>New → NinjaScript Editor</code>.
                    </p>
                  </div>
                </li>
                <li>
                  <span className="nt8-manual-step-badge">02</span>
                  <div>
                    <strong>Crea el archivo dentro de Indicators</strong>
                    <p>
                      En el panel derecho (<strong>NinjaScript Explorer</strong>), haz clic derecho
                      sobre la carpeta <strong>Indicators</strong> → <code>New Indicator...</code>.
                    </p>
                  </div>
                </li>
                <li>
                  <span className="nt8-manual-step-badge">03</span>
                  <div>
                    <strong>Pon el nombre exacto de la clase (sin .cs)</strong>
                    <p>
                      Para <strong>ShadowRiskControl</strong> escribe exactamente{' '}
                      <code>RiskControlCash</code>. Para cualquier otro indicador escribe el nombre
                      del archivo sin extensión (por ejemplo <code>RccSuperTrend</code> o{' '}
                      <code>RccVwapBands</code>) y pulsa <strong>Generate / Finish</strong>.
                    </p>
                  </div>
                </li>
                <li>
                  <span className="nt8-manual-step-badge">04</span>
                  <div>
                    <strong>Borra la plantilla, pega el script y compila con F5</strong>
                    <p>
                      Dentro del editor pulsa <code>Ctrl + A</code> y <code>Supr</code> para borrar
                      todo el código generado por defecto, pega (<code>Ctrl + V</code>) el script
                      copiado desde esta página y pulsa <strong>F5 (Compile)</strong>.
                    </p>
                  </div>
                </li>
              </ol>
            ) : (
              <div className="nt8-manual-file-box">
                <ol className="nt8-manual-steps">
                  <li>
                    <span className="nt8-manual-step-badge">01</span>
                    <div>
                      <strong>Descarga el archivo .cs</strong>
                      <p>
                        Pulsa el botón <strong>Descargar</strong> en la tarjeta del script que
                        quieres instalar (por ejemplo <code>RiskControlCash.cs</code>).
                      </p>
                    </div>
                  </li>
                  <li>
                    <span className="nt8-manual-step-badge">02</span>
                    <div>
                      <strong>Guárdalo en la carpeta Indicators de NinjaTrader 8</strong>
                      <p>
                        Copia el archivo <code>.cs</code> directamente en esta ruta de Windows:
                      </p>
                    </div>
                  </li>
                </ol>

                <div className="nt8-manual-path-row">
                  <div className="nt8-manual-path-code">
                    <FolderOpen size={15} strokeWidth={1.85} aria-hidden="true" />
                    <code>{NT8_INDICATORS_PATH}</code>
                  </div>
                  <CopyButton
                    text={NT8_INDICATORS_PATH}
                    label="Copiar ruta"
                    copiedLabel="Ruta copiada"
                    variant="outline"
                    size="sm"
                    ariaLabel="Copiar ruta de carpeta Indicators de NinjaTrader 8"
                  />
                </div>

                <ol className="nt8-manual-steps" start={3}>
                  <li>
                    <span className="nt8-manual-step-badge">03</span>
                    <div>
                      <strong>Compila con F5</strong>
                      <p>
                        Abre <code>Control Center → New → NinjaScript Editor</code> y pulsa{' '}
                        <strong>F5 (Compile)</strong>. NinjaTrader compilará todos los{' '}
                        <code>.cs</code> de la carpeta juntos.
                      </p>
                    </div>
                  </li>
                </ol>
              </div>
            )}

            {/* Activate on chart */}
            <div className="nt8-manual-section">
              <h3 className="nt8-manual-h3">
                <CheckCircle2 size={16} strokeWidth={1.9} aria-hidden="true" />
                Activar el indicador en el gráfico
              </h3>
              <ol className="nt8-manual-compact-list">
                <li>
                  Haz clic derecho sobre tu gráfico y elige <strong>Indicators...</strong> (atajo:{' '}
                  <code>Ctrl + I</code>).
                </li>
                <li>
                  Busca <strong>ShadowRiskControl</strong> (o el indicador <code>RCC...</code> que
                  instalaste), pulsa <strong>Add</strong> y luego <strong>OK</strong>.
                </li>
                <li>
                  Prueba siempre primero en tu cuenta de simulación <strong>Sim101</strong> antes de
                  operar en real.
                </li>
              </ol>
            </div>

            {/* Troubleshooting */}
            <div className="nt8-manual-section">
              <h3 className="nt8-manual-h3">
                <Wrench size={16} strokeWidth={1.9} aria-hidden="true" />
                Solución rápida de errores frecuentes
              </h3>
              <dl className="nt8-manual-faq">
                <dt>Lo pegué en Strategies y no compila</dt>
                <dd>
                  Elimina el archivo de <code>Custom\Strategies\</code>, créalo dentro de{' '}
                  <code>Custom\Indicators\</code> y vuelve a pulsar <strong>F5</strong>.
                </dd>
                <dt>Error de clase o nombre de archivo</dt>
                <dd>
                  El nombre del archivo debe coincidir con la clase del código (por ejemplo,{' '}
                  <strong>ShadowRiskControl</strong> usa el archivo <code>RiskControlCash.cs</code>).
                </dd>
                <dt>Quedó código duplicado o llaves de más</dt>
                <dd>
                  Selecciona todo con <code>Ctrl + A</code> y bórralo por completo antes de pegar el
                  script.
                </dd>
                <dt>Se abre el cuadro "Press esc to cancel" (All / Crypto / Future) al escribir</dt>
                <dd>
                  Es el buscador rápido de instrumentos del gráfico de NinjaTrader 8 cuando escribes
                  fuera de una caja de texto o las teclas rebotan al gráfico. Pulsa{' '}
                  <strong>Esc</strong> para cerrarlo; la última versión de{' '}
                  <strong>ShadowRiskControl</strong> ya captura el foco y bloquea el rebote de
                  teclas en todos sus campos.
                </dd>
                <dt>No aparece en la lista de Indicators</dt>
                <dd>
                  Pulsa <strong>F5</strong> en NinjaScript Editor y revisa la tabla inferior de
                  errores: si otro indicador viejo tiene errores de compilación, NinjaTrader pausa
                  la carga de nuevos scripts hasta corregirlo.
                </dd>
              </dl>
            </div>
          </div>

          <div className="nt8-manual-footer">
            <span className="nt8-manual-footer-note">
              <Terminal size={13} strokeWidth={1.9} aria-hidden="true" />
              Carpeta: <code>Custom\Indicators\</code> · Compilar: <code>F5</code>
            </span>
            <button
              type="button"
              className="nt8-btn nt8-btn--primary nt8-btn--sm"
              onClick={() => closeRef.current?.()}
            >
              Entendido
            </button>
          </div>
        </motion.div>
      ) : null}
    </dialog>
  );
}
