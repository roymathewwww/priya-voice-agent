'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowRight, BarChart3, Bot, ChevronLeft, ChevronRight, GitBranch, Globe, LayoutGrid, Pencil, Phone, PhoneCall, Play, Plus,
  Radio, RefreshCw, Rocket, Sparkles, Trash2, Upload, X,
} from 'lucide-react';
import DashboardLayout from '@/components/DashboardLayout';
import AgentFormModal from '@/components/AgentFormModal';
import FlowPreviewModal from '@/components/FlowPreviewModal';
import RequestAgentModal from '@/components/RequestAgentModal';
import TestCallModal from '@/components/TestCallModal';
import { useAuth, clientProfile } from '@/context/AuthContext';
import { getProviderLabel, getProviderShortLabel } from '@/lib/providerDisplay';
import { domainIcon } from '@/lib/domains';
import { AGENT_TYPE_ICONS, AGENT_TYPE_TEMPLATES } from '@/lib/agentTemplates';
import {
  Badge, Button, ButtonLink, Callout, CountUp, EmptyState, Field, IconButton, Modal, OptionCard, OptionGroup,
  PageHeader, Panel, SegmentedControl, Skeleton, SkeletonRows, EASE_OUT, useConfirm, useToast,
} from '@/components/ui';

const API = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';
const CLIENT_WS_SCOPED_EVENTS_ENABLED = process.env.NEXT_PUBLIC_WS_SCOPED_EVENTS_ENABLED === 'true';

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

  const openFlow = async (agent) => {
    setFlowAgent(agent);
    setFlowPreview(null);
    setFlowError('');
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
          onClose={() => { setFlowAgent(null); setFlowPreview(null); setFlowError(''); }}
          onSave={saveFlow}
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
