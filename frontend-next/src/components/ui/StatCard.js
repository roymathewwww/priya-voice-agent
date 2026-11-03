'use client';

import { cx } from '@/lib/cx';
import CountUp from './CountUp';

/** tone: undefined | 'ink' | 'live' | 'paper' */
export function StatCard({ label, value, suffix, decimals = 0, sub, icon, tone, loading = false, className }) {
  return (
    <div className={cx('cc-stat', tone && `cc-stat--${tone}`, className)}>
      <div className="cc-stat__top">
        <span className="cc-stat__label">{label}</span>
        {icon && <span className="cc-stat__icon" aria-hidden="true">{icon}</span>}
      </div>
      <div className="cc-stat__value">
        {loading ? (
          <span className="cc-skeleton" style={{ width: 84, height: 30 }} />
        ) : (
          <>
            <CountUp value={value} decimals={decimals} />
            {suffix && <small>{suffix}</small>}
          </>
        )}
      </div>
      {sub && <div className="cc-stat__sub">{sub}</div>}
    </div>
  );
}
