import React from 'react';
import { useTust } from './TustContext';
import TustIcon from './TustIcon';
import './tust.css';

export default function TustSelectButton({ id, filename, disabled = false }) {
  const tust = useTust();
  const selected = tust.ids.includes(id);
  const label = selected ? `Quitar ${filename} de Tust` : `Apilar ${filename} en Tust`;
  return <button type="button" className="hatch-code-tust" aria-label={label} title={label} aria-pressed={selected} disabled={disabled || tust.busy || !tust.ready} onClick={() => tust.toggle(id)}><TustIcon /></button>;
}
