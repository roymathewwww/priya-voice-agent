'use client';

import { cx } from '@/lib/cx';

/** tone: neutral | ink | live | warn | danger | paper | outline */
export function Badge({ tone = 'neutral', dot = false, size, className, children, ...rest }) {
  return (
    <span
      className={cx('cc-badge', tone !== 'neutral' && `cc-badge--${tone}`, size === 'lg' && 'cc-badge--lg', className)}
      {...rest}
    >
      {dot && <span className="cc-badge__dot" aria-hidden="true" />}
      {children}
    </span>
  );
}

/** tone: idle | live | warn | error | ink */
export function StatusDot({ tone = 'idle', pulse = false, label, className }) {
  return (
    <span
      className={cx('cc-dot', tone !== 'idle' && `cc-dot--${tone}`, pulse && tone !== 'live' && 'cc-dot--pulse', className)}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    />
  );
}

export function Chip({ icon, className, children, ...rest }) {
  return (
    <span className={cx('cc-chip', className)} {...rest}>
      {icon}
      <span>{children}</span>
    </span>
  );
}
