'use client';

import { motion } from 'framer-motion';

// One easing family across the product: fast out, soft landing.
export const EASE_OUT = [0.22, 1, 0.36, 1];
export const EASE_IN_OUT = [0.65, 0, 0.35, 1];
export const SPRING = { type: 'spring', stiffness: 420, damping: 34, mass: 0.8 };
export const SPRING_SOFT = { type: 'spring', stiffness: 260, damping: 30 };

export const fadeUp = {
  hidden: { opacity: 0, y: 14 },
  show: { opacity: 1, y: 0, transition: { duration: 0.5, ease: EASE_OUT } },
};

export const fadeIn = {
  hidden: { opacity: 0 },
  show: { opacity: 1, transition: { duration: 0.4, ease: EASE_OUT } },
};

export const scaleIn = {
  hidden: { opacity: 0, scale: 0.96, y: 8 },
  show: { opacity: 1, scale: 1, y: 0, transition: { duration: 0.45, ease: EASE_OUT } },
};

export function staggerParent(stagger = 0.06, delay = 0) {
  return {
    hidden: {},
    show: { transition: { staggerChildren: stagger, delayChildren: delay } },
  };
}

const MOTION_TAGS = {
  div: motion.div,
  section: motion.section,
  ul: motion.ul,
  li: motion.li,
  tbody: motion.tbody,
  tr: motion.tr,
  span: motion.span,
  article: motion.article,
};

/** Staggers its StaggerItem children in on mount. */
export function Stagger({ as = 'div', stagger = 0.06, delay = 0, className, children, ...rest }) {
  const Tag = MOTION_TAGS[as] || motion.div;
  return (
    <Tag className={className} variants={staggerParent(stagger, delay)} initial="hidden" animate="show" {...rest}>
      {children}
    </Tag>
  );
}

export function StaggerItem({ as = 'div', variant = 'fadeUp', className, children, ...rest }) {
  const Tag = MOTION_TAGS[as] || motion.div;
  const variants = variant === 'scale' ? scaleIn : variant === 'fade' ? fadeIn : fadeUp;
  return (
    <Tag className={className} variants={variants} {...rest}>
      {children}
    </Tag>
  );
}

/** Fades content up the first time it scrolls into view. */
export function Reveal({ as = 'div', delay = 0, y = 16, className, children, ...rest }) {
  const Tag = MOTION_TAGS[as] || motion.div;
  return (
    <Tag
      className={className}
      initial={{ opacity: 0, y }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '0px 0px -8% 0px' }}
      transition={{ duration: 0.55, delay, ease: EASE_OUT }}
      {...rest}
    >
      {children}
    </Tag>
  );
}
