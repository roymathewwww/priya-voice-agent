'use client';

import { motion } from 'framer-motion';
import { cx } from '@/lib/cx';
import { EtchedArt } from './EtchedArt';
import { EASE_OUT } from './motion';

export function EmptyState({ art = 'voice', title, description, actions, compact = false, className }) {
  return (
    <motion.div
      className={cx('cc-empty', compact && 'cc-empty--compact', className)}
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.45, ease: EASE_OUT }}
    >
      {art && (
        <div className="cc-empty__art">
          <EtchedArt name={art} size={compact ? 88 : 112} />
        </div>
      )}
      {title && <h3 className="cc-empty__title">{title}</h3>}
      {description && <p className="cc-empty__desc">{description}</p>}
      {actions && <div className="cc-empty__actions">{actions}</div>}
    </motion.div>
  );
}
