import React from 'react';
import { mount } from './lib/fabricui/mount.js';
import { PullCord as PullCordEngine } from './lib/fabricui/pull-cord-engine.js';

const useIsoLayoutEffect =
  typeof window !== 'undefined' ? React.useLayoutEffect : React.useEffect;

/**
 * Pull cord: a switch on a cord, hanging from a small mount. Pull the bead
 * down until it clicks and it flips; let go and the cord's reeled back in,
 * bobbing and swaying until it settles. Tap the bead and it's pulled for you;
 * brush past it and it swings. Enter and Space pull it from the keyboard.
 * It clicks as it flips, and again, lighter, as the cord goes back up.
 * Put it at the top of what it hangs from.
 */
export function PullCord({
  checked,
  defaultChecked = false,
  onCheckedChange,
  length = 140,
  label = 'Toggle',
  sound = true,
  className,
  style,
  ...props
}: { [key: string]: any }) {
  const root = React.useRef(null);
  const btn = React.useRef(null);
  const onChange = React.useRef(onCheckedChange);
  const controlled = React.useRef(checked);

  useIsoLayoutEffect(() => {
    onChange.current = onCheckedChange;
    controlled.current = checked;
  });

  const engine = React.useRef(null);
  useIsoLayoutEffect(() => {
    if (!root.current) return undefined;
    const m = mount(
      () =>
        new PullCordEngine(root.current, {
          length,
          sound,
          onChange: (on) => {
            onChange.current?.(on);
            // Controlled and parent didn't take the change: restore controlled value.
            setTimeout(() => {
              const want = controlled.current;
              if (want !== undefined && want !== on && btn.current) {
                btn.current.setAttribute('aria-checked', String(want));
              }
            });
          },
        })
    );
    engine.current = m.instance;
    return () => {
      m.dispose();
      engine.current = null;
    };
  }, [length]);

  useIsoLayoutEffect(() => {
    engine.current?.set({ sound });
  }, [sound]);

  // Controlled: follow the prop (the engine sets aria-checked itself on a pull).
  React.useEffect(() => {
    const b = btn.current;
    if (b && checked !== undefined && b.getAttribute('aria-checked') !== String(checked)) {
      b.setAttribute('aria-checked', String(checked));
    }
  }, [checked]);

  return (
    <div
      ref={root}
      className={['fui fui-pull-cord pcd', className].filter(Boolean).join(' ')}
      style={{ '--pcd-len': `${length}px`, ...style }}
      {...props}
    >
      <span className="pcd-mount" aria-hidden="true" />
      <svg className="pcd-svg" aria-hidden="true">
        <path className="pcd-hit" d={`M0 0V${length}`} />
        <path className="pcd-cord" d={`M0 0V${length}`} />
        <path className="pcd-twist" d={`M0 0V${length}`} />
      </svg>
      <button
        ref={btn}
        type="button"
        role="switch"
        aria-checked={checked ?? defaultChecked}
        aria-label={label}
        data-hint={label}
        className="pcd-pull"
      />
    </div>
  );
}
