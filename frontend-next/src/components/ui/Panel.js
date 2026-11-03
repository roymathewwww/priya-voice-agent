'use client';

import { cx } from '@/lib/cx';

/**
 * The standard surface. variant: undefined | 'paper' | 'ink'
 * Header renders only when a title, subtitle or actions are given.
 */
export function Panel({
  as: Tag = 'section',
  title,
  subtitle,
  icon,
  actions,
  footer,
  variant,
  hover = false,
  flush = false,
  clip = false,
  className,
  bodyClassName,
  children,
  ...rest
}) {
  const hasHeader = Boolean(title || subtitle || actions);
  return (
    <Tag
      className={cx('cc-panel', variant && `cc-panel--${variant}`, hover && 'cc-panel--hover', clip && 'cc-panel--clip', className)}
      {...rest}
    >
      {hasHeader && (
        <header className="cc-panel__header">
          <div className="d-flex align-items-start gap-3" style={{ minWidth: 0, flex: '1 1 260px' }}>
            {icon && <span className="cc-panel__title-icon" aria-hidden="true">{icon}</span>}
            <div style={{ minWidth: 0 }}>
              {title && <h2 className="cc-panel__title">{title}</h2>}
              {subtitle && <p className="cc-panel__subtitle">{subtitle}</p>}
            </div>
          </div>
          {actions && <div className="cc-panel__actions">{actions}</div>}
        </header>
      )}
      <div className={cx('cc-panel__body', flush && 'cc-panel__body--flush', bodyClassName)}>{children}</div>
      {footer && <footer className="cc-panel__footer">{footer}</footer>}
    </Tag>
  );
}

export function Tile({ label, value, sub, className, children }) {
  return (
    <div className={cx('cc-tile', className)}>
      {label && <div className="cc-tile__label">{label}</div>}
      {value !== undefined && <div className="cc-tile__value">{value}</div>}
      {sub && <div className="cc-tile__sub">{sub}</div>}
      {children}
    </div>
  );
}

export function KeyValue({ rows }) {
  return (
    <dl className="cc-kv mb-0">
      {rows.filter(Boolean).map(([key, value]) => (
        <div key={key} className="cc-kv__row">
          <dt className="cc-kv__key fw-normal">{key}</dt>
          <dd className="cc-kv__value mb-0">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
