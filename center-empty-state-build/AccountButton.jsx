import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import './platform-auth.css';

const DOCK_GAP = 8;

// Always on screen while signed in (also over the tools): one click ends the session. The icon is the
// platform's own sign-out mark. Docked immediately to the left of the Control IA button (.hwm-status,
// always mounted — see WebMCPStatus.jsx) instead of the opposite corner, so it never lands on top of
// whatever sits below it (the calendar, on the first screen) and both stay together as one group.
export default function AccountButton({ email, guest = false, onSignOut }) {
  const [right, setRight] = useState(150);

  useEffect(() => {
    const place = () => {
      const dock = document.querySelector('.hwm-status');
      if (dock) setRight(Math.round(window.innerWidth - dock.getBoundingClientRect().left + DOCK_GAP));
    };
    place();
    const observer = new ResizeObserver(place);
    const dock = document.querySelector('.hwm-status');
    if (dock) observer.observe(dock);
    window.addEventListener('resize', place);
    return () => { observer.disconnect(); window.removeEventListener('resize', place); };
  }, []);

  return createPortal(
    <button type="button" className="hac" style={{ left: 'auto', right }} onClick={onSignOut} aria-label={`Cerrar sesión (${email})`} title={`Cerrar sesión · ${email}`}>
      <svg width="22" height="22" viewBox="0 0 48 48" fill="currentColor" aria-hidden="true"><path d="M36.5,6h-25C8.467,6,6,8.467,6,11.5v25c0,3.033,2.467,5.5,5.5,5.5h25c3.033,0,5.5-2.467,5.5-5.5v-25C42,8.467,39.533,6,36.5,6z M31.561,29.439c0.586,0.585,0.586,1.536,0,2.121C31.268,31.854,30.884,32,30.5,32s-0.768-0.146-1.061-0.439L24,26.121l-5.439,5.439C18.268,31.854,17.884,32,17.5,32s-0.768-0.146-1.061-0.439c-0.586-0.585-0.586-1.536,0-2.121L21.879,24l-5.439-5.439c-0.586-0.585-0.586-1.536,0-2.121c0.586-0.586,1.535-0.586,2.121,0L24,21.879l5.439-5.439c0.586-0.586,1.535-0.586,2.121,0c0.586,0.585,0.586,1.536,0,2.121L26.121,24L31.561,29.439z" /></svg>
      {guest && <span className="hac-guest">Invitado</span>}<span>Cerrar sesión</span>
    </button>, document.body);
}

