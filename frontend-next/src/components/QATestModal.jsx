import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { Activity, BadgeCheck, ClipboardCheck, Play } from 'lucide-react';
import {
  Badge, Button, Callout, EtchedArt, KeyValue, Modal, Progress, ScoreRing, Stagger, StaggerItem, EASE_OUT,
} from '@/components/ui';

export default function QATestModal({ agent, onClose, API, headers, onCertifySuccess }) {
  const [qaReport, setQaReport] = useState(null);
  const [loading, setLoading] = useState(false);
  const [stressLoading, setStressLoading] = useState(false);
  const [certifying, setCertifying] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const runQaTest = async () => {
    setLoading(true);
    setError('');
    setMessage('');
    setQaReport(null);
    try {
      const res = await fetch(`${API}/api/agents/${agent.id}/qa-test`, {
        method: 'POST',
        headers
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.detail || 'QA Test Failed');
      }
      const data = await res.json();
      setQaReport(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const runStressTest = async () => {
    setStressLoading(true);
    setError('');
    setMessage('');
    try {
      const res = await fetch(`${API}/api/agents/${agent.id}/stress-test`, {
        method: 'POST',
        headers
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.detail || 'Stress Test Failed');
      }
      const data = await res.json();
      setMessage(data.message || 'Stress test queued successfully.');
    } catch (err) {
      setError(err.message);
    } finally {
      setStressLoading(false);
    }
  };

  const certifyAgent = async () => {
    setError('');
    setMessage('');
    setCertifying(true);
    try {
      const res = await fetch(`${API}/api/agents/${agent.id}/certify`, {
        method: 'PUT',
        headers
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.detail || 'Certification Failed');
      }
      setMessage('Agent certified successfully for production.');
      if (onCertifySuccess) onCertifySuccess();
    } catch (err) {
      setError(err.message);
    } finally {
      setCertifying(false);
    }
  };

  const hasPreviousScore = agent.qa_score !== null && agent.qa_score !== undefined;
  const passing = qaReport && qaReport.overall_score >= 95;

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      icon={<ClipboardCheck size={18} />}
      title="Internal QA simulator"
      subtitle={`${agent.name || 'Voice agent'} — simulated conversations scored for intent handling, fallbacks and compliance.`}
      dismissible={!loading && !certifying}
      footerBetween
      footer={(
        <>
          <span className="cc-muted" style={{ fontSize: 12.5 }}>Certification requires an overall score of 95 or more.</span>
          <div className="d-flex gap-2">
            <Button variant="secondary" onClick={onClose} disabled={loading || certifying}>Close</Button>
            {qaReport && (
              <Button variant="success" icon={<BadgeCheck size={15} />} onClick={certifyAgent} disabled={!passing} loading={certifying}>
                Certify for production
              </Button>
            )}
          </div>
        </>
      )}
    >
      <div className="d-flex flex-column gap-3">
        {error && <Callout tone="danger">{error}</Callout>}
        {message && <Callout tone="live">{message}</Callout>}

        <div className="d-flex flex-wrap gap-2">
          <Button icon={<Play size={13} fill="currentColor" />} onClick={runQaTest} loading={loading} disabled={stressLoading}>
            {loading ? 'Running QA' : 'Run QA test'}
          </Button>
          <Button variant="secondary" icon={<Activity size={14} />} onClick={runStressTest} loading={stressLoading} disabled={loading}>
            {stressLoading ? 'Queuing' : 'Run stress test'}
          </Button>
        </div>

        {loading && (
          <div className="cc-tile text-center py-4">
            <div className="cc-faint mb-2"><EtchedArt name="voice" size={96} /></div>
            <div className="cc-strong mb-1">Simulating conversations…</div>
            <div className="cc-muted mb-3" style={{ fontSize: 13 }}>Scripted callers are talking to this agent. This usually takes under a minute.</div>
            <div className="mx-auto" style={{ maxWidth: 260 }}><Progress indeterminate label="QA in progress" /></div>
          </div>
        )}

        {qaReport && !loading && (
          <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.45, ease: EASE_OUT }} className="d-flex flex-column gap-3">
            <div className="cc-panel p-4 d-flex flex-wrap align-items-center gap-4">
              <ScoreRing value={qaReport.overall_score} size={124} />
              <div style={{ flex: '1 1 260px' }}>
                <div className="cc-label mb-1">QA report scorecard</div>
                <h3 style={{ fontSize: 20, marginBottom: 6, color: passing ? 'var(--live-700)' : 'var(--error-700)' }}>
                  Overall score: {qaReport.overall_score}/100
                </h3>
                <p className="cc-muted mb-0" style={{ fontSize: 13.5 }}>
                  {passing ? 'Above the certification bar — this agent can be certified for production.' : 'Below the 95-point bar. Review the failures below, adjust the script and run QA again.'}
                </p>
              </div>
            </div>

            {Object.keys(qaReport.metrics || {}).length > 0 && (
              <Stagger className="row g-2" stagger={0.04}>
                {Object.entries(qaReport.metrics || {}).map(([key, val]) => (
                  <StaggerItem className="col-md-6" key={key}>
                    <div className="cc-tile d-flex justify-content-between align-items-center gap-2">
                      <span style={{ fontSize: 13.5 }}>{key}</span>
                      <Badge tone={val === 'PASS' ? 'live' : 'danger'}>{val}</Badge>
                    </div>
                  </StaggerItem>
                ))}
              </Stagger>
            )}

            {qaReport.failures && qaReport.failures.length > 0 && (
              <div>
                <div className="cc-label mb-2" style={{ color: 'var(--error-700)' }}>Failure report · {qaReport.failures.length}</div>
                <div className="d-flex flex-column gap-2">
                  {qaReport.failures.map((fail, i) => (
                    <div className="cc-tile" key={i} style={{ background: 'var(--warn-50)', borderColor: 'var(--warn-200)' }}>
                      <div className="cc-strong mb-1" style={{ fontSize: 14 }}>{fail.test}</div>
                      <KeyValue
                        rows={[
                          ['User input', `“${fail.user_input}”`],
                          ['Agent response', `“${fail.agent_response || 'N/A'}”`],
                          ['Expected', fail.expected_response || 'N/A'],
                          ['Root cause', fail.root_cause],
                          ['Suggested fix', fail.suggested_fix],
                        ]}
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}

            {qaReport.failures && qaReport.failures.length === 0 && (
              <Callout tone="live" title="All tests passed!">The agent is ready for production.</Callout>
            )}
          </motion.div>
        )}

        {!qaReport && !loading && (agent.last_qa_report || hasPreviousScore) && (
          <Callout tone="info" title="Previous QA run">
            Score {hasPreviousScore ? `${agent.qa_score}/100` : '—'} · Status {agent.certification_status || 'Draft'}
          </Callout>
        )}
      </div>
    </Modal>
  );
}
