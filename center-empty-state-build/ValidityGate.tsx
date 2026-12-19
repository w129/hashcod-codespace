import React, { useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { SoftBlurIn } from './SoftBlurIn';
import './validity-gate.css';

const DURATION_MS = 4000;
const TRACK_SRC = '/assets/intro/luces-super-slowed.mp3?v=20261024-1';

// Shown once, between the welcome overlay and the create-account screen: a 4-second
// SoftBlurIn reveal of the platform's validity statement, with the intro track playing
// underneath. Advances to AuthScreen on its own once the 4 seconds are up.
export default function ValidityGate({ onDone }) {
  const audioRef = useRef(null);

  useLayoutEffect(() => {
    const targets = [...document.querySelectorAll<HTMLElement>('body > main, body > footer, .code-access-root')];
    const prior = targets.map(n => n.inert);
    targets.forEach(n => { n.inert = true; });
    document.body.classList.add('hau-open');
    return () => { document.body.classList.remove('hau-open'); targets.forEach((n, i) => { n.inert = prior[i]; }); };
  }, []);

  useEffect(() => {
    audioRef.current?.play().catch(() => { /* autoplay can be blocked; the screen still advances on its own */ });
    const timer = setTimeout(() => onDone(), DURATION_MS);
    return () => {
      clearTimeout(timer);
      if (audioRef.current) { audioRef.current.pause(); audioRef.current.currentTime = 0; }
    };
  }, [onDone]);

  return createPortal(
    <div id="hashcodValidityGate" className="hvg-root" role="status" aria-live="polite">
      <audio ref={audioRef} src={TRACK_SRC} preload="auto" />
      <div className="hvg-stage">
        <SoftBlurIn
          text="Every creation needs to have validity and existence."
          blur={12}
          fontSize={72}
          color="#171717"
          fontWeight="600"
          speed={1}
        />
      </div>
    </div>,
    document.body
  );
}
