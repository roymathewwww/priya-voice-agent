'use client';

import { useCallback, useEffect, useId, useRef, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { X } from 'lucide-react';
import { cx } from '@/lib/cx';
import { EASE_OUT } from './motion';

/* ── Shared overlay plumbing ────────────────────────────────── */

const subscribeNoop = () => () => {};
function useIsClient() {
  return useSyncExternalStore(subscribeNoop, () => true, () => false);
}

// Only the top-most overlay reacts to Escape; scroll stays locked while any is open.
const overlayStack = [];
let scrollLocks = 0;
let previousOverflow = '';

function lockScroll() {
  if (scrollLocks === 0) {
    previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  }
  scrollLocks += 1;
}

function unlockScroll() {
  scrollLocks = Math.max(0, scrollLocks - 1);
  if (scrollLocks === 0) document.body.style.overflow = previousOverflow;
}

const FOCUSABLE = 'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

function useOverlayBehaviour({ open, onClose, dismissible, panelRef }) {
  const id = useId();
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return undefined;
    const returnFocusTo = document.activeElement;
    overlayStack.push(id);
    lockScroll();

    // Move focus inside, preferring the first form control.
    const frame = requestAnimationFrame(() => {
      const panel = panelRef.current;
      if (!panel) return;
      const preferred = panel.querySelector('[data-autofocus], input:not([type="hidden"]):not([disabled]), textarea, select');
      const target = preferred || panel.querySelector(FOCUSABLE) || panel;
      target.focus({ preventScroll: true });
    });

    const onKeyDown = (event) => {
      if (overlayStack[overlayStack.length - 1] !== id) return;
      if (event.key === 'Escape' && dismissible) {
        event.stopPropagation();
        onCloseRef.current?.();
        return;
      }
      if (event.key === 'Tab' && panelRef.current) {
        const nodes = Array.from(panelRef.current.querySelectorAll(FOCUSABLE)).filter((el) => el.offsetParent !== null);
        if (!nodes.length) return;
        const first = nodes[0];
        const last = nodes[nodes.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKeyDown);

    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('keydown', onKeyDown);
      const index = overlayStack.lastIndexOf(id);
      if (index >= 0) overlayStack.splice(index, 1);
      unlockScroll();
      if (returnFocusTo && typeof returnFocusTo.focus === 'function') {
        returnFocusTo.focus({ preventScroll: true });
      }
    };
  }, [open, dismissible, id, panelRef]);

  return id;
}

/* ── Modal ──────────────────────────────────────────────────── */

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  icon,
  size = 'md',
  footer,
  footerBetween = false,
  children,
  bodyClassName,
  paperBody = false,
  dismissible = true,
  closeOnBackdrop = true,
  stacked = false,
  headerExtra,
  panelClassName,
}) {
  const isClient = useIsClient();
  const panelRef = useRef(null);
  const labelId = useOverlayBehaviour({ open, onClose, dismissible, panelRef });
  const handleBackdrop = useCallback(() => {
    if (dismissible && closeOnBackdrop) onClose?.();
  }, [dismissible, closeOnBackdrop, onClose]);

  if (!isClient) return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <div className={cx('cc-overlay-root', stacked && 'cc-overlay-root--stack')}>
          <motion.div
            className="cc-backdrop"
            onClick={handleBackdrop}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.22 }}
          />
          <motion.div
            ref={panelRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby={title ? `${labelId}-title` : undefined}
            tabIndex={-1}
            className={cx('cc-modal', size !== 'md' && `cc-modal--${size}`, panelClassName)}
            initial={{ opacity: 0, y: 22, scale: 0.975 }}
            animate={{ opacity: 1, y: 0, scale: 1, transition: { duration: 0.38, ease: EASE_OUT } }}
            exit={{ opacity: 0, y: 12, scale: 0.985, transition: { duration: 0.18, ease: 'easeIn' } }}
          >
            {(title || subtitle) && (
              <div className="cc-modal__header">
                <div className="cc-modal__heading">
                  {icon && <span className="cc-modal__icon" aria-hidden="true">{icon}</span>}
                  <div style={{ minWidth: 0 }}>
                    {title && <h2 id={`${labelId}-title`} className="cc-modal__title">{title}</h2>}
                    {subtitle && <p className="cc-modal__subtitle">{subtitle}</p>}
                  </div>
                </div>
                <div className="d-flex align-items-center gap-2 flex-shrink-0">
                  {headerExtra}
                  {dismissible && (
                    <button type="button" className="cc-icon-btn cc-icon-btn--sm" onClick={onClose} aria-label="Close dialog">
                      <X size={16} />
                    </button>
                  )}
                </div>
              </div>
            )}
            <div className={cx('cc-modal__body', paperBody && 'cc-modal__body--paper', bodyClassName)}>{children}</div>
            {footer && <div className={cx('cc-modal__footer', footerBetween && 'cc-modal__footer--between')}>{footer}</div>}
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

/* ── Drawer (right-side sheet) ──────────────────────────────── */

export function Drawer({ open, onClose, title, subtitle, icon, footer, children, width = 500, bodyClassName }) {
  const isClient = useIsClient();
  const panelRef = useRef(null);
  const labelId = useOverlayBehaviour({ open, onClose, dismissible: true, panelRef });

  if (!isClient) return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <div className="cc-drawer-root">
          <motion.div
            className="cc-backdrop"
            onClick={onClose}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.22 }}
          />
          <motion.aside
            ref={panelRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby={`${labelId}-title`}
            tabIndex={-1}
            className="cc-drawer"
            style={{ width: `min(${width}px, 100vw)` }}
            initial={{ x: '100%' }}
            animate={{ x: 0, transition: { duration: 0.42, ease: EASE_OUT } }}
            exit={{ x: '100%', transition: { duration: 0.24, ease: 'easeIn' } }}
          >
            <div className="cc-modal__header">
              <div className="cc-modal__heading">
                {icon && <span className="cc-modal__icon" aria-hidden="true">{icon}</span>}
                <div style={{ minWidth: 0 }}>
                  <h2 id={`${labelId}-title`} className="cc-modal__title">{title}</h2>
                  {subtitle && <p className="cc-modal__subtitle">{subtitle}</p>}
                </div>
              </div>
              <button type="button" className="cc-icon-btn cc-icon-btn--sm" onClick={onClose} aria-label="Close panel">
                <X size={16} />
              </button>
            </div>
            <div className={cx('cc-modal__body', bodyClassName)}>{children}</div>
            {footer && <div className="cc-modal__footer">{footer}</div>}
          </motion.aside>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
