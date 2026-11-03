'use client';

import { AnimatePresence, motion } from 'framer-motion';
import { Mic, Play, Square } from 'lucide-react';
import { Badge, VoiceOrb, Waveform, EASE_OUT } from '@/components/ui';

/** Strips leading status emoji from hook messages ("🔴 Listening…" → "Listening…"). */
function cleanStatus(text) {
  return String(text || '').replace(/^[^\p{L}\p{N}]+/u, '') || 'Idle';
}

/**
 * The ink "studio" card shared by Demo Campaign and Talk Live:
 * a GSAP-driven orb, live waveform, status line and the call button.
 */
export default function VoiceStudio({
  agentName,
  icon,
  statusText,
  isConnected,
  onToggle,
  meta = [],
  startLabel = 'Start demo call',
  endLabel = 'End conversation',
  hint = 'Allow mic access when prompted',
}) {
  return (
    <section className="cc-studio h-100" aria-label={`Voice session with ${agentName}`}>
      <VoiceOrb live={isConnected} icon={icon || <Mic size={34} strokeWidth={1.5} />} />

      <h2 className="cc-studio__name">{agentName}</h2>

      <div className="cc-studio__status" aria-live="polite">
        {isConnected ? <span className="cc-dot cc-dot--live" /> : <span className="cc-dot" style={{ background: 'var(--paper-700)' }} />}
        <AnimatePresence mode="wait" initial={false}>
          <motion.span
            key={cleanStatus(statusText)}
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.2 }}
          >
            {cleanStatus(statusText)}
          </motion.span>
        </AnimatePresence>
      </div>

      <div className="mt-3" style={{ color: isConnected ? 'var(--live-500)' : 'var(--paper-700)' }}>
        <Waveform active={isConnected} bars={24} />
      </div>

      {meta.length > 0 && (
        <div className="cc-studio__meta">
          {meta.filter(Boolean).map((item) => <Badge key={item}>{item}</Badge>)}
        </div>
      )}

      <button
        type="button"
        onClick={onToggle}
        className={`cc-btn cc-btn--lg cc-btn--block mt-4 ${isConnected ? 'cc-btn--outline-light' : 'cc-btn--light'}`}
        aria-pressed={isConnected}
      >
        <AnimatePresence mode="wait" initial={false}>
          <motion.span
            key={isConnected ? 'end' : 'start'}
            className="d-inline-flex align-items-center gap-2"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.18, ease: EASE_OUT }}
          >
            {isConnected ? <><Square size={14} strokeWidth={2.4} /> {endLabel}</> : <><Play size={14} fill="currentColor" strokeWidth={0} /> {startLabel}</>}
          </motion.span>
        </AnimatePresence>
      </button>

      <div className="cc-studio__hint">
        <Mic size={12} /> {hint}
      </div>
    </section>
  );
}
