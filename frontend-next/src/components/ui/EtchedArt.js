'use client';

import { useId } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { EASE_OUT } from './motion';

/*
 * Small engraving-style line illustrations for empty and restricted states.
 * Strokes draw themselves in once (pathLength), hatching fades in after.
 */

function useDraw(delay = 0) {
  const reduce = useReducedMotion();
  if (reduce) return {};
  return {
    initial: { pathLength: 0, opacity: 0 },
    animate: { pathLength: 1, opacity: 1 },
    transition: { pathLength: { duration: 1.1, delay, ease: EASE_OUT }, opacity: { duration: 0.2, delay } },
  };
}

function useFade(delay = 0.6) {
  const reduce = useReducedMotion();
  if (reduce) return {};
  return { initial: { opacity: 0 }, animate: { opacity: 1 }, transition: { duration: 0.6, delay } };
}

function Hatch({ id }) {
  return (
    <pattern id={id} width="4.5" height="4.5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
      <line x1="0" y1="0" x2="0" y2="4.5" stroke="currentColor" strokeWidth="0.8" opacity="0.55" />
    </pattern>
  );
}

function VoiceArt({ hatch }) {
  const d0 = useDraw(0);
  const d1 = useDraw(0.15);
  const d2 = useDraw(0.3);
  const fade = useFade();
  const bars = [10, 18, 28, 20, 34, 24, 14, 22, 12];
  return (
    <>
      <motion.circle cx="56" cy="48" r="40" strokeDasharray="2 4" {...d0} />
      <motion.circle cx="56" cy="48" r="30" {...d1} />
      <motion.circle cx="56" cy="48" r="20" fill={`url(#${hatch})`} {...d2} />
      <motion.g {...fade}>
        {bars.map((h, i) => (
          <line key={i} x1={40 + i * 4} x2={40 + i * 4} y1={48 - h / 2} y2={48 + h / 2} strokeWidth="1.6" />
        ))}
        <circle cx="26" cy="22" r="1.6" fill="currentColor" stroke="none" />
        <circle cx="93" cy="58" r="1.6" fill="currentColor" stroke="none" />
        <circle cx="40" cy="86" r="1.6" fill="currentColor" stroke="none" />
      </motion.g>
    </>
  );
}

function PhoneArt({ hatch }) {
  const d0 = useDraw(0);
  const d1 = useDraw(0.25);
  const fade = useFade();
  return (
    <>
      <motion.path
        d="M76 64.6v6.6a4.4 4.4 0 0 1-4.8 4.4 43.5 43.5 0 0 1-19-6.8 42.9 42.9 0 0 1-13.2-13.2 43.5 43.5 0 0 1-6.8-19.1A4.4 4.4 0 0 1 36.6 31.7h6.6a4.4 4.4 0 0 1 4.4 3.8 28.2 28.2 0 0 0 1.5 6.2 4.4 4.4 0 0 1-1 4.6l-2.8 2.8a35.2 35.2 0 0 0 13.2 13.2l2.8-2.8a4.4 4.4 0 0 1 4.6-1 28.2 28.2 0 0 0 6.2 1.5 4.4 4.4 0 0 1 3.8 4.6z"
        fill={`url(#${hatch})`}
        {...d0}
      />
      <motion.path d="M62 22a14 14 0 0 1 14 14" {...d1} />
      <motion.path d="M62 13a23 23 0 0 1 23 23" {...d1} />
      <motion.g {...fade}>
        <ellipse cx="56" cy="88" rx="30" ry="3" strokeDasharray="2 3" />
      </motion.g>
    </>
  );
}

function DocumentArt({ hatch }) {
  const d0 = useDraw(0);
  const d1 = useDraw(0.3);
  const fade = useFade();
  return (
    <>
      <motion.path d="M36 12h30l14 14v58H36z" {...d0} />
      <motion.path d="M66 12v14h14" fill={`url(#${hatch})`} {...d0} />
      <motion.g {...fade}>
        {[38, 46, 54, 62].map((y) => (
          <line key={y} x1="44" x2={y === 62 ? 60 : 72} y1={y} y2={y} />
        ))}
      </motion.g>
      <motion.circle cx="72" cy="74" r="10" fill="#fff" {...d1} />
      <motion.path d="m67.5 74 3 3 5.5-6" {...d1} />
    </>
  );
}

function SearchArt({ hatch }) {
  const d0 = useDraw(0);
  const d1 = useDraw(0.3);
  const fade = useFade(0.1);
  const dots = [];
  for (let x = 16; x <= 96; x += 10) {
    for (let y = 14; y <= 84; y += 10) dots.push([x, y]);
  }
  return (
    <>
      <motion.g {...fade} opacity="0.5">
        {dots.map(([x, y]) => (
          <circle key={`${x}-${y}`} cx={x} cy={y} r="0.9" fill="currentColor" stroke="none" />
        ))}
      </motion.g>
      <motion.circle cx="50" cy="42" r="20" fill="#fff" {...d0} />
      <motion.circle cx="50" cy="42" r="14" fill={`url(#${hatch})`} {...d0} />
      <motion.path d="m64.5 56.5 16 16" strokeWidth="3.2" {...d1} />
    </>
  );
}

function AgentArt({ hatch }) {
  const d0 = useDraw(0);
  const d1 = useDraw(0.25);
  const fade = useFade();
  return (
    <>
      <motion.ellipse cx="56" cy="52" rx="46" ry="16" strokeDasharray="2 4" {...d1} />
      <motion.rect x="34" y="32" width="44" height="36" rx="10" fill="#fff" {...d0} />
      <motion.rect x="40" y="40" width="32" height="18" rx="6" fill={`url(#${hatch})`} {...d0} />
      <motion.path d="M56 32v-9" {...d1} />
      <motion.g {...fade}>
        <circle cx="56" cy="20" r="3" />
        <circle cx="49" cy="49" r="2.4" fill="currentColor" stroke="none" />
        <circle cx="63" cy="49" r="2.4" fill="currentColor" stroke="none" />
        <circle cx="12" cy="52" r="1.6" fill="currentColor" stroke="none" />
        <circle cx="100" cy="52" r="1.6" fill="currentColor" stroke="none" />
      </motion.g>
    </>
  );
}

function ChartArt({ hatch }) {
  const d0 = useDraw(0);
  const d1 = useDraw(0.4);
  const fade = useFade(0.3);
  return (
    <>
      <motion.path d="M20 14v68h76" {...d0} />
      <motion.g {...fade}>
        <rect x="30" y="56" width="10" height="26" fill={`url(#${hatch})`} />
        <rect x="48" y="44" width="10" height="38" fill={`url(#${hatch})`} />
        <rect x="66" y="50" width="10" height="32" fill={`url(#${hatch})`} />
        <rect x="84" y="30" width="10" height="52" fill={`url(#${hatch})`} />
      </motion.g>
      <motion.path d="M28 46 46 34l18 8 22-22" {...d1} />
      <motion.g {...fade}>
        <circle cx="86" cy="20" r="2.4" fill="currentColor" stroke="none" />
      </motion.g>
    </>
  );
}

function LockArt({ hatch }) {
  const d0 = useDraw(0);
  const d1 = useDraw(0.25);
  const fade = useFade();
  return (
    <>
      <motion.path d="M42 42V32a14 14 0 0 1 28 0v10" {...d1} />
      <motion.rect x="34" y="42" width="44" height="38" rx="8" fill={`url(#${hatch})`} {...d0} />
      <motion.g {...fade}>
        <circle cx="56" cy="58" r="4.5" fill="#fff" />
        <path d="M56 62.5v7" strokeWidth="2" />
      </motion.g>
    </>
  );
}

function GlobeArt({ hatch }) {
  const d0 = useDraw(0);
  const d1 = useDraw(0.2);
  const fade = useFade();
  return (
    <>
      <motion.circle cx="56" cy="48" r="32" fill={`url(#${hatch})`} {...d0} />
      <motion.ellipse cx="56" cy="48" rx="13" ry="32" {...d1} />
      <motion.path d="M24 48h64M28 32h56M28 64h56" {...d1} />
      <motion.g {...fade}>
        <ellipse cx="56" cy="48" rx="48" ry="12" strokeDasharray="2 4" transform="rotate(-18 56 48)" />
        <circle cx="100" cy="36" r="2" fill="currentColor" stroke="none" />
      </motion.g>
    </>
  );
}

function InboxArt({ hatch }) {
  const d0 = useDraw(0);
  const d1 = useDraw(0.25);
  const fade = useFade();
  return (
    <>
      <motion.path d="M22 54 34 26h44l12 28v24H22z" {...d0} />
      <motion.path d="M22 54h20l4 8h20l4-8h20" fill={`url(#${hatch})`} {...d1} />
      <motion.g {...fade}>
        <path d="M44 38h24M48 46h16" />
      </motion.g>
    </>
  );
}

const ART = {
  voice: VoiceArt,
  phone: PhoneArt,
  document: DocumentArt,
  search: SearchArt,
  agent: AgentArt,
  chart: ChartArt,
  lock: LockArt,
  globe: GlobeArt,
  inbox: InboxArt,
};

export function EtchedArt({ name = 'voice', size = 112, className }) {
  const hatchId = `hatch-${useId().replace(/:/g, '')}`;
  const Art = ART[name] || VoiceArt;
  return (
    <svg
      className={className}
      width={size}
      height={(size * 96) / 112}
      viewBox="0 0 112 96"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.3"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <defs>
        <Hatch id={hatchId} />
      </defs>
      <Art hatch={hatchId} />
    </svg>
  );
}
