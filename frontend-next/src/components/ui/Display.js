'use client';

import { motion } from 'framer-motion';
import { AlertTriangle, CheckCircle2, Info, XCircle } from 'lucide-react';
import { cx } from '@/lib/cx';
import CountUp from './CountUp';
import { EASE_OUT } from './motion';

/* ── Callout ────────────────────────────────────────────────── */
const CALLOUT_ICONS = {
  neutral: <Info size={17} />,
  info: <Info size={17} />,
  live: <CheckCircle2 size={17} />,
  warn: <AlertTriangle size={17} />,
  danger: <XCircle size={17} />,
  ink: <Info size={17} />,
};

export function Callout({ tone = 'neutral', icon, title, action, className, children }) {
  return (
    <motion.div
      className={cx('cc-callout', tone !== 'neutral' && `cc-callout--${tone}`, className)}
      role={tone === 'danger' ? 'alert' : 'status'}
      initial={{ opacity: 0, y: -4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3, ease: EASE_OUT }}
    >
      <span className="cc-callout__icon" aria-hidden="true">{icon ?? CALLOUT_ICONS[tone]}</span>
      <div className="cc-callout__body">
        {title && <div className="cc-callout__title">{title}</div>}
        {children}
      </div>
      {action}
    </motion.div>
  );
}

/* ── Avatar ─────────────────────────────────────────────────── */
export function initialsFrom(name = '') {
  const parts = String(name).trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '··';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function Avatar({ name, src, initials, size, tone, square = false, className }) {
  return (
    <span
      className={cx('cc-avatar', size && `cc-avatar--${size}`, tone && `cc-avatar--${tone}`, square && 'cc-avatar--square', className)}
      aria-hidden="true"
    >
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="" referrerPolicy="no-referrer" />
      ) : (
        initials || initialsFrom(name)
      )}
    </span>
  );
}

/* ── Skeleton ───────────────────────────────────────────────── */
export function Skeleton({ width = '100%', height = 14, radius, className, style }) {
  return <span className={cx('cc-skeleton', className)} style={{ width, height, borderRadius: radius, ...style }} aria-hidden="true" />;
}

export function SkeletonRows({ rows = 4, columns = 4 }) {
  return (
    <div className="d-flex flex-column gap-3 p-4" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }).map((_, row) => (
        <div key={row} className="d-flex gap-3 align-items-center">
          <Skeleton width={32} height={32} radius={10} />
          {Array.from({ length: columns }).map((__, column) => (
            <Skeleton key={column} height={12} width={`${column === 0 ? 28 : 100 / (columns + 1)}%`} />
          ))}
        </div>
      ))}
    </div>
  );
}

/* ── Progress ───────────────────────────────────────────────── */
export function Progress({ value, indeterminate = false, tone, className, label }) {
  const pct = Math.max(0, Math.min(100, Number(value) || 0));
  return (
    <div
      className={cx('cc-progress', indeterminate && 'cc-progress--indeterminate', tone === 'live' && 'cc-progress--live', className)}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={indeterminate ? undefined : pct}
    >
      <div className="cc-progress__bar" style={indeterminate ? undefined : { width: `${pct}%` }} />
    </div>
  );
}

/* ── Score ring (QA score) ──────────────────────────────────── */
export function ScoreRing({ value = 0, size = 128, stroke = 9, label = '/ 100' }) {
  const score = Math.max(0, Math.min(100, Number(value) || 0));
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const color = score >= 95 ? 'var(--live-500)' : score >= 70 ? 'var(--warn-500)' : 'var(--error-500)';
  return (
    <div className="cc-score" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="var(--paper-300)" strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius - stroke / 2 - 4}
          fill="none"
          stroke="var(--line-strong)"
          strokeWidth="1"
          strokeDasharray="2 4"
        />
        <motion.circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={circumference}
          initial={{ strokeDashoffset: circumference }}
          animate={{ strokeDashoffset: circumference * (1 - score / 100) }}
          transition={{ duration: 1.3, ease: EASE_OUT }}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </svg>
      <div className="cc-score__value">
        <div>
          <span className="cc-score__num"><CountUp value={score} duration={1.3} /></span>
          <span className="cc-score__unit">{label}</span>
        </div>
      </div>
    </div>
  );
}
