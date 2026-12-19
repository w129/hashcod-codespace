import React, { useCallback, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  ArrowDownToLine,
  BookMarked,
  Code2,
  Copy,
  FileCode2,
  Layers,
  Loader2,
  X,
} from 'lucide-react';
import { CopyButton } from './AnimateUi.tsx';
import { PadlockIcon, SHADOW_WHATSAPP_URL, WhatsAppIcon } from './UnlockDialog.tsx';

const EASE_OUT: [number, number, number, number] = [0.23, 1, 0.32, 1];
const codeCache = new Map();

/**
 * RepoCard — shadcn-style repository card component adapted for NinjaTrader 8 scripts.
 * Supports `variant="default"` (elevated flagship card) and `variant="outline"` (crisp bordered card).
 */
export function RepoCard({
  owner = 'ninjatrader8',
  repo,
  title,
  description,
  href,
  downloadName,
  variant = 'outline',
  badge = 'Solo gráfico',
  language = 'C#',
  lines,
  sizeLabel,
  metaTag,
  featured = false,
  locked = false,
  copyBtnId,
  whatsappBtnId,
  lockBtnId,
  whatsappUrl = SHADOW_WHATSAPP_URL,
  onRequestUnlock,
  onToggleLock,
  initialCode = '',
  onJumpToBars,
}) {
  const reduced = useReducedMotion();
  const cached = initialCode || codeCache.get(repo) || '';
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewCode, setPreviewCode] = useState(cached);
  const [previewState, setPreviewState] = useState(cached ? 'ready' : 'idle');

  const jsonUrl = `/ninjatrader8/script?file=${encodeURIComponent(repo)}`;
  const isPropGuard = repo === 'PropGuardShield.cs';
  const resolvedCopyId =
    copyBtnId || (featured ? (isPropGuard ? 'copy-propguard' : 'copy-file') : undefined);
  const resolvedWhatsappId =
    whatsappBtnId || (isPropGuard ? 'propguard-whatsapp-btn' : 'shadow-whatsapp-btn');
  const resolvedLockId =
    lockBtnId || (isPropGuard ? 'propguard-lock-btn' : 'shadow-lock-btn');

  const togglePreview = useCallback(async () => {
    if (featured && locked) {
      onRequestUnlock?.('bars', repo);
      return;
    }
    if (featured && typeof onJumpToBars === 'function') {
      onJumpToBars(repo);
      return;
    }
    if (previewOpen) {
      setPreviewOpen(false);
      return;
    }
    setPreviewOpen(true);
    if (previewCode || previewState === 'loading') return;
    setPreviewState('loading');
    try {
      const response = await fetch(jsonUrl, { headers: { Accept: 'application/json' } });
      if (!response.ok) throw new Error('status-' + response.status);
      const data = await response.json();
      if (!data || !data.ok || typeof data.code !== 'string') throw new Error('bad-payload');
      codeCache.set(repo, data.code);
      setPreviewCode(data.code);
      setPreviewState('ready');
    } catch (_) {
      setPreviewState('error');
    }
  }, [featured, jsonUrl, locked, onJumpToBars, onRequestUnlock, previewCode, previewOpen, previewState, repo]);

  return (
    <motion.article
      className={`nt8-repo-card nt8-repo-card--${variant}${featured && locked ? ' nt8-repo-card--locked' : ''}`}
      initial={reduced ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={reduced ? { duration: 0 } : { duration: 0.2, ease: EASE_OUT }}
    >
      <div className="nt8-repo-top">
        <div className="nt8-repo-identity">
          <span className="nt8-repo-icon" aria-hidden="true">
            {featured ? (
              <BookMarked size={15} strokeWidth={1.9} />
            ) : (
              <FileCode2 size={15} strokeWidth={1.85} />
            )}
          </span>
          <div className="nt8-repo-path" title={`${owner}/${repo}`}>
            <span className="nt8-repo-owner">{owner}</span>
            <span className="nt8-repo-slash" aria-hidden="true">/</span>
            <span className="nt8-repo-name">{repo}</span>
          </div>
        </div>
        <span className={`nt8-repo-badge ${featured ? 'nt8-repo-badge--solid' : ''}`}>
          {badge}
        </span>
      </div>

      <div className="nt8-repo-body">
        <h3 className="nt8-repo-title">{title}</h3>
        <p className="nt8-repo-desc">{description}</p>
      </div>

      <div className="nt8-repo-footer">
        <div className="nt8-repo-stats">
          <span className="nt8-repo-stat">
            <span className="nt8-lang-dot" aria-hidden="true" />
            {language}
          </span>
          {lines ? (
            <span className="nt8-repo-stat">{lines.toLocaleString('es-ES')} líneas</span>
          ) : null}
          {sizeLabel ? <span className="nt8-repo-stat">{sizeLabel}</span> : null}
          {metaTag ? (
            <span className="nt8-repo-stat nt8-repo-stat--pill">
              <Layers size={11} strokeWidth={2} aria-hidden="true" />
              {metaTag}
            </span>
          ) : null}
        </div>

        <div className={`nt8-repo-actions${featured ? ' nt8-repo-actions--featured' : ''}`}>
          {featured && locked ? (
            <motion.button
              id={resolvedCopyId}
              type="button"
              onClick={() => onRequestUnlock?.('copy', repo)}
              whileTap={reduced ? undefined : { scale: 0.97 }}
              className="nt8-btn nt8-btn--primary nt8-btn--sm"
              aria-label={`Copiar ${title} para NinjaTrader (bloqueado, requiere código)`}
              data-locked="true"
            >
              <Copy size={14} strokeWidth={1.85} aria-hidden="true" />
              <span>Copiar</span>
            </motion.button>
          ) : (
            <CopyButton
              id={resolvedCopyId}
              text={previewCode || undefined}
              fetchUrl={href}
              fetchJsonUrl={jsonUrl}
              label="Copiar"
              copiedLabel="Copiado"
              variant={featured ? 'primary' : 'outline'}
              size="sm"
              ariaLabel={
                featured && repo === 'TraderAssistant.cs'
                  ? 'Copiar para NinjaTrader'
                  : `Copiar código de ${title}`
              }
            />
          )}

          {featured && locked ? (
            <motion.button
              type="button"
              onClick={() => onRequestUnlock?.('download', repo)}
              whileTap={reduced ? undefined : { scale: 0.97 }}
              className="nt8-btn nt8-btn--outline nt8-btn--sm"
              aria-label={`Desbloquear para descargar ${downloadName}`}
              data-locked="true"
            >
              <ArrowDownToLine size={14} strokeWidth={1.85} aria-hidden="true" />
              <span>Descargar</span>
            </motion.button>
          ) : (
            <motion.a
              href={href}
              download={downloadName}
              whileTap={reduced ? undefined : { scale: 0.97 }}
              className="nt8-btn nt8-btn--outline nt8-btn--sm"
              aria-label={`Descargar ${downloadName}`}
            >
              <ArrowDownToLine size={14} strokeWidth={1.85} aria-hidden="true" />
              <span>Descargar</span>
            </motion.a>
          )}

          <motion.button
            type="button"
            onClick={togglePreview}
            whileTap={reduced ? undefined : { scale: 0.97 }}
            className={`nt8-btn nt8-btn--ghost nt8-btn--sm ${previewOpen ? 'is-active' : ''}`}
            aria-expanded={featured ? undefined : previewOpen}
            aria-label={
              featured
                ? locked
                  ? `Desbloquear para ver las 9 barras de ${title}`
                  : `Ver las 9 barras de ${title}`
                : `Ver código de ${title}`
            }
          >
            {previewOpen ? (
              <X size={14} strokeWidth={1.9} aria-hidden="true" />
            ) : (
              <Code2 size={14} strokeWidth={1.85} aria-hidden="true" />
            )}
            <span>{featured ? '9 barras' : previewOpen ? 'Cerrar' : 'Código'}</span>
          </motion.button>

          {featured ? (
            <div className="nt8-repo-actions-end">
              <motion.a
                id={resolvedWhatsappId}
                href={whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                whileTap={reduced ? undefined : { scale: 0.95 }}
                className="nt8-icon-btn nt8-whatsapp-btn"
                aria-label={`Solicitar código de ${title} por WhatsApp`}
                title={`Solicitar código de ${title} por WhatsApp`}
              >
                <WhatsAppIcon size={18} />
              </motion.a>
              <motion.button
                id={resolvedLockId}
                type="button"
                onClick={() => (locked ? onRequestUnlock?.('lock', repo) : onToggleLock?.())}
                whileTap={reduced ? undefined : { scale: 0.95 }}
                className={`nt8-icon-btn nt8-lock-btn ${locked ? 'is-locked' : 'is-unlocked'}`}
                aria-pressed={!locked}
                aria-label={
                  locked
                    ? `Desbloquear ${title} con código`
                    : `Bloquear ${title} nuevamente`
                }
                title={
                  locked
                    ? 'Bloqueado · clic para ingresar el código'
                    : 'Desbloqueado · clic para volver a bloquear'
                }
              >
                <PadlockIcon size={16} />
              </motion.button>
            </div>
          ) : null}
        </div>
      </div>

      {!featured && (
        <AnimatePresence initial={false}>
          {previewOpen && (
            <motion.div
              key="preview"
              className="nt8-repo-preview-wrap"
              initial={reduced ? { opacity: 0 } : { height: 0, opacity: 0, filter: 'blur(2px)' }}
              animate={reduced ? { opacity: 1 } : { height: 'auto', opacity: 1, filter: 'blur(0px)' }}
              exit={reduced ? { opacity: 0 } : { height: 0, opacity: 0, filter: 'blur(2px)' }}
              transition={reduced ? { duration: 0.12 } : { duration: 0.24, ease: EASE_OUT }}
            >
              <div className="nt8-repo-preview">
                {previewState === 'loading' && (
                  <p className="nt8-repo-preview-status">
                    <Loader2 size={14} className="nt8-spin" aria-hidden="true" />
                    Cargando {repo}…
                  </p>
                )}
                {previewState === 'error' && (
                  <p className="nt8-repo-preview-status nt8-repo-preview-status--error">
                    No se pudo cargar la vista previa. Usa Descargar o Copiar.
                  </p>
                )}
                {previewState === 'ready' && (
                  <pre className="nt8-code-pre nt8-code-pre--compact">
                    <code>{previewCode}</code>
                  </pre>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      )}
    </motion.article>
  );
}
