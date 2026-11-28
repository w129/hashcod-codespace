// Datos de las piezas para dibujar y explicar (el árbitro de verdad es el motor del servidor: opencriptg-web/internal/shogi).
// Casillas como en el motor y en SFEN: sq = fila*9 + columna; fila 0 = «a» (arriba), columna 0 = columna 9.

export const HAND_ORDER = ['R', 'B', 'G', 'S', 'N', 'L', 'P'];
const HAND_INDEX = { P: 0, L: 1, N: 2, S: 3, G: 4, B: 5, R: 6 };

export const KANJI = { P: '歩', L: '香', N: '桂', S: '銀', G: '金', B: '角', R: '飛', K: '玉', '+P': 'と', '+L': '杏', '+N': '圭', '+S': '全', '+B': '馬', '+R': '龍' };
export const KANJI_GOTE_KING = '王';
export const NAME_ES = { P: 'Peón', L: 'Lancero', N: 'Caballo', S: 'General de plata', G: 'General de oro', B: 'Alfil', R: 'Torre', K: 'Rey',
  '+P': 'Tokin (peón promovido)', '+L': 'Lancero promovido', '+N': 'Caballo promovido', '+S': 'Plata promovida', '+B': 'Caballo dragón (alfil promovido)', '+R': 'Dragón (torre promovida)' };
export const ROMAJI = { P: 'fuhyō', L: 'kyōsha', N: 'keima', S: 'ginshō', G: 'kinshō', B: 'kakugyō', R: 'hisha', K: 'gyokushō', '+P': 'tokin', '+L': 'narikyō', '+N': 'narikei', '+S': 'narigin', '+B': 'ryūma', '+R': 'ryūō' };

// Movimiento visto desde sente: [dr, dc] pasos y deslizamientos (dr negativo = adelante).
const GOLD = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, 0]];
const ORTHO = [[-1, 0], [1, 0], [0, -1], [0, 1]];
const DIAG = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
export const MOVES = {
  P: { step: [[-1, 0]], slide: [] },
  L: { step: [], slide: [[-1, 0]] },
  N: { step: [[-2, -1], [-2, 1]], slide: [] },
  S: { step: [[-1, -1], [-1, 0], [-1, 1], [1, -1], [1, 1]], slide: [] },
  G: { step: GOLD, slide: [] },
  K: { step: [...ORTHO, ...DIAG], slide: [] },
  B: { step: [], slide: DIAG },
  R: { step: [], slide: ORTHO },
  '+P': { step: GOLD, slide: [] }, '+L': { step: GOLD, slide: [] }, '+N': { step: GOLD, slide: [] }, '+S': { step: GOLD, slide: [] },
  '+B': { step: ORTHO, slide: DIAG },
  '+R': { step: DIAG, slide: ORTHO },
};

export const pieceKind = code => (code.startsWith('+') ? '+' + code[1].toUpperCase() : code.toUpperCase());
export const pieceSide = code => (code.replace('+', '') === code.replace('+', '').toUpperCase() ? 'b' : 'w');
export const canPromoteKind = k => ['P', 'L', 'N', 'S', 'B', 'R'].includes(k);

export const fileOf = sq => 9 - (sq % 9);
export const rankOf = sq => Math.floor(sq / 9);
export const squareName = sq => `${fileOf(sq)}${'abcdefghi'[rankOf(sq)]}`;
export const squareKanji = sq => `${'０１２３４５６７８９'[fileOf(sq)]}${'一二三四五六七八九'[rankOf(sq)]}`;
export function parseSquare(s) {
  const f = Number(s[0]), r = 'abcdefghi'.indexOf(s[1]);
  return f >= 1 && f <= 9 && r >= 0 ? r * 9 + (9 - f) : -1;
}

/** Descompone una jugada USI: {from, to, drop, promote}. */
export function parseUsi(usi) {
  if (usi[1] === '*') return { from: -1, to: parseSquare(usi.slice(2, 4)), drop: usi[0], promote: false };
  return { from: parseSquare(usi.slice(0, 2)), to: parseSquare(usi.slice(2, 4)), drop: null, promote: usi.endsWith('+') };
}

/** Aplica una jugada a una copia del tablero y las manos (para que la página responda al instante; el servidor confirma). */
export function applyLocal(board, hands, usi, side) {
  const b = board.slice(), h = { b: hands.b.slice(), w: hands.w.slice() };
  const m = parseUsi(usi);
  if (m.drop) {
    b[m.to] = side === 'b' ? m.drop : m.drop.toLowerCase();
    h[side][HAND_INDEX[m.drop]]--;
    return { board: b, hands: h };
  }
  let piece = b[m.from];
  const captured = b[m.to];
  if (captured) {
    const base = captured.replace('+', '').toUpperCase();
    h[side][HAND_INDEX[base]]++;
  }
  if (m.promote) piece = '+' + piece;
  b[m.from] = '';
  b[m.to] = piece;
  return { board: b, hands: h };
}

export const handCount = (hands, side, kind) => hands?.[side]?.[HAND_INDEX[kind]] ?? 0;

// Reglas en pocas palabras (panel «Cómo se juega»).
export const RULES = [
  ['Objetivo', 'Dar jaque mate al rey rival: que esté atacado y no tenga ninguna jugada que lo salve.'],
  ['Turnos', 'Empieza sente (▲, abajo). En cada turno se mueve una pieza del tablero o se suelta una de la mano.'],
  ['Capturas y mano', 'La pieza capturada pasa a tu mano y la puedes soltar después en cualquier casilla vacía, como tuya.'],
  ['Promoción', 'Al entrar, moverse dentro o salir de las tres filas del rival, la pieza puede promover (se da la vuelta). Peón y lancero en la última fila, y caballo en las dos últimas, promueven por obligación. El rey y el oro no promueven.'],
  ['Soltar piezas', 'Una pieza soltada entra sin promover. No se puede soltar donde ya no podría moverse, ni un peón en una columna con otro peón tuyo sin promover (nifu), ni un peón que dé mate al soltarlo (uchifuzume).'],
  ['Repetición', 'Si la misma posición aparece cuatro veces es tablas (sennichite), salvo que un bando haya dado jaque en todas sus jugadas: ese bando pierde.'],
  ['Entrada de rey', 'Con tu rey en el campo rival, 10 piezas tuyas allí y 28 puntos (27 si eres gote) contando 5 por torre y alfil y 1 por las demás, en esa zona y en la mano, puedes declarar y ganar.'],
];
