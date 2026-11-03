'use client';

import { motion } from 'framer-motion';
import { fadeUp, staggerParent } from './motion';

/**
 * Editorial page header: mono eyebrow, title with an optional serif
 * italic accent, supporting copy, and right-aligned actions.
 */
export function PageHeader({ eyebrow, title, accent, description, actions, children }) {
  return (
    <motion.header className="cc-page-header" initial="hidden" animate="show" variants={staggerParent(0.07)}>
      <div className="cc-page-header__main">
        {eyebrow && (
          <motion.div variants={fadeUp}>
            <span className="cc-eyebrow">{eyebrow}</span>
          </motion.div>
        )}
        <motion.h1 variants={fadeUp} className="cc-page-title">
          {title}
          {accent && (
            <>
              {' '}
              <span className="cc-serif">{accent}</span>
            </>
          )}
        </motion.h1>
        {description && (
          <motion.p variants={fadeUp} className="cc-page-desc">
            {description}
          </motion.p>
        )}
        {children && <motion.div variants={fadeUp}>{children}</motion.div>}
      </div>
      {actions && (
        <motion.div variants={fadeUp} className="cc-page-actions">
          {actions}
        </motion.div>
      )}
    </motion.header>
  );
}

export function SectionHead({ title, description, actions }) {
  return (
    <div className="cc-section-head">
      <div>
        <h2 className="cc-section-title">{title}</h2>
        {description && <p className="cc-section-desc">{description}</p>}
      </div>
      {actions && <div className="d-flex gap-2 flex-wrap">{actions}</div>}
    </div>
  );
}
