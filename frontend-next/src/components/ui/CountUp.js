'use client';

import { useEffect } from 'react';
import { animate, motion, useMotionValue, useReducedMotion, useTransform } from 'framer-motion';
import { EASE_OUT } from './motion';

function toNumber(value) {
  if (typeof value === 'number') return value;
  if (value === null || value === undefined || value === '') return NaN;
  return Number(String(value).replace(/,/g, ''));
}

function format(value, decimals) {
  return value.toLocaleString(undefined, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

/**
 * Animates from the previous value to the new one. Non-numeric values
 * (e.g. "Normal") render as plain text. Text updates go straight to the
 * DOM through a motion value, so parent re-renders never interrupt it.
 */
export default function CountUp({ value, decimals = 0, duration = 1.1 }) {
  const numeric = toNumber(value);
  const isNumeric = Number.isFinite(numeric);
  const reduceMotion = useReducedMotion();
  const motionValue = useMotionValue(0);
  const text = useTransform(motionValue, (latest) => format(latest, decimals));

  useEffect(() => {
    if (!isNumeric) return undefined;
    if (reduceMotion) {
      motionValue.set(numeric);
      return undefined;
    }
    const controls = animate(motionValue, numeric, { duration, ease: EASE_OUT });
    return () => controls.stop();
  }, [numeric, isNumeric, reduceMotion, duration, motionValue]);

  if (!isNumeric) return <>{value}</>;
  return <motion.span className="cc-num">{text}</motion.span>;
}
