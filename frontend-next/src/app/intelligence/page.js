'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Ban, Bot, FilePlus2, FileSearch, Gauge, Globe, History, LifeBuoy, RefreshCw, RotateCcw, ScanSearch, ShieldCheck, Sparkles,
} from 'lucide-react';
import DashboardLayout from '@/components/DashboardLayout';
import FlowPreviewModal from '@/components/FlowPreviewModal';
import { useAuth } from '@/context/AuthContext';
import {
  Badge, Button, ButtonLink, Callout, EmptyState, Listbox, Modal, PageHeader, Panel, SkeletonRows, Stagger, StaggerItem,
} from '@/components/ui';

const API = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';
const FLOW_VISUALIZATION_ENABLED = process.env.NEXT_PUBLIC_FLOW_VISUALIZATION_ENABLED === 'true';
const SCRAPE_GENERATE_SCRIPT_ENABLED = process.env.NEXT_PUBLIC_SCRAPE_GENERATE_SCRIPT_ENABLED === 'true';
const SCRAPE_WORKER_V1_ENABLED = process.env.NEXT_PUBLIC_SCRAPE_WORKER_V1_ENABLED === 'true';
const SCRAPE_JOB_CANCEL_ENABLED = process.env.NEXT_PUBLIC_SCRAPE_JOB_CANCEL_ENABLED === 'true';
const SCRAPE_STALE_RECOVERY_ENABLED = process.env.NEXT_PUBLIC_SCRAPE_STALE_RECOVERY_ENABLED === 'true';
const SCRAPE_JOB_EVENTS_ENABLED = process.env.NEXT_PUBLIC_SCRAPE_JOB_EVENTS_ENABLED === 'true';
const SCRAPE_LIVE_QA_READINESS_ENABLED = process.env.NEXT_PUBLIC_SCRAPE_LIVE_QA_READINESS_ENABLED === 'true';
const SCRAPE_GENERATED_DRAFT_QA_ENABLED = process.env.NEXT_PUBLIC_SCRAPE_GENERATED_DRAFT_QA_ENABLED === 'true';

function formatDate(value) {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString();
}

function formatEventType(value) {
  return String(value || 'event').replaceAll('_', ' ');
}

function extractionQuality(job) {
  return job?.latest_extraction?.extraction?.quality || null;
}

function sourceEvidenceFromKnowledge(knowledge) {
  const values = [];
  const add = (items) => {
    (items || []).forEach((item) => {
      if (typeof item === 'string') values.push(item);
    });
  };
  if (knowledge?.source_url) values.push(knowledge.source_url);
  add(knowledge?.company?.evidence);
  (knowledge?.products_or_services || []).forEach((item) => add(item.evidence));
  (knowledge?.value_propositions || []).forEach((item) => add(item.evidence));
  (knowledge?.faqs || []).forEach((item) => add(item.evidence));
  (knowledge?.pages_crawled || []).forEach((page) => {
    if (page?.url) values.push(page.url);
  });
  return [...new Set(values.filter(Boolean))].slice(0, 8);
}

function contentInventoryItems(knowledge) {
  const pageTypes = knowledge?.content_inventory?.page_types || {};
  return Object.entries(pageTypes)
    .filter(([, count]) => Number(count) > 0)
    .sort(([left], [right]) => left.localeCompare(right))
    .slice(0, 8);
}

function guidanceSummary(knowledge) {
  const questions = (knowledge?.qualification_questions || []).filter(Boolean).slice(0, 4);
  const objections = (knowledge?.objections || [])
    .filter((item) => item?.intent || item?.guidance)
    .slice(0, 4);
  const faqs = (knowledge?.faqs || [])
    .filter((item) => item?.question)
    .slice(0, 4);
  return {
    questions,
    objections,
    faqs,
    hasItems: Boolean(questions.length || objections.length || faqs.length),
  };
}

function canDispatchJob(job) {
  return SCRAPE_WORKER_V1_ENABLED && ['queued', 'failed'].includes(job?.status || 'queued');
}

function canCancelJob(job) {
  return SCRAPE_JOB_CANCEL_ENABLED && ['queued', 'dispatching', 'running'].includes(job?.status || 'queued');
}

function canRecoverStaleJob(job) {
  return SCRAPE_STALE_RECOVERY_ENABLED
    && job?.health?.is_stale
    && ['dispatching', 'running'].includes(job?.status || 'queued');
}

function hasGeneratedDraft(job) {
  return Boolean((job?.drafts || []).length || (job?.diagnostics?.draft_count || 0) > 0);
}

function canCreateDraft(job) {
  if (!SCRAPE_GENERATE_SCRIPT_ENABLED || !job?.agent_id) return false;
  if (hasGeneratedDraft(job)) return false;
  if (!SCRAPE_WORKER_V1_ENABLED) return true;
  return Boolean(job?.latest_extraction?.extraction);
}

function canSaveDraftToFlow(draft) {
  return FLOW_VISUALIZATION_ENABLED && SCRAPE_GENERATE_SCRIPT_ENABLED && Boolean(draft?.id);
}

const STATUS_FILTERS = [
  { value: '', label: 'All statuses' },
  { value: 'queued', label: 'Queued' },
  { value: 'dispatching', label: 'Dispatching' },
  { value: 'running', label: 'Running' },
  { value: 'completed', label: 'Completed' },
  { value: 'draft_ready', label: 'Draft ready' },
  { value: 'failed', label: 'Failed' },
  { value: 'cancelled', label: 'Cancelled' },
];

function statusTone(status) {
  if (status === 'failed') return 'danger';
  if (status === 'completed' || status === 'draft_ready' || status === 'flow_draft_saved') return 'live';
  if (status === 'running' || status === 'dispatching') return 'ink';
  if (status === 'cancelled') return 'warn';
  return 'neutral';
}

function qualityTone(level) {
  if (level === 'high') return 'live';
  if (level === 'medium') return 'paper';
  if (level === 'low') return 'warn';
  return 'neutral';
}

function ConversationGuidance({ knowledge }) {
  const guidance = guidanceSummary(knowledge);
  if (!guidance.hasItems) return null;

  return (
    <div className="mt-3 pt-3" style={{ borderTop: '1px dashed var(--line-strong)' }}>
      <div className="cc-label mb-2">Conversation guidance</div>
      <div className="row g-2" style={{ fontSize: 12.5, lineHeight: 1.5 }}>
        {guidance.questions.length > 0 && (
          <div className="col-md-4">
            <div className="fw-semibold mb-1">Qualification</div>
            <ul className="mb-0 ps-3 cc-muted">
              {guidance.questions.map((question, index) => (
                <li key={`${question}-${index}`}>{question}</li>
              ))}
            </ul>
          </div>
        )}
        {guidance.objections.length > 0 && (
          <div className="col-md-4">
            <div className="fw-semibold mb-1">Objections</div>
            <ul className="mb-0 ps-3 cc-muted">
              {guidance.objections.map((item, index) => (
                <li key={`${item.intent || 'objection'}-${index}`}>
                  <span className="text-capitalize cc-strong">{String(item.intent || 'objection').replaceAll('_', ' ')}</span>
                  {item.guidance ? `: ${item.guidance}` : ''}
                </li>
              ))}
            </ul>
          </div>
        )}
        {guidance.faqs.length > 0 && (
          <div className="col-md-4">
            <div className="fw-semibold mb-1">FAQs</div>
            <ul className="mb-0 ps-3 cc-muted">
              {guidance.faqs.map((item, index) => (
                <li key={`${item.question}-${index}`}>{item.question}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}

function SnapshotTiles({ tiles }) {
  return (
    <Stagger className="row g-2 mb-3" stagger={0.04}>
      {tiles.map((tile) => (
        <StaggerItem key={tile.label} className="col-6 col-md-3">
          <div className="cc-tile">
            <div className="cc-tile__label">{tile.label}</div>
            <div className="cc-tile__value text-capitalize">{tile.value}</div>
          </div>
        </StaggerItem>
      ))}
    </Stagger>
  );
}

/** Live-QA style snapshot: headline tiles, pass/review criteria and recent samples. */
function QaSnapshotPanel({ icon, title, subtitle, data, loading, onCheck, tiles, samples, samplesTitle, emptySamples, emptyText, loadingText }) {
  return (
    <Panel
      className="mb-4"
      icon={icon}
      title={title}
      subtitle={subtitle}
      actions={(
        <Button variant="secondary" size="sm" icon={<RefreshCw size={13} />} onClick={onCheck} loading={loading}>
          {loading ? 'Checking' : 'Check'}
        </Button>
      )}
    >
      {data ? (
        <>
          <SnapshotTiles tiles={tiles} />
          <div className="row g-3">
            <div className="col-lg-6">
              <div className="cc-tile h-100" style={{ background: 'var(--color-white)' }}>
                <div className="cc-tile__label mb-2">QA criteria</div>
                <div className="d-flex flex-column">
                  {(data.criteria || []).map((item) => (
                    <div key={item.key} className="d-flex justify-content-between align-items-center gap-3 py-2" style={{ borderBottom: '1px dashed var(--line)', fontSize: 13 }}>
                      <span>{item.label}</span>
                      <Badge tone={item.passed ? 'live' : 'warn'}>{item.passed ? 'Pass' : 'Review'}</Badge>
                    </div>
                  ))}
                  {(data.criteria || []).length === 0 && <span className="cc-faint" style={{ fontSize: 13 }}>No criteria reported.</span>}
                </div>
              </div>
            </div>
            <div className="col-lg-6">
              <div className="cc-tile h-100" style={{ background: 'var(--color-white)' }}>
                <div className="cc-tile__label mb-2">{samplesTitle}</div>
                {samples.length ? (
                  <div className="d-flex flex-column">
                    {samples.map((sample) => (
                      <div key={sample.key} className="d-flex justify-content-between align-items-center gap-3 py-2" style={{ borderBottom: '1px dashed var(--line)', fontSize: 13 }}>
                        <span className="cc-truncate cc-mono" style={{ fontSize: 12 }}>{sample.primary}</span>
                        <Badge tone={sample.tone || 'neutral'}>{sample.secondary}</Badge>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="cc-faint" style={{ fontSize: 13 }}>{emptySamples}</div>
                )}
              </div>
            </div>
          </div>
        </>
      ) : (
        <p className="cc-muted mb-0" style={{ fontSize: 13.5 }}>{loading ? loadingText : emptyText}</p>
      )}
    </Panel>
  );
}

function ActionRow({ icon, title, description, children }) {
  return (
    <div className="cc-tile d-flex flex-wrap justify-content-between align-items-center gap-3" style={{ background: 'var(--color-white)' }}>
      <div className="d-flex gap-3" style={{ minWidth: 0, flex: '1 1 300px' }}>
        <span className="cc-panel__title-icon">{icon}</span>
        <div>
          <div className="cc-strong" style={{ fontSize: 14 }}>{title}</div>
          <div className="cc-muted" style={{ fontSize: 12.5 }}>{description}</div>
        </div>
      </div>
      {children}
    </div>
  );
}


export default function IntelligencePage() {
  const { activeClient, user } = useAuth();
  const [jobs, setJobs] = useState([]);
  const [statusFilter, setStatusFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [jobActionKey, setJobActionKey] = useState('');
  const [selectedJob, setSelectedJob] = useState(null);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [readiness, setReadiness] = useState(null);
  const [readinessLoading, setReadinessLoading] = useState(false);
  const [liveQa, setLiveQa] = useState(null);
  const [liveQaLoading, setLiveQaLoading] = useState(false);
  const [generatedDraftQa, setGeneratedDraftQa] = useState(null);
  const [generatedDraftQaLoading, setGeneratedDraftQaLoading] = useState(false);
  const [flowPreviewAgent, setFlowPreviewAgent] = useState(null);
  const [flowPreview, setFlowPreview] = useState(null);
  const [flowPreviewLoading, setFlowPreviewLoading] = useState(false);
  const [flowPreviewError, setFlowPreviewError] = useState('');
  const [flowPreviewReadOnly, setFlowPreviewReadOnly] = useState(false);

  const clientId = user?.role === 'admin' ? activeClient : user?.clientId;

  const queryString = useMemo(() => {
    const params = new URLSearchParams({ limit: '50' });
    if (clientId) params.set('clientId', clientId);
    if (statusFilter) params.set('status', statusFilter);
    return params.toString();
  }, [clientId, statusFilter]);

  const loadJobs = useCallback(async () => {
    if (!SCRAPE_GENERATE_SCRIPT_ENABLED || user?.role !== 'admin' || !clientId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    setNotice('');
    try {
      const res = await fetch(`${API}/api/intelligence/scrape-jobs?${queryString}`);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.detail || 'Could not load scrape jobs');
      setJobs(Array.isArray(body.items) ? body.items : []);
    } catch (err) {
      setJobs([]);
      setError(err.message || 'Could not load scrape jobs');
    } finally {
      setLoading(false);
    }
  }, [clientId, queryString, user?.role]);

  const loadReadiness = useCallback(async () => {
    if (!SCRAPE_GENERATE_SCRIPT_ENABLED || user?.role !== 'admin') {
      setReadiness(null);
      return;
    }
    setReadinessLoading(true);
    try {
      const headers = {};
      if (clientId) headers['X-Tenant-ID'] = clientId;
      const res = await fetch(`${API}/api/intelligence/readiness`, { headers });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.detail || 'Could not load readiness');
      setReadiness(body);
    } catch {
      setReadiness(null);
    } finally {
      setReadinessLoading(false);
    }
  }, [clientId, user?.role]);

  const loadLiveQa = useCallback(async () => {
    if (!SCRAPE_LIVE_QA_READINESS_ENABLED || user?.role !== 'admin') {
      setLiveQa(null);
      return;
    }
    setLiveQaLoading(true);
    try {
      const params = new URLSearchParams();
      if (clientId) params.set('clientId', clientId);
      const headers = {};
      if (clientId) headers['X-Tenant-ID'] = clientId;
      const res = await fetch(`${API}/api/intelligence/live-qa/readiness?${params.toString()}`, {
        headers,
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.detail || 'Could not load live QA readiness');
      setLiveQa(body);
    } catch {
      setLiveQa(null);
    } finally {
      setLiveQaLoading(false);
    }
  }, [clientId, user?.role]);

  const loadGeneratedDraftQa = useCallback(async () => {
    if (!SCRAPE_GENERATED_DRAFT_QA_ENABLED || user?.role !== 'admin') {
      setGeneratedDraftQa(null);
      return;
    }
    setGeneratedDraftQaLoading(true);
    try {
      const params = new URLSearchParams();
      if (clientId) params.set('clientId', clientId);
      const headers = {};
      if (clientId) headers['X-Tenant-ID'] = clientId;
      const res = await fetch(`${API}/api/intelligence/generated-draft-qa/readiness?${params.toString()}`, {
        headers,
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.detail || 'Could not load generated draft QA readiness');
      setGeneratedDraftQa(body);
    } catch {
      setGeneratedDraftQa(null);
    } finally {
      setGeneratedDraftQaLoading(false);
    }
  }, [clientId, user?.role]);

  const tenantHeaders = useCallback((json = false) => {
    const headers = json ? { 'Content-Type': 'application/json' } : {};
    if (clientId) headers['X-Tenant-ID'] = clientId;
    return headers;
  }, [clientId]);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) {
        loadJobs();
        loadReadiness();
        loadLiveQa();
        loadGeneratedDraftQa();
      }
    });
    return () => {
      active = false;
    };
  }, [loadJobs, loadReadiness, loadLiveQa, loadGeneratedDraftQa]);

  const openDiagnostics = async (job) => {
    if (!job?.id) return;
    setDetailsLoading(true);
    setError('');
    try {
      const params = new URLSearchParams();
      if (clientId) params.set('clientId', clientId);
      const res = await fetch(`${API}/api/intelligence/scrape-jobs/${job.id}/diagnostics?${params.toString()}`);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.detail || 'Could not load diagnostics');
      setSelectedJob(body);
    } catch (err) {
      setError(err.message || 'Could not load diagnostics');
    } finally {
      setDetailsLoading(false);
    }
  };

  const dispatchJob = async (job) => {
    if (!canDispatchJob(job)) return;
    setJobActionKey(job.id);
    setError('');
    setNotice('');
    try {
      const res = await fetch(`${API}/api/intelligence/scrape-jobs/${job.id}/dispatch`, {
        method: 'POST',
        headers: tenantHeaders(true),
        body: JSON.stringify({
          requestedBy: user?.email || '',
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.detail || 'Worker dispatch failed');
      await loadJobs();
      const accepted = body.status === 'accepted';
      setNotice(accepted
        ? `Worker accepted for ${job.domain || job.id}. Refresh in a few seconds to see progress.`
        : `Worker is already ${String(body.status || 'queued').replaceAll('_', ' ')} for ${job.domain || job.id}.`);
      if (selectedJob?.id === job.id) {
        setSelectedJob({ ...selectedJob, status: accepted ? 'dispatching' : body.status, error: null });
      }
    } catch (err) {
      setError(err.message || 'Worker dispatch failed');
    } finally {
      setJobActionKey('');
    }
  };

  const cancelJob = async (job) => {
    if (!canCancelJob(job)) return;
    setJobActionKey(`cancel:${job.id}`);
    setError('');
    setNotice('');
    try {
      const res = await fetch(`${API}/api/intelligence/scrape-jobs/${job.id}/cancel`, {
        method: 'POST',
        headers: tenantHeaders(true),
        body: JSON.stringify({
          requestedBy: user?.email || '',
          reason: 'admin_cancelled',
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.detail || 'Cancel failed');
      await loadJobs();
      const updatedJob = body.job || { ...job, status: 'cancelled', error: 'admin_cancelled' };
      if (selectedJob?.id === job.id) {
        setSelectedJob({ ...selectedJob, ...updatedJob });
      }
      setNotice(`Cancelled scrape job for ${job.domain || job.id}. No live agent flow was changed.`);
    } catch (err) {
      setError(err.message || 'Cancel failed');
    } finally {
      setJobActionKey('');
    }
  };

  const recoverStaleJob = async (job) => {
    if (!canRecoverStaleJob(job)) return;
    setJobActionKey(`recover:${job.id}`);
    setError('');
    setNotice('');
    try {
      const res = await fetch(`${API}/api/intelligence/scrape-jobs/${job.id}/recover-stale`, {
        method: 'POST',
        headers: tenantHeaders(true),
        body: JSON.stringify({
          requestedBy: user?.email || '',
          reason: 'stale_worker_recovered',
          staleAfterMinutes: job.health?.stale_after_minutes || 15,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.detail || 'Stale recovery failed');
      await loadJobs();
      const updatedJob = body.job || { ...job, status: body.changed ? 'failed' : job.status };
      if (selectedJob?.id === job.id) {
        setSelectedJob({ ...selectedJob, ...updatedJob });
      }
      setNotice(body.changed
        ? `Recovered stale job for ${job.domain || job.id}. It is now marked failed and can be retried.`
        : `Job ${job.domain || job.id} is not stale enough to recover yet.`);
    } catch (err) {
      setError(err.message || 'Stale recovery failed');
    } finally {
      setJobActionKey('');
    }
  };

  const createDraftFromJob = async (job) => {
    if (!canCreateDraft(job)) return;
    setJobActionKey(`draft:${job.id}`);
    setError('');
    setNotice('');
    try {
      const industryHint = job.latest_extraction?.extraction?.industry || undefined;
      const res = await fetch(`${API}/api/intelligence/script-drafts`, {
        method: 'POST',
        headers: tenantHeaders(true),
        body: JSON.stringify({
          jobId: job.id,
          agentId: job.agent_id,
          industryHint,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.detail || 'Draft creation failed');
      const params = new URLSearchParams();
      if (clientId) params.set('clientId', clientId);
      const detailRes = await fetch(`${API}/api/intelligence/scrape-jobs/${job.id}/diagnostics?${params.toString()}`, {
        headers: tenantHeaders(),
      });
      const detailBody = await detailRes.json().catch(() => ({}));
      if (detailRes.ok) setSelectedJob(detailBody);
      await loadJobs();
      setNotice(`Review draft created for ${job.domain || job.id}. Live agent runtime is unchanged.`);
    } catch (err) {
      setError(err.message || 'Draft creation failed');
    } finally {
      setJobActionKey('');
    }
  };

  const closeFlowPreview = () => {
    setFlowPreviewAgent(null);
    setFlowPreview(null);
    setFlowPreviewLoading(false);
    setFlowPreviewError('');
    setFlowPreviewReadOnly(false);
  };

  const saveFlowDraft = async (draft) => {
    if (!flowPreviewAgent?.id) return;
    const res = await fetch(`${API}/api/agents/${flowPreviewAgent.id}/flow-v2-draft`, {
      method: 'PUT',
      headers: tenantHeaders(true),
      body: JSON.stringify(draft),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.detail || 'Flow save failed');
    setFlowPreview(body);
  };

  const preflightGeneratedDraft = async (draft) => {
    if (!canSaveDraftToFlow(draft)) return;
    setJobActionKey(`preflight:${draft.id}`);
    setError('');
    setNotice('');
    setFlowPreviewLoading(true);
    setFlowPreviewError('');
    try {
      const res = await fetch(`${API}/api/intelligence/script-drafts/${draft.id}/preflight-flow-draft`, {
        method: 'POST',
        headers: tenantHeaders(),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.detail || 'Generated draft preflight failed');
      const agentId = body.agent?.id || draft.agent_id || selectedJob?.agent_id;
      setFlowPreviewAgent({ id: agentId, name: body.agent?.name || selectedJob?.agent_id || 'Voice Agent' });
      setFlowPreview(body);
      setFlowPreviewReadOnly(true);
      setNotice('Generated draft preflight passed. No flow draft was saved.');
    } catch (err) {
      setFlowPreviewError(err.message || 'Generated draft preflight failed');
      setError(err.message || 'Generated draft preflight failed');
    } finally {
      setFlowPreviewLoading(false);
      setJobActionKey('');
    }
  };

  const saveGeneratedDraftToFlow = async (draft) => {
    if (!canSaveDraftToFlow(draft)) return;
    setJobActionKey(`flow:${draft.id}`);
    setError('');
    setNotice('');
    setFlowPreviewLoading(true);
    setFlowPreviewError('');
    try {
      const res = await fetch(`${API}/api/intelligence/script-drafts/${draft.id}/apply-flow-draft`, {
        method: 'POST',
        headers: tenantHeaders(true),
        body: JSON.stringify({
          reviewAcknowledged: true,
          reviewNotes: 'Saved from intelligence generated draft review',
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.detail || 'Generated draft could not be saved to flow');
      const agentId = body.agent?.id || draft.agent_id || selectedJob?.agent_id;
      setFlowPreviewAgent({ id: agentId, name: body.agent?.name || selectedJob?.agent_id || 'Voice Agent' });
      setFlowPreview(body);
      setFlowPreviewReadOnly(false);
      setSelectedJob(null);
      setNotice('Review recorded. Generated draft saved to Flow V2 draft. Live calls and published runtime are unchanged.');
      await loadJobs();
    } catch (err) {
      setFlowPreviewError(err.message || 'Generated draft could not be saved to flow');
      setError(err.message || 'Generated draft could not be saved to flow');
    } finally {
      setFlowPreviewLoading(false);
      setJobActionKey('');
    }
  };

  if (user?.role !== 'admin') {
    return (
      <DashboardLayout>
        <Panel>
          <EmptyState art="lock" title="Access restricted" description="Website intelligence diagnostics are available only to platform admins." />
        </Panel>
      </DashboardLayout>
    );
  }

  if (!SCRAPE_GENERATE_SCRIPT_ENABLED) {
    return (
      <DashboardLayout>
        <Panel>
          <EmptyState art="globe" title="Website intelligence is disabled" description="Enable the scrape.generate_script rollout flag to view generated-script jobs." />
        </Panel>
      </DashboardLayout>
    );
  }

  const selectedQuality = extractionQuality(selectedJob);
  const selectedExtraction = selectedJob?.latest_extraction?.extraction;

  return (
    <DashboardLayout>
      <PageHeader
        eyebrow="Build"
        title="Website"
        accent="intelligence"
        description={(
          <>
            Scrape jobs that turn a company website into a reviewable call script. Client:{' '}
            <span className="cc-mono cc-strong">{clientId || 'All clients'}</span>
          </>
        )}
        actions={(
          <>
            <Listbox ariaLabel="Filter by status" value={statusFilter} onChange={setStatusFilter} options={STATUS_FILTERS} minWidth={190} />
            <Button icon={<RefreshCw size={14} />} onClick={loadJobs} loading={loading}>
              {loading ? 'Loading' : 'Refresh'}
            </Button>
          </>
        )}
      />

      {error && <Callout tone="warn" className="mb-3">{error}</Callout>}
      {notice && <Callout tone="live" className="mb-3">{notice}</Callout>}

      <Panel
        className="mb-4"
        icon={<Gauge size={16} />}
        title="Production readiness"
        subtitle="Crawler configuration, page limits and rollout flags."
        actions={(
          <Button variant="secondary" size="sm" icon={<RefreshCw size={13} />} onClick={loadReadiness} loading={readinessLoading}>
            {readinessLoading ? 'Checking' : 'Check'}
          </Button>
        )}
      >
        {readiness ? (
          <>
            <SnapshotTiles
              tiles={[
                { label: 'Status', value: readiness.status || 'unknown' },
                { label: 'Crawler', value: readiness.crawler_provider || '-' },
                { label: 'Pages / Bytes', value: `${readiness.limits?.max_pages || '-'} / ${readiness.limits?.max_bytes || '-'}` },
                { label: 'Blockers', value: readiness.blockers?.length || 0 },
              ]}
            />
            <div className="d-flex flex-wrap gap-2">
              {Object.entries(readiness.flags || {}).map(([flag, config]) => (
                <Badge key={flag} tone={config.enabled ? 'live' : 'outline'} dot={config.enabled}>
                  {flag}: {config.enabled ? 'on' : 'off'}
                </Badge>
              ))}
            </div>
            {readiness.blockers?.length ? (
              <Callout tone="warn" className="mt-3">
                <span className="cc-mono" style={{ fontSize: 12 }}>{readiness.blockers.slice(0, 5).join(', ')}</span>
              </Callout>
            ) : null}
          </>
        ) : (
          <p className="cc-muted mb-0" style={{ fontSize: 13.5 }}>{readinessLoading ? 'Checking readiness...' : 'Readiness snapshot not loaded.'}</p>
        )}
      </Panel>

      {SCRAPE_LIVE_QA_READINESS_ENABLED && (
        <QaSnapshotPanel
          icon={<ShieldCheck size={16} />}
          title="Live scrape QA"
          subtitle="Real-URL evidence before production push."
          data={liveQa}
          loading={liveQaLoading}
          onCheck={loadLiveQa}
          loadingText="Checking live QA evidence..."
          emptyText="Live QA readiness snapshot not loaded."
          tiles={[
            { label: 'Status', value: liveQa?.status || 'unknown' },
            { label: 'Real domains', value: liveQa?.summary?.production_domains ?? 0 },
            { label: 'Ready samples', value: liveQa?.summary?.ready_samples ?? 0 },
            { label: 'Blockers', value: liveQa?.blockers?.length || 0 },
          ]}
          samplesTitle="Recent QA samples"
          emptySamples="No real-URL QA samples yet."
          samples={(liveQa?.samples || []).slice(0, 5).map((sample) => ({
            key: sample.job_id,
            primary: sample.domain,
            secondary: `${sample.quality_level || 'unknown'} / ${sample.pages || 0} pages`,
            tone: qualityTone(sample.quality_level),
          }))}
        />
      )}

      {SCRAPE_GENERATED_DRAFT_QA_ENABLED && (
        <QaSnapshotPanel
          icon={<Sparkles size={16} />}
          title="Generated draft QA"
          subtitle="Review, edit, and save evidence before production push."
          data={generatedDraftQa}
          loading={generatedDraftQaLoading}
          onCheck={loadGeneratedDraftQa}
          loadingText="Checking generated draft QA evidence..."
          emptyText="Generated draft QA snapshot not loaded."
          tiles={[
            { label: 'Status', value: generatedDraftQa?.status || 'unknown' },
            { label: 'Generated', value: generatedDraftQa?.summary?.generated_drafts ?? 0 },
            { label: 'Saved', value: generatedDraftQa?.summary?.reviewed_saved_drafts ?? 0 },
            { label: 'Blockers', value: generatedDraftQa?.blockers?.length || 0 },
          ]}
          samplesTitle="Saved flow drafts"
          emptySamples="No generated draft QA samples yet."
          samples={(generatedDraftQa?.samples || []).slice(0, 5).map((sample) => ({
            key: sample.draft_id,
            primary: sample.domain || sample.draft_id,
            secondary: sample.flow_artifact_valid ? 'artifact valid' : sample.status || 'draft',
            tone: sample.flow_artifact_valid ? 'live' : 'warn',
          }))}
        />
      )}

      <Panel
        flush
        icon={<Globe size={16} />}
        title="Scrape jobs"
        subtitle={loading ? 'Loading jobs…' : `${jobs.length} job${jobs.length === 1 ? '' : 's'}${statusFilter ? ` · ${statusFilter.replaceAll('_', ' ')}` : ''}`}
      >
        {loading ? (
          <SkeletonRows rows={4} columns={5} />
        ) : jobs.length === 0 ? (
          <EmptyState
            art="globe"
            title="No scrape jobs found"
            description="Generate a script from a website on the Voice Agents page and its scrape job will appear here."
            actions={<ButtonLink href="/agents" variant="secondary" size="sm" icon={<Bot size={13} />}>Open voice agents</ButtonLink>}
          />
        ) : (
          <div className="cc-table-wrap">
            <table className="cc-table">
              <thead>
                <tr>
                  <th>Website</th>
                  <th>Status</th>
                  <th>Agent</th>
                  <th className="is-right">Pages</th>
                  <th className="is-right">Drafts</th>
                  <th>Updated</th>
                  <th className="is-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {jobs.map((job) => (
                  <tr key={job.id}>
                    <td style={{ maxWidth: 340 }}>
                      <div className="cc-cell-primary">{job.domain}</div>
                      <div className="cc-cell-sub cc-truncate">{job.url}</div>
                      {job.error && <div className="mt-1" style={{ fontSize: 12, color: 'var(--error-600)' }}>{job.error}</div>}
                    </td>
                    <td>
                      <div className="d-flex flex-wrap gap-1">
                        <Badge tone={statusTone(job.status)} dot>{String(job.status || 'queued').replaceAll('_', ' ')}</Badge>
                        {job.health?.is_stale && <Badge tone="warn">Stale</Badge>}
                      </div>
                    </td>
                    <td className="cc-mono cc-muted" style={{ fontSize: 12 }}>{job.agent_id || '-'}</td>
                    <td className="is-right cc-num">{job.diagnostics?.page_count ?? 0}</td>
                    <td className="is-right cc-num">{job.diagnostics?.draft_count ?? 0}</td>
                    <td className="cc-muted is-nowrap" style={{ fontSize: 12.5 }}>{formatDate(job.updated_at || job.created_at)}</td>
                    <td className="is-right">
                      <div className="cc-table-actions">
                        <Button variant="secondary" size="sm" icon={<FileSearch size={13} />} onClick={() => openDiagnostics(job)} disabled={detailsLoading}>
                          Details
                        </Button>
                        {canDispatchJob(job) && (
                          <Button variant="secondary" size="sm" icon={<RotateCcw size={13} />} onClick={() => dispatchJob(job)} loading={jobActionKey === job.id}>
                            Retry worker
                          </Button>
                        )}
                        {canRecoverStaleJob(job) && (
                          <Button variant="secondary" size="sm" icon={<LifeBuoy size={13} />} onClick={() => recoverStaleJob(job)} loading={jobActionKey === `recover:${job.id}`}>
                            Recover
                          </Button>
                        )}
                        {canCancelJob(job) && (
                          <Button variant="danger" size="sm" icon={<Ban size={13} />} onClick={() => cancelJob(job)} loading={jobActionKey === `cancel:${job.id}`}>
                            Cancel
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <Modal
        open={Boolean(selectedJob)}
        onClose={() => setSelectedJob(null)}
        size="xl"
        icon={<ScanSearch size={18} />}
        title="Scrape diagnostics"
        subtitle={selectedJob ? `${selectedJob.domain} · ${(selectedJob.id || '').substring(0, 8)}` : ''}
        paperBody
        footer={<Button variant="secondary" onClick={() => setSelectedJob(null)}>Close</Button>}
      >
        {selectedJob && (
          <div className="d-flex flex-column gap-3">
            <SnapshotTiles
              tiles={[
                { label: 'Status', value: String(selectedJob.status || 'queued').replaceAll('_', ' ') },
                { label: 'Pages', value: selectedJob.diagnostics?.page_count ?? 0 },
                { label: 'Drafts', value: selectedJob.diagnostics?.draft_count ?? 0 },
                { label: 'Completed', value: formatDate(selectedJob.completed_at) },
              ]}
            />

            {selectedJob.error && <Callout tone="danger">{selectedJob.error}</Callout>}
            {selectedJob.health?.is_stale && (
              <Callout tone="warn">This scrape job has been stuck for {selectedJob.health.age_minutes} minutes.</Callout>
            )}

            {canDispatchJob(selectedJob) && (
              <ActionRow icon={<RotateCcw size={15} />} title="Worker retry" description="Re-dispatches this scrape job without changing any live agent flow.">
                <Button variant="secondary" size="sm" onClick={() => dispatchJob(selectedJob)} loading={jobActionKey === selectedJob.id}>
                  Retry worker
                </Button>
              </ActionRow>
            )}
            {canRecoverStaleJob(selectedJob) && (
              <ActionRow icon={<LifeBuoy size={15} />} title="Recover stale job" description="Marks stuck work as failed so the scrape can be retried safely.">
                <Button variant="secondary" size="sm" onClick={() => recoverStaleJob(selectedJob)} loading={jobActionKey === `recover:${selectedJob.id}`}>
                  Recover
                </Button>
              </ActionRow>
            )}
            {canCancelJob(selectedJob) && (
              <ActionRow icon={<Ban size={15} />} title="Cancel job" description="Stops queued work and asks a running scrape to exit safely. Live calls and drafts are unchanged.">
                <Button variant="danger" size="sm" onClick={() => cancelJob(selectedJob)} loading={jobActionKey === `cancel:${selectedJob.id}`}>
                  Cancel job
                </Button>
              </ActionRow>
            )}
            {canCreateDraft(selectedJob) && (
              <ActionRow icon={<FilePlus2 size={15} />} title="Create review draft" description="Creates a generated script draft for admin review only. Nothing is published.">
                <Button variant="success" size="sm" onClick={() => createDraftFromJob(selectedJob)} loading={jobActionKey === `draft:${selectedJob.id}`}>
                  Create draft
                </Button>
              </ActionRow>
            )}
            {hasGeneratedDraft(selectedJob) && (
              <Callout tone="info" title="Draft already exists">
                Use the generated draft below instead of creating another copy for this scrape job.
              </Callout>
            )}

            <div className="row g-3">
              <div className="col-lg-6">
                <div className="cc-tile h-100" style={{ background: 'var(--color-white)' }}>
                  <div className="cc-tile__label mb-2">Latest extraction</div>
                  {selectedExtraction ? (
                    <div style={{ fontSize: 13 }}>
                      {selectedQuality && (
                        <div className="d-flex align-items-center gap-2 mb-2">
                          <Badge tone={qualityTone(selectedQuality.level)}>{selectedQuality.level} readiness</Badge>
                          <span className="cc-muted">Score {selectedQuality.score}/100</span>
                        </div>
                      )}
                      <div><span className="cc-muted">Business:</span> {selectedExtraction.company?.name || selectedJob.domain}</div>
                      <div className="text-capitalize"><span className="cc-muted">Industry:</span> {String(selectedExtraction.industry || 'unknown').replaceAll('_', ' ')}</div>
                      {contentInventoryItems(selectedExtraction).length > 0 && (
                        <div className="mt-3 pt-3" style={{ borderTop: '1px dashed var(--line-strong)' }}>
                          <div className="cc-label mb-2">Content inventory</div>
                          <div className="d-flex flex-wrap gap-1">
                            {contentInventoryItems(selectedExtraction).map(([pageType, count]) => (
                              <span key={pageType} className="cc-chip text-capitalize"><span>{pageType.replaceAll('_', ' ')}: {count}</span></span>
                            ))}
                            {selectedExtraction.content_inventory?.noise_filtered && <Badge tone="live">Noise filtered</Badge>}
                          </div>
                        </div>
                      )}
                      <div className="cc-label mt-3 mb-2">Services</div>
                      <div className="d-flex flex-wrap gap-1">
                        {(selectedExtraction.products_or_services || []).slice(0, 8).map((item, index) => (
                          <span key={`${item.name}-${index}`} className="cc-chip"><span>{item.name}</span></span>
                        ))}
                      </div>
                      <ConversationGuidance knowledge={selectedExtraction} />
                      {selectedQuality?.warnings?.length ? (
                        <Callout tone="warn" title="Review warnings" className="mt-3">
                          <ul className="mb-0 ps-3">
                            {selectedQuality.warnings.slice(0, 4).map((warning, index) => (
                              <li key={`${warning}-${index}`}>{warning}</li>
                            ))}
                          </ul>
                        </Callout>
                      ) : null}
                      {sourceEvidenceFromKnowledge(selectedExtraction).length > 0 && (
                        <div className="mt-3 pt-3" style={{ borderTop: '1px dashed var(--line-strong)' }}>
                          <div className="cc-label mb-2">Source evidence</div>
                          <div className="d-flex flex-column gap-1">
                            {sourceEvidenceFromKnowledge(selectedExtraction).map((url) => (
                              <a key={url} href={url} target="_blank" rel="noreferrer" className="cc-truncate" style={{ textDecoration: 'underline', color: 'var(--ink-700)' }}>
                                {url}
                              </a>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="cc-faint" style={{ fontSize: 13 }}>No extraction stored yet.</div>
                  )}
                </div>
              </div>
              <div className="col-lg-6">
                <div className="cc-tile h-100" style={{ background: 'var(--color-white)' }}>
                  <div className="cc-tile__label mb-2">Generated drafts</div>
                  {selectedJob.drafts?.length ? (
                    <div className="d-flex flex-column gap-2">
                      {selectedJob.drafts.map((draft) => (
                        <div key={draft.id} className="cc-tile d-flex flex-wrap justify-content-between align-items-center gap-3" style={{ padding: '10px 12px' }}>
                          <div style={{ fontSize: 13 }}>
                            <div className="cc-strong"><span className="cc-mono">{(draft.id || '').substring(0, 8)}</span> · {draft.status || 'draft'}</div>
                            <div className="cc-muted" style={{ fontSize: 12 }}>{formatDate(draft.created_at)}</div>
                            {draft.reviewed_at && (
                              <div style={{ fontSize: 12, color: 'var(--live-700)' }}>Saved to Flow Draft {formatDate(draft.reviewed_at)}</div>
                            )}
                          </div>
                          {canSaveDraftToFlow(draft) && (
                            <div className="d-flex gap-2">
                              <Button variant="secondary" size="sm" onClick={() => preflightGeneratedDraft(draft)} loading={jobActionKey === `preflight:${draft.id}`}>
                                Preflight
                              </Button>
                              <Button size="sm" onClick={() => saveGeneratedDraftToFlow(draft)} loading={jobActionKey === `flow:${draft.id}`}>
                                Save to flow draft
                              </Button>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="cc-faint" style={{ fontSize: 13 }}>No generated drafts yet.</div>
                  )}
                </div>
              </div>
            </div>

            <div className="cc-tile" style={{ background: 'var(--color-white)', padding: 0, overflow: 'hidden' }}>
              <div className="cc-tile__label px-3 pt-3">Page snapshots</div>
              {selectedJob.snapshots?.length ? (
                <div className="cc-table-wrap">
                  <table className="cc-table cc-table--compact">
                    <thead>
                      <tr><th>URL</th><th>Content type</th><th>Hash</th></tr>
                    </thead>
                    <tbody>
                      {selectedJob.snapshots.map((snapshot) => (
                        <tr key={snapshot.id}>
                          <td className="cc-truncate" style={{ maxWidth: 520 }}>{snapshot.url}</td>
                          <td>{snapshot.content_type || '-'}</td>
                          <td className="cc-mono cc-muted" style={{ fontSize: 11.5 }}>{snapshot.content_hash || '-'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="cc-faint px-3 pb-3" style={{ fontSize: 13 }}>No page snapshots stored yet.</div>
              )}
            </div>

            {SCRAPE_JOB_EVENTS_ENABLED && (
              <div className="cc-tile" style={{ background: 'var(--color-white)', padding: 0, overflow: 'hidden' }}>
                <div className="cc-tile__label px-3 pt-3 d-flex align-items-center gap-2"><History size={12} /> Job events</div>
                {selectedJob.events?.length ? (
                  <div className="cc-table-wrap">
                    <table className="cc-table cc-table--compact">
                      <thead>
                        <tr><th>Time</th><th>Event</th><th>Status</th><th>Actor</th></tr>
                      </thead>
                      <tbody>
                        {selectedJob.events.map((event) => (
                          <tr key={event.id}>
                            <td className="cc-muted is-nowrap" style={{ fontSize: 12 }}>{formatDate(event.created_at)}</td>
                            <td className="text-capitalize">{formatEventType(event.event_type)}</td>
                            <td><Badge tone={statusTone(event.status)}>{event.status || '-'}</Badge></td>
                            <td style={{ fontSize: 12.5 }}>{event.actor || '-'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="cc-faint px-3 pb-3" style={{ fontSize: 13 }}>No job events recorded yet.</div>
                )}
              </div>
            )}
          </div>
        )}
      </Modal>

      {flowPreviewAgent && (
        <FlowPreviewModal
          agent={flowPreviewAgent}
          preview={flowPreview}
          loading={flowPreviewLoading}
          error={flowPreviewError}
          onClose={closeFlowPreview}
          onSave={flowPreviewReadOnly ? undefined : saveFlowDraft}
        />
      )}
    </DashboardLayout>
  );
}
