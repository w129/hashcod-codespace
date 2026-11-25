import React, { useState } from 'react';
import './index-logo.css';

// Public thumbnails are sanitized by the market API; no external URLs.
export default function IndexLogo({ instrument, size = 36 }) {
  const logo = typeof instrument?.logo === 'string' && /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(instrument.logo) && instrument.logo.length <= 60000 ? instrument.logo : null;
  const [broken,setBroken] = useState(null);
  const symbol = String(instrument?.symbol || '').trim().toUpperCase();
  const hash = Array.from(symbol).reduce((n,c) => ((n*31+c.charCodeAt(0))>>>0),0);
  const palettes = ['#181818','#3b3b3b','#515151','#293b43','#3e3647','#374238'];
  return <span className="hm-index-logo" style={{width:size,height:size,background:palettes[hash%palettes.length]}} aria-hidden="true">
    {logo && broken !== logo ? <img src={logo} alt="" draggable={false} onError={() => setBroken(logo)}/> : <svg viewBox="0 0 48 48" width="100%" height="100%">
      <circle cx="24" cy="24" r="19.5" fill="none" stroke="white" strokeOpacity=".22"/>
      <path d={hash%2 ? 'M7 32L32 7M16 41L41 16' : 'M7 14L34 41M14 7L41 34'} stroke="white" strokeOpacity=".13" strokeWidth="1.5"/>
      <text x="24" y="25" textAnchor="middle" dominantBaseline="central" fill="white" fontFamily="system-ui,sans-serif" fontSize={symbol.length > 2 ? 12 : 17} fontWeight="650">{symbol.slice(0,3) || '—'}</text>
    </svg>}
  </span>;
}
