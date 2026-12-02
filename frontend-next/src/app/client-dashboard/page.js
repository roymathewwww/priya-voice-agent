'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowRight, BarChart3, Bot, Building2, Check, ExternalLink, History, ScanSearch, Wand2, ChevronLeft, ChevronRight, GitBranch, Globe, LayoutGrid, Pencil, Phone, PhoneCall, Play, Plus,
  Radio, RefreshCw, Rocket, Sparkles, Trash2, Upload, X,
} from 'lucide-react';
import DashboardLayout from '@/components/DashboardLayout';
import AgentFormModal from '@/components/AgentFormModal';
import FlowPreviewModal from '@/components/FlowPreviewModal';
import RequestAgentModal from '@/components/RequestAgentModal';
import TestCallModal from '@/components/TestCallModal';
import GenerateSummaryModal from '@/components/GenerateSummaryModal';
import { cx } from '@/lib/cx';
import { useAuth, clientProfile } from '@/context/AuthContext';
import { getProviderLabel, getProviderShortLabel } from '@/lib/providerDisplay';
import { domainIcon } from '@/lib/domains';
import { AGENT_TYPE_ICONS, AGENT_TYPE_TEMPLATES, DEFAULT_AGENT_TYPE } from '@/lib/agentTemplates';
import {
  Badge, Button, ButtonLink, Callout, CountUp, EmptyState, Field, IconButton, Modal, OptionCard, OptionGroup,
  PageHeader, Panel, Progress, ScoreRing, SegmentedControl, Skeleton, SkeletonRows, EASE_OUT, useConfirm, useToast,
} from '@/components/ui';

const API = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';
const CLIENT_WS_SCOPED_EVENTS_ENABLED = process.env.NEXT_PUBLIC_WS_SCOPED_EVENTS_ENABLED === 'true';
const FLOW_VISUALIZATION_ENABLED = process.env.NEXT_PUBLIC_FLOW_VISUALIZATION_ENABLED === 'true';
const SCRAPE_GENERATE_SCRIPT_ENABLED = process.env.NEXT_PUBLIC_SCRAPE_GENERATE_SCRIPT_ENABLED === 'true';
const SCRAPE_WORKER_V1_ENABLED = process.env.NEXT_PUBLIC_SCRAPE_WORKER_V1_ENABLED === 'true';
const SCRAPE_POLL_INTERVAL_MS = 1500;
const SCRAPE_POLL_ATTEMPTS = 30;
const SCRAPE_REUSE_FINAL_STATUSES = ['completed', 'draft_ready'];
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function campaignSlug(name) {
  const slug = String(name || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return `${slug || 'campaign'}-${Date.now()}`;
}

function cleanLeads(rows) {
  return rows
    .map((row) => ({
      name: String(row.name || '').trim(),
      phone: String(row.phone || '').trim(),
    }))
    .filter((row) => row.name && row.phone);
}

function uniqueLeads(rows) {
  const seen = new Set();
  const leads = [];
  cleanLeads(rows).forEach((lead) => {
    const key = lead.phone.replace(/\D/g, '') || lead.phone.toLowerCase();
    if (!key || seen.has(key)) return;
    seen.add(key);
    leads.push(lead);
  });
  return leads;
}

function parseCsvLine(line) {
  const cells = [];
  let current = '';
  let quoted = false;

  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    const next = line[index + 1];
    if (char === '"' && quoted && next === '"') {
      current += '"';
      index += 1;
    } else if (char === '"') {
      quoted = !quoted;
    } else if (char === ',' && !quoted) {
      cells.push(current.trim());
      current = '';
    } else {
      current += char;
    }
  }
  cells.push(current.trim());
  return cells;
}

function normalizeCsvHeader(value) {
  return String(value || '').trim().toLowerCase().replace(/[\s_-]+/g, '');
}

function csvToLeads(text) {
  const rows = String(text || '')
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map(parseCsvLine);

  if (!rows.length) return [];

  const headers = rows[0].map(normalizeCsvHeader);
  const nameIndex = headers.findIndex((header) => ['name', 'fullname', 'leadname', 'customername', 'contactname'].includes(header));
  const phoneIndex = headers.findIndex((header) => ['phone', 'phonenumber', 'mobile', 'mobilenumber', 'number', 'contactnumber'].includes(header));
  const hasHeader = phoneIndex >= 0;
  const dataRows = hasHeader ? rows.slice(1) : rows;
  const resolvedNameIndex = hasHeader && nameIndex >= 0 ? nameIndex : 0;
  const resolvedPhoneIndex = hasHeader ? phoneIndex : rows[0].length === 1 ? 0 : 1;

  return uniqueLeads(dataRows.map((row, index) => {
    const phone = String(row[resolvedPhoneIndex] || '').trim();
    const name = String(row[resolvedNameIndex] || '').trim() || `Lead ${index + 1}`;
    return { name, phone };
  }));
}

function dashboardWsUrl(clientId) {
  const base = API.replace(/^https/, 'wss').replace(/^http/, 'ws').replace(/\/$/, '');
  return `${base}/ws/dashboard?clientId=${encodeURIComponent(clientId)}`;
}

function liveEventLabel(eventType) {
  return String(eventType || '')
    .replace(/^call_/, '')
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (char) => char.toUpperCase()) || 'Update';
}

/* ─────────────────────────────────────────────────────────────
   Generate script from website — helpers
   ───────────────────────────────────────────────────────────── */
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

/* Website draft summary (inside the Generate Script modal) */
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

export default function ClientDashboard() {
  const { activeClient, currentRole, user, clientAssignment, refreshClientAssignment } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const profile = currentRole === 'client' && user?.clientId
    ? { name: user.clientName || user.name, agent: user.agentName || 'Assigned Agent', agentId: user.agentId }
    : clientProfile[activeClient];
  
  const availableAgents = useMemo(() => clientAssignment?.agents || [], [clientAssignment]);
  const [selectedAgentId, setSelectedAgentId] = useState('');

  const activeAgent = useMemo(() => {
    if (selectedAgentId) return availableAgents.find(a => a.id === selectedAgentId) || null;
    return clientAssignment?.assignment?.agent || availableAgents[0] || null;
  }, [selectedAgentId, availableAgents, clientAssignment]);

  const agentId = activeAgent?.id || user?.agentId || profile?.agentId || 'default';
  const agentName = activeAgent?.name || user?.agentName || profile?.agent || 'Assigned Agent';
  const assignedProvider = activeAgent?.provider || 'demo';
  const clientId = user?.clientId || activeClient;
  const tenantHeaders = {
    ...(clientId ? { 'X-Tenant-ID': clientId } : {}),
    ...(user?.email ? { 'X-User-Email': user.email } : {}),
  };
  const myAgentIds = useMemo(() => new Set(availableAgents.map((a) => a.id)), [availableAgents]);

  // My agents: create / edit / test call / flow
  const [agentForm, setAgentForm] = useState(null);       // { agent } (null agent = create)
  const [testCallAgent, setTestCallAgent] = useState(null);
  const [flowAgent, setFlowAgent] = useState(null);
  const [flowPreview, setFlowPreview] = useState(null);
  const [flowLoading, setFlowLoading] = useState(false);
  const [flowError, setFlowError] = useState('');
  const [flowReadOnly, setFlowReadOnly] = useState(false);

  // Generate script from website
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
  const scrapeStep = scrapeStepIndex(scrapeStatus, Boolean(scrapeDraft));

  const buildTenantHeaders = (json = false) => ({
    ...(json ? { 'Content-Type': 'application/json' } : {}),
    ...tenantHeaders,
  });

  const openFlow = async (agent) => {
    setFlowAgent(agent);
    setFlowPreview(null);
    setFlowError('');
    setFlowReadOnly(false);
    setFlowLoading(true);
    try {
      const res = await fetch(`${API}/api/agents/${agent.id}/flow-preview`, { headers: tenantHeaders });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.detail || 'The flow could not be loaded.');
      setFlowPreview(body);
    } catch (err) {
      setFlowError(err.message || 'The flow could not be loaded.');
    } finally {
      setFlowLoading(false);
    }
  };

  const saveFlow = async (draft) => {
    const res = await fetch(`${API}/api/agents/${flowAgent.id}/flow-v2-draft`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...tenantHeaders },
      body: JSON.stringify(draft),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.detail || 'Flow save failed');
    setFlowPreview(body);
    refreshClientAssignment?.();
    if (body?.publish?.published_live) {
      toast.success('Flow saved and live', 'The next call follows the updated flow.');
    } else {
      toast.success('Flow draft saved', 'Live calls keep the published flow until it is promoted.');
    }
  };

  const deleteAgent = async (agent) => {
    const ok = await confirm({
      title: `Delete ${agent.name || 'this agent'}?`,
      message: 'The agent and its flow are removed. Campaigns it already ran keep their results.',
      confirmLabel: 'Delete agent',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      const res = await fetch(`${API}/api/agents/${agent.id}`, { method: 'DELETE', headers: tenantHeaders });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.detail || 'The agent could not be deleted.');
      toast.success('Agent deleted', agent.name || agent.id);
      if (selectedAgentId === agent.id) setSelectedAgentId('');
      refreshClientAssignment?.();
    } catch (err) {
      toast.error('Delete failed', err.message);
    }
  };

  /* ── Generate script from website: handlers ── */
  const selectedScrapeClientId = (agent = scrapeAgent) => (
    user?.clientId || agent?.client_id || (user?.role === 'admin' ? activeClient : null)
  );

  const loadScrapeDraftHistory = async (agent) => {
    if (!agent?.id || !SCRAPE_GENERATE_SCRIPT_ENABLED) return;
    setScrapeHistoryLoading(true);
    try {
      const params = new URLSearchParams({ agentId: agent.id });
      const scrapeClientId = selectedScrapeClientId(agent);
      if (scrapeClientId) {
        params.set('clientId', scrapeClientId);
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
      setFlowAgent(scrapeAgent);
      setFlowPreview(preview);
      setFlowError('');
      setFlowLoading(false);
      setFlowReadOnly(false);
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
    setFlowLoading(true);
    setFlowError('');
    try {
      const res = await fetch(`${API}/api/intelligence/script-drafts/${draftToPreflight.id}/preflight-flow-draft`, {
        method: 'POST',
        headers: buildTenantHeaders(),
      });
      if (!res.ok) {
        throw new Error(await parseApiError(res, 'Generated draft preflight failed'));
      }
      const preview = await res.json();
      setFlowAgent({
        ...scrapeAgent,
        id: preview.agent?.id || scrapeAgent.id,
        name: preview.agent?.name || scrapeAgent.name,
      });
      setFlowPreview(preview);
      setFlowReadOnly(true);
      setScrapeApplyMessage('Preflight passed. No flow draft was saved.');
    } catch (err) {
      setFlowError(err.message || 'Generated draft preflight failed');
      setScrapeError(err.message || 'Generated draft preflight failed');
    } finally {
      setFlowLoading(false);
      setScrapePreflightLoading(false);
    }
  };

  // Domain Marketplace State
  const [domains, setDomains] = useState([]);
  const [domainsLoading, setDomainsLoading] = useState(true);

  // Carousel State & Navigation
  const carouselRef = useRef(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(true);

  const checkScroll = useCallback(() => {
    if (carouselRef.current) {
      const { scrollLeft, scrollWidth, clientWidth } = carouselRef.current;
      setCanScrollLeft(scrollLeft > 2);
      setCanScrollRight(scrollLeft + clientWidth < scrollWidth - 5);
    }
  }, []);

  useEffect(() => {
    const el = carouselRef.current;
    if (el) {
      el.addEventListener('scroll', checkScroll);
      // Initial check
      checkScroll();
      // Handle resize
      window.addEventListener('resize', checkScroll);
    }
    return () => {
      if (el) el.removeEventListener('scroll', checkScroll);
      window.removeEventListener('resize', checkScroll);
    };
  }, [domains, checkScroll]);

  // Run another check after domains load
  useEffect(() => {
    if (!domainsLoading) {
      const timer = setTimeout(checkScroll, 100);
      return () => clearTimeout(timer);
    }
  }, [domainsLoading, checkScroll]);

  const handleScroll = (direction) => {
    if (carouselRef.current) {
      const width = carouselRef.current.clientWidth;
      const scrollAmount = direction === 'left' ? -width * 0.75 : width * 0.75;
      carouselRef.current.scrollBy({ left: scrollAmount, behavior: 'smooth' });
    }
  };

  // Custom Agent Request + activity filter state
  const [showRequestModal, setShowRequestModal] = useState(false);
  const [activityFilter, setActivityFilter] = useState('all');

  // Common Launch / Activity Feed State
  const [showLaunchModal, setShowLaunchModal] = useState(false);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState(null);
  const [form, setForm] = useState({
    campaignName: '',
    telephonyProvider: '',
  });
  const [leadRows, setLeadRows] = useState([
    { name: '', phone: '' },
    { name: '', phone: '' },
  ]);
  const [csvLeads, setCsvLeads] = useState([]);
  const [csvFileName, setCsvFileName] = useState('');
  const [csvError, setCsvError] = useState('');
  
  // unified activities feed
  const [recentActivities, setRecentActivities] = useState([]);
  const [activityTotals, setActivityTotals] = useState({ campaigns: 0, testCalls: 0, requests: 0 });
  const [activityLoading, setActivityLoading] = useState(true);
  const [lastActivityRefresh, setLastActivityRefresh] = useState('');
  
  const [liveEvents, setLiveEvents] = useState([]);
  const [liveSocketStatus, setLiveSocketStatus] = useState('connecting');
  const liveSocketRef = useRef(null);
  const myAgentIdsRef = useRef(new Set());
  const myCampaignIdsRef = useRef(new Set());

  const providerOptions = useMemo(() => {
    const slugs = ['demo'];
    if (assignedProvider && !slugs.includes(assignedProvider)) slugs.push(assignedProvider);
    return slugs;
  }, [assignedProvider]);

  const selectedProvider = form.telephonyProvider || assignedProvider || 'demo';
  const clientLiveEventsEnabled = CLIENT_WS_SCOPED_EVENTS_ENABLED && Boolean(clientId);

  // Fetch Domain Registry
  useEffect(() => {
    fetch(`${API}/api/registry/domains`)
      .then((res) => (res.ok ? res.json() : []))
      .then((data) => {
        setDomains(data);
        setDomainsLoading(false);
      })
      .catch((err) => {
        console.error('Failed to fetch domain registry', err);
        setDomainsLoading(false);
      });
  }, []);

  // Fetch Recent Unified Activity
  const userEmail = user?.email;
  const loadRecentActivity = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setActivityLoading(true);
    try {
      // 1. Fetch campaigns (both outbound and demo calls)
      let fetchedCampaigns = [];
      if (clientId) {
        const res = await fetch(`${API}/api/campaigns?clientId=${encodeURIComponent(clientId)}`);
        if (res.ok) {
          fetchedCampaigns = await res.json();
        }
      }

      // 2. Fetch custom requests (filter by user email if client, list all if admin)
      let fetchedRequests = [];
      const reqRes = await fetch(`${API}/api/demo-requests`);
      if (reqRes.ok) {
        const reqData = await reqRes.json();
        if (Array.isArray(reqData)) {
          if (currentRole === 'admin') {
            fetchedRequests = reqData;
          } else if (userEmail) {
            fetchedRequests = reqData.filter((r) => r.email?.toLowerCase() === userEmail.toLowerCase());
          }
        }
      }

      // Browser test calls (demo_mic) vs. campaigns (simulated 'demo' or real phone calls).
      const campaignActivities = fetchedCampaigns.map((c) => ({
        id: c.id,
        type: c.telephony_provider === 'demo_mic' ? 'demo_call' : 'campaign',
        title: c.name || c.id,
        status: c.status || 'Pending',
        detail: `${c.lead_count ?? 0} lead${c.lead_count === 1 ? '' : 's'} · ${c.result_count ?? 0} result${c.result_count === 1 ? '' : 's'}`,
        timestamp: c.created_at || new Date().toISOString(),
        raw: c
      }));

      // Format custom requests
      const requestActivities = fetchedRequests.map((r) => ({
        id: r.id,
        type: 'custom_request',
        title: `Custom Agent: ${r.use_case || r.industry || 'General Workflows'}`,
        status: r.status || 'New',
        detail: `${r.company || 'Personal'} · Submitted by ${r.name}`,
        timestamp: r.created_at || new Date().toISOString(),
        raw: r
      }));

      // Combine and Sort by Timestamp desc
      const combined = [...campaignActivities, ...requestActivities].sort((a, b) => {
        return new Date(b.timestamp) - new Date(a.timestamp);
      });

      setRecentActivities(combined.slice(0, 10));
      setActivityTotals({
        campaigns: campaignActivities.filter((a) => a.type === 'campaign').length,
        testCalls: campaignActivities.filter((a) => a.type === 'demo_call').length,
        requests: requestActivities.length,
      });
      setLastActivityRefresh(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
    } catch (error) {
      console.error('Failed to load recent activity feed', error);
    } finally {
      setActivityLoading(false);
    }
  }, [clientId, currentRole, userEmail]);

  useEffect(() => { myAgentIdsRef.current = myAgentIds; }, [myAgentIds]);
  useEffect(() => {
    myCampaignIdsRef.current = new Set(recentActivities.filter((a) => a.type !== 'custom_request').map((a) => a.id));
  }, [recentActivities]);

  const shouldAutoRefreshCampaigns = useMemo(() => (
    recentActivities.some((act) => act.type !== 'custom_request' && ['active', 'pending'].includes(String(act.status || '').toLowerCase()))
  ), [recentActivities]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadRecentActivity();
  }, [loadRecentActivity]);

  useEffect(() => {
    if (!shouldAutoRefreshCampaigns) return undefined;
    const interval = window.setInterval(() => {
      loadRecentActivity({ silent: true });
    }, 5000);
    return () => window.clearInterval(interval);
  }, [loadRecentActivity, shouldAutoRefreshCampaigns]);

  // Connect Live Dashboard socket
  useEffect(() => {
    if (!clientLiveEventsEnabled) return undefined;
    const socket = new WebSocket(dashboardWsUrl(clientId));
    liveSocketRef.current = socket;

    socket.onopen = () => setLiveSocketStatus('connected');
    socket.onerror = () => setLiveSocketStatus('error');
    socket.onclose = () => setLiveSocketStatus('closed');
    socket.onmessage = (event) => {
      try {
        const message = JSON.parse(event.data);
        if (!(String(message.type || '').startsWith('call_') || message.type === 'campaign_completed')) return;
        // Show only this account's calls: its own agents' test calls and its own campaigns.
        const mine = (message.agentId && myAgentIdsRef.current.has(message.agentId))
          || myCampaignIdsRef.current.has(message.campaignId);
        if (!mine) return;
        const key = [
          message.type,
          message.campaignId,
          message.leadId,
          message.status,
          message.snippet,
        ].join(':');
        setLiveEvents((current) => {
          if (current[0]?.key === key) return current;
          return [
            {
              key,
              type: message.type,
              label: liveEventLabel(message.type),
              campaignId: message.campaignId,
              leadName: message.leadName || 'Lead',
              status: message.status || '',
              snippet: message.snippet || message.message || '',
              node: message.currentNode?.name || '',
              provider: message.provider || selectedProvider,
              receivedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
            },
            ...current,
          ].slice(0, 8);
        });
        if (message.type === 'call_completed' || message.type === 'campaign_completed') {
          loadRecentActivity({ silent: true });
        }
      } catch (error) {
        console.error('Client dashboard WS parse error', error);
      }
    };

    return () => {
      if (liveSocketRef.current === socket) liveSocketRef.current = null;
      if ([WebSocket.CONNECTING, WebSocket.OPEN].includes(socket.readyState)) socket.close();
    };
  }, [clientId, clientLiveEventsEnabled, loadRecentActivity, selectedProvider]);

  // Lead handlers
  const updateLead = (index, key, value) => {
    setLeadRows((rows) => rows.map((row, i) => (i === index ? { ...row, [key]: value } : row)));
  };

  const addLeadRow = () => {
    setLeadRows((rows) => [...rows, { name: '', phone: '' }]);
  };

  const removeLeadRow = (index) => {
    setLeadRows((rows) => (rows.length <= 1 ? rows : rows.filter((_, i) => i !== index)));
  };

  const resetLaunchForm = () => {
    setForm({ campaignName: '', telephonyProvider: '' });
    setLeadRows([{ name: '', phone: '' }, { name: '', phone: '' }]);
    setCsvLeads([]);
    setCsvFileName('');
    setCsvError('');
  };

  // CSV handlers
  const handleCsvUpload = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setCsvError('');
    try {
      const text = await file.text();
      const parsed = csvToLeads(text);
      if (!parsed.length) {
        setCsvLeads([]);
        setCsvFileName('');
        setCsvError('No valid leads found in the CSV.');
        return;
      }
      setCsvLeads(parsed);
      setCsvFileName(file.name);
    } catch (error) {
      setCsvLeads([]);
      setCsvFileName('');
      setCsvError('Could not read this CSV file.');
    }
  };

  const clearCsv = () => {
    setCsvLeads([]);
    setCsvFileName('');
    setCsvError('');
  };

  // Launch Outbound Campaign
  const launchCampaign = async (event) => {
    event.preventDefault();
    const leads = uniqueLeads([...csvLeads, ...leadRows]);
    if (!form.campaignName.trim()) {
      setNotice({ type: 'danger', text: 'Please enter a campaign name.' });
      return;
    }
    if (!agentId) {
      setNotice({ type: 'danger', text: 'No agent is assigned to this account yet.' });
      return;
    }
    if (!leads.length) {
      setNotice({ type: 'danger', text: 'Add at least one lead with name and phone number.' });
      return;
    }

    const campaignId = campaignSlug(form.campaignName);
    const telephonyProvider = selectedProvider;
    setLoading(true);
    setNotice(null);

    try {
      const uploadRes = await fetch(`${API}/api/leads/upload`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          campaignId,
          campaignName: form.campaignName.trim(),
          agentId,
          telephonyProvider,
          clientId,
          leads,
        }),
      });
      const uploadBody = await uploadRes.json().catch(() => ({}));
      if (!uploadRes.ok) throw new Error(uploadBody.detail || 'Lead upload failed');

      const startRes = await fetch(`${API}/api/campaigns/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          campaignId,
          agentId,
          telephonyProvider,
          clientId,
        }),
      });
      const startBody = await startRes.json().catch(() => ({}));
      if (!startRes.ok) throw new Error(startBody.detail || 'Campaign launch failed');

      const acceptedCount = uploadBody.count || leads.length;
      const ignoredCount = (uploadBody.summary?.duplicates || 0) + (uploadBody.summary?.invalid || 0);
      setShowLaunchModal(false);
      resetLaunchForm();
      await loadRecentActivity();
      setNotice({
        type: 'success',
        text: `Campaign "${form.campaignName.trim()}" started with ${acceptedCount} lead${acceptedCount === 1 ? '' : 's'}${ignoredCount ? `, ${ignoredCount} skipped` : ''}.`,
      });
    } catch (error) {
      setNotice({ type: 'danger', text: error.message || 'Campaign launch failed.' });
    } finally {
      setLoading(false);
    }
  };

  // Onboarding banner logic: new client with no campaigns/activities
  const isNewClient = recentActivities.length === 0 && availableAgents.length === 0;

  const activityCounts = recentActivities.reduce((acc, activity) => {
    acc[activity.type] = (acc[activity.type] || 0) + 1;
    return acc;
  }, {});
  const visibleActivities = activityFilter === 'all'
    ? recentActivities
    : recentActivities.filter((activity) => activity.type === activityFilter);
  const pendingLeadCount = uniqueLeads([...csvLeads, ...leadRows]).length;

  const activityStatusTone = (status) => {
    if (['Active', 'Demo Scheduled', 'Converted'].includes(status)) return 'live';
    if (['Pending', 'New'].includes(status)) return 'warn';
    if (['Done', 'Completed', 'Contacted'].includes(status)) return 'ink';
    return 'neutral';
  };

  return (
    <DashboardLayout>
      <PageHeader
        eyebrow="Workspace"
        title="Marketplace"
        accent="dashboard"
        description={`Welcome back, ${profile?.name || user?.name || 'there'}. Build and test your own agents, try a demo agent, or launch a campaign.`}
        actions={(
          <>
            <Button variant="secondary" icon={<Sparkles size={14} />} onClick={() => setShowRequestModal(true)}>
              Request custom setup
            </Button>
            <Button variant="secondary" icon={<Plus size={14} />} onClick={() => setAgentForm({ agent: null })}>
              Create agent
            </Button>
            {availableAgents.length > 0 && (
              <Button
                icon={<Rocket size={14} />}
                onClick={() => {
                  setNotice(null);
                  setShowLaunchModal(true);
                }}
                loading={loading}
              >
                {loading ? 'Launching' : 'Launch campaign'}
              </Button>
            )}
          </>
        )}
      />

      {notice && (
        <Callout tone={notice.type === 'success' ? 'live' : 'danger'} className="mb-4">{notice.text}</Callout>
      )}

      {/* ONBOARDING */}
      {isNewClient && !activityLoading && (
        <motion.section
          className="cc-panel cc-panel--ink p-4 p-lg-5 mb-4"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, ease: EASE_OUT }}
          style={{ backgroundImage: 'var(--pattern-rings-ink), var(--gradient-ink)', backgroundSize: '520px 520px, auto', backgroundPosition: '115% 40%, 0 0', backgroundRepeat: 'no-repeat' }}
        >
          <span className="cc-eyebrow" style={{ color: 'var(--paper-500)' }}>Getting started</span>
          <h2 className="mt-3 mb-2" style={{ fontSize: 28, letterSpacing: '-0.03em', color: 'var(--paper-50)' }}>
            Welcome to Cosmic <span className="cc-serif">Chameleon!</span>
          </h2>
          <p className="mb-4" style={{ maxWidth: 620, color: 'var(--paper-500)', fontSize: 14.5, lineHeight: 1.6 }}>
            Choose a domain to explore. Try out our pre-configured demo voice agents or request a completely customized AI Voice Agent built specifically for your business workflows.
          </p>
          <div className="row g-3">
            {[
              { n: '01', title: 'Try a demo agent', desc: 'Pick any domain below and talk to its agent from your browser.' },
              { n: '02', title: 'Create your own agent', desc: 'Pick an industry, write its script and test-call it from your browser.', action: () => setAgentForm({ agent: null }), actionLabel: 'Create agent' },
              { n: '03', title: 'Launch your first campaign', desc: 'Upload leads and let your agent call them.' },
            ].map((step) => (
              <div key={step.n} className="col-md-4">
                <div className="h-100 p-3" style={{ border: '1px solid rgba(255,255,255,0.1)', borderRadius: 16, background: 'rgba(255,255,255,0.03)' }}>
                  <div className="cc-serif" style={{ fontSize: 26, color: 'var(--paper-400)', lineHeight: 1 }}>{step.n}</div>
                  <div className="mt-2" style={{ fontWeight: 600, color: 'var(--paper-50)' }}>{step.title}</div>
                  <div className="mt-1" style={{ fontSize: 13, color: 'var(--paper-500)', lineHeight: 1.5 }}>{step.desc}</div>
                  {step.action && (
                    <button type="button" className="cc-btn cc-btn--light cc-btn--sm mt-3" onClick={step.action}>
                      {step.actionLabel || 'Start'} <ArrowRight size={12} />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </motion.section>
      )}

      {/* MARKETPLACE + CREDITS */}
      <div className="row g-4 mb-4">
        <div className="col-lg-8">
          <Panel
            className="h-100"
            title="Demo agents"
            subtitle="Ready-made agents for each industry. Try one, then create your own below."
            actions={(
              <div className="d-flex align-items-center gap-2 flex-wrap">
                {!domainsLoading && domains.length > 0 && (
                  <>
                    <IconButton size="sm" label="Scroll left" onClick={() => handleScroll('left')} disabled={!canScrollLeft} style={{ opacity: canScrollLeft ? 1 : 0.4 }}>
                      <ChevronLeft size={15} />
                    </IconButton>
                    <IconButton size="sm" label="Scroll right" onClick={() => handleScroll('right')} disabled={!canScrollRight} style={{ opacity: canScrollRight ? 1 : 0.4 }}>
                      <ChevronRight size={15} />
                    </IconButton>
                  </>
                )}
              </div>
            )}
          >
            {domainsLoading ? (
              <div className="cc-carousel">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="cc-domain-card">
                    <Skeleton width={44} height={44} radius={13} />
                    <Skeleton width="60%" /><Skeleton height={10} /><Skeleton height={10} width="80%" />
                  </div>
                ))}
              </div>
            ) : (
              <div ref={carouselRef} className="cc-carousel" aria-label="Demo agents">
                {domains.map((domain, index) => (
                  <motion.div
                    key={domain.id}
                    initial={{ opacity: 0, x: 24 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ duration: 0.45, delay: Math.min(index, 6) * 0.06, ease: EASE_OUT }}
                  >
                    <article className="cc-domain-card">
                      <div className="d-flex align-items-start justify-content-between gap-2">
                        <span className="cc-domain-card__icon">{domainIcon(domain.id, 21)}</span>
                        <Badge tone="paper">Demo · {domain.demo_agent_name}</Badge>
                      </div>
                      <div>
                        <h3 className="mb-1" style={{ fontSize: 16 }}>{domain.name}</h3>
                        <p className="cc-muted mb-0" style={{ fontSize: 13, lineHeight: 1.5 }}>{domain.description}</p>
                      </div>
                      <div className="d-flex justify-content-between align-items-center gap-2 mt-auto pt-3" style={{ borderTop: '1px dashed var(--line-strong)' }}>
                        <span
                          className="cc-muted"
                          title={domain.language || 'English'}
                          style={{ fontSize: 12, lineHeight: 1.35, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}
                        >
                          {String(domain.language || 'English').replace(/^Multi\s*\((.*)\)$/i, '$1')}
                        </span>
                        <ButtonLink href={`/demo?agentId=${domain.id}`} size="sm" icon={<Play size={10} fill="currentColor" />}>
                          Try demo call
                        </ButtonLink>
                      </div>
                    </article>
                  </motion.div>
                ))}

                {/* NEED A CUSTOM AGENT CARD */}
                <motion.div initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.45, delay: Math.min(domains.length, 6) * 0.06, ease: EASE_OUT }}>
                  <article className="cc-domain-card cc-domain-card--ink justify-content-center text-center">
                    <span className="cc-domain-card__icon mx-auto" style={{ background: 'rgba(255,255,255,0.08)', color: 'var(--paper-100)', backgroundImage: 'none' }}>
                      <Sparkles size={20} />
                    </span>
                    <h3 className="mb-1" style={{ fontSize: 16, color: 'var(--paper-50)' }}>Need a custom agent?</h3>
                    <p className="mb-0" style={{ fontSize: 13, color: 'var(--paper-500)', lineHeight: 1.5 }}>
                      Custom workflows, brand-specific voices, and CRM integration.
                    </p>
                    <button type="button" className="cc-btn cc-btn--light cc-btn--sm mt-2" onClick={() => setShowRequestModal(true)}>
                      Request custom setup
                    </button>
                  </article>
                </motion.div>
              </div>
            )}
          </Panel>
        </div>

        {/* WORKSPACE */}
        <div className="col-lg-4">
          <section className="cc-panel cc-panel--ink h-100 p-4 d-flex flex-column justify-content-between" style={{ backgroundImage: 'var(--pattern-rings-ink), var(--gradient-ink)', backgroundSize: '360px 360px, auto', backgroundPosition: '160% 120%, 0 0', backgroundRepeat: 'no-repeat' }}>
            <div>
              <div className="d-flex align-items-center justify-content-between">
                <span className="cc-label" style={{ color: 'var(--paper-500)' }}>Your workspace</span>
                <LayoutGrid size={17} style={{ color: 'var(--paper-400)' }} />
              </div>
              <div className="d-flex align-items-baseline gap-2 mt-3">
                <span style={{ fontSize: 44, fontWeight: 600, letterSpacing: '-0.04em', color: 'var(--paper-50)', lineHeight: 1 }}>
                  <CountUp value={availableAgents.length} />
                </span>
                <span style={{ color: 'var(--paper-500)', fontSize: 13 }}>agent{availableAgents.length === 1 ? '' : 's'}</span>
              </div>
            </div>
            <div className="row g-2 mt-4">
              {[
                ['Campaigns', activityTotals.campaigns],
                ['Test calls', activityTotals.testCalls],
                ['Requests', activityTotals.requests],
              ].map(([label, value]) => (
                <div key={label} className="col-4">
                  <div className="h-100 p-2" style={{ border: '1px solid rgba(255,255,255,0.1)', borderRadius: 12, background: 'rgba(255,255,255,0.04)' }}>
                    <div style={{ fontFamily: 'var(--font-mono-ui)', fontSize: 9, letterSpacing: '0.1em', textTransform: 'uppercase', color: 'var(--paper-500)' }}>{label}</div>
                    <div className="mt-1" style={{ fontWeight: 600, fontSize: 13.5, color: 'var(--paper-50)' }}>{value}</div>
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>

      {/* MY AGENTS */}
      <Panel
        className="mb-4"
        icon={<Bot size={16} />}
        title="My agents"
        subtitle="Agents on your account. Test-call one from your browser, edit its settings or its conversation flow; the next call uses your changes."
        actions={<Button size="sm" icon={<Plus size={13} />} onClick={() => setAgentForm({ agent: null })}>Create agent</Button>}
      >
        {availableAgents.length === 0 ? (
          <EmptyState
            compact
            art="agent"
            title="No agents yet"
            description="Create an agent for your industry, then test-call it right here."
            actions={<Button icon={<Plus size={14} />} onClick={() => setAgentForm({ agent: null })}>Create agent</Button>}
          />
        ) : (
          <div className="row g-3">
            {availableAgents.map((agent) => {
              const TypeIcon = AGENT_TYPE_ICONS[agent.agent_type] || Bot;
              return (
                <div key={agent.id} className="col-md-6 col-xl-4">
                  <article className="cc-tile h-100 d-flex flex-column" style={{ background: 'var(--color-white)', padding: 16 }}>
                    <div className="d-flex align-items-start gap-3">
                      <span className="cc-avatar cc-avatar--square cc-avatar--ink"><TypeIcon size={17} strokeWidth={1.6} /></span>
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div className="cc-strong cc-truncate" title={agent.name}>{agent.name || 'Unnamed agent'}</div>
                        <div className="cc-muted cc-truncate" style={{ fontSize: 12.5 }}>
                          {AGENT_TYPE_TEMPLATES[agent.agent_type]?.label || agent.agent_type || 'Voice agent'} · {agent.language || 'English'}
                        </div>
                      </div>
                      {agent.id === (clientAssignment?.assignment?.agentId) && <Badge tone="paper">Default</Badge>}
                    </div>
                    <div className="d-flex flex-wrap gap-1 mt-3">
                      {(agent.data_fields || []).slice(0, 4).map((field) => (
                        <span key={field} className="cc-chip"><span>{field}</span></span>
                      ))}
                      {(agent.data_fields || []).length > 4 && <span className="cc-faint" style={{ fontSize: 12 }}>+{agent.data_fields.length - 4}</span>}
                    </div>
                    <div className="d-flex flex-wrap gap-2 mt-auto pt-3">
                      <Button size="sm" icon={<PhoneCall size={12} />} onClick={() => setTestCallAgent(agent)}>Test call</Button>
                      <Button size="sm" variant="secondary" icon={<Pencil size={12} />} onClick={() => setAgentForm({ agent })}>Edit</Button>
                      <Button size="sm" variant="secondary" icon={<GitBranch size={12} />} onClick={() => openFlow(agent)}>Flow</Button>
                      {SCRAPE_GENERATE_SCRIPT_ENABLED && (
                        <Button size="sm" variant="secondary" icon={<Wand2 size={12} />} onClick={() => openScrapeModal(agent)}>Script</Button>
                      )}
                      <Button size="sm" variant="danger" icon={<Trash2 size={12} />} onClick={() => deleteAgent(agent)} aria-label={`Delete ${agent.name || 'agent'}`} title="Delete agent" />
                    </div>
                  </article>
                </div>
              );
            })}
          </div>
        )}
      </Panel>

      {/* RECENT ACTIVITY */}
      <Panel
        className="mb-4"
        flush
        icon={<BarChart3 size={16} />}
        title="Recent activity"
        subtitle={(
          <>
            Your campaigns, browser test calls and custom setup requests.
            {shouldAutoRefreshCampaigns && <span className="ms-2" style={{ color: 'var(--live-700)', fontWeight: 600 }}>● Auto-refresh on</span>}
            {lastActivityRefresh && <span className="ms-2 cc-faint">Updated {lastActivityRefresh}</span>}
          </>
        )}
        actions={(
          <Button variant="secondary" size="sm" icon={<RefreshCw size={13} />} onClick={() => loadRecentActivity()} loading={activityLoading}>
            {activityLoading ? 'Refreshing' : 'Refresh'}
          </Button>
        )}
      >
        <div className="px-4 py-3" style={{ borderBottom: '1px solid var(--line)' }}>
          <SegmentedControl
            size="sm"
            ariaLabel="Filter activity"
            value={activityFilter}
            onChange={setActivityFilter}
            options={[
              { value: 'all', label: 'All', count: recentActivities.length },
              { value: 'campaign', label: 'Campaigns', count: activityCounts.campaign || 0 },
              { value: 'demo_call', label: 'Test calls', count: activityCounts.demo_call || 0 },
              { value: 'custom_request', label: 'Requests', count: activityCounts.custom_request || 0 },
            ]}
          />
        </div>
        {activityLoading && recentActivities.length === 0 ? (
          <SkeletonRows rows={3} columns={4} />
        ) : visibleActivities.length === 0 ? (
          <EmptyState
            compact
            art="chart"
            title={recentActivities.length === 0 ? 'No activities recorded yet' : 'Nothing in this filter'}
            description={recentActivities.length === 0
              ? 'Your demo calls, campaign launches and custom requests will show up here.'
              : 'Pick another activity type above.'}
          />
        ) : (
          <div className="cc-table-wrap">
            <table className="cc-table">
              <thead>
                <tr>
                  <th>Activity</th>
                  <th>Type</th>
                  <th>Status</th>
                  <th>Details</th>
                  <th className="is-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {visibleActivities.map((activity) => (
                  <tr key={`${activity.type}-${activity.id}`}>
                    <td>
                      <div className="cc-cell-primary">{activity.title}</div>
                      <div className="cc-cell-sub cc-mono" style={{ fontSize: 11 }}>ID: {activity.id}</div>
                    </td>
                    <td>
                      <Badge tone={activity.type === 'campaign' ? 'ink' : activity.type === 'demo_call' ? 'live' : 'paper'}>
                        {activity.type === 'campaign' ? 'Campaign' : activity.type === 'demo_call' ? 'Test call' : 'Custom request'}
                      </Badge>
                    </td>
                    <td><Badge tone={activityStatusTone(activity.status)} dot>{activity.status}</Badge></td>
                    <td className="cc-muted" style={{ fontSize: 13 }}>{activity.detail}</td>
                    <td className="is-right">
                      {activity.type !== 'custom_request' ? (
                        <Link className="cc-btn cc-btn--secondary cc-btn--sm" href={`/results?campaign=${encodeURIComponent(activity.id)}`}>
                          View results <ArrowRight size={12} />
                        </Link>
                      ) : (
                        <span className="cc-faint" style={{ fontSize: 12.5, fontStyle: 'italic' }}>Request filed</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {/* LIVE EVENTS */}
      {clientLiveEventsEnabled && (
        <Panel
          className="mb-4"
          flush
          icon={<Radio size={16} />}
          title="Live activity feed"
          subtitle="Your calls as they happen, with the flow step the agent is on."
          actions={(
            <Badge tone={liveSocketStatus === 'connected' ? 'live' : liveSocketStatus === 'error' ? 'danger' : 'neutral'} dot>
              {liveSocketStatus}
            </Badge>
          )}
        >
          {liveEvents.length === 0 ? (
            <EmptyState compact art="voice" title="Waiting for live events..." description="Call progress streams in here the moment a campaign starts dialing." />
          ) : (
            <div className="cc-table-wrap">
              <table className="cc-table">
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>Event</th>
                    <th>Lead</th>
                    <th>Status</th>
                    <th>Flow step</th>
                    <th>Provider</th>
                  </tr>
                </thead>
                <tbody>
                  <AnimatePresence initial={false}>
                    {liveEvents.map((event) => (
                      <motion.tr key={event.key} initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
                        <td className="cc-muted cc-mono" style={{ fontSize: 12 }}>{event.receivedAt}</td>
                        <td className="cc-cell-primary">{event.label}</td>
                        <td>{event.leadName}</td>
                        <td><Badge tone="neutral">{event.status || event.snippet || 'Update'}</Badge></td>
                        <td>{event.node ? <Badge tone="live" dot>{event.node}</Badge> : <span className="cc-faint">—</span>}</td>
                        <td className="cc-muted" style={{ fontSize: 12.5 }}>{getProviderShortLabel('telephony', event.provider || selectedProvider)}</td>
                      </motion.tr>
                    ))}
                  </AnimatePresence>
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      )}

      {/* LAUNCH OUTBOUND CAMPAIGN MODAL */}
      <Modal
        open={showLaunchModal}
        onClose={() => setShowLaunchModal(false)}
        size="lg"
        icon={<Rocket size={18} />}
        title="Launch outbound campaign"
        subtitle={`${agentName} will call the leads you add below.`}
        dismissible={!loading}
        footerBetween
        footer={(
          <>
            <Badge tone={pendingLeadCount ? 'live' : 'warn'}>{pendingLeadCount} unique lead{pendingLeadCount === 1 ? '' : 's'} ready</Badge>
            <div className="d-flex gap-2">
              <Button variant="secondary" onClick={() => setShowLaunchModal(false)} disabled={loading}>Cancel</Button>
              <Button type="submit" form="launch-campaign-form" loading={loading} icon={<Rocket size={14} />}>
                {loading ? 'Launching' : 'Start calling'}
              </Button>
            </div>
          </>
        )}
      >
        <form id="launch-campaign-form" onSubmit={launchCampaign} className="d-flex flex-column gap-4">
          {notice?.type === 'danger' && <Callout tone="danger">{notice.text}</Callout>}

          <Field label="Campaign name" htmlFor="launch-name" required>
            <input
              id="launch-name"
              type="text"
              className="cc-input"
              value={form.campaignName}
              onChange={(e) => setForm((current) => ({ ...current, campaignName: e.target.value }))}
              placeholder="May site visit follow-up"
              required
            />
          </Field>

          {availableAgents.length > 1 && (
            <Field label="Agent" htmlFor="launch-agent">
              <select id="launch-agent" className="cc-select" value={agentId} onChange={(e) => setSelectedAgentId(e.target.value)}>
                {availableAgents.map((agent) => <option key={agent.id} value={agent.id}>{agent.name}</option>)}
              </select>
            </Field>
          )}

          <Field label="Calling mode">
            <OptionGroup label="Calling mode" columns={2}>
              {providerOptions.map((provider) => (
                <OptionCard
                  key={provider}
                  compact
                  selected={selectedProvider === provider}
                  onSelect={() => setForm((current) => ({ ...current, telephonyProvider: provider }))}
                  icon={provider === 'demo' ? <Globe size={15} /> : <Phone size={15} />}
                  title={provider === 'demo' ? 'Demo calling' : getProviderLabel('telephony', provider)}
                  description={provider === 'demo' ? 'Simulated in the browser — no real calls placed.' : 'Real phone calls through your assigned provider.'}
                />
              ))}
            </OptionGroup>
          </Field>

          <div>
            <div className="d-flex align-items-center justify-content-between gap-2 mb-2">
              <span className="cc-field__label">Lead details</span>
              <Button variant="ghost" size="sm" icon={<Plus size={13} />} onClick={addLeadRow}>Add lead</Button>
            </div>

            <label className="cc-dropzone mb-3">
              <input type="file" accept=".csv,text/csv" className="visually-hidden" onChange={handleCsvUpload} />
              <span className="cc-dropzone__icon"><Upload size={18} /></span>
              <span>
                <span className="d-block fw-semibold" style={{ fontSize: 14 }}>Upload CSV</span>
                <span className="cc-muted" style={{ fontSize: 12.5 }}>Columns: name, phone — a header row is optional. Duplicates are skipped.</span>
              </span>
            </label>

            {csvError && <Callout tone="danger" className="mb-3">{csvError}</Callout>}

            <AnimatePresence>
              {csvLeads.length > 0 && (
                <motion.div
                  className="cc-tile mb-3"
                  style={{ background: 'var(--live-50)', borderColor: 'var(--live-100)' }}
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                >
                  <div className="d-flex justify-content-between align-items-center gap-2 mb-2">
                    <div>
                      <div className="fw-semibold" style={{ color: 'var(--live-800)', fontSize: 13.5 }}>{csvLeads.length} CSV leads loaded</div>
                      <div className="cc-muted" style={{ fontSize: 12 }}>{csvFileName}</div>
                    </div>
                    <Button variant="secondary" size="sm" icon={<X size={12} />} onClick={clearCsv}>Clear CSV</Button>
                  </div>
                  <div className="d-flex flex-column gap-1" style={{ fontSize: 12.5 }}>
                    {csvLeads.slice(0, 5).map((lead, index) => (
                      <div key={`${lead.phone}-${index}`} className="d-flex justify-content-between gap-3 cc-muted">
                        <span>{lead.name}</span><span className="cc-mono">{lead.phone}</span>
                      </div>
                    ))}
                    {csvLeads.length > 5 && <div className="cc-faint">+ {csvLeads.length - 5} more</div>}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            <div className="d-flex flex-column gap-2">
              <AnimatePresence initial={false}>
                {leadRows.map((lead, index) => (
                  <motion.div
                    // rows are positional; index keys keep inputs stable while typing
                    key={index}
                    className="row g-2 align-items-center"
                    initial={{ opacity: 0, y: -6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, height: 0 }}
                    transition={{ duration: 0.25, ease: EASE_OUT }}
                  >
                    <div className="col-5">
                      <input
                        type="text"
                        className="cc-input"
                        value={lead.name}
                        onChange={(e) => updateLead(index, 'name', e.target.value)}
                        placeholder="Lead name"
                        aria-label={`Lead ${index + 1} name`}
                      />
                    </div>
                    <div className="col-5">
                      <input
                        type="tel"
                        className="cc-input cc-input--mono"
                        value={lead.phone}
                        onChange={(e) => updateLead(index, 'phone', e.target.value)}
                        placeholder="+91XXXXXXXXXX"
                        aria-label={`Lead ${index + 1} phone`}
                      />
                    </div>
                    <div className="col-2 text-end">
                      <IconButton label={`Remove lead ${index + 1}`} onClick={() => removeLeadRow(index)} disabled={leadRows.length <= 1}>
                        <Trash2 size={15} />
                      </IconButton>
                    </div>
                  </motion.div>
                ))}
              </AnimatePresence>
            </div>
          </div>
        </form>
      </Modal>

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

      <AgentFormModal
        open={Boolean(agentForm)}
        agent={agentForm?.agent || null}
        onClose={() => setAgentForm(null)}
        onSaved={() => refreshClientAssignment?.()}
        lockedEmail={user?.email || ''}
        headers={tenantHeaders}
      />

      {testCallAgent && (
        <TestCallModal
          agent={testCallAgent}
          clientId={clientId}
          leadName={user?.name || 'Guest'}
          headers={tenantHeaders}
          onClose={() => { setTestCallAgent(null); loadRecentActivity({ silent: true }); }}
        />
      )}

      {flowAgent && (
        <FlowPreviewModal
          agent={flowAgent}
          preview={flowPreview}
          loading={flowLoading}
          error={flowError}
          onClose={() => { setFlowAgent(null); setFlowPreview(null); setFlowError(''); setFlowReadOnly(false); }}
          onSave={flowReadOnly ? null : saveFlow}
        />
      )}

      {/* REQUEST CUSTOM AGENT MODAL */}
      <RequestAgentModal
        key={user?.email || 'anonymous'}
        open={showRequestModal}
        onClose={() => setShowRequestModal(false)}
        defaults={{ name: user?.name, email: user?.email }}
        onSubmitted={() => loadRecentActivity({ silent: true })}
      />
    </DashboardLayout>
  );
}