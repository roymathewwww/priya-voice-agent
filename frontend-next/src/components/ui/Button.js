'use client';

import Link from 'next/link';
import { forwardRef } from 'react';
import { cx } from '@/lib/cx';

function buttonClass({ variant = 'primary', size, block, iconOnly, className }) {
  return cx(
    'cc-btn',
    `cc-btn--${variant}`,
    size && `cc-btn--${size}`,
    block && 'cc-btn--block',
    iconOnly && 'cc-btn--icon',
    className,
  );
}

export const Button = forwardRef(function Button(
  { variant = 'primary', size, icon, iconRight, loading = false, block, className, children, type = 'button', disabled, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      className={buttonClass({ variant, size, block, iconOnly: !children, className })}
      {...rest}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
    >
      {loading ? <span className="cc-spinner cc-spinner--sm" aria-hidden="true" /> : icon}
      {children}
      {!loading && iconRight}
    </button>
  );
});

export function ButtonLink({ href, variant = 'primary', size, icon, iconRight, block, className, children, ...rest }) {
  return (
    <Link href={href} className={buttonClass({ variant, size, block, iconOnly: !children, className })} {...rest}>
      {icon}
      {children}
      {iconRight}
    </Link>
  );
}

export const IconButton = forwardRef(function IconButton(
  { label, size, ghost, className, children, type = 'button', ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      aria-label={label}
      title={label}
      className={cx('cc-icon-btn', size === 'sm' && 'cc-icon-btn--sm', ghost && 'cc-icon-btn--ghost', className)}
      {...rest}
    >
      {children}
    </button>
  );
});
