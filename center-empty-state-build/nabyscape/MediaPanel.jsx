import React, { useEffect, useRef, useState } from 'react';
import { Music2, Pause, Play, SkipBack, SkipForward, Square, Volume2 } from 'lucide-react';
import { formatTime, MAX_LRC_BYTES, parseLrc, vocalIndex } from './core';

export default function MediaPanel({ visible, volume, onVolume, onStatus }) {
  const audio = useRef(null), fileInput = useRef(null), lyricsInput = useRef(null), playlistRef = useRef([]);
  const autoNext = useRef(false);
  const alive = useRef(true), lyricRequest = useRef(0), playRequest = useRef(0);
  const [playlist, setPlaylist] = useState([]), [index, setIndex] = useState(0), [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0), [duration, setDuration] = useState(0), [lyrics, setLyrics] = useState([]), [error, setError] = useState('');
  const track = playlist[index], trackUrl = useRef(''); trackUrl.current = track?.url || '';
  const line = vocalIndex(lyrics, position), lyric = line >= 0 ? lyrics[line].text : '';
  useEffect(() => { onStatus({ playing, title: track?.name || '', lyric }); }, [playing, track?.name, lyric]);
  useEffect(() => { if (audio.current) audio.current.volume = volume; }, [volume]);
  useEffect(() => { lyricRequest.current++; playRequest.current++; setLyrics([]); setPosition(0); setDuration(0); setPlaying(false); setError(''); if (autoNext.current && track) { autoNext.current = false; void play(); } }, [track?.url]);
  useEffect(() => { const node = audio.current; return () => {
    alive.current = false; lyricRequest.current++; playRequest.current++;
    if (node) { node.pause(); node.removeAttribute('src'); node.load(); }
    for (const item of playlistRef.current) URL.revokeObjectURL(item.url);
  }; }, []);
  async function play() {
    const request = ++playRequest.current;
    try { await audio.current?.play(); }
    catch { if (alive.current && request === playRequest.current) setError('No se pudo reproducir el audio. Comprueba el formato o vuelve a pulsar Reproducir.'); }
  }
  function chooseFiles(event) {
    const files = Array.from(event.target.files || []); event.target.value = ''; if (!files.length) return;
    if (files.length > 20 || files.some(file => !/\.(mp3|wav|ogg|m4a|aac|flac|opus|weba)$/i.test(file.name) || file.size > 512 * 1024 * 1024)) { setError('Elige hasta 20 archivos de audio, de como máximo 512 MiB cada uno.'); return; }
    audio.current?.pause(); autoNext.current = false; playRequest.current++; lyricRequest.current++;
    const next = [];
    try { for (const file of files) next.push({ name: file.name.replace(/\.[^.]+$/, ''), url: URL.createObjectURL(file) }); }
    catch { for (const item of next) URL.revokeObjectURL(item.url); setError('No se pudieron abrir los archivos en este navegador.'); return; }
    for (const item of playlistRef.current) URL.revokeObjectURL(item.url);
    playlistRef.current = next; setPlaylist(next); setIndex(0); setError('');
  }
  async function chooseLyrics(event) {
    const file = event.target.files?.[0]; event.target.value = ''; if (!file || !track) return;
    const request = ++lyricRequest.current, url = track.url;
    try {
      if (!/\.lrc$/i.test(file.name) || file.size > MAX_LRC_BYTES) throw new Error('Elige un archivo .lrc de como máximo 512 KiB.');
      const lines = parseLrc(await file.text());
      if (!lines.length) throw new Error('No hay marcas de tiempo válidas en este archivo LRC.');
      if (alive.current && request === lyricRequest.current && trackUrl.current === url) { setLyrics(lines); setError(''); }
    } catch (reason) { if (alive.current && request === lyricRequest.current) setError(reason.message); }
  }
  function step(delta) { autoNext.current = playing; audio.current?.pause(); setIndex(current => (current + delta + playlist.length) % playlist.length); }
  function clear() {
    audio.current?.pause(); autoNext.current = false; playRequest.current++; lyricRequest.current++;
    for (const item of playlistRef.current) URL.revokeObjectURL(item.url);
    playlistRef.current = []; setPlaylist([]); setIndex(0); setLyrics([]); setPosition(0); setDuration(0); setPlaying(false);
  }
  return <div className="hni-panel" hidden={!visible}>
    <input type="file" ref={fileInput} accept="audio/*,.mp3,.wav,.ogg,.m4a,.aac,.flac,.opus,.weba" multiple hidden aria-label="Archivos de música" onChange={chooseFiles} />
    <input type="file" ref={lyricsInput} accept=".lrc" hidden aria-label="Archivo de letras LRC" onChange={chooseLyrics} />
    <audio ref={audio} src={track?.url} preload="metadata" onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onTimeUpdate={event => setPosition(event.currentTarget.currentTime)} onLoadedMetadata={event => setDuration(Number.isFinite(event.currentTarget.duration) ? event.currentTarget.duration : 0)} onEnded={() => { setPlaying(false); if (index + 1 < playlist.length) step(1); }} onError={() => { if (track) { setPlaying(false); setError('Este navegador no puede reproducir el archivo seleccionado. Prueba MP3, WAV u OGG.'); } }} />
    <div className="hni-track"><div className="hni-cover"><Music2 size={30} /></div><div><span className="hni-eyebrow">TU MÚSICA · LOCAL</span><h3>{track?.name || 'Tu banda sonora'}</h3><p>{track ? `${index + 1} de ${playlist.length} · Audio en este navegador` : 'Añade audio y sigue creando en Hashcod.'}</p></div></div>
    <button type="button" className="hni-soft" onClick={() => fileInput.current?.click()}>{playlist.length ? 'Cambiar música' : 'Añadir música'}</button>
    {track && <>
      <label className="hni-sr" htmlFor="hni-seek">Posición de reproducción</label><input id="hni-seek" className="hni-range" type="range" min="0" max={duration || 1} step=".1" value={Math.min(position, duration || 0)} disabled={!duration} onChange={event => { audio.current.currentTime = Number(event.target.value); setPosition(Number(event.target.value)); }} />
      <div className="hni-time-labels"><span>{formatTime(position, false)}</span><span>{formatTime(duration, false)}</span></div>
      <div className="hni-transport"><button type="button" aria-label="Canción anterior" disabled={playlist.length < 2} onClick={() => step(-1)}><SkipBack size={19} /></button><button type="button" className="hni-play" aria-label={playing ? 'Pausar música' : 'Reproducir música'} onClick={() => playing ? audio.current.pause() : play()}>{playing ? <Pause size={21} /> : <Play size={21} />}</button><button type="button" aria-label="Canción siguiente" disabled={playlist.length < 2} onClick={() => step(1)}><SkipForward size={19} /></button><button type="button" aria-label="Detener y quitar música" onClick={clear}><Square size={15} /></button></div>
      <label className="hni-volume"><Volume2 size={16} /><span className="hni-sr">Volumen de música</span><input type="range" min="0" max="1" step=".01" value={volume} onChange={event => onVolume(Number(event.target.value))} /></label>
      <div className="hni-lyrics" aria-label="Letra sincronizada"><p key={lyric}>{lyric || (lyrics.length ? '♪ Instrumental' : 'Importa tus letras sincronizadas en formato LRC.')}</p><button type="button" className="hni-text-button" onClick={() => lyricsInput.current?.click()}>{lyrics.length ? 'Cambiar letras LRC' : 'Añadir letras LRC'}</button></div>
      {playlist.length > 1 && <label className="hni-field">Lista de reproducción<select aria-label="Lista de reproducción" value={index} onChange={event => { audio.current?.pause(); setIndex(Number(event.target.value)); }}>{playlist.map((item, n) => <option key={item.url} value={n}>{item.name}</option>)}</select></label>}
    </>}
    {error && <p className="hni-notice" role="status">{error}</p>}
    <p className="hni-footnote">Los archivos no se suben. La música continúa al minimizar la isla. Vuelve a elegirla después de recargar.</p>
  </div>;
}
