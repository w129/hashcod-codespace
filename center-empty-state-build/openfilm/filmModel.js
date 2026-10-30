// Parses a film.html file into tracks/clips for the Studio preview, following the real OpenFilm
// file-format contract (see github.com/openfilm/openfilm's README/SPEC.md): each top-level
// <section> is a track (document order = timeline stacking, first on top); each child element is
// a clip — a page (<iframe>), <video>, <audio> or <img>. `src` may carry a media fragment
// (#t=start,end) trimming the source; `at` is where the clip sits on the overall timeline; `left`/
// `top`/`width`/`height` in its inline style place it on the 1920x1080 stage. This is a read-only
// parser for preview purposes — the agent and the code editor both write the raw HTML text
// directly, exactly as OpenFilm's own spec describes.
export const STAGE_WIDTH = 1920;
export const STAGE_HEIGHT = 1080;

function parseFragment(src) {
  const match = /#t=([\d.]+)(?:,([\d.]+))?$/.exec(src || '');
  if (!match) return { base: src || '', trimStart: 0, trimEnd: null };
  return { base: src.slice(0, match.index), trimStart: parseFloat(match[1]) || 0, trimEnd: match[2] ? parseFloat(match[2]) : null };
}

const CLIP_TAGS = { IFRAME: 'page', VIDEO: 'video', AUDIO: 'audio', IMG: 'image' };

export function parseFilm(html) {
  const doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
  const styleText = Array.from(doc.querySelectorAll('style')).map(s => s.textContent).join('\n');
  const tracks = Array.from(doc.querySelectorAll('body > section, html > section')).map((section, trackIndex) => {
    const clips = Array.from(section.children).filter(el => CLIP_TAGS[el.tagName]).map((el, clipIndex) => {
      const { base, trimStart, trimEnd } = parseFragment(el.getAttribute('src') || '');
      const at = parseFloat(el.getAttribute('at') || '0') || 0;
      return {
        id: `t${trackIndex}c${clipIndex}`,
        kind: CLIP_TAGS[el.tagName],
        src: base,
        trimStart,
        trimEnd,
        at,
        speed: parseFloat(el.getAttribute('speed') || '1') || 1,
        volume: el.hasAttribute('volume') ? parseFloat(el.getAttribute('volume')) : 1,
        className: el.getAttribute('class') || '',
        style: el.getAttribute('style') || '',
      };
    });
    return { id: `track${trackIndex}`, clips };
  });
  return { styleText, tracks };
}

/** An approximate, pre-media-load view of a clip's end time (trim span when known, else a guess). */
export function clipRoughEnd(clip) {
  if (clip.trimEnd != null) return clip.at + (clip.trimEnd - clip.trimStart) / (clip.speed || 1);
  return clip.at + 4; // unknown until the media/page itself resolves a real duration
}

export function filmRoughDuration(tracks) {
  let end = 0;
  tracks.forEach(track => track.clips.forEach(clip => { end = Math.max(end, clipRoughEnd(clip)); }));
  return Math.max(end, 1);
}
