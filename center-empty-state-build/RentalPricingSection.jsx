import React, { useEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { Check, Star } from 'lucide-react';
import './rental-pricing.css';

function useMediaQuery(query) {
  const [matches, setMatches] = useState(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia(query).matches;
  });
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const mql = window.matchMedia(query);
    const onChange = (e) => setMatches(e.matches);
    setMatches(mql.matches);
    mql.addEventListener?.('change', onChange);
    return () => mql.removeEventListener?.('change', onChange);
  }, [query]);
  return matches;
}

/** Zero-dependency monochrome confetti burst matching the 21st.dev Pricing switch interaction. */
function burstConfettiFrom(element) {
  if (!element || typeof window === 'undefined') return;
  const rect = element.getBoundingClientRect();
  const originX = rect.left + rect.width / 2;
  const originY = rect.top + rect.height / 2;

  const canvas = document.createElement('canvas');
  canvas.className = 'hlp-confetti-canvas';
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
  document.body.appendChild(canvas);
  const ctx = canvas.getContext('2d');
  if (!ctx) { canvas.remove(); return; }

  const palette = ['#09090b', '#27272a', '#52525b', '#a1a1aa', '#d4d4d8'];
  const particles = Array.from({ length: 48 }, () => {
    const angle = (-Math.PI / 2) + (Math.random() - 0.5) * (Math.PI / 2.2);
    const speed = 5.5 + Math.random() * 6.5;
    return {
      x: originX,
      y: originY,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      r: 2.5 + Math.random() * 2.8,
      color: palette[Math.floor(Math.random() * palette.length)],
      alpha: 1,
    };
  });

  let frame = 0;
  let rafId = 0;
  const tick = () => {
    frame += 1;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    let alive = false;
    for (const p of particles) {
      p.x += p.vx;
      p.y += p.vy;
      p.vx *= 0.96;
      p.vy = p.vy * 0.96 + 0.32;
      p.alpha = Math.max(0, 1 - frame / 90);
      if (p.alpha > 0.02) {
        alive = true;
        ctx.globalAlpha = p.alpha;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    if (alive && frame < 95) {
      rafId = window.requestAnimationFrame(tick);
    } else {
      window.cancelAnimationFrame(rafId);
      canvas.remove();
    }
  };
  rafId = window.requestAnimationFrame(tick);
}

/** Smooth ease-out tabular-nums price transition (NumberFlow equivalent without extra bundle deps). */
function AnimatedPrice({ value, reducedMotion }) {
  const [display, setDisplay] = useState(value);
  const prevRef = useRef(value);

  useEffect(() => {
    const from = prevRef.current;
    const to = value;
    prevRef.current = to;
    if (reducedMotion || from === to) {
      setDisplay(to);
      return undefined;
    }
    let raf = 0;
    const duration = 420;
    const start = performance.now();
    const step = (now) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      setDisplay(Math.round(from + (to - from) * eased));
      if (t < 1) raf = window.requestAnimationFrame(step);
    };
    raf = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(raf);
  }, [value, reducedMotion]);

  return <span className="hlp-sp-number">${display}</span>;
}

/**
 * Interactive 3-tier Platform Rental pricing grid (5h / 15h / 24h) adapted from the shadcn/21st.dev
 * Pricing block: spring 3D depth on desktop, Popular Star ribbon, Switch toggle with confetti burst,
 * animated tabular-nums price roll, and Lucide Check feature list.
 */
export default function RentalPricingSection({ plans, pill, onSelectPlan }) {
  const [teamPack, setTeamPack] = useState(false);
  const isDesktop = useMediaQuery('(min-width: 768px)');
  const reducedMotion = useReducedMotion();
  const switchRef = useRef(null);

  const handleToggle = () => {
    const next = !teamPack;
    setTeamPack(next);
    if (next && !reducedMotion && switchRef.current) {
      burstConfettiFrom(switchRef.current);
    }
  };

  return (
    <section id="hlp-pricing" className="hlp-pricing hlp-sp" aria-labelledby="hlp-pricing-title">
      <div className="hlp-sp-head">
        {pill}
        <h2 id="hlp-pricing-title" className="hlp-h2">
          <span className="hlp-h2-dark">Flexible access</span>{' '}
          <span className="hlp-h2-muted">for</span>
          <br />
          <span className="hlp-h2-muted">verified enterprise teams.</span>
        </h2>
        <p className="hlp-sp-subtitle">
          Choose the hourly window that fits your session.
          {'\n'}
          Every rental includes full Hashcod Codespace access, post-quantum seals, and isolated custody.
        </p>

        <div className="hlp-sp-toggle-row">
          <button
            ref={switchRef}
            type="button"
            role="switch"
            aria-checked={teamPack}
            aria-label="Toggle team pack 20% discount"
            data-testid="pricing-billing-switch"
            className={`hlp-sp-switch${teamPack ? ' is-checked' : ''}`}
            onClick={handleToggle}
          >
            <span className="hlp-sp-switch-thumb" aria-hidden="true" />
          </button>
          <span className="hlp-sp-toggle-label" onClick={handleToggle}>
            Team pack <span className="hlp-sp-save">(Save 20%)</span>
          </span>
        </div>
      </div>

      <div className="hlp-sp-grid">
        {plans.map((plan, index) => {
          const basePrice = Number(plan.price);
          const packPrice = Math.round(basePrice * 0.8);
          const activePrice = teamPack ? packPrice : basePrice;
          const isSide = index === 0 || index === 2;

          return (
            <motion.article
              key={plan.id}
              initial={reducedMotion ? false : { y: 40, opacity: 0.92 }}
              whileInView={
                reducedMotion
                  ? {}
                  : isDesktop
                    ? {
                        y: plan.featured ? -18 : 0,
                        opacity: 1,
                        x: index === 2 ? -18 : index === 0 ? 18 : 0,
                        scale: isSide ? 0.95 : 1,
                      }
                    : { y: 0, opacity: 1 }
              }
              viewport={{ once: true, amount: 0.15 }}
              transition={{
                duration: 1.1,
                type: 'spring',
                stiffness: 110,
                damping: 26,
                delay: 0.15,
              }}
              className={[
                'hlp-sp-card',
                plan.featured ? 'is-popular' : 'is-side',
                index === 0 ? 'is-left' : index === 2 ? 'is-right' : 'is-center',
              ].join(' ')}
            >
              {plan.featured && (
                <div className="hlp-sp-ribbon">
                  <Star size={13} fill="currentColor" aria-hidden="true" />
                  <span>Popular</span>
                </div>
              )}

              <div className="hlp-sp-card-inner">
                <p className="hlp-sp-plan-name">{plan.tag}</p>

                <div className="hlp-sp-price-row">
                  <AnimatedPrice value={activePrice} reducedMotion={reducedMotion} />
                  <span className="hlp-sp-period">
                    {plan.currency} / {plan.duration}
                  </span>
                </div>

                <p className="hlp-sp-billing-note">
                  {teamPack ? 'team pack · 20% off per seat' : 'single session · billed once'}
                </p>

                <ul className="hlp-sp-features">
                  {plan.perks.map((perk) => (
                    <li key={perk}>
                      <Check size={15} className="hlp-sp-check" aria-hidden="true" />
                      <span>{perk}</span>
                    </li>
                  ))}
                </ul>

                <hr className="hlp-sp-divider" />

                <button
                  type="button"
                  className={`hlp-plan-cta hlp-sp-cta${plan.featured ? ' is-featured' : ''}`}
                  onClick={() => onSelectPlan(plan.id)}
                >
                  <span aria-hidden="true">→</span>
                  <span>Rent {plan.duration}</span>
                </button>

                <p className="hlp-sp-desc">{plan.desc}</p>
              </div>
            </motion.article>
          );
        })}
      </div>
    </section>
  );
}
