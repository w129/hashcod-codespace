import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import type { Transition } from 'motion/react';
import { Accordion } from 'radix-ui';
import { AlertCircle, Check, ChevronDown, Copy, Loader2 } from 'lucide-react';

const COPY_EASE = [0.23, 1, 0.32, 1] as [number, number, number, number];
const TAP_SPRING: Transition = { type: 'spring', stiffness: 550, damping: 30 };
const PILL_SPRING: Transition = { type: 'spring', stiffness: 360, damping: 32 };
const UNFOLD_TRANSITION: Transition = { duration: 0.28, ease: [0.23, 1, 0.32, 1] };

async function writeClipboard(text: string) {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    await navigator.clipboard.writeText(text);
    return;
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  const ok = document.execCommand('copy');
  area.remove();
  if (!ok) {
    throw new Error('copy-failed');
  }
}

/**
 * Animate UI CopyButton primitive:
 * - Blur-swap transition (Copy -> Check) over 0.15s with ease-out [0.23, 1, 0.32, 1]
 * - Tactile press spring (tapScale 0.97, stiffness 550, damping 30)
 * - Supports either static `text` or remote `fetchUrl` (preserving `data-copy-file`)
 */
export function CopyButton({
  text,
  fetchUrl,
  fetchJsonUrl,
  label = 'Copiar',
  copiedLabel = 'Copiado',
  errorLabel = 'Error al copiar',
  variant = 'outline',
  size = 'md',
  delay = 1500,
  id,
  className = '',
  ariaLabel,
  onCopied,
}: {
  text?: string;
  fetchUrl?: string;
  fetchJsonUrl?: string;
  label?: string;
  copiedLabel?: string;
  errorLabel?: string;
  variant?: string;
  size?: string;
  delay?: number;
  id?: string;
  className?: string;
  ariaLabel?: string;
  onCopied?: (...args: any[]) => void;
}) {
  const reduced = useReducedMotion();
  const [status, setStatus] = useState('idle'); // idle | loading | copied | error
  const timerRef = useRef(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, []);

  const scheduleReset = useCallback(() => {
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      setStatus('idle');
    }, delay);
  }, [delay]);

  const handleClick = useCallback(async () => {
    if (status === 'loading') return;
    try {
      let content = text;
      if (content === undefined && (fetchJsonUrl || fetchUrl)) {
        setStatus('loading');
        if (fetchJsonUrl) {
          const res = await fetch(fetchJsonUrl, { headers: { Accept: 'application/json' } });
          if (!res.ok) throw new Error('status-' + res.status);
          const data = await res.json();
          if (!data || !data.ok || typeof data.code !== 'string') throw new Error('bad-payload');
          content = data.code;
        } else {
          const res = await fetch(fetchUrl, { headers: { Accept: 'text/plain' } });
          if (!res.ok) throw new Error('status-' + res.status);
          content = await res.text();
        }
      }
      await writeClipboard(String(content ?? ''));
      setStatus('copied');
      if (typeof onCopied === 'function') onCopied();
      scheduleReset();
    } catch (_) {
      setStatus('error');
      scheduleReset();
    }
  }, [fetchJsonUrl, fetchUrl, onCopied, scheduleReset, status, text]);

  const iconMotion = reduced
    ? {
        initial: { opacity: 0 },
        animate: { opacity: 1 },
        exit: { opacity: 0 },
        transition: { duration: 0.12 },
      }
    : {
        initial: { opacity: 0, scale: 0.5, filter: 'blur(2px)' },
        animate: { opacity: 1, scale: 1, filter: 'blur(0px)' },
        exit: { opacity: 0, scale: 0.5, filter: 'blur(2px)' },
        transition: { duration: 0.15, ease: COPY_EASE },
      };

  const currentLabel =
    status === 'loading'
      ? 'Copiando…'
      : status === 'copied'
        ? copiedLabel
        : status === 'error'
          ? errorLabel
          : label;

  return (
    <motion.button
      type="button"
      id={id}
      data-copy-file={fetchUrl || undefined}
      data-copied={status === 'copied' ? 'true' : undefined}
      data-state={status}
      disabled={status === 'loading'}
      aria-label={ariaLabel || currentLabel}
      onClick={handleClick}
      whileTap={reduced ? undefined : { scale: 0.97 }}
      transition={TAP_SPRING}
      className={`nt8-btn nt8-btn--${variant} nt8-btn--${size} ${className}`.trim()}
    >
      <span className="nt8-copy-icon" aria-hidden="true">
        <AnimatePresence mode="wait" initial={false}>
          {status === 'loading' ? (
            <motion.span key="loading" className="nt8-icon-slot" {...iconMotion}>
              <Loader2 size={14} strokeWidth={2} className="nt8-spin" />
            </motion.span>
          ) : status === 'copied' ? (
            <motion.span key="copied" className="nt8-icon-slot" {...iconMotion}>
              <Check size={14} strokeWidth={2.2} />
            </motion.span>
          ) : status === 'error' ? (
            <motion.span key="error" className="nt8-icon-slot" {...iconMotion}>
              <AlertCircle size={14} strokeWidth={2} />
            </motion.span>
          ) : (
            <motion.span key="idle" className="nt8-icon-slot" {...iconMotion}>
              <Copy size={14} strokeWidth={1.85} />
            </motion.span>
          )}
        </AnimatePresence>
      </span>
      <span className="nt8-btn-label">{currentLabel}</span>
    </motion.button>
  );
}

/**
 * Animate UI sliding highlight pill tabs:
 * - Gliding `layoutId` surface on spring (stiffness 360, damping 32)
 * - Supports keyboard ArrowLeft / ArrowRight / Home / End
 */
export function AnimatedSegmentedControl({
  options,
  value,
  onChange,
  layoutId,
  ariaLabel,
  buttonDataAttr,
  className = '',
}: {
  options: any[];
  value: any;
  onChange: (value: any) => void;
  layoutId: string;
  ariaLabel?: string;
  buttonDataAttr?: string;
  className?: string;
}) {
  const reduced = useReducedMotion();
  const listRef = useRef(null);

  const handleKeyDown = (event, index) => {
    let next = null;
    if (event.key === 'ArrowRight') next = (index + 1) % options.length;
    else if (event.key === 'ArrowLeft') next = (index - 1 + options.length) % options.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = options.length - 1;
    if (next === null) return;
    event.preventDefault();
    onChange(options[next].value);
    const buttons = listRef.current?.querySelectorAll('button');
    buttons?.[next]?.focus();
  };

  return (
    <div
      ref={listRef}
      className={`nt8-segmented ${className}`.trim()}
      role="group"
      aria-label={ariaLabel}
    >
      {options.map((option, index) => {
        const active = option.value === value;
        const extraProps = buttonDataAttr ? { [buttonDataAttr]: option.value } : {};
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active ? 'true' : 'false'}
            data-state={active ? 'active' : 'inactive'}
            className={`nt8-segmented-btn ${active ? 'is-active' : ''}`}
            onClick={() => onChange(option.value)}
            onKeyDown={(e) => handleKeyDown(e, index)}
            {...extraProps}
          >
            {active && (
              <motion.span
                layoutId={layoutId}
                className="nt8-segmented-pill"
                transition={reduced ? { duration: 0 } : PILL_SPRING}
                aria-hidden="true"
              />
            )}
            <span className="nt8-segmented-label">
              {option.label}
              {option.count !== undefined && (
                <span className="nt8-segmented-count">{option.count}</span>
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * Animate UI Accordion built on Radix UI Accordion + Motion height/blur unfold.
 */
export function AnimatedCodeAccordion({ items, openValues, onValueChange }) {
  const reduced = useReducedMotion();

  return (
    <Accordion.Root
      type="multiple"
      value={openValues}
      onValueChange={onValueChange}
      className="nt8-accordion"
    >
      {items.map((bar) => {
        const value = `bar-${bar.n}`;
        const isOpen = openValues.includes(value);
        const indexLabel = String(bar.n).padStart(2, '0');
        return (
          <Accordion.Item key={value} value={value} className="nt8-acc-item bar">
            <Accordion.Header className="nt8-acc-header">
              <Accordion.Trigger className="nt8-acc-trigger">
                <span className="nt8-acc-index">{indexLabel}</span>
                <span className="nt8-acc-meta">
                  <strong className="nt8-acc-title">{bar.title}</strong>
                  <span className="nt8-acc-about">{bar.about}</span>
                </span>
                <span className="nt8-acc-lines" aria-hidden="true">
                  {bar.lineCount} líneas
                </span>
                <motion.span
                  className="nt8-acc-chevron"
                  animate={{ rotate: isOpen ? 180 : 0 }}
                  transition={reduced ? { duration: 0 } : { duration: 0.22, ease: COPY_EASE }}
                  aria-hidden="true"
                >
                  <ChevronDown size={16} strokeWidth={1.85} />
                </motion.span>
              </Accordion.Trigger>
            </Accordion.Header>

            <Accordion.Content forceMount asChild>
              <AnimatePresence initial={false}>
                {isOpen && (
                  <motion.div
                    key="content"
                    className="nt8-acc-content-wrap"
                    initial={
                      reduced
                        ? { opacity: 0 }
                        : { height: 0, opacity: 0, filter: 'blur(2px)' }
                    }
                    animate={
                      reduced
                        ? { opacity: 1 }
                        : { height: 'auto', opacity: 1, filter: 'blur(0px)' }
                    }
                    exit={
                      reduced
                        ? { opacity: 0 }
                        : { height: 0, opacity: 0, filter: 'blur(2px)' }
                    }
                    transition={reduced ? { duration: 0.12 } : UNFOLD_TRANSITION}
                  >
                    <div className="nt8-acc-body">
                      <div className="nt8-code-toolbar">
                        <span className="nt8-code-region">
                          #region Barra {bar.n} — {bar.title}
                        </span>
                        <CopyButton
                          text={bar.code}
                          label="Copiar bloque"
                          copiedLabel="Bloque copiado"
                          variant="outline"
                          size="sm"
                        />
                      </div>
                      <pre className="nt8-code-pre">
                        <code>{bar.code}</code>
                      </pre>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </Accordion.Content>
          </Accordion.Item>
        );
      })}
    </Accordion.Root>
  );
}

/**
 * Animated value readout (Animate UI sliding/blur number feedback)
 */
export function AnimatedValue({ value, className = '', id }: { value: React.ReactNode; className?: string; id?: string }) {
  const reduced = useReducedMotion();
  return (
    <span id={id} className={`nt8-anim-val ${className}`.trim()}>
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span
          key={String(value)}
          initial={reduced ? { opacity: 0 } : { opacity: 0, y: 6, filter: 'blur(2px)' }}
          animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
          exit={reduced ? { opacity: 0 } : { opacity: 0, y: -6, filter: 'blur(2px)' }}
          transition={reduced ? { duration: 0.1 } : { duration: 0.18, ease: COPY_EASE }}
          className="nt8-anim-val-inner"
        >
          {value}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}
