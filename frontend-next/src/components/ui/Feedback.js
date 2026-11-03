'use client';

import { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { Modal } from './Modal';
import { Button } from './Button';
import { EASE_OUT } from './motion';

const FeedbackContext = createContext(null);

const TOAST_ICONS = {
  success: <CheckCircle2 size={18} />,
  error: <XCircle size={18} />,
  warn: <AlertTriangle size={18} />,
  info: <Info size={18} />,
};

function ToastStack({ toasts, onDismiss }) {
  return (
    <div className="cc-toast-stack" aria-live="polite" aria-relevant="additions">
      <AnimatePresence initial={false}>
        {toasts.map((toast) => (
          <motion.div
            key={toast.id}
            layout
            className="cc-toast"
            role={toast.tone === 'error' ? 'alert' : 'status'}
            initial={{ opacity: 0, y: 18, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1, transition: { duration: 0.35, ease: EASE_OUT } }}
            exit={{ opacity: 0, x: 40, transition: { duration: 0.2 } }}
          >
            <span className={`cc-toast__icon cc-toast__icon--${toast.tone}`}>{TOAST_ICONS[toast.tone]}</span>
            <div className="cc-toast__body">
              {toast.title && <div className="cc-toast__title">{toast.title}</div>}
              {toast.message && <div className="cc-toast__msg">{toast.message}</div>}
            </div>
            <button type="button" className="cc-toast__close" onClick={() => onDismiss(toast.id)} aria-label="Dismiss notification">
              <X size={14} />
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}

export function FeedbackProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const [confirmState, setConfirmState] = useState({ open: false });
  const resolverRef = useRef(null);
  const counter = useRef(0);

  const dismiss = useCallback((id) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const push = useCallback((tone, title, message, options = {}) => {
    counter.current += 1;
    const id = counter.current;
    setToasts((current) => [...current.slice(-3), { id, tone, title, message }]);
    const duration = options.duration ?? (tone === 'error' ? 6500 : 4200);
    window.setTimeout(() => dismiss(id), duration);
    return id;
  }, [dismiss]);

  const toast = useMemo(() => ({
    success: (title, message, options) => push('success', title, message, options),
    error: (title, message, options) => push('error', title, message, options),
    warn: (title, message, options) => push('warn', title, message, options),
    info: (title, message, options) => push('info', title, message, options),
    dismiss,
  }), [push, dismiss]);

  /** confirm({ title, message, confirmLabel, tone: 'danger' | 'default' }) → Promise<boolean> */
  const confirm = useCallback((options = {}) => new Promise((resolve) => {
    resolverRef.current?.(false);
    resolverRef.current = resolve;
    setConfirmState({ ...options, open: true });
  }), []);

  const settle = useCallback((result) => {
    resolverRef.current?.(result);
    resolverRef.current = null;
    setConfirmState((current) => ({ ...current, open: false }));
  }, []);

  const value = useMemo(() => ({ toast, confirm }), [toast, confirm]);
  const danger = confirmState.tone === 'danger';

  return (
    <FeedbackContext.Provider value={value}>
      {children}
      <ToastStack toasts={toasts} onDismiss={dismiss} />
      <Modal
        open={confirmState.open}
        onClose={() => settle(false)}
        size="sm"
        stacked
        icon={danger ? <AlertTriangle size={18} /> : <Info size={18} />}
        title={confirmState.title || 'Are you sure?'}
        footer={(
          <>
            <Button variant="secondary" onClick={() => settle(false)} data-autofocus={danger ? true : undefined}>
              {confirmState.cancelLabel || 'Cancel'}
            </Button>
            <Button variant={danger ? 'danger-solid' : 'primary'} onClick={() => settle(true)} data-autofocus={danger ? undefined : true}>
              {confirmState.confirmLabel || 'Confirm'}
            </Button>
          </>
        )}
      >
        <p className="mb-0 cc-muted" style={{ fontSize: 14, lineHeight: 1.6 }}>{confirmState.message}</p>
      </Modal>
    </FeedbackContext.Provider>
  );
}

function useFeedback() {
  const context = useContext(FeedbackContext);
  if (!context) throw new Error('useToast/useConfirm must be used inside <FeedbackProvider>');
  return context;
}

export const useToast = () => useFeedback().toast;
export const useConfirm = () => useFeedback().confirm;
