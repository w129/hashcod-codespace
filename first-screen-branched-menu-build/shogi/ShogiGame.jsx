// El juego de Shogi dentro de la ventana de entrada (ShogiGate.jsx). El servidor guarda la partida y su motor decide cada jugada
// (shogi-api.php → hashcod-shogi); aquí solo se dibuja, se elige y se envía. Disposición inspirada en shogi-board
// (github.com/murosan/shogi-board, MIT: tablero al centro, piezas en mano a los lados, historial con navegación), con las fichas,
// los tokens y el movimiento propios de la plataforma (zinc + Inter, como el Centro de información).
import React from 'react';
import { HugeiconsIcon } from '@hugeicons/react';
import {
  PlusSignIcon, UndoIcon, BulbIcon, RotateClockwiseIcon, FlagIcon, BookOpen01Icon, VolumeHighIcon, VolumeMute02Icon, Download04Icon,
  Copy01Icon, Upload04Icon, ArrowLeft01Icon, ArrowRight01Icon, ArrowLeftDoubleIcon, ArrowRightDoubleIcon, CrownIcon, Cancel01Icon,
  ComputerIcon, UserIcon, UserGroupIcon, Target02Icon, Award01Icon,
} from '@hugeicons/core-free-icons';
import Koma, { KomaDefs } from './Koma';
import { HAND_ORDER, NAME_ES, KANJI, ROMAJI, RULES, MOVES, applyLocal, handCount, parseUsi, pieceKind, pieceSide, squareKanji, squareName } from './rules';
import { act, loadGame, loadPly, playClack } from './api';

const Icon = ({ icon, size = 16 }) => <HugeiconsIcon icon={icon} size={size} strokeWidth={1.7} aria-hidden="true" />;
const LEVELS = [[1, 'Principiante', 'Para aprender: se equivoca a menudo'], [2, 'Fácil', 'Mira una jugada y la respuesta'], [3, 'Normal', 'Piensa unas jugadas por delante'],
  [4, 'Difícil', 'Ve mates cortos y castiga errores'], [5, 'Maestro', 'Piensa hasta 7 segundos por jugada']];
const HANDICAPS = [['even', 'Sin ventaja'], ['lance', 'Sin lancero · 香落ち'], ['bishop', 'Sin alfil · 角落ち'], ['rook', 'Sin torre · 飛車落ち'],
  ['rook-lance', 'Sin torre ni lancero · 飛香落ち'], ['two', 'Sin torre ni alfil · 二枚落ち'], ['four', 'Cuatro piezas · 四枚落ち'], ['six', 'Seis piezas · 六枚落ち']];
const SIDE = { b: { mark: '▲', name: 'Sente' }, w: { mark: '△', name: 'Gote' } };
const opp = s => (s === 'b' ? 'w' : 'b');
const PREFS_KEY = 'hashcodShogiPrefs';

function readPrefs() {
  try { return { sound: true, guide: false, flip: false, ...JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') }; } catch { return { sound: true, guide: false, flip: false }; }
}
function clock(ms) {
  const s = Math.floor(Math.max(0, ms) / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`;
}
function clocks(game, now) {
  const t = { b: 0, w: 0 };
  if (!game) return t;
  const first = game.state.start.split(' ')[1] === 'w' ? 'w' : 'b';
  let prev = game.startedAt;
  game.times.forEach((ms, i) => { const side = i % 2 === 0 ? first : opp(first); t[side] += Math.max(0, ms - prev); prev = ms; });
  if (game.state.status === 'playing' && game.times.length === game.state.moves) t[game.state.side] += Math.max(0, now - prev);
  return t;
}
const evalPercent = (info, human) => {
  if (!info) return 50;
  if (info.mate) return (info.mate > 0) === (info.evalBlack > 0) ? (info.evalBlack > 0 ? 97 : 3) : 50;
  return Math.round(50 + 47 * Math.tanh(info.evalBlack / 1400));
};

function Hand({ side, hands, up, selectable, selected, onPick, onDragStart, guide, label }) {
  const kinds = HAND_ORDER.filter(k => handCount(hands, side, k) > 0);
  return <div className={`hsg-hand${kinds.length ? '' : ' is-empty'}`} aria-label={label}>
    {kinds.length === 0 && <span className="hsg-hand-empty">Sin piezas en mano</span>}
    {kinds.map(k => {
      const n = handCount(hands, side, k), code = side === 'b' ? k : k.toLowerCase();
      return <button key={k} type="button" className="hsg-hand-piece" disabled={!selectable(k)} aria-pressed={selected === k}
        aria-label={`${NAME_ES[k]} en mano${n > 1 ? `, ${n}` : ''}`} onClick={() => onPick(k)}
        onPointerDown={e => selectable(k) && onDragStart(e, { drop: k, code })}>
        <Koma code={code} up={up} guide={guide} />
        {n > 1 && <span className="hsg-hand-count">{n}</span>}
      </button>;
    })}
  </div>;
}

function Player({ side, name, detail, icon, active, thinking, time, hands, up, handProps, isTop }) {
  return <div className={`hsg-player${active ? ' is-active' : ''}${isTop ? ' is-top' : ''}`}>
    <div className="hsg-player-head">
      <span className="hsg-avatar"><Icon icon={icon} size={17} /></span>
      <span className="hsg-player-name"><strong>{name}</strong><small>{SIDE[side].mark} {SIDE[side].name}{detail ? ` · ${detail}` : ''}</small></span>
      {thinking ? <span className="hsg-dots" aria-label="La IA está pensando"><i /><i /><i /></span> : <time className="hsg-clock" aria-label={`Tiempo de ${name}`}>{clock(time)}</time>}
    </div>
    <Hand side={side} hands={hands} up={up} label={`Piezas en mano de ${name}`} {...handProps} />
  </div>;
}

function MoveGuide({ kind }) {
  const m = MOVES[kind], cells = [];
  for (let r = -2; r <= 2; r++) for (let c = -2; c <= 2; c++) {
    const step = m.step.some(([dr, dc]) => dr === r && dc === c);
    const slide = m.slide.some(([dr, dc]) => [1, 2].some(k => k * dr === r && k * dc === c));
    cells.push(<span key={`${r}${c}`} className={r === 0 && c === 0 ? 'is-self' : step ? 'is-step' : slide ? 'is-slide' : ''} />);
  }
  return <div className="hsg-guide-grid" aria-hidden="true">{cells}</div>;
}

export default function ShogiGame({ open, onContinue }) {
  const [game, setGame] = React.useState(null);
  const [loadError, setLoadError] = React.useState('');
  const [review, setReview] = React.useState(null);
  const [sel, setSel] = React.useState(null);
  const [promo, setPromo] = React.useState(null);
  const [busy, setBusy] = React.useState(false);
  const [thinking, setThinking] = React.useState(false);
  const [toast, setToast] = React.useState(null);
  const [hint, setHint] = React.useState(null);
  const [aiInfo, setAiInfo] = React.useState(null);
  const [panel, setPanel] = React.useState(null);
  const [prefs, setPrefs] = React.useState(readPrefs);
  const [optimistic, setOptimistic] = React.useState(null);
  const [drag, setDrag] = React.useState(null);
  const [now, setNow] = React.useState(Date.now());
  const [offset, setOffset] = React.useState(0);
  const [confirmResign, setConfirmResign] = React.useState(false);
  const [focusSq, setFocusSq] = React.useState(-1);
  const [form, setForm] = React.useState({ mode: 'ai', level: 2, side: 'b', handicap: 'even' });
  const [sfenText, setSfenText] = React.useState('');
  const aiPending = React.useRef(false), dragRef = React.useRef(null), suppressClick = React.useRef(false), boardRef = React.useRef(null);

  const say = React.useCallback((text, tone = 'info') => setToast({ text, tone, id: Date.now() }), []);
  React.useEffect(() => { if (!toast) return undefined; const t = setTimeout(() => setToast(null), 4200); return () => clearTimeout(t); }, [toast]);
  React.useEffect(() => { try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch { /* sin almacenamiento */ } }, [prefs]);

  const apply = React.useCallback(res => {
    setGame(res); setOffset(res.serverNow - Date.now()); setReview(null);
    if (res.ai) setAiInfo(res.ai);
  }, []);
  const fail = React.useCallback(e => {
    if (e.status === 409 && e.data?.game) apply(e.data.game);
    say(e.message, 'error');
  }, [apply, say]);

  const reload = React.useCallback(() => {
    setLoadError('');
    loadGame().then(apply).catch(e => setLoadError(e.message));
  }, [apply]);
  React.useEffect(() => { if (open && !game) reload(); }, [open, game, reload]);
  React.useEffect(() => {
    if (!open || !game || game.state.status !== 'playing') return undefined;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [open, game]);

  const live = game?.state;
  const settings = game?.settings;
  const vsAi = settings?.mode === 'ai';
  const humanTurn = live && live.status === 'playing' && (!vsAi || live.side === settings.human);
  const canMove = Boolean(humanTurn && !busy && !thinking && !review && !panel);

  // La IA responde sola cuando le toca (también al abrir una partida en la que la IA mueve primero).
  React.useEffect(() => {
    if (!open || !game?.aiTurn || aiPending.current || busy || review) return;
    aiPending.current = true; setThinking(true);
    const started = Date.now();
    act('ai', { n: game.state.moves })
      .then(res => new Promise(r => setTimeout(() => r(res), Math.max(0, 420 - (Date.now() - started)))))
      .then(res => { apply(res); if (prefs.sound) playClack(); })
      .catch(fail)
      .finally(() => { aiPending.current = false; setThinking(false); });
  }, [open, game, busy, review, apply, fail, prefs.sound]);

  const shown = review?.state || live;
  const board = optimistic?.board || shown?.board || [];
  const hands = optimistic?.hands || shown?.hands || { b: [0, 0, 0, 0, 0, 0, 0], w: [0, 0, 0, 0, 0, 0, 0] };
  const lastItem = shown?.history?.[shown.history.length - 1];
  const last = optimistic?.last || (lastItem ? { from: lastItem.from, to: lastItem.to } : null);
  const flipped = Boolean(vsAi && settings.human === 'w') !== Boolean(prefs.flip);
  const bottom = flipped ? 'w' : 'b';

  const legal = React.useMemo(() => {
    const map = new Map();
    for (const usi of live?.legal || []) {
      const m = parseUsi(usi), key = m.drop ? 'd:' + m.drop : 's:' + m.from;
      if (!map.has(key)) map.set(key, []);
      map.get(key).push({ ...m, usi });
    }
    return map;
  }, [live]);
  const dests = React.useMemo(() => {
    const map = new Map();
    for (const m of (sel && legal.get(sel.key)) || []) {
      if (!map.has(m.to)) map.set(m.to, []);
      map.get(m.to).push(m);
    }
    return map;
  }, [sel, legal]);

  const kingInCheck = React.useMemo(() => {
    if (!shown?.check || optimistic) return -1;
    const k = shown.side === 'b' ? 'K' : 'k';
    return board.indexOf(k);
  }, [shown, board, optimistic]);

  async function play(usi) {
    setSel(null); setPromo(null); setHint(null);
    const m = parseUsi(usi);
    const local = applyLocal(live.board, live.hands, usi, live.side);
    const capture = !m.drop && Boolean(live.board[m.to]);
    setOptimistic({ board: local.board, hands: local.hands, last: { from: m.from, to: m.to } });
    if (prefs.sound) playClack(capture ? 1.15 : 1);
    setBusy(true);
    try { apply(await act('move', { usi, n: live.moves })); }
    catch (e) { fail(e); }
    finally { setOptimistic(null); setBusy(false); }
  }

  function choose(to) {
    const options = dests.get(to);
    if (!options) return false;
    if (options.length > 1) {
      const from = options[0].from;
      setPromo({ to, options, code: from >= 0 ? board[from] : options[0].drop });
    } else void play(options[0].usi);
    return true;
  }

  function onSquare(sq) {
    if (suppressClick.current) { suppressClick.current = false; return; }
    if (!canMove) return;
    if (sel && choose(sq)) return;
    const code = board[sq];
    if (code && pieceSide(code) === live.side && legal.has('s:' + sq)) setSel(sel?.from === sq ? null : { key: 's:' + sq, from: sq });
    else setSel(null);
  }
  function onHand(kind) {
    if (!canMove) return;
    setSel(sel?.drop === kind ? null : { key: 'd:' + kind, drop: kind });
  }

  // Arrastrar y soltar (ratón, lápiz o dedo): la pieza sigue al puntero y se suelta sobre una casilla.
  function startDrag(e, source) {
    if (!canMove || e.button > 0) return;
    const key = source.drop ? 'd:' + source.drop : 's:' + source.from;
    if (!legal.has(key)) return;
    dragRef.current = { x: e.clientX, y: e.clientY, source, key, moved: false };
    const move = ev => {
      const d = dragRef.current; if (!d) return;
      if (!d.moved && Math.hypot(ev.clientX - d.x, ev.clientY - d.y) < 6) return;
      if (!d.moved) { d.moved = true; setSel(source.drop ? { key, drop: source.drop } : { key, from: source.from }); }
      setDrag({ code: source.code, x: ev.clientX, y: ev.clientY });
    };
    const up = ev => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up);
      const d = dragRef.current; dragRef.current = null; setDrag(null);
      if (!d?.moved) return;
      suppressClick.current = true; setTimeout(() => { suppressClick.current = false; }, 0);
      const cell = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('[data-sq]');
      const to = cell ? Number(cell.dataset.sq) : -1;
      const options = legal.get(d.key)?.filter(m => m.to === to) || [];
      if (options.length > 1) setPromo({ to, options, code: d.source.code });
      else if (options.length === 1) void play(options[0].usi);
      else setSel(null);
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
  }

  async function run(action, body, after) {
    setBusy(true); setSel(null); setPromo(null);
    try { const res = await act(action, { n: live?.moves, ...body }); apply(res); after?.(res); return res; }
    catch (e) { fail(e); return null; }
    finally { setBusy(false); }
  }
  const undo = () => run('undo', {}, () => { setAiInfo(null); setHint(null); });
  const askHint = async () => {
    setBusy(true);
    try {
      const res = await act('hint', { n: live.moves });
      setHint(res.hint);
      say(`Pista: ${res.hint.kif.replace(/\(\d+\)$/, '')} · ${res.hint.western}${res.hint.mate > 0 ? ` — ¡mate en ${res.hint.mate}!` : ''}`);
    } catch (e) { fail(e); } finally { setBusy(false); }
  };
  const resign = () => {
    if (!confirmResign) { setConfirmResign(true); setTimeout(() => setConfirmResign(false), 4000); return; }
    setConfirmResign(false); void run('resign', {});
  };
  const declare = () => run('declare', {});
  const newGame = () => run('new', form, () => { setPanel(null); setAiInfo(null); setHint(null); say('Partida nueva. ¡Suerte!'); });
  const importSfen = () => run('import', { sfen: sfenText.trim(), mode: form.mode, level: form.level, side: form.side }, () => { setPanel(null); setAiInfo(null); say('Posición importada.'); });
  async function downloadKif() {
    try {
      const res = await act('kif');
      const url = URL.createObjectURL(new Blob([res.kif], { type: 'text/plain;charset=utf-8' }));
      const a = Object.assign(document.createElement('a'), { href: url, download: res.name });
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000);
      say('KIF descargado: se abre en cualquier programa de shogi.');
    } catch (e) { fail(e); }
  }
  async function copySfen() {
    try { await navigator.clipboard.writeText('sfen ' + live.sfen); say('Posición SFEN copiada.'); } catch { say('No se pudo copiar: tu navegador lo bloqueó.', 'error'); }
  }
  async function goTo(ply) {
    if (!live) return;
    setSel(null); setPromo(null); setHint(null);
    if (ply >= live.moves) { setReview(null); return; }
    try { const res = await loadPly(Math.max(0, ply)); setReview({ ply: res.ply, state: res.state }); } catch (e) { fail(e); }
  }

  // Teclado sobre el tablero: flechas para moverse, Enter o espacio para elegir; Escape cancela.
  function onBoardKey(e) {
    const idx = focusSq < 0 ? 40 : focusSq;
    const dispIdx = flipped ? 80 - idx : idx;
    let r = Math.floor(dispIdx / 9), c = dispIdx % 9;
    if (e.key === 'ArrowUp') r = Math.max(0, r - 1); else if (e.key === 'ArrowDown') r = Math.min(8, r + 1);
    else if (e.key === 'ArrowLeft') c = Math.max(0, c - 1); else if (e.key === 'ArrowRight') c = Math.min(8, c + 1);
    else return;
    e.preventDefault();
    const next = flipped ? 80 - (r * 9 + c) : r * 9 + c;
    setFocusSq(next);
    boardRef.current?.querySelector(`[data-sq="${next}"]`)?.focus();
  }
  React.useEffect(() => {
    if (!open) return undefined;
    const onKey = e => {
      if (e.key !== 'Escape') return;
      if (promo || sel || panel) { e.stopPropagation(); setPromo(null); setSel(null); setPanel(null); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, promo, sel, panel]);

  if (loadError && !game) {
    return <div className="hsg-state">
      <span className="hsg-state-mark" aria-hidden="true">将</span>
      <strong>No se pudo abrir la partida</strong>
      <p>{loadError}</p>
      <div className="hsg-row">
        <button type="button" className="hsg-btn" onClick={reload}>Reintentar</button>
        <button type="button" className="hsg-btn hsg-btn--primary" onClick={() => act('new', { mode: 'ai', level: 2, side: 'b', handicap: 'even' }).then(apply).catch(e => setLoadError(e.message))}>Empezar una partida nueva</button>
      </div>
    </div>;
  }
  if (!game) {
    return <div className="hsg-state" aria-busy="true">
      <div className="hsg-skeleton-board" aria-hidden="true">{Array.from({ length: 81 }, (_, i) => <span key={i} />)}</div>
      <p>Preparando el tablero…</p>
    </div>;
  }

  const human = settings.human;
  const names = vsAi ? { [human]: 'Tú', [opp(human)]: 'Hashcod IA' } : { b: 'Jugador 1', w: 'Jugador 2' };
  const icons = vsAi ? { [human]: UserIcon, [opp(human)]: ComputerIcon } : { b: UserGroupIcon, w: UserGroupIcon };
  const times = clocks(game, now + offset);
  const sideToMove = optimistic ? opp(live.side) : shown.side;
  const over = live.status !== 'playing';
  const result = !over ? null : !live.winner ? { title: 'Tablas', tone: 'draw' }
    : vsAi ? (live.winner === human ? { title: '¡Ganaste!', tone: 'win' } : { title: 'Ganó la IA', tone: 'loss' })
      : { title: `Gana ${SIDE[live.winner].name} ${SIDE[live.winner].mark}`, tone: 'win' };
  const status = review ? `Revisando la jugada ${review.ply} de ${live.moves}`
    : over ? result.title
      : thinking ? 'La IA está pensando…'
        : live.check ? `¡Jaque! (王手) — juega ${names[live.side]}`
          : vsAi ? (live.side === human ? 'Tu turno' : 'Turno de la IA') : `Turno de ${SIDE[live.side].name} ${SIDE[live.side].mark}`;
  const handSelectable = side => k => canMove && side === live.side && legal.has('d:' + k);
  const hintMove = hint ? parseUsi(hint.usi) : null;
  const evalPct = evalPercent(aiInfo, human);

  const cells = [];
  for (let i = 0; i < 81; i++) {
    const sq = flipped ? 80 - i : i;
    const code = board[sq];
    const isDest = dests.has(sq), isSel = sel?.from === sq;
    const isLast = last && (last.to === sq || last.from === sq);
    const isHint = hintMove && (hintMove.to === sq || hintMove.from === sq);
    const label = `${squareKanji(sq)} (${squareName(sq)}): ${code ? `${NAME_ES[pieceKind(code)]} de ${names[pieceSide(code)]}` : 'vacía'}${isDest ? ' — puedes mover aquí' : ''}`;
    cells.push(<button key={sq} type="button" data-sq={sq} role="gridcell" aria-label={label} aria-pressed={isSel || undefined}
      tabIndex={(focusSq < 0 ? sq === 40 : focusSq === sq) ? 0 : -1}
      className={`hsg-sq${isDest ? ' is-dest' : ''}${isDest && code ? ' is-capture' : ''}${isSel ? ' is-selected' : ''}${isLast ? ' is-last' : ''}${isHint ? ' is-hint' : ''}${sq === kingInCheck ? ' is-check' : ''}${drag && isDest ? ' is-droppable' : ''}`}
      onClick={() => onSquare(sq)} onFocus={() => setFocusSq(sq)}
      onPointerDown={e => code && pieceSide(code) === live.side && startDrag(e, { from: sq, code })}>
      {code && <Koma code={code} up={pieceSide(code) === bottom} guide={prefs.guide} className={drag && sel?.from === sq ? 'is-lifted' : ''} />}
    </button>);
  }
  const files = flipped ? [1, 2, 3, 4, 5, 6, 7, 8, 9] : [9, 8, 7, 6, 5, 4, 3, 2, 1];
  const ranks = flipped ? ['九', '八', '七', '六', '五', '四', '三', '二', '一'] : ['一', '二', '三', '四', '五', '六', '七', '八', '九'];
  const playerProps = side => ({
    side, name: names[side], detail: vsAi && side !== human ? `Nivel ${settings.levelName}` : '', icon: icons[side], active: !over && !review && sideToMove === side,
    thinking: thinking && vsAi && side !== human, time: times[side], hands, up: side === bottom,
    handProps: { selectable: handSelectable(side), selected: sel?.drop && live.side === side ? sel.drop : null, onPick: onHand, onDragStart: startDrag, guide: prefs.guide },
  });

  return <div className="hsg-game" data-busy={busy || thinking || undefined}>
    <KomaDefs />
    <header className="hsg-head">
      <div className="hsg-brand">
        <span className="hsg-logo" aria-hidden="true">将棋</span>
        <div>
          <h2 id="hashcodShogiTitle">Shogi</h2>
          <p>Ajedrez japonés · tu partida se guarda en tu cuenta</p>
        </div>
      </div>
      <div className={`hsg-status${live.check && !over && !review ? ' is-check' : ''}${over ? ' is-over' : ''}`} role="status" aria-live="polite">
        <span className="hsg-status-dot" aria-hidden="true" />{status}
      </div>
      <div className="hsg-head-tools">
        {vsAi && <span className="hsg-stats" title="Tus partidas contra la IA"><Icon icon={Award01Icon} size={14} />{game.stats.wins} G · {game.stats.losses} P · {game.stats.draws} T</span>}
        <button type="button" className="hsg-icon-btn" aria-pressed={prefs.guide} title="Guía de movimiento en las piezas" aria-label="Guía de movimiento en las piezas" onClick={() => setPrefs(p => ({ ...p, guide: !p.guide }))}><Icon icon={Target02Icon} /></button>
        <button type="button" className="hsg-icon-btn" aria-pressed={!prefs.sound} title={prefs.sound ? 'Silenciar' : 'Activar sonido'} aria-label={prefs.sound ? 'Silenciar' : 'Activar sonido'} onClick={() => setPrefs(p => ({ ...p, sound: !p.sound }))}><Icon icon={prefs.sound ? VolumeHighIcon : VolumeMute02Icon} /></button>
        <button type="button" className="hsg-icon-btn" title="Cómo se juega" aria-label="Cómo se juega" onClick={() => setPanel('rules')}><Icon icon={BookOpen01Icon} /></button>
      </div>
    </header>

    <div className="hsg-body">
      <aside className="hsg-col hsg-col--top">
        <Player {...playerProps(opp(bottom))} isTop />
      </aside>

      <div className="hsg-board-wrap">
        <div className="hsg-board-frame">
          <div className="hsg-files" aria-hidden="true">{files.map(f => <span key={f}>{f}</span>)}</div>
          <div className="hsg-board-row">
            <div ref={boardRef} className="hsg-board" role="grid" aria-label="Tablero de shogi" onKeyDown={onBoardKey}>
              {cells}
              {[[3, 3], [3, 6], [6, 3], [6, 6]].map(([r, c]) => <i key={`${r}${c}`} className="hsg-hoshi" style={{ top: `${(r / 9) * 100}%`, left: `${(c / 9) * 100}%` }} aria-hidden="true" />)}
              {promo && <div className="hsg-promo" role="dialog" aria-label="¿Promover la pieza?">
                <p>¿Promover?</p>
                <div className="hsg-row">
                  {promo.options.slice().sort((a, b) => Number(b.promote) - Number(a.promote)).map(o => {
                    const base = promo.code.replace('+', '');
                    const code = o.promote ? '+' + base : base;
                    return <button key={o.usi} type="button" className="hsg-promo-choice" onClick={() => play(o.usi)} autoFocus={o.promote}>
                      <Koma code={code} up />
                      <span>{o.promote ? `Promover · ${NAME_ES[pieceKind(code)].split(' (')[0]}` : 'No promover'}</span>
                    </button>;
                  })}
                </div>
                <button type="button" className="hsg-link" onClick={() => { setPromo(null); setSel(null); }}>Cancelar</button>
              </div>}
              {over && !review && <div className={`hsg-result is-${result.tone}`} role="alert">
                <span className="hsg-result-icon"><Icon icon={result.tone === 'win' ? CrownIcon : result.tone === 'loss' ? FlagIcon : Award01Icon} size={22} /></span>
                <strong>{result.title}</strong>
                <p>{live.reason}</p>
                <div className="hsg-row">
                  <button type="button" className="hsg-btn hsg-btn--primary" onClick={() => { setForm(f => ({ ...f, ...settings, side: settings.human })); setPanel('new'); }}><Icon icon={PlusSignIcon} size={15} />Nueva partida</button>
                  <button type="button" className="hsg-btn" onClick={() => goTo(0)}>Revisar</button>
                  <button type="button" className="hsg-btn" onClick={downloadKif}><Icon icon={Download04Icon} size={15} />KIF</button>
                </div>
              </div>}
            </div>
            <div className="hsg-ranks" aria-hidden="true">{ranks.map(r => <span key={r}>{r}</span>)}</div>
          </div>
        </div>
        {vsAi && aiInfo && !review && <div className="hsg-eval" aria-label="Ventaja según la IA">
          <span>▲</span>
          <div className="hsg-eval-bar"><i style={{ width: `${evalPct}%` }} /></div>
          <span>△</span>
          <small>{aiInfo.mate ? `Mate en ${Math.abs(aiInfo.mate)} para ${aiInfo.mate > 0 ? names[opp(human)] : 'ti'}` : `Profundidad ${aiInfo.depth} · ${aiInfo.nodes.toLocaleString('es')} posiciones`}</small>
        </div>}
      </div>

      <aside className="hsg-col hsg-col--side">
        <Player {...playerProps(bottom)} />
        <section className="hsg-moves" aria-label="Jugadas">
          <div className="hsg-moves-head">
            <span>Jugadas</span>
            <div className="hsg-row hsg-row--tight">
              <button type="button" className="hsg-icon-btn hsg-icon-btn--sm" aria-label="Al principio" title="Al principio" disabled={!live.moves || review?.ply === 0} onClick={() => goTo(0)}><Icon icon={ArrowLeftDoubleIcon} size={14} /></button>
              <button type="button" className="hsg-icon-btn hsg-icon-btn--sm" aria-label="Jugada anterior" title="Jugada anterior" disabled={!live.moves || review?.ply === 0} onClick={() => goTo((review ? review.ply : live.moves) - 1)}><Icon icon={ArrowLeft01Icon} size={14} /></button>
              <button type="button" className="hsg-icon-btn hsg-icon-btn--sm" aria-label="Jugada siguiente" title="Jugada siguiente" disabled={!review} onClick={() => goTo(review.ply + 1)}><Icon icon={ArrowRight01Icon} size={14} /></button>
              <button type="button" className="hsg-icon-btn hsg-icon-btn--sm" aria-label="Volver a la partida" title="Volver a la partida" disabled={!review} onClick={() => goTo(live.moves)}><Icon icon={ArrowRightDoubleIcon} size={14} /></button>
            </div>
          </div>
          {live.history.length === 0 ? <p className="hsg-moves-empty">{live.start.split(' ')[1] === 'w' ? 'Empieza gote (△), quien da la ventaja.' : 'Empieza sente (▲). Elige una pieza para ver adónde puede ir.'}</p>
            : <ol className="hsg-moves-list">{live.history.map((h, i) => <li key={i}>
              <button type="button" aria-current={(review ? review.ply === i + 1 : i === live.history.length - 1) || undefined} onClick={() => goTo(i + 1)}>
                <span className="hsg-move-n">{i + 1}</span>
                <span className="hsg-move-kif">{SIDE[h.side].mark}{h.kif.replace(/\(\d+\)$/, '')}</span>
                <span className="hsg-move-west">{h.western}{h.check ? ' +jaque' : ''}</span>
              </button>
            </li>)}</ol>}
          {review && <button type="button" className="hsg-btn hsg-btn--block" onClick={() => goTo(live.moves)}>Volver a la partida</button>}
          {live.repeats >= 3 && !over && <p className="hsg-warn">Esta posición ya salió {live.repeats} veces: una más es sennichite (tablas, o derrota de quien dé jaque siempre).</p>}
        </section>
        <div className="hsg-actions">
          <button type="button" className="hsg-btn" onClick={() => { setForm(f => ({ ...f, ...settings, side: settings.human })); setPanel('new'); }}><Icon icon={PlusSignIcon} size={15} />Nueva</button>
          <button type="button" className="hsg-btn" onClick={undo} disabled={busy || thinking || !live.moves}><Icon icon={UndoIcon} size={15} />Deshacer</button>
          <button type="button" className="hsg-btn" onClick={askHint} disabled={!canMove}><Icon icon={BulbIcon} size={15} />Pista</button>
          <button type="button" className="hsg-btn" onClick={() => setPrefs(p => ({ ...p, flip: !p.flip }))}><Icon icon={RotateClockwiseIcon} size={15} />Girar</button>
          {live.declare?.allowed && humanTurn && <button type="button" className="hsg-btn hsg-btn--accent" onClick={declare}><Icon icon={CrownIcon} size={15} />Declarar</button>}
          <button type="button" className={`hsg-btn${confirmResign ? ' hsg-btn--danger' : ''}`} onClick={resign} disabled={over || busy || (vsAi && thinking)}><Icon icon={FlagIcon} size={15} />{confirmResign ? '¿Seguro?' : 'Rendirse'}</button>
        </div>
        <div className="hsg-more">
          <button type="button" className="hsg-link" onClick={() => { setSfenText(''); setPanel('import'); }}><Icon icon={Upload04Icon} size={14} />Importar SFEN</button>
          <button type="button" className="hsg-link" onClick={copySfen}><Icon icon={Copy01Icon} size={14} />Copiar SFEN</button>
          <button type="button" className="hsg-link" onClick={downloadKif} disabled={!live.moves}><Icon icon={Download04Icon} size={14} />Descargar KIF</button>
        </div>
      </aside>
    </div>

    <footer className="hsg-foot">
      <p>Vuelve al juego cuando quieras con <kbd>Ctrl</kbd> + <kbd>H</kbd></p>
      <button type="button" className="hsg-continue" onClick={onContinue} id="hashcodShogiContinue">Continuar <Icon icon={ArrowRight01Icon} size={16} /></button>
    </footer>

    {panel && <div className="hsg-sheet-backdrop" onClick={e => { if (e.target === e.currentTarget) setPanel(null); }}>
      <div className="hsg-sheet" role="dialog" aria-modal="true" aria-label={panel === 'new' ? 'Nueva partida' : panel === 'import' ? 'Importar posición' : 'Cómo se juega'}>
        <div className="hsg-sheet-head">
          <strong>{panel === 'new' ? 'Nueva partida' : panel === 'import' ? 'Importar una posición SFEN' : 'Cómo se juega'}</strong>
          <button type="button" className="hsg-icon-btn" aria-label="Cerrar" onClick={() => setPanel(null)}><Icon icon={Cancel01Icon} /></button>
        </div>
        {panel === 'new' && <div className="hsg-form">
          <fieldset><legend>Contra</legend>
            <div className="hsg-seg">
              {[['ai', 'La IA', ComputerIcon], ['local', 'Dos personas', UserGroupIcon]].map(([v, l, ic]) => <button key={v} type="button" aria-pressed={form.mode === v} onClick={() => setForm(f => ({ ...f, mode: v }))}><Icon icon={ic} size={15} />{l}</button>)}
            </div>
          </fieldset>
          {form.mode === 'ai' && <fieldset><legend>Nivel de la IA</legend>
            <div className="hsg-levels">{LEVELS.map(([v, l, d]) => <button key={v} type="button" aria-pressed={form.level === v} onClick={() => setForm(f => ({ ...f, level: v }))}>
              <span className="hsg-level-bars" aria-hidden="true">{[1, 2, 3, 4, 5].map(b => <i key={b} className={b <= v ? 'on' : ''} />)}</span><strong>{l}</strong><small>{d}</small>
            </button>)}</div>
          </fieldset>}
          <fieldset><legend>Ventaja (komaochi)</legend>
            <select value={form.handicap} onChange={e => setForm(f => ({ ...f, handicap: e.target.value }))}>{HANDICAPS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
            {form.handicap !== 'even' && <small className="hsg-help">{form.mode === 'ai' ? 'La IA da la ventaja: juega con gote, sin esas piezas, y mueve primero. Tú juegas con sente.' : 'Gote da la ventaja: empieza sin esas piezas y mueve primero.'}</small>}
          </fieldset>
          {form.mode === 'ai' && form.handicap === 'even' && <fieldset><legend>Juegas con</legend>
            <div className="hsg-seg">{[['b', '▲ Sente (empiezas)'], ['w', '△ Gote'], ['random', 'Al azar']].map(([v, l]) => <button key={v} type="button" aria-pressed={form.side === v} onClick={() => setForm(f => ({ ...f, side: v }))}>{l}</button>)}</div>
          </fieldset>}
          <button type="button" className="hsg-btn hsg-btn--primary hsg-btn--block" onClick={newGame} disabled={busy}>Empezar</button>
        </div>}
        {panel === 'import' && <div className="hsg-form">
          <label className="hsg-field"><span>Posición en formato SFEN (como la copian los programas de shogi)</span>
            <textarea rows={3} value={sfenText} onChange={e => setSfenText(e.target.value)} placeholder="lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1" spellCheck={false} /></label>
          <div className="hsg-seg">{[['ai', 'Contra la IA'], ['local', 'Dos personas']].map(([v, l]) => <button key={v} type="button" aria-pressed={form.mode === v} onClick={() => setForm(f => ({ ...f, mode: v }))}>{l}</button>)}</div>
          <button type="button" className="hsg-btn hsg-btn--primary hsg-btn--block" onClick={importSfen} disabled={busy || !sfenText.trim()}>Importar y jugar</button>
        </div>}
        {panel === 'rules' && <div className="hsg-rules">
          <dl>{RULES.map(([t, d]) => <div key={t}><dt>{t}</dt><dd>{d}</dd></div>)}</dl>
          <h3>Cómo se mueve cada pieza</h3>
          <p className="hsg-help">El punto negro es la pieza; los cuadros oscuros, un paso; los claros, todas las casillas libres en esa línea.</p>
          <ul className="hsg-pieces">{['K', 'R', 'B', 'G', 'S', 'N', 'L', 'P', '+R', '+B', '+S', '+P'].map(k => <li key={k}>
            <Koma code={k} up />
            <div><strong>{NAME_ES[k]}</strong><small>{KANJI[k]}{k === 'K' ? ' / 王' : ''} · {ROMAJI[k]}{['+S', '+P'].includes(k) ? ' · se mueve como el oro' : ''}</small></div>
            <MoveGuide kind={k} />
          </li>)}</ul>
        </div>}
      </div>
    </div>}

    {drag && <div className="hsg-drag" style={{ left: drag.x, top: drag.y }} aria-hidden="true"><Koma code={drag.code} up={pieceSide(drag.code) === bottom} /></div>}
    {toast && <div key={toast.id} className={`hsg-toast is-${toast.tone}`} role={toast.tone === 'error' ? 'alert' : 'status'}>{toast.text}</div>}
  </div>;
}
