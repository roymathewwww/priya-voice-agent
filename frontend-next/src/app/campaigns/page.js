'use client';
import { useState, useEffect, useMemo } from 'react';
import Link from 'next/link';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Archive, BarChart3, Bot, ClipboardCheck, Globe, Phone, Plus, RotateCcw, Rocket, Search, Trash2,
} from 'lucide-react';
import DashboardLayout from '@/components/DashboardLayout';
import { useAuth } from '@/context/AuthContext';
import { getProviderLabel, getProviderShortLabel } from '@/lib/providerDisplay';
import {
  Badge, Button, Callout, EmptyState, Field, Listbox, Modal, OptionCard, OptionGroup, PageHeader, Panel,
  ReadinessPanel, SegmentedControl, SkeletonRows, Switch, useConfirm, useToast, EASE_OUT,
} from '@/components/ui';

const CAMPAIGN_LIFECYCLE_ENABLED = process.env.NEXT_PUBLIC_CAMPAIGN_LIFECYCLE_ENABLED === 'true';
const CAMPAIGN_E2E_QA_READINESS_ENABLED = process.env.NEXT_PUBLIC_CAMPAIGN_E2E_QA_READINESS_ENABLED === 'true';

function parseLeads(csv) {
  return csv.split('\n').map(line => {
    const [name, phone] = line.split(',');
    if (name && phone) return { name: name.trim(), phone: phone.trim() };
    return null;
  }).filter(Boolean);
}

function statusTone(status) {
  const value = String(status || '').toLowerCase();
  if (value === 'active') return 'live';
  if (['pending', 'queued', 'processing'].includes(value)) return 'warn';
  if (['failed', 'error'].includes(value)) return 'danger';
  return 'neutral';
}

export default function CampaignsPage() {
  const { user, activeClient } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const [campaigns, setCampaigns] = useState([]);
  const [agents, setAgents] = useState([]);
  const [showModal, setShowModal] = useState(false);
  const [loading, setLoading] = useState(true);
  const [includeArchived, setIncludeArchived] = useState(false);
  const [includeDeleted, setIncludeDeleted] = useState(false);
  const [campaignQa, setCampaignQa] = useState(null);
  const [campaignQaLoading, setCampaignQaLoading] = useState(false);
  const [statusFilter, setStatusFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [launching, setLaunching] = useState(false);
  const [formError, setFormError] = useState('');

  const [formData, setFormData] = useState({
    campaignId: '',
    agentId: '',
    telephonyProvider: 'demo',
    leadsCsv: 'John Doe,+1234567890\nJane Smith,+0987654321'
  });

  const API = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';

  const fetchData = async () => {
    setLoading(true);
    try {
      const campaignParams = CAMPAIGN_LIFECYCLE_ENABLED
        ? `?includeArchived=${includeArchived}&includeDeleted=${includeDeleted}`
        : '';
      const [cRes, aRes] = await Promise.all([
        fetch(`${API}/api/campaigns${campaignParams}`),
        fetch(`${API}/api/agents`)
      ]);
      if (cRes.ok) {
        const cData = await cRes.json();
        setCampaigns(Array.isArray(cData) ? cData : []);
      }
      if (aRes.ok) {
        const aData = await aRes.json();
        setAgents(Array.isArray(aData) ? aData : []);
      }
    } catch (err) {
      console.error('Failed to fetch data', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    fetchData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [includeArchived, includeDeleted]);

  const parsedLeads = useMemo(() => parseLeads(formData.leadsCsv), [formData.leadsCsv]);

  const openModal = () => {
    setFormError('');
    setShowModal(true);
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    if (!formData.campaignId || !formData.agentId) {
      setFormError('Campaign ID and Agent required');
      return;
    }

    // Parse leads
    const leads = parseLeads(formData.leadsCsv);

    setLaunching(true);
    setFormError('');
    try {
      // 1. Upload Leads
      await fetch(`${API}/api/leads/upload`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          campaignId: formData.campaignId,
          campaignName: formData.campaignId,
          agentId: formData.agentId,
          telephonyProvider: formData.telephonyProvider,
          clientId: activeClient,
          leads
        })
      });

      // 2. Start Campaign
      const res = await fetch(`${API}/api/campaigns/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          campaignId: formData.campaignId,
          agentId: formData.agentId,
          telephonyProvider: formData.telephonyProvider,
          clientId: activeClient
        })
      });

      if (res.ok) {
        toast.success('Campaign launched', `${formData.campaignId} is dialing ${leads.length} lead${leads.length === 1 ? '' : 's'}.`);
        setShowModal(false);
        setFormData({ ...formData, campaignId: '' });
        fetchData();
      } else {
        setFormError('Failed to start campaign');
      }
    } catch (err) {
      console.error(err);
      setFormError('Error starting campaign');
    } finally {
      setLaunching(false);
    }
  };

  const handleCampaignQa = async () => {
    if (!CAMPAIGN_E2E_QA_READINESS_ENABLED || user?.role !== 'admin') return;
    setCampaignQaLoading(true);
    try {
      const params = new URLSearchParams();
      if (activeClient) params.set('clientId', activeClient);
      const query = params.toString() ? `?${params.toString()}` : '';
      const res = await fetch(`${API}/api/campaigns/e2e-qa/readiness${query}`);
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setCampaignQa({
          status: 'disabled',
          blockers: [json.detail || `HTTP ${res.status}`],
          criteria: [],
          summary: {},
        });
        return;
      }
      setCampaignQa(json);
    } catch (err) {
      console.error('Campaign QA readiness failed', err);
      setCampaignQa({
        status: 'unavailable',
        blockers: ['request_failed'],
        criteria: [],
        summary: {},
      });
    } finally {
      setCampaignQaLoading(false);
    }
  };

  const handleLifecycleAction = async (campaign, action) => {
    const labels = {
      archive: 'archive',
      restore: 'restore',
      delete: 'soft delete'
    };
    const ok = await confirm({
      title: `${labels[action].replace(/^\w/, (c) => c.toUpperCase())} this campaign?`,
      message: action === 'delete'
        ? `“${campaign.name || campaign.id}” will be hidden from the dashboard. You can restore it later from “Show deleted”.`
        : `Are you sure you want to ${labels[action]} “${campaign.name || campaign.id}”?`,
      confirmLabel: labels[action].replace(/^\w/, (c) => c.toUpperCase()),
      tone: action === 'delete' ? 'danger' : 'default',
    });
    if (!ok) return;
    try {
      const method = action === 'delete' ? 'DELETE' : 'POST';
      const suffix = action === 'delete' ? '' : `/${action}`;
      const res = await fetch(`${API}/api/campaigns/${campaign.id}${suffix}`, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reason: action === 'delete' ? 'Archived from campaign dashboard' : undefined,
          actorEmail: user?.email || undefined
        })
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.detail || 'Campaign update failed');
      }
      toast.success('Campaign updated', `“${campaign.name || campaign.id}” was ${action === 'delete' ? 'deleted' : `${action}d`}.`);
      await fetchData();
    } catch (err) {
      toast.error('Campaign update failed', err.message || 'Campaign update failed');
    }
  };

  const counts = useMemo(() => campaigns.reduce((acc, campaign) => {
    const key = String(campaign.status || 'Pending').toLowerCase();
    acc[key] = (acc[key] || 0) + 1;
    return acc;
  }, {}), [campaigns]);

  const visibleCampaigns = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return campaigns.filter((campaign) => {
      const status = String(campaign.status || 'Pending').toLowerCase();
      const matchesStatus = statusFilter === 'all'
        || (statusFilter === 'other' ? !['active', 'completed'].includes(status) : status === statusFilter);
      const matchesSearch = !needle
        || String(campaign.name || '').toLowerCase().includes(needle)
        || String(campaign.id || '').toLowerCase().includes(needle)
        || String(campaign.agent_id || '').toLowerCase().includes(needle);
      return matchesStatus && matchesSearch;
    });
  }, [campaigns, statusFilter, search]);

  const agentOptions = [
    ...agents.map((agent) => ({ value: agent.id, label: agent.name || agent.id, description: agent.agent_type ? String(agent.agent_type).replace(/_/g, ' ') : agent.id, icon: <Bot size={15} /> })),
    { value: 'default', label: 'Default Agent', description: 'Platform default persona', icon: <Bot size={15} /> },
  ];

  return (
    <DashboardLayout>
      <PageHeader
        eyebrow="Operate"
        title="Campaigns"
        description="Manage outbound voice campaigns — upload leads, pick an agent and calling mode, then follow every dial through to results."
        actions={user?.role === 'admin' && (
          <Button icon={<Plus size={15} />} onClick={openModal}>New campaign</Button>
        )}
      />

      {CAMPAIGN_E2E_QA_READINESS_ENABLED && user?.role === 'admin' && (
        <ReadinessPanel
          icon={<ClipboardCheck size={16} />}
          title="Campaign E2E QA"
          subtitle="Launch, live updates, results, transcripts, and recordings readiness"
          data={campaignQa}
          loading={campaignQaLoading}
          onCheck={handleCampaignQa}
          checkLabel="Check readiness"
          emptyText="No campaign QA snapshot loaded yet."
          failLabel={() => 'Blocker'}
          flags={[
            { show: campaignQa?.campaigns_started === false, label: 'No campaigns started' },
            { show: campaignQa?.outbound_calls_started === false, label: 'No calls started' },
            { show: campaignQa?.results_written === false, label: 'No results written' },
            { show: campaignQa?.queue_dispatch_started === false, label: 'Queue unchanged' },
          ]}
        />
      )}

      <Panel
        flush
        icon={<Rocket size={16} />}
        title="All campaigns"
        subtitle={loading ? 'Loading campaigns…' : `${campaigns.length} campaign${campaigns.length === 1 ? '' : 's'} in view`}
        actions={(
          <div className="cc-input-group" style={{ width: 230 }}>
            <span className="cc-input-group__icon"><Search size={15} /></span>
            <input className="cc-input cc-input--sm" placeholder="Search name, ID or agent" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search campaigns" />
          </div>
        )}
      >
        <div className="d-flex flex-wrap align-items-center justify-content-between gap-3 px-4 py-3" style={{ borderBottom: '1px solid var(--line)' }}>
          <SegmentedControl
            size="sm"
            ariaLabel="Filter by status"
            value={statusFilter}
            onChange={setStatusFilter}
            options={[
              { value: 'all', label: 'All', count: campaigns.length },
              { value: 'active', label: 'Active', count: counts.active || 0 },
              { value: 'completed', label: 'Completed', count: counts.completed || 0 },
              { value: 'other', label: 'Other', count: campaigns.length - (counts.active || 0) - (counts.completed || 0) },
            ]}
          />
          {CAMPAIGN_LIFECYCLE_ENABLED && (
            <div className="d-flex flex-wrap gap-4">
              <Switch checked={includeArchived} onChange={setIncludeArchived} label="Show archived" />
              <Switch checked={includeDeleted} onChange={setIncludeDeleted} label="Show deleted" />
            </div>
          )}
        </div>

        {loading ? (
          <SkeletonRows rows={4} columns={5} />
        ) : campaigns.length === 0 ? (
          <EmptyState
            art="phone"
            title="No active campaigns"
            description="Click ‘New campaign’ to start dialing. Paste a few leads, choose an agent and the dialer takes it from there."
            actions={user?.role === 'admin' && <Button icon={<Plus size={15} />} onClick={openModal}>New campaign</Button>}
          />
        ) : visibleCampaigns.length === 0 ? (
          <EmptyState compact art="search" title="Nothing matches" description="Try another status filter or clear the search box." />
        ) : (
          <div className="cc-table-wrap">
            <table className="cc-table">
              <thead>
                <tr>
                  <th>Campaign</th>
                  <th>Status</th>
                  <th>Provider</th>
                  <th>Agent</th>
                  <th className="is-right">Leads</th>
                  <th className="is-right">Created</th>
                  <th className="is-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                <AnimatePresence initial={false}>
                  {visibleCampaigns.map((c, index) => (
                    <motion.tr
                      key={c.id}
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0, transition: { duration: 0.35, delay: Math.min(index, 10) * 0.03, ease: EASE_OUT } }}
                      exit={{ opacity: 0 }}
                    >
                      <td>
                        <div className="cc-cell-primary">{c.name || c.id}</div>
                        {c.name && <div className="cc-cell-sub cc-mono">{c.id}</div>}
                      </td>
                      <td>
                        <div className="d-flex flex-wrap gap-1">
                          <Badge tone={statusTone(c.status)} dot>{c.status || 'Pending'}</Badge>
                          {c.archived_at && <Badge tone="warn">Archived</Badge>}
                          {c.deleted_at && <Badge tone="danger">Deleted</Badge>}
                        </div>
                      </td>
                      <td>
                        <span className="d-inline-flex align-items-center gap-2 cc-muted is-nowrap" style={{ fontSize: 13 }} title={getProviderLabel('telephony', c.telephony_provider || 'demo')}>
                          {(c.telephony_provider || 'demo') === 'demo' ? <Globe size={14} /> : <Phone size={14} />}
                          {getProviderShortLabel('telephony', c.telephony_provider || 'demo')}
                        </span>
                      </td>
                      <td className="cc-muted cc-mono is-nowrap" style={{ fontSize: 12 }}>{c.agent_id}</td>
                      <td className="is-right cc-strong cc-num">{c.lead_count ?? 0}</td>
                      <td className="is-right cc-muted is-nowrap" style={{ fontSize: 12.5 }} title={new Date(c.created_at).toLocaleString()}>
                        {new Date(c.created_at).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                      </td>
                      <td className="is-right">
                        <div className="cc-table-actions flex-nowrap">
                          <Link href={`/results?campaign=${encodeURIComponent(c.id)}`} className="cc-btn cc-btn--ghost cc-btn--sm" title="View results">
                            <BarChart3 size={13} /> Results
                          </Link>
                          {CAMPAIGN_LIFECYCLE_ENABLED && (
                            c.archived_at || c.deleted_at ? (
                              <Button variant="secondary" size="sm" icon={<RotateCcw size={13} />} onClick={() => handleLifecycleAction(c, 'restore')}>
                                Restore
                              </Button>
                            ) : (
                              <>
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  icon={<Archive size={13} />}
                                  disabled={c.status === 'Active'}
                                  title={c.status === 'Active' ? 'Active campaigns cannot be archived' : 'Archive'}
                                  onClick={() => handleLifecycleAction(c, 'archive')}
                                >
                                  Archive
                                </Button>
                                <Button
                                  variant="danger"
                                  size="sm"
                                  icon={<Trash2 size={13} />}
                                  disabled={c.status === 'Active'}
                                  title={c.status === 'Active' ? 'Active campaigns cannot be deleted' : 'Delete'}
                                  aria-label={`Delete ${c.name || c.id}`}
                                  onClick={() => handleLifecycleAction(c, 'delete')}
                                />
                              </>
                            )
                          )}
                        </div>
                      </td>
                    </motion.tr>
                  ))}
                </AnimatePresence>
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {/* Launch modal */}
      <Modal
        open={showModal}
        onClose={() => setShowModal(false)}
        size="lg"
        icon={<Rocket size={18} />}
        title="Start new campaign"
        subtitle="Leads are uploaded first, then the dialer starts immediately."
        dismissible={!launching}
        footer={(
          <>
            <Button variant="secondary" onClick={() => setShowModal(false)} disabled={launching}>Cancel</Button>
            <Button type="submit" form="new-campaign-form" loading={launching} icon={<Rocket size={14} />}>
              {launching ? 'Launching' : 'Launch campaign'}
            </Button>
          </>
        )}
      >
        <form id="new-campaign-form" onSubmit={handleCreate} className="d-flex flex-column gap-4">
          {formError && <Callout tone="danger">{formError}</Callout>}

          <div className="row g-3">
            <div className="col-md-6">
              <Field label="Campaign ID" htmlFor="campaign-id" required hint="No spaces — they become dashes automatically.">
                <input
                  id="campaign-id"
                  type="text"
                  className="cc-input cc-input--mono"
                  required
                  value={formData.campaignId}
                  onChange={e => setFormData({...formData, campaignId: e.target.value.replace(/\s+/g, '-')})}
                  placeholder="e.g. spring-sale-2024"
                />
              </Field>
            </div>
            <div className="col-md-6">
              <Field label="Agent" required>
                <Listbox
                  ariaLabel="Select agent"
                  placeholder="-- Select Agent --"
                  value={formData.agentId}
                  onChange={(agentId) => setFormData({ ...formData, agentId })}
                  options={agentOptions}
                />
              </Field>
            </div>
          </div>

          <Field label="Calling mode">
            <OptionGroup label="Telephony provider" columns={2}>
              <OptionCard
                selected={formData.telephonyProvider === 'twilio'}
                onSelect={() => setFormData({ ...formData, telephonyProvider: 'twilio' })}
                icon={<Phone size={17} />}
                title={getProviderLabel('telephony', 'twilio')}
                description="Dials real phone numbers through your connected Twilio account."
                meta="Live calls"
              />
              <OptionCard
                selected={formData.telephonyProvider === 'demo'}
                onSelect={() => setFormData({ ...formData, telephonyProvider: 'demo' })}
                icon={<Globe size={17} />}
                title={getProviderLabel('telephony', 'demo')}
                description="Simulates the campaign in the browser — safe for testing scripts."
                meta="No charges"
              />
            </OptionGroup>
          </Field>

          <Field
            label="Leads (Name, Phone Number) — 1 per line"
            htmlFor="campaign-leads"
            hint="Ensure phone numbers include country code."
            aside={(
              <Badge tone={parsedLeads.length ? 'live' : 'warn'}>
                {parsedLeads.length} lead{parsedLeads.length === 1 ? '' : 's'} detected
              </Badge>
            )}
          >
            <textarea
              id="campaign-leads"
              className="cc-textarea cc-textarea--mono"
              rows="5"
              required
              value={formData.leadsCsv}
              onChange={e => setFormData({...formData, leadsCsv: e.target.value})}
              placeholder="John Doe,+1234567890"
            />
          </Field>
        </form>
      </Modal>
    </DashboardLayout>
  );
}
