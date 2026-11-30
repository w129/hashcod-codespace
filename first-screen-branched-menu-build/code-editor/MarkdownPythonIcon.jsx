import React from 'react';
import { LANGUAGE_ICONS } from './language-icons.mjs';
// Reuse the same owner-supplied SVG geometry in the toolbar and document preview.
export default function MarkdownPythonIcon({width=29,height=15}) {
 const icon=LANGUAGE_ICONS.python;
 return <svg width={width} height={height} viewBox={icon.viewBox} fill="currentColor" aria-hidden="true" focusable="false">{icon.paths.map((d,i)=><path key={i} fillRule="evenodd" d={d}/>)}</svg>;
}
