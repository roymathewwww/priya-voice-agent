'use client';

import { useEffect, useRef } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Bot, User } from 'lucide-react';
import { cx } from '@/lib/cx';
import { gsap, useGSAP, FULL_MOTION_QUERY } from '@/lib/gsap';
import { EmptyState } from './EmptyState';
import { EASE_OUT } from './motion';

/* ── Voice orb: GSAP timeline that breathes when idle and ripples when live ── */
export function VoiceOrb({ live = false, icon }) {
  const scope = useRef(null);

  useGSAP(() => {
    const mm = gsap.matchMedia();
    mm.add(FULL_MOTION_QUERY, () => {
      const root = scope.current;
      if (!root) return;
      const rings = root.querySelectorAll('[data-orb-ring]');
      const dashed = root.querySelector('[data-orb-dashed]');
      const core = root.querySelector('[data-orb-core]');
      const ripples = root.querySelectorAll('[data-orb-ripple]');

      gsap.to(dashed, { rotation: 360, duration: live ? 12 : 46, repeat: -1, ease: 'none' });
      gsap.to(rings, {
        scale: live ? 1.07 : 1.025,
        opacity: live ? 1 : 0.65,
        duration: live ? 1.05 : 2.8,
        ease: 'sine.inOut',
        yoyo: true,
        repeat: -1,
        stagger: 0.3,
      });
      gsap.to(core, { scale: live ? 1.045 : 1.012, duration: live ? 0.75 : 2.6, ease: 'sine.inOut', yoyo: true, repeat: -1 });
      if (live && ripples.length) {
        gsap.fromTo(
          ripples,
          { scale: 0.7, opacity: 0.6 },
          { scale: 1.75, opacity: 0, duration: 2.6, ease: 'power2.out', repeat: -1, stagger: 0.85 },
        );
      }
    });
    return () => mm.revert();
  }, { scope, dependencies: [live], revertOnUpdate: true });

  return (
    <div ref={scope} className={cx('cc-orb', live && 'is-live')} aria-hidden="true">
      <span className="cc-orb__ring" data-orb-ring />
      <span className="cc-orb__ring" data-orb-dashed />
      <span className="cc-orb__ring" data-orb-ring />
      {live && (
        <>
          <span className="cc-orb__ripple" data-orb-ripple />
          <span className="cc-orb__ripple" data-orb-ripple />
          <span className="cc-orb__ripple" data-orb-ripple />
        </>
      )}
      <span className="cc-orb__core" data-orb-core>{icon}</span>
    </div>
  );
}

/* ── Waveform bars (CSS keyframes; paused when idle) ────────── */
const BAR_SHAPE = [0.32, 0.55, 0.85, 0.62, 1, 0.74, 0.48, 0.9, 0.58, 0.36, 0.7, 0.95, 0.52, 0.8, 0.42, 0.66, 0.3, 0.6];

export function Waveform({ active = false, bars = 18, className, style }) {
  return (
    <div className={cx('cc-wave', active && 'is-active', className)} style={style} aria-hidden="true">
      {Array.from({ length: bars }).map((_, index) => (
        <span
          key={index}
          className="cc-wave__bar"
          style={{
            height: `${Math.round(BAR_SHAPE[index % BAR_SHAPE.length] * 100)}%`,
            animationDelay: `${-((index * 137) % 900) / 1000}s`,
          }}
        />
      ))}
    </div>
  );
}

/* ── Transcript feed: chat bubbles that animate in and auto-scroll ── */
const defaultIsAgent = (message) => message.speaker === 'agent';

export function TranscriptFeed({
  items,
  agentName = 'Agent',
  userName = 'You',
  isAgent = defaultIsAgent,
  emptyTitle = 'No conversation yet',
  emptyText = 'Transcript lines will appear here as the conversation happens.',
  maxHeight = 420,
  minHeight,
}) {
  const scrollRef = useRef(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [items.length]);

  return (
    <div ref={scrollRef} style={{ maxHeight, minHeight, overflowY: 'auto' }}>
      {items.length === 0 ? (
        <EmptyState compact art="voice" title={emptyTitle} description={emptyText} />
      ) : (
        <div className="cc-transcript" role="log" aria-live="polite" aria-relevant="additions">
          <AnimatePresence initial={false}>
            {items.map((message, index) => {
              const fromAgent = isAgent(message);
              return (
                <motion.div
                  // transcripts are append-only, so the index is a stable key
                  key={index}
                  layout="position"
                  className={cx('cc-bubble', fromAgent ? 'cc-bubble--agent' : 'cc-bubble--user')}
                  initial={{ opacity: 0, y: 10, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  transition={{ duration: 0.35, ease: EASE_OUT }}
                >
                  <div className="cc-bubble__who">
                    {fromAgent ? <Bot size={11} aria-hidden="true" /> : <User size={11} aria-hidden="true" />}
                    {fromAgent ? agentName : userName}
                  </div>
                  {message.text || message.content}
                </motion.div>
              );
            })}
          </AnimatePresence>
        </div>
      )}
    </div>
  );
}
