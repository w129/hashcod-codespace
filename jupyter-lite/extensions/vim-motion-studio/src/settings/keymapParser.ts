// Mapping notation and the safe .vimrc / .ideavimrc subset. Only mappings and a few display options are accepted; anything
// that could run system commands (:!, system(), <Cmd>, :source, :call, :execute, :autocmd…) is refused and reported line by line.
import type { Mapping, VimContext } from './defaults';

export const LEADER_NOTATION: Record<string, string> = { Space: '<Space>', ',': ',', '\\': '\\', ';': ';' };

/** <leader> → the configured leader key, in the engine's key notation. */
export function expandLeader(keys: string, leader: string): string {
  return keys.replace(/<leader>/gi, LEADER_NOTATION[leader] ?? '<Space>');
}

/** Valid key notation for a mapping side: printable chars and <...> names the engine knows. */
export function validKeys(keys: string): boolean {
  if (!keys || keys.length > 60) return false;
  const tokens = keys.match(/<[^<>]+>|[\s\S]/g) ?? [];
  return tokens.every(t => t.length === 1 ? t >= ' ' && t !== '\u007f' : /^<(?:(?:[CSMAD]-)+[^<>]+|leader|Space|CR|Esc|Tab|BS|Del|Up|Down|Left|Right|Home|End|PageUp|PageDown|lt|Bar|Bslash|F\d{1,2})>$/i.test(t));
}

const DANGEROUS = /system\s*\(|<cmd>|<plug>/i;

/** Ex commands a mapping would run: «:cmd» at the start of the mapping or after <CR>, <Esc> or |. */
function exCommandsIn(rhs: string): string[] {
  return [...rhs.matchAll(/(?:^|<CR>|<Esc>|\|)\s*:\s*([^<|]*)/gi)].map(m => m[1].trim());
}

/** Rejects a right-hand side that would run something other than editing keys or the Ex commands the extension allows. */
export function safeRhs(rhs: string): boolean {
  if (DANGEROUS.test(rhs)) return false;
  const allowed = /^(?:w|write|q|quit|wq|x|e|edit|bn|bnext|bp|bprevious|noh|nohlsearch|set\s+(?:no)?(?:number|nu|relativenumber|rnu)|Go[A-Za-z]+|VmsRun\s+[\w.:-]+|\d+|%?s(?:ubstitute)?\/.*|%?s(?:ubstitute)?#.*)$/;
  return exCommandsIn(rhs).every(cmd => !cmd.includes('!') && allowed.test(cmd));
}

export interface ParsedVimrc { mappings: Mapping[]; options: Array<{ name: string; value: boolean | string }>; leader?: string; ignored: Array<{ line: number; text: string; reason: string }>; }

const MAP_CMDS: Record<string, { mode: VimContext[]; recursive: boolean }> = {
  map: { mode: ['normal', 'visual'], recursive: true }, noremap: { mode: ['normal', 'visual'], recursive: false },
  nmap: { mode: ['normal'], recursive: true }, nnoremap: { mode: ['normal'], recursive: false },
  imap: { mode: ['insert'], recursive: true }, inoremap: { mode: ['insert'], recursive: false },
  vmap: { mode: ['visual'], recursive: true }, vnoremap: { mode: ['visual'], recursive: false },
  xmap: { mode: ['visual'], recursive: true }, xnoremap: { mode: ['visual'], recursive: false },
};
// only options the extension really applies (the engine has no ignorecase/smartcase/hlsearch options)
const SET_OPTIONS = new Set(['number', 'relativenumber']);
const ALIAS: Record<string, string> = { nu: 'number', rnu: 'relativenumber' };

/** Parses the supported subset of a .vimrc / .ideavimrc. */
export function parseVimrc(text: string): ParsedVimrc {
  const out: ParsedVimrc = { mappings: [], options: [], ignored: [] };
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  lines.forEach((raw, i) => {
    const line = raw.trim();
    const n = i + 1;
    if (!line || line.startsWith('"')) return;
    if (lines.length > 2000) { if (i === 0) out.ignored.push({ line: 0, text: '', reason: 'archivo demasiado largo (más de 2000 líneas)' }); return; }
    let m = /^let\s+(?:g:)?mapleader\s*=\s*(['"])(.*?)\1\s*$/.exec(line);
    if (m) {
      const k = m[2] === ' ' ? 'Space' : m[2];
      if (['Space', ',', '\\', ';'].includes(k)) out.leader = k; else out.ignored.push({ line: n, text: line, reason: 'tecla líder no admitida (usa espacio, «,», «\\» o «;»)' });
      return;
    }
    m = /^set\s+(.+)$/.exec(line);
    if (m) {
      for (const opt of m[1].split(/\s+/)) {
        const neg = opt.startsWith('no');
        const name = ALIAS[neg ? opt.slice(2) : opt] ?? (neg ? opt.slice(2) : opt);
        if (SET_OPTIONS.has(name)) out.options.push({ name, value: !neg });
        else out.ignored.push({ line: n, text: line, reason: `opción «${opt}» no admitida` });
      }
      return;
    }
    m = /^([a-z]+)\s+(?:<(?:silent|nowait|unique|buffer)>\s+)*(\S+)\s+(.+)$/.exec(line);
    if (m && MAP_CMDS[m[1]]) {
      const [, cmd, lhs, rhs] = m;
      if (!validKeys(lhs)) { out.ignored.push({ line: n, text: line, reason: 'teclas no válidas' }); return; }
      if (!safeRhs(rhs)) { out.ignored.push({ line: n, text: line, reason: 'ejecuta comandos que no se permiten (sistema, scripts o Ex no admitidos)' }); return; }
      for (const mode of MAP_CMDS[cmd].mode) {
        // :action Name (IdeaVim) or :VmsRun id → a JupyterLab command; anything else → keys
        const action = /^:(?:VmsRun)\s+([\w:.-]+)\s*<CR>$/i.exec(rhs);
        out.mappings.push(action ? { mode, keys: lhs, action: 'command', target: action[1] } : { mode, keys: lhs, action: 'keys', target: rhs, recursive: MAP_CMDS[cmd].recursive });
      }
      return;
    }
    out.ignored.push({ line: n, text: line, reason: 'instrucción no admitida (solo mapeos, «set» de visualización y mapleader)' });
  });
  return out;
}
