import React, { useMemo } from 'react';
import { motion, useReducedMotion } from 'motion/react';

// SoftBlurIn — per-character text reveal: each letter fades in with a soft blur and a gentle
// upward motion, Apple-keynote-style (educalvolpz/SmoothUI "Soft Blur In", MIT, 21st.dev).
export interface SoftBlurInProps {
  text: string;
  blur?: number;
  fontSize?: number | string;
  color?: string;
  fontWeight?: string | number;
  speed?: number;
}

export function SoftBlurIn({ text, blur = 12, fontSize = 72, color = '#171717', fontWeight = '600', speed = 1 }: SoftBlurInProps) {
  // This reveal is the content, not decorative chrome, so it always plays the blur dissolve;
  // prefers-reduced-motion only drops the extra upward travel, not the effect itself.
  const reduce = useReducedMotion();
  const characters = useMemo<string[]>(() => Array.from(text), [text]);
  const stagger = 0.03 / speed;
  const duration = 0.8 / speed;

  return (
    <span
      className="sbi-root"
      style={{ fontSize, color, fontWeight, display: 'inline-block' }}
      aria-label={text}
    >
      {characters.map((char, i) => (
        <motion.span
          key={i}
          aria-hidden="true"
          initial={{ opacity: 0, filter: `blur(${blur}px)`, y: reduce ? 0 : 16 }}
          animate={{ opacity: 1, filter: 'blur(0px)', y: 0 }}
          transition={{ duration, delay: i * stagger, ease: [0.25, 0.1, 0.25, 1] }}
          style={{ display: 'inline-block', whiteSpace: 'pre' }}
        >
          {char}
        </motion.span>
      ))}
    </span>
  );
}

export default SoftBlurIn;
