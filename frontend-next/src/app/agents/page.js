'use client';
import { useState, useEffect, useMemo } from 'react';
import {
  Bot, Building2, Check, ClipboardCheck, ExternalLink, GitBranch, Globe,
  History, Languages, Pencil, Play, Plus, RefreshCw, ScanSearch, Search, Sparkles, Trash2,
  Wand2,
} from 'lucide-react';
import DashboardLayout from '@/components/DashboardLayout';
import AgentFormModal from '@/components/AgentFormModal';
import FlowPreviewModal from '@/components/FlowPreviewModal';
import QATestModal from '@/components/QATestModal';
import GenerateSummaryModal from '@/components/GenerateSummaryModal';
import { useAuth } from '@/context/AuthContext';
import { getProviderLabel } from '@/lib/providerDisplay';
import { cx } from '@/lib/cx';
import {
  AGENT_TYPE_ICONS, AGENT_TYPE_TEMPLATES, CARTESIA_INDIAN_VOICES, DEFAULT_AGENT_TYPE, displayTtsProvider, splitProviderLabel,
} from '@/lib/agentTemplates';
import {
  Badge, Button, ButtonLink, Callout, EmptyState, Field, Modal, PageHeader,
  Panel, Progress, ScoreRing, SegmentedControl, Skeleton, Stagger, StaggerItem, useConfirm, useToast,
} from '@/components/ui';

const FLOW_VISUALIZATION_ENABLED = process.env.NEXT_PUBLIC_FLOW_VISUALIZATION_ENABLED === 'true';
const SCRAPE_GENERATE_SCRIPT_ENABLED = process.env.NEXT_PUBLIC_SCRAPE_GENERATE_SCRIPT_ENABLED === 'true';
const SCRAPE_WORKER_V1_ENABLED = process.env.NEXT_PUBLIC_SCRAPE_WORKER_V1_ENABLED === 'true';
const SCRAPE_POLL_INTERVAL_MS = 1500;
const SCRAPE_POLL_ATTEMPTS = 30;
const SCRAPE_REUSE_FINAL_STATUSES = ['completed', 'draft_ready'];
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function draftQuality(draft) {
  return draft?.knowledge?.quality || null;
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
  return [...new Set(values.filter(Boolean))].slice(0, 6);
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

/* ─────────────────────────────────────────────────────────────
   Presentation helpers
   ───────────────────────────────────────────────────────────── */
const SCRAPE_STEPS = ['Create job', 'Crawl website', 'Draft script', 'Ready'];

/** Maps the free-text scrape status onto the four visible steps. */
function scrapeStepIndex(status, hasDraft) {
  if (hasDraft) return SCRAPE_STEPS.length;
  const value = String(status || '').toLowerCase();
  if (value.includes('draft ready')) return SCRAPE_STEPS.length;
  if (value.includes('creating draft')) return 2;
  if (value.includes('dispatching') || value.startsWith('scrape ')) return 1;
  return value ? 0 : -1;
}

function SummarySection({ title, wide = false, children }) {
  return (
    <div className={wide ? 'col-12' : 'col-md-6'}>
      <div className="cc-tile h-100" style={{ background: 'var(--color-white)' }}>
        <div className="cc-tile__label mb-2">{title}</div>
        {children}
      </div>
    </div>
  );
}

/* ─────────────────────────────────────────────────────────────
   Agent card
   ───────────────────────────────────────────────────────────── */
function AgentCard({ agent, isAdmin, canManage, onFlow, onScript, onQa, onEdit, onDelete }) {
  const TypeIcon = AGENT_TYPE_ICONS[agent.agent_type] || Bot;
  const certified = agent.certification_status === 'Certified';
  const agentId = agent.id || agent.agent_id || '';
  const telephony = getProviderLabel('telephony', agent.provider || 'twilio');
  const stt = getProviderLabel('stt', agent.stt_provider || 'sarvam');
  const tts = getProviderLabel('tts', displayTtsProvider(agent));
  const rows = [
    ['Voice', agent.voice || 'Default'],
    ['Telephony', telephony],
    ['STT', stt],
    ['TTS', tts],
    agent.tts_provider === 'cartesia'
      ? ['Premium voice', CARTESIA_INDIAN_VOICES.find(v => v.value === agent.cartesia_voice_id)?.label || agent.cartesia_voice_id || 'Indian English voice']
      : null,
    ['Assigned', agent.client_name ? `${agent.client_name} (${agent.assigned_email})` : agent.assigned_email || 'Unassigned'],
  ].filter(Boolean);

  return (
    <article className="cc-panel cc-panel--hover h-100 d-flex flex-column">
      <div className="px-4 pt-4 pb-3">
        <div className="d-flex align-items-start gap-3">
          <span className="cc-avatar cc-avatar--lg cc-avatar--square cc-avatar--ink">
            <TypeIcon size={20} strokeWidth={1.6} />
          </span>
          <div style={{ minWidth: 0, flex: 1 }}>
            <h3 className="cc-truncate mb-0" style={{ fontSize: 16 }} title={agent.name}>{agent.name || 'Unnamed Agent'}</h3>
            <div className="cc-label mt-1 cc-truncate" title={agentId}>
              {AGENT_TYPE_TEMPLATES[agent.agent_type]?.label || agent.agent_type || 'Real Estate Sales'}
              <span className="cc-faint"> · #{agentId.substring(0, 8)}</span>
              {agent.engine === 'suncity' && <span className="cc-faint"> · Suncity demo engine</span>}
            </div>
          </div>
        </div>
        <div className="d-flex flex-wrap gap-2 mt-3">
          <Badge tone={certified ? 'live' : 'outline'} dot={certified}>{agent.certification_status || 'Draft'}</Badge>
          <Badge tone="paper"><Languages size={11} /> {agent.language || 'English'}</Badge>
          {agent.qa_score !== null && agent.qa_score !== undefined && <Badge tone="neutral">QA {agent.qa_score}/100</Badge>}
        </div>
      </div>

      <div className="px-4">
        <dl className="cc-kv mb-0">
          {rows.map(([key, value]) => (
            <div key={key} className="cc-kv__row" style={{ padding: '7px 0', fontSize: 13 }}>
              <dt className="cc-kv__key fw-normal">{key}</dt>
              <dd className="cc-kv__value mb-0 cc-truncate" title={value}>{splitProviderLabel(value)[0]}</dd>
            </div>
          ))}
        </dl>
      </div>

      <div className="px-4 pt-3 pb-4">
        <div className="cc-label mb-2">Extracted fields</div>
        <div className="d-flex flex-wrap gap-1">
          {(agent.data_fields || []).length ? agent.data_fields.map((field, i) => (
            <span key={i} className="cc-chip"><span>{field}</span></span>
          )) : <span className="cc-faint" style={{ fontSize: 12.5 }}>None configured</span>}
        </div>
      </div>

      <div
        className="mt-auto px-4 py-3 d-flex flex-wrap align-items-center gap-2"
        style={{ borderTop: '1px solid var(--line)', background: 'var(--paper-50)', borderRadius: '0 0 20px 20px' }}
      >
        <ButtonLink href={`/demo?agentId=${encodeURIComponent(agentId)}`} size="sm" icon={<Play size={11} fill="currentColor" />}>
          Test
        </ButtonLink>
        {FLOW_VISUALIZATION_ENABLED && (
          <Button variant="secondary" size="sm" icon={<GitBranch size={13} />} onClick={onFlow}>Flow</Button>
        )}
        {SCRAPE_GENERATE_SCRIPT_ENABLED && isAdmin && (
          <Button variant="secondary" size="sm" icon={<Wand2 size={13} />} onClick={onScript}>Script</Button>
        )}
        {canManage && (
          <>
            <Button variant="secondary" size="sm" icon={<ClipboardCheck size={13} />} onClick={onQa}>QA</Button>
            <Button variant="secondary" size="sm" icon={<Pencil size={13} />} onClick={onEdit}>Edit</Button>
            <Button
              variant="danger"
              size="sm"
              icon={<Trash2 size={13} />}
              onClick={onDelete}
              aria-label={`Delete ${agent.name || 'agent'}`}
              title="Delete agent"
            />
          </>
        )}
      </div>
    </article>
  );
}

/* ─────────────────────────────────────────────────────────────
   Website draft summary (inside the Generate Script modal)
   ───────────────────────────────────────────────────────────── */
function DraftSummary({ draft, fallbackUrl }) {
  const k = draft.knowledge;
  const quality = draftQuality(draft);
  const companyName = k.company?.name || k.domain || 'Unknown Company';
  const domain = k.domain || '';
  const industry = String(k.industry || 'unknown').replaceAll('_', ' ');
  const services = k.products_or_services || [];
  const valueProps = k.value_propositions || [];
  const faqs = k.faqs || [];
  const objections = k.objections || [];
  const qualQuestions = k.qualification_questions || [];
  const pagesCrawled = k.pages_crawled || [];
  const primaryPages = k.content_inventory?.primary_pages || [];
  const sourceUrl = k.source_url || fallbackUrl;
  const evidence = sourceEvidenceFromKnowledge(k);
  const guidance = guidanceSummary(k);

  return (
    <>
      <div className="cc-panel p-4 mb-3">
        <div className="d-flex flex-wrap justify-content-between align-items-start gap-4">
          <div style={{ minWidth: 0, flex: '1 1 320px' }}>
            <div className="d-flex align-items-center gap-3">
              <span className="cc-avatar cc-avatar--lg cc-avatar--square"><Building2 size={20} /></span>
              <div style={{ minWidth: 0 }}>
                <div className="cc-truncate" style={{ fontSize: 19, fontWeight: 600, letterSpacing: '-0.02em' }}>{companyName}</div>
                <div className="cc-mono cc-muted cc-truncate" style={{ fontSize: 12 }}>{domain || sourceUrl}</div>
              </div>
            </div>
            <div className="d-flex flex-wrap gap-2 mt-3">
              <Badge tone="paper">{industry}</Badge>
              {k.content_inventory?.has_services && <Badge tone="live"><Check size={11} /> Services listed</Badge>}
              {k.content_inventory?.has_faq && <Badge tone="live"><Check size={11} /> FAQs found</Badge>}
              {k.content_inventory?.has_contact && <Badge tone="live"><Check size={11} /> Contact page</Badge>}
              {sourceUrl && (
                <a href={sourceUrl} target="_blank" rel="noreferrer" className="cc-badge cc-badge--outline text-decoration-none">
                  Visit site <ExternalLink size={11} />
                </a>
              )}
            </div>
          </div>
          {quality && (
            <div className="text-center flex-shrink-0">
              <ScoreRing value={quality.score} size={104} stroke={8} />
              <div className="cc-label mt-2">{quality.level} readiness</div>
            </div>
          )}
        </div>
        <div className="row g-2 mt-3">
          {[
            ['Draft ID', `${(draft.id || '').substring(0, 8)}…`],
            ['Pages crawled', pagesCrawled.length],
            ['Flow nodes', draft.draft?.nodes?.length || 0],
            ['Mode', draft.draft?.runtime_mode || 'shadow'],
          ].map(([label, value]) => (
            <div key={label} className="col-6 col-md-3">
              <div className="cc-tile">
                <div className="cc-tile__label">{label}</div>
                <div className="cc-tile__value" style={{ fontSize: 15, textTransform: label === 'Mode' ? 'capitalize' : undefined }}>{value}</div>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="row g-3 mb-3">
        {services.length > 0 && (
          <SummarySection title="Products & services">
            <div className="d-flex flex-wrap gap-1">
              {services.slice(0, 8).map((item, i) => <span key={i} className="cc-chip"><span>{item.name}</span></span>)}
            </div>
          </SummarySection>
        )}

        {valueProps.length > 0 && (
          <SummarySection title="Value propositions">
            <ul className="list-unstyled mb-0 d-flex flex-column gap-2">
              {valueProps.slice(0, 4).map((vp, i) => (
                <li key={i} className="d-flex gap-2" style={{ fontSize: 13.5, lineHeight: 1.5 }}>
                  <Check size={14} className="flex-shrink-0" style={{ color: 'var(--live-600)', marginTop: 3 }} />
                  <span>{vp.text}</span>
                </li>
              ))}
            </ul>
          </SummarySection>
        )}

        {qualQuestions.length > 0 && (
          <SummarySection title="Qualification questions">
            <ol className="mb-0 ps-3 d-flex flex-column gap-1" style={{ fontSize: 13.5, lineHeight: 1.5 }}>
              {qualQuestions.map((q, i) => <li key={i}>{q}</li>)}
            </ol>
          </SummarySection>
        )}

        {faqs.length > 0 && (
          <SummarySection title="FAQs detected">
            <div className="cc-kv">
              {faqs.slice(0, 5).map((faq, i) => (
                <div key={i} className="cc-kv__row d-block">
                  <div className="fw-semibold" style={{ fontSize: 13.5 }}>{faq.question}</div>
                  {faq.answer && <div className="cc-muted mt-1" style={{ fontSize: 12.5, lineHeight: 1.5 }}>{faq.answer}</div>}
                </div>
              ))}
            </div>
          </SummarySection>
        )}

        {objections.length > 0 && (
          <SummarySection title="Objection handling">
            <div className="d-flex flex-column gap-2">
              {objections.map((obj, i) => (
                <div key={i} className="cc-tile" style={{ padding: '10px 12px' }}>
                  <div className="cc-label" style={{ color: 'var(--ink-800)' }}>{String(obj.intent || '').replaceAll('_', ' ')}</div>
                  {obj.guidance && <div className="cc-muted mt-1" style={{ fontSize: 12.5, lineHeight: 1.5 }}>{obj.guidance}</div>}
                </div>
              ))}
            </div>
          </SummarySection>
        )}

        {(primaryPages.length > 0 || pagesCrawled.length > 0) && (
          <SummarySection title="Pages crawled">
            <div className="d-flex flex-wrap gap-2">
              {(primaryPages.length > 0 ? primaryPages : pagesCrawled).slice(0, 10).map((page, i) => {
                const pt = (page.page_type || 'general').toLowerCase();
                return (
                  <a key={i} href={page.url} target="_blank" rel="noreferrer" className="cc-chip text-decoration-none" title={page.title || page.url}>
                    <span className="cc-dot cc-dot--ink" style={{ width: 6, height: 6 }} />
                    <span style={{ textTransform: 'capitalize' }}>{pt}</span>
                  </a>
                );
              })}
            </div>
            {k.content_inventory?.noise_filtered && <div className="mt-2"><Badge tone="live"><Check size={11} /> Noise filtered</Badge></div>}
          </SummarySection>
        )}

        {quality?.checks?.length > 0 && (
          <SummarySection title="Readiness checks" wide>
            <div className="row g-2">
              {quality.checks.map((check, i) => (
                <div key={i} className="col-md-4 col-6">
                  <div className="d-flex align-items-start gap-2" style={{ fontSize: 12.5, color: check.passed ? 'var(--ink-800)' : 'var(--ink-400)' }}>
                    <span
                      className="d-inline-grid flex-shrink-0"
                      style={{
                        placeItems: 'center', width: 16, height: 16, marginTop: 2, borderRadius: '50%',
                        background: check.passed ? 'var(--live-500)' : 'transparent',
                        border: check.passed ? 0 : '1px solid var(--line-strong)', color: '#fff',
                      }}
                    >
                      {check.passed && <Check size={10} strokeWidth={3} />}
                    </span>
                    <span>{check.message}</span>
                  </div>
                </div>
              ))}
            </div>
            {quality.warnings?.length > 0 && (
              <Callout tone="warn" title="Review warnings" className="mt-3">
                <ul className="mb-0 ps-3">
                  {quality.warnings.slice(0, 4).map((w, i) => <li key={i}>{w}</li>)}
                </ul>
              </Callout>
            )}
          </SummarySection>
        )}

        {evidence.length > 0 && (
          <SummarySection title="Source evidence" wide>
            <div className="d-flex flex-column gap-1">
              {evidence.map((url) => (
                <a key={url} href={url} target="_blank" rel="noreferrer" className="cc-truncate d-inline-flex align-items-center gap-2" style={{ fontSize: 12.5, textDecoration: 'underline', color: 'var(--ink-700)' }}>
                  <ExternalLink size={11} className="flex-shrink-0" /> {url}
                </a>
              ))}
            </div>
          </SummarySection>
        )}
      </div>

      {guidance.hasItems && (
        <div className="cc-tile mb-3" style={{ background: 'var(--color-white)' }}>
          <div className="cc-tile__label mb-2">Conversation guidance</div>
          <div className="row g-3" style={{ fontSize: 12.5, lineHeight: 1.55 }}>
            {guidance.questions.length > 0 && (
              <div className="col-md-4">
                <div className="fw-semibold mb-1">Qualification</div>
                <ul className="mb-0 ps-3 cc-muted">{guidance.questions.map((q, i) => <li key={i}>{q}</li>)}</ul>
              </div>
            )}
            {guidance.objections.length > 0 && (
              <div className="col-md-4">
                <div className="fw-semibold mb-1">Objections</div>
                <ul className="mb-0 ps-3 cc-muted">
                  {guidance.objections.map((item, i) => (
                    <li key={i}>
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
                <ul className="mb-0 ps-3 cc-muted">{guidance.faqs.map((item, i) => <li key={i}>{item.question}</li>)}</ul>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}

/* ─────────────────────────────────────────────────────────────
   Page
   ───────────────────────────────────────────────────────────── */
export default function AgentsPage() {
  const { user, activeClient } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const [agents, setAgents] = useState([]);
  const [showModal, setShowModal] = useState(false);
  const [editingAgent, setEditingAgent] = useState(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');
  const [flowPreviewAgent, setFlowPreviewAgent] = useState(null);
  const [flowPreview, setFlowPreview] = useState(null);
  const [flowPreviewLoading, setFlowPreviewLoading] = useState(false);
  const [flowPreviewError, setFlowPreviewError] = useState('');
  const [flowPreviewReadOnly, setFlowPreviewReadOnly] = useState(false);
  const [qaAgent, setQaAgent] = useState(null);
  const [scrapeAgent, setScrapeAgent] = useState(null);
  const [scrapeUrl, setScrapeUrl] = useState('');
  const [scrapeJob, setScrapeJob] = useState(null);
  const [scrapeDraft, setScrapeDraft] = useState(null);
  const [summaryModalDraft, setSummaryModalDraft] = useState(null);
  const [scrapeDraftHistory, setScrapeDraftHistory] = useState([]);

  const [scrapeHistoryLoading, setScrapeHistoryLoading] = useState(false);
  const [scrapeStatus, setScrapeStatus] = useState('');
  const [scrapeError, setScrapeError] = useState('');
  const [scrapeLoading, setScrapeLoading] = useState(false);
  const [scrapeApplyLoading, setScrapeApplyLoading] = useState(false);
  const [scrapePreflightLoading, setScrapePreflightLoading] = useState(false);
  const [scrapeApplyMessage, setScrapeApplyMessage] = useState('');

  const API = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';
  const isAdmin = user?.role === 'admin';
  const ownsAgent = (agent) => isAdmin || (
    Boolean(user?.email) && String(agent?.assigned_email || '').toLowerCase() === String(user.email).toLowerCase()
  );

  const fetchAgents = async () => {
    setLoading(true);
    try {
      const ownAgentsQuery = user?.role === 'client' && user?.email
        ? `?user_email=${encodeURIComponent(user.email)}`
        : '';
      const res = await fetch(`${API}/api/agents${ownAgentsQuery}`);
      if (res.ok) {
        const data = await res.json();
        setAgents(Array.isArray(data) ? data : []);
      }
    } catch (err) {
      console.error('Failed to fetch agents', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    fetchAgents();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openCreateModal = () => {
    setEditingAgent(null);
    setShowModal(true);
  };

  const openEditModal = (agent) => {
    setEditingAgent(agent);
    setShowModal(true);
  };

  const closeModal = () => {
    setShowModal(false);
    setEditingAgent(null);
  };

  const closeFlowPreview = () => {
    setFlowPreviewAgent(null);
    setFlowPreview(null);
    setFlowPreviewError('');
    setFlowPreviewLoading(false);
    setFlowPreviewReadOnly(false);
  };

  const openScrapeModal = (agent) => {
    setScrapeAgent(agent);
    setScrapeUrl('');
    setScrapeJob(null);
    setScrapeDraft(null);
    setSummaryModalDraft(null);
    setScrapeDraftHistory([]);
    setScrapeHistoryLoading(false);
    setScrapeStatus('');
    setScrapeError('');
    setScrapeApplyMessage('');
    setScrapeApplyLoading(false);
    setScrapePreflightLoading(false);
    setScrapeLoading(false);
    loadScrapeDraftHistory(agent);
  };

  const closeScrapeModal = () => {
    if (scrapeLoading) return;
    setScrapeAgent(null);
    setScrapeUrl('');
    setScrapeJob(null);
    setScrapeDraft(null);
    setSummaryModalDraft(null);
    setScrapeDraftHistory([]);
    setScrapeHistoryLoading(false);
    setScrapeStatus('');
    setScrapeError('');
    setScrapeApplyMessage('');
    setScrapeApplyLoading(false);
    setScrapePreflightLoading(false);
  };

  const buildTenantHeaders = (json = false) => {
    const headers = json ? { 'Content-Type': 'application/json' } : {};
    if (user?.clientId) headers['X-Tenant-ID'] = user.clientId;
    if (user?.email) headers['X-User-Email'] = user.email;
    return headers;
  };

  const selectedScrapeClientId = (agent = scrapeAgent) => (
    user?.clientId || agent?.client_id || (user?.role === 'admin' ? activeClient : null)
  );

  const loadScrapeDraftHistory = async (agent) => {
    if (!agent?.id || !SCRAPE_GENERATE_SCRIPT_ENABLED) return;
    setScrapeHistoryLoading(true);
    try {
      const params = new URLSearchParams({ agentId: agent.id });
      const clientId = selectedScrapeClientId(agent);
      if (clientId) {
        params.set('clientId', clientId);
      }
      const res = await fetch(`${API}/api/intelligence/script-drafts?${params.toString()}`, {
        headers: buildTenantHeaders(),
      });
      if (!res.ok) return;
      const body = await res.json();
      setScrapeDraftHistory(Array.isArray(body.items) ? body.items : []);
    } catch (err) {
      console.error('Failed to load generated drafts', err);
    } finally {
      setScrapeHistoryLoading(false);
    }
  };

  const openFlowPreview = async (agent) => {
    setFlowPreviewAgent(agent);
    setFlowPreview(null);
    setFlowPreviewError('');
    setFlowPreviewLoading(true);
    setFlowPreviewReadOnly(false);
    try {
      const headers = user?.clientId ? { 'X-Tenant-ID': user.clientId } : {};
      const res = await fetch(`${API}/api/agents/${agent.id}/flow-preview`, { headers });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.detail || 'Flow preview is unavailable');
      }
      setFlowPreview(await res.json());
    } catch (err) {
      setFlowPreviewError(err.message || 'Flow preview is unavailable');
    } finally {
      setFlowPreviewLoading(false);
    }
  };

  const saveFlowDraft = async (draft) => {
    if (!flowPreviewAgent) return;
    const headers = { 'Content-Type': 'application/json' };
    if (user?.clientId) headers['X-Tenant-ID'] = user.clientId;
    const res = await fetch(`${API}/api/agents/${flowPreviewAgent.id}/flow-v2-draft`, {
      method: 'PUT',
      headers,
      body: JSON.stringify(draft)
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(body.detail || 'Flow save failed');
    }
    setFlowPreview(body);
    if (body?.publish?.published_live) {
      toast.success('Flow saved and live', 'New calls will follow the updated flow.');
    } else {
      toast.success('Flow draft saved', 'Live calls keep using the published flow until you promote it.');
    }
  };

  const parseApiError = async (res, fallback) => {
    const body = await res.json().catch(() => ({}));
    return body.detail || fallback;
  };

  const pollScrapeJob = async (jobId) => {
    let latest = null;
    for (let attempt = 0; attempt < SCRAPE_POLL_ATTEMPTS; attempt += 1) {
      await wait(SCRAPE_POLL_INTERVAL_MS);
      const res = await fetch(`${API}/api/intelligence/scrape-jobs/${jobId}`, {
        headers: buildTenantHeaders(),
      });
      if (!res.ok) break;
      latest = await res.json();
      setScrapeJob(latest);
      setScrapeStatus(`Scrape ${latest.status || 'queued'}`);
      if (['completed', 'failed', 'draft_ready', 'cancelled'].includes(latest.status)) break;
    }
    return latest;
  };

  const handleGenerateFromWebsite = async (event) => {
    event.preventDefault();
    if (!scrapeAgent || !scrapeUrl.trim()) return;
    setScrapeLoading(true);
    setScrapeError('');
    setScrapeDraft(null);
    setScrapeJob(null);
    try {
      const scrapeClientId = selectedScrapeClientId(scrapeAgent);
      setScrapeStatus('Creating scrape job');
      const jobRes = await fetch(`${API}/api/intelligence/scrape-jobs`, {
        method: 'POST',
        headers: buildTenantHeaders(true),
        body: JSON.stringify({
          url: scrapeUrl.trim(),
          agentId: scrapeAgent.id,
          clientId: scrapeClientId,
          requestedBy: user?.email || '',
          reuseExisting: true,
        }),
      });
      if (!jobRes.ok) {
        throw new Error(await parseApiError(jobRes, 'Scrape job could not be created'));
      }
      const job = await jobRes.json();
      setScrapeJob(job);
      const reusedJob = Boolean(job.cache?.reused);
      if (reusedJob) {
        setScrapeStatus(`Using cached ${job.status || 'queued'} scrape job`);
      }

      if (SCRAPE_WORKER_V1_ENABLED && !SCRAPE_REUSE_FINAL_STATUSES.includes(job.status)) {
        setScrapeStatus('Dispatching scrape worker');
        const dispatchRes = await fetch(`${API}/api/intelligence/scrape-jobs/${job.id}/dispatch`, {
          method: 'POST',
          headers: buildTenantHeaders(true),
          body: JSON.stringify({
            industryHint: scrapeAgent.agent_type || DEFAULT_AGENT_TYPE,
            requestedBy: user?.email || '',
          }),
        });
        if (!dispatchRes.ok) {
          throw new Error(await parseApiError(dispatchRes, 'Scrape worker could not be dispatched'));
        }
        await dispatchRes.json().catch(() => ({}));
        const latest = await pollScrapeJob(job.id);
        if (latest?.status === 'failed') {
          throw new Error(latest.error || 'Scrape worker failed');
        }
        if (latest?.status === 'cancelled') {
          throw new Error(latest.error || 'Scrape job was cancelled');
        }
        if (!SCRAPE_REUSE_FINAL_STATUSES.includes(latest?.status)) {
          throw new Error('Scrape job is still running. Please wait a moment and refresh the draft history.');
        }
      }

      setScrapeStatus('Creating draft');
      const draftRes = await fetch(`${API}/api/intelligence/script-drafts`, {
        method: 'POST',
        headers: buildTenantHeaders(true),
        body: JSON.stringify({
          jobId: job.id,
          agentId: scrapeAgent.id,
          industryHint: scrapeAgent.agent_type || DEFAULT_AGENT_TYPE,
        }),
      });
      if (!draftRes.ok) {
        throw new Error(await parseApiError(draftRes, 'Script draft could not be created'));
      }
      const draft = await draftRes.json();
      setScrapeDraft(draft);
      setScrapeDraftHistory((items) => [
        draft,
        ...items.filter((item) => item.id !== draft.id),
      ]);
      setScrapeStatus('Draft ready');
    } catch (err) {
      setScrapeError(err.message || 'Website script generation failed');
      setScrapeStatus('');
    } finally {
      setScrapeLoading(false);
    }
  };

  const handleApplyGeneratedDraft = async (draftToApply = scrapeDraft) => {
    if (!draftToApply || !scrapeAgent) return;
    setScrapeApplyLoading(true);
    setScrapeError('');
    setScrapeApplyMessage('');
    try {
      const res = await fetch(`${API}/api/intelligence/script-drafts/${draftToApply.id}/apply-flow-draft`, {
        method: 'POST',
        headers: buildTenantHeaders(true),
        body: JSON.stringify({
          reviewAcknowledged: true,
          reviewNotes: 'Saved from agents generate script review modal',
        }),
      });
      if (!res.ok) {
        throw new Error(await parseApiError(res, 'Generated draft could not be applied'));
      }
      const preview = await res.json();
      setScrapeApplyMessage('Review recorded. Draft saved to agent flow.');
      toast.success('Draft saved to agent flow', 'Review recorded — opening the flow preview.');
      setFlowPreviewAgent(scrapeAgent);
      setFlowPreview(preview);
      setFlowPreviewError('');
      setFlowPreviewLoading(false);
      setFlowPreviewReadOnly(false);
      setScrapeAgent(null);
      setScrapeUrl('');
      setScrapeJob(null);
      setScrapeDraft(null);
      setScrapeStatus('');
      setScrapeError('');
    } catch (err) {
      setScrapeError(err.message || 'Generated draft could not be applied');
    } finally {
      setScrapeApplyLoading(false);
    }
  };

  const handlePreflightGeneratedDraft = async (draftToPreflight = scrapeDraft) => {
    if (!draftToPreflight || !scrapeAgent || !FLOW_VISUALIZATION_ENABLED) return;
    setScrapePreflightLoading(true);
    setScrapeError('');
    setScrapeApplyMessage('');
    setFlowPreviewLoading(true);
    setFlowPreviewError('');
    try {
      const res = await fetch(`${API}/api/intelligence/script-drafts/${draftToPreflight.id}/preflight-flow-draft`, {
        method: 'POST',
        headers: buildTenantHeaders(),
      });
      if (!res.ok) {
        throw new Error(await parseApiError(res, 'Generated draft preflight failed'));
      }
      const preview = await res.json();
      setFlowPreviewAgent({
        ...scrapeAgent,
        id: preview.agent?.id || scrapeAgent.id,
        name: preview.agent?.name || scrapeAgent.name,
      });
      setFlowPreview(preview);
      setFlowPreviewReadOnly(true);
      setScrapeApplyMessage('Preflight passed. No flow draft was saved.');
    } catch (err) {
      setFlowPreviewError(err.message || 'Generated draft preflight failed');
      setScrapeError(err.message || 'Generated draft preflight failed');
    } finally {
      setFlowPreviewLoading(false);
      setScrapePreflightLoading(false);
    }
  };

  const handleDeleteAgent = async (agent) => {
    const agentId = agent.id || agent.agent_id;
    const ok = await confirm({
      title: 'Delete this agent?',
      message: `“${agent.name || 'This agent'}” and its configuration will be removed. Campaigns that already ran keep their results.`,
      confirmLabel: 'Delete agent',
      tone: 'danger',
    });
    if (!ok) return;

    try {
      const res = await fetch(`${API}/api/agents/${agentId}`, {
        method: 'DELETE',
        headers: buildTenantHeaders(),
      });
      if (res.ok) {
        toast.success('Agent deleted', agent.name || agentId);
        fetchAgents();
      } else {
        toast.error('Failed to delete agent');
      }
    } catch (err) {
      console.error(err);
      toast.error('Error connecting to backend');
    }
  };

  const typeCounts = useMemo(() => agents.reduce((acc, agent) => {
    const key = agent.agent_type || DEFAULT_AGENT_TYPE;
    acc[key] = (acc[key] || 0) + 1;
    return acc;
  }, {}), [agents]);

  const visibleAgents = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return agents.filter((agent) => {
      const matchesType = typeFilter === 'all' || (agent.agent_type || DEFAULT_AGENT_TYPE) === typeFilter;
      const matchesSearch = !needle || [agent.name, agent.voice, agent.assigned_email, agent.client_name, agent.language]
        .some((value) => String(value || '').toLowerCase().includes(needle));
      return matchesType && matchesSearch;
    });
  }, [agents, typeFilter, search]);

  const scrapeStep = scrapeStepIndex(scrapeStatus, Boolean(scrapeDraft));

  return (
    <DashboardLayout>
      <PageHeader
        eyebrow="Build"
        title="Voice"
        accent="agents"
        description="Configure AI agent personas and voices — then test a call, review the conversation flow, or generate a script straight from a company website."
        actions={(
          <Button icon={<Plus size={15} />} onClick={openCreateModal}>Create agent</Button>
        )}
      />

      {!loading && agents.length > 0 && (
        <div className="d-flex flex-wrap align-items-center justify-content-between gap-3 mb-4">
          <SegmentedControl
            size="sm"
            ariaLabel="Filter by agent type"
            value={typeFilter}
            onChange={setTypeFilter}
            options={[
              { value: 'all', label: 'All agents', count: agents.length },
              ...Object.entries(AGENT_TYPE_TEMPLATES)
                .filter(([value]) => typeCounts[value])
                .map(([value, config]) => ({ value, label: config.label, count: typeCounts[value] })),
            ]}
          />
          <div className="cc-input-group" style={{ width: 280, maxWidth: '100%' }}>
            <span className="cc-input-group__icon"><Search size={15} /></span>
            <input className="cc-input cc-input--sm" placeholder="Search name, voice, client…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search agents" />
          </div>
        </div>
      )}

      {loading ? (
        <div className="row g-4">
          {[0, 1, 2].map((i) => (
            <div key={i} className="col-md-6 col-xl-4">
              <div className="cc-panel p-4 d-flex flex-column gap-3">
                <div className="d-flex gap-3 align-items-center">
                  <Skeleton width={48} height={48} radius={14} />
                  <div className="flex-grow-1 d-flex flex-column gap-2"><Skeleton width="70%" /><Skeleton width="40%" height={10} /></div>
                </div>
                <Skeleton height={10} /><Skeleton height={10} width="85%" /><Skeleton height={10} width="60%" />
              </div>
            </div>
          ))}
        </div>
      ) : agents.length === 0 ? (
        <Panel>
          <EmptyState
            art="agent"
            title="No agents configured"
            description="Click ‘Create agent’ to build your first AI persona — pick a template, a native Indian voice and you're ready to test."
            actions={<Button icon={<Plus size={15} />} onClick={openCreateModal}>Create agent</Button>}
          />
        </Panel>
      ) : visibleAgents.length === 0 ? (
        <Panel>
          <EmptyState compact art="search" title="No agents match" description="Try another persona filter or clear the search." />
        </Panel>
      ) : (
        <Stagger className="row g-4">
          {visibleAgents.map((agent, index) => (
            <StaggerItem key={agent.id || index} className="col-md-6 col-xl-4">
              <AgentCard
                agent={agent}
                isAdmin={isAdmin}
                canManage={ownsAgent(agent)}
                onFlow={() => openFlowPreview(agent)}
                onScript={() => openScrapeModal(agent)}
                onQa={() => setQaAgent(agent)}
                onEdit={() => openEditModal(agent)}
                onDelete={() => handleDeleteAgent(agent)}
              />
            </StaggerItem>
          ))}
        </Stagger>
      )}

      {flowPreviewAgent && (
        <FlowPreviewModal
          agent={flowPreviewAgent}
          preview={flowPreview}
          loading={flowPreviewLoading}
          error={flowPreviewError}
          onClose={closeFlowPreview}
          onSave={!flowPreviewReadOnly && ownsAgent(flowPreviewAgent) ? saveFlowDraft : null}
        />
      )}

      {qaAgent && (
        <QATestModal
          agent={qaAgent}
          onClose={() => setQaAgent(null)}
          API={API}
          headers={buildTenantHeaders(true)}
          onCertifySuccess={fetchAgents}
        />
      )}

      {/* ── Generate script from website ── */}
      <Modal
        open={Boolean(scrapeAgent)}
        onClose={closeScrapeModal}
        size="xl"
        icon={<Globe size={18} />}
        title="Generate script from website"
        subtitle={`Agent: ${scrapeAgent?.name || 'Voice Agent'} — extract company knowledge and draft a reviewable call flow.`}
        dismissible={!scrapeLoading}
        paperBody
        footer={<Button variant="secondary" onClick={closeScrapeModal} disabled={scrapeLoading}>Close</Button>}
      >
        <form onSubmit={handleGenerateFromWebsite} className="cc-panel p-4 mb-3">
          <Field label="Website URL" htmlFor="scrape-url" hint="Paste a website URL to extract company info & generate a voice agent script.">
            <div className="d-flex flex-wrap gap-2">
              <div className="cc-input-group flex-grow-1" style={{ minWidth: 240 }}>
                <span className="cc-input-group__icon"><Globe size={15} /></span>
                <input
                  id="scrape-url"
                  type="url"
                  className="cc-input"
                  required
                  value={scrapeUrl}
                  onChange={(e) => setScrapeUrl(e.target.value)}
                  placeholder="https://yourcompany.com"
                  disabled={scrapeLoading}
                />
              </div>
              <Button type="submit" icon={<ScanSearch size={15} />} loading={scrapeLoading} disabled={!scrapeUrl.trim()}>
                {scrapeLoading ? 'Analyzing' : 'Analyze site'}
              </Button>
            </div>
          </Field>

          {scrapeStep >= 0 && (
            <div className="mt-4">
              <div className="cc-steps mb-3">
                {SCRAPE_STEPS.map((step, index) => (
                  <span key={step} className={cx('cc-step', index < scrapeStep && 'is-done', index === scrapeStep && 'is-active')}>
                    <span className="cc-step__dot">{index < scrapeStep ? <Check size={11} strokeWidth={3} /> : index + 1}</span>
                    {step}
                  </span>
                ))}
              </div>
              {scrapeLoading && (
                <>
                  <div className="d-flex justify-content-between align-items-center mb-2" style={{ fontSize: 12.5 }}>
                    <span className="cc-strong">{scrapeStatus || 'Analyzing website…'}</span>
                    <span className="cc-muted">This may take up to 30s</span>
                  </div>
                  <Progress indeterminate label="Scrape progress" />
                </>
              )}
            </div>
          )}
        </form>

        {scrapeError && <Callout tone="danger" className="mb-3">{scrapeError}</Callout>}
        {scrapeApplyMessage && <Callout tone="live" className="mb-3">{scrapeApplyMessage}</Callout>}

        {scrapeDraft && scrapeDraft.knowledge && (
          <>
            <DraftSummary draft={scrapeDraft} fallbackUrl={scrapeUrl} />
            <div className="cc-callout cc-callout--info flex-wrap align-items-center justify-content-between mb-2">
              <span className="d-inline-flex align-items-center gap-2">
                <Sparkles size={16} className="flex-shrink-0" />
                Applying saves a Flow V2 draft only. Live calls and published runtime stay unchanged.
              </span>
              <div className="d-flex gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  icon={<ScanSearch size={13} />}
                  loading={scrapePreflightLoading}
                  onClick={() => handlePreflightGeneratedDraft()}
                  disabled={scrapeApplyLoading || scrapeLoading || !FLOW_VISUALIZATION_ENABLED}
                >
                  Preflight
                </Button>
                <Button
                  size="sm"
                  loading={scrapeApplyLoading}
                  onClick={() => handleApplyGeneratedDraft()}
                  disabled={scrapePreflightLoading || scrapeLoading || !FLOW_VISUALIZATION_ENABLED}
                >
                  Save to flow draft
                </Button>
              </div>
            </div>
            {!FLOW_VISUALIZATION_ENABLED && (
              <p className="cc-faint mb-3" style={{ fontSize: 12 }}>Enable flow visualization to review this draft in the flow editor.</p>
            )}
          </>
        )}

        {!scrapeDraft && scrapeJob && (
          <div className="row g-2 mb-3">
            <div className="col-md-6">
              <div className="cc-tile" style={{ background: 'var(--color-white)' }}>
                <div className="cc-tile__label">Job status</div>
                <div className="cc-tile__value" style={{ textTransform: 'capitalize' }}>{scrapeJob.status || 'queued'}</div>
              </div>
            </div>
            {scrapeStatus && (
              <div className="col-md-6">
                <div className="cc-tile" style={{ background: 'var(--color-white)' }}>
                  <div className="cc-tile__label">Step</div>
                  <div className="cc-tile__value">{scrapeStatus}</div>
                </div>
              </div>
            )}
          </div>
        )}

        <Panel
          className="mt-3"
          icon={<History size={16} />}
          title="Previous Drafts"
          subtitle="Generated website drafts for this agent"
          actions={(
            <Button
              variant="secondary"
              size="sm"
              icon={<RefreshCw size={13} />}
              loading={scrapeHistoryLoading}
              onClick={() => loadScrapeDraftHistory(scrapeAgent)}
              disabled={scrapeLoading}
            >
              Refresh
            </Button>
          )}
        >
          {scrapeHistoryLoading ? (
            <div className="d-flex flex-column gap-2"><Skeleton height={14} width="60%" /><Skeleton height={14} width="45%" /></div>
          ) : scrapeDraftHistory.length === 0 ? (
            <p className="cc-muted mb-0" style={{ fontSize: 13.5 }}>No previous generated drafts for this agent.</p>
          ) : (
            <div className="d-flex flex-column">
              {scrapeDraftHistory.map((draft, index) => (
                <div
                  key={draft.id}
                  className="d-flex flex-wrap justify-content-between align-items-center gap-3 py-3"
                  style={{ borderTop: index === 0 ? 0 : '1px solid var(--line)' }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div className="cc-strong d-flex align-items-center gap-2">
                      <Building2 size={14} className="cc-faint" />
                      {draft.knowledge?.company?.name || draft.knowledge?.domain || 'Website Draft'}
                    </div>
                    <div className="cc-muted mt-1" style={{ fontSize: 12 }}>
                      <span className="text-capitalize">{String(draft.knowledge?.industry || 'unknown').replaceAll('_', ' ')}</span>
                      {' · '}
                      <span className="cc-mono">{(draft.id || '').substring(0, 8)}</span>
                      {' · '}
                      {draft.status || 'draft'}
                    </div>
                    <div className="d-flex flex-wrap gap-2 mt-2">
                      {draftQuality(draft) && (
                        <Badge tone="paper">{draftQuality(draft).level} readiness · {draftQuality(draft).score}/100</Badge>
                      )}
                      {draft.reviewed_at && (
                        <Badge tone="live"><Check size={11} /> Saved to flow draft · {new Date(draft.reviewed_at).toLocaleString()}</Badge>
                      )}
                    </div>
                  </div>
                  <div className="d-flex flex-wrap gap-2 flex-shrink-0">
                    <Button variant="ghost" size="sm" onClick={() => setSummaryModalDraft(draft)}>View summary</Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => handlePreflightGeneratedDraft(draft)}
                      disabled={scrapePreflightLoading || scrapeApplyLoading || scrapeLoading || !FLOW_VISUALIZATION_ENABLED}
                    >
                      Preflight
                    </Button>
                    <Button
                      size="sm"
                      onClick={() => handleApplyGeneratedDraft(draft)}
                      disabled={scrapeApplyLoading || scrapePreflightLoading || scrapeLoading || !FLOW_VISUALIZATION_ENABLED}
                    >
                      Apply
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Panel>
      </Modal>

      <GenerateSummaryModal
        agent={scrapeAgent}
        draft={summaryModalDraft}
        onClose={() => setSummaryModalDraft(null)}
      />

      {/* ── Create / edit agent ── */}
      <AgentFormModal
        open={showModal}
        agent={editingAgent}
        onClose={closeModal}
        onSaved={fetchAgents}
        lockedEmail={isAdmin ? '' : (user?.email || '')}
        headers={buildTenantHeaders()}
      />
    </DashboardLayout>
  );
}
