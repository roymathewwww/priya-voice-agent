'use client';

import { motion } from 'framer-motion';

/**
 * Cosmic Chameleon mark — an ink disc carrying a curled-tail spiral
 * (chameleon tail / galaxy arm) inside a dashed orbit.
 */
export function BrandMark({ size = 34, inverted = false, spin = true, className }) {
  const disc = inverted ? 'var(--paper-50)' : 'var(--ink-950)';
  const line = inverted ? 'var(--ink-950)' : 'var(--paper-100)';
  return (
    <motion.svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      initial="rest"
      whileHover="hover"
      animate="rest"
    >
      <circle cx="16" cy="16" r="16" fill={disc} />
      <motion.circle
        cx="16"
        cy="16"
        r="12.6"
        stroke={line}
        strokeOpacity="0.35"
        strokeWidth="0.9"
        strokeDasharray="1.2 2.2"
        variants={{ rest: { rotate: 0 }, hover: { rotate: spin ? 90 : 0 } }}
        transition={{ duration: 0.9, ease: [0.22, 1, 0.36, 1] }}
        style={{ originX: '50%', originY: '50%' }}
      />
      <motion.g
        variants={{ rest: { rotate: 0 }, hover: { rotate: spin ? -40 : 0 } }}
        transition={{ type: 'spring', stiffness: 200, damping: 14 }}
        style={{ originX: '50%', originY: '50%' }}
      >
        <path
          d="M16 15A1.5 1.5 0 0 1 19 15A3 3 0 0 1 13 15A4.5 4.5 0 0 1 22 15A6 6 0 0 1 10 15"
          stroke={line}
          strokeWidth="1.7"
          strokeLinecap="round"
          fill="none"
        />
        <circle cx="16" cy="15" r="1.05" fill={line} />
      </motion.g>
    </motion.svg>
  );
}
