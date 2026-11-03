'use client';

import { motion } from 'framer-motion';
import { RefreshCw } from 'lucide-react';
import { Panel } from './Panel';
import { Badge } from './Badge';
import { Button } from './Button';
import { Callout } from './Display';
import { EtchedArt } from './EtchedArt';
import { fadeUp, staggerParent } from './motion';

function humanize(value) {
  return String(value ?? '').replaceAll('_', ' ');
}

/**
 * Shared renderer for the read-only QA / readiness snapshots
 * (demo QA, tenant security audit, final canary, campaign E2E, telephony QA).
 *
 * flags:    [{ show: boolean, label: string }]   → "nothing changed" guarantees
 * summary:  [{ label, value }]                   → headline numbers
 * failLabel(item) → label for criteria that did not pass (default "Review")
 */
export function ReadinessPanel({
  title,
  subtitle,
  icon,
  data,
  loading = false,
  onCheck,
  checkLabel = 'Check now',
  extraActions,
  emptyText = 'No snapshot loaded yet. Run a check to capture one.',
  flags = [],
  summary = [],
  failLabel = () => 'Review',
  meta,
}) {
  const visibleFlags = flags.filter((flag) => flag.show);
  const ready = data?.status === 'ready';

  return (
    <Panel
      className="mb-4"
      title={title}
      subtitle={subtitle}
      icon={icon}
      actions={(
        <>
          {extraActions}
          {onCheck && (
            <Button variant="secondary" size="sm" icon={<RefreshCw size={13} />} loading={loading} onClick={onCheck}>
              {loading ? 'Checking' : checkLabel}
            </Button>
          )}
        </>
      )}
    >
      {!data ? (
        <div className="d-flex align-items-center gap-3 cc-muted" style={{ fontSize: 13.5 }}>
          <span className="cc-faint flex-shrink-0"><EtchedArt name="chart" size={56} /></span>
          <span>{loading ? 'Collecting a fresh snapshot…' : emptyText}</span>
        </div>
      ) : (
        <motion.div initial="hidden" animate="show" variants={staggerParent(0.04)}>
          <motion.div variants={fadeUp} className="d-flex flex-wrap align-items-center gap-2 mb-3">
            <Badge tone={ready ? 'live' : 'warn'} dot size="lg">{humanize(data.status || 'unknown')}</Badge>
            <span className="cc-muted" style={{ fontSize: 12.5 }}>Mode: <span className="cc-mono">{humanize(data.mode || 'read_only')}</span></span>
            {meta}
            {visibleFlags.map((flag) => (
              <Badge key={flag.label} tone="outline">{flag.label}</Badge>
            ))}
          </motion.div>

          {data.blockers?.length > 0 && (
            <motion.div variants={fadeUp} className="mb-3">
              <Callout tone="warn" title={`${data.blockers.length} blocker${data.blockers.length === 1 ? '' : 's'}`}>
                <span className="cc-mono" style={{ fontSize: 12 }}>{data.blockers.map(humanize).join(' · ')}</span>
              </Callout>
            </motion.div>
          )}

          {summary.length > 0 && (
            <div className="row g-2 mb-3">
              {summary.map((item) => (
                <motion.div key={item.label} variants={fadeUp} className="col-6 col-md-3">
                  <div className="cc-tile">
                    <div className="cc-tile__label">{item.label}</div>
                    <div className="cc-tile__value">{item.value}</div>
                  </div>
                </motion.div>
              ))}
            </div>
          )}

          {(data.criteria || []).length > 0 && (
            <div className="row g-2">
              {data.criteria.map((item) => (
                <motion.div key={item.key || item.label} variants={fadeUp} className="col-md-6 col-xl-4">
                  <div className="cc-tile" style={{ background: item.passed ? 'var(--paper-50)' : 'var(--color-white)' }}>
                    <div className="d-flex justify-content-between align-items-start gap-2">
                      <div style={{ fontSize: 13.5, fontWeight: 600, lineHeight: 1.35 }}>{item.label}</div>
                      <Badge tone={item.passed ? 'live' : 'danger'}>{item.passed ? 'Pass' : failLabel(item)}</Badge>
                    </div>
                    {item.detail && <div className="cc-muted mt-2" style={{ fontSize: 12.5, lineHeight: 1.5 }}>{item.detail}</div>}
                  </div>
                </motion.div>
              ))}
            </div>
          )}
        </motion.div>
      )}
    </Panel>
  );
}
