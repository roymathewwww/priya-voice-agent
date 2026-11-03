'use client';
import { Fragment, Suspense, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { motion } from 'framer-motion';
import { BarChart3, Download, FileText, Flame, Headphones, PhoneCall, PhoneOutgoing, Users, X } from 'lucide-react';
import DashboardLayout from '@/components/DashboardLayout';
import { useAuth } from '@/context/AuthContext';
import { downloadCsv, slugForFile } from '@/lib/csv';
import {
  Avatar, Badge, Button, EmptyState, Field, Listbox, PageHeader, Panel, Progress, SegmentedControl, SkeletonRows,
  StatCard, Stagger, StaggerItem, TranscriptFeed, useToast, EASE_OUT,
} from '@/components/ui';

export default function CallResultsPage() {
  return (
    <Suspense fallback={(
      <DashboardLayout>
        <div className="d-flex align-items-center justify-content-center" style={{ height: '50vh' }}>
          <div style={{ width: 180 }}><Progress indeterminate label="Loading results" /></div>
        </div>
      </DashboardLayout>
    )}>
      <CallResults />
    </Suspense>
  );
}

const isAgentLine = (msg) => !(msg.speaker === 'user' || msg.role === 'user');

function CallResults() {
  const { activeClient, currentRole, user } = useAuth();
  const toast = useToast();
  const searchParams = useSearchParams();
  const requestedCampaign = searchParams.get('campaign') || '';
  const [campaigns, setCampaigns] = useState([]);
  const [selectedCampaign, setSelectedCampaign] = useState('');
  const [leads, setLeads] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('all');

  // Transcripts lazy loading state
  const [expandedRow, setExpandedRow] = useState(null);
  const [transcriptsCache, setTranscriptsCache] = useState({});
  const [loadingTranscript, setLoadingTranscript] = useState(false);

  const isFinserv = activeClient === 'finserv';
  const API = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';
  const resultClientId = currentRole === 'client' ? (user?.clientId || activeClient) : '';
  const resultScopeQuery = resultClientId ? `?clientId=${encodeURIComponent(resultClientId)}` : '';

  const recordingPlaybackUrl = (recordingUrl) => {
    const params = new URLSearchParams();
    params.set('recordingUrl', recordingUrl);
    if (resultClientId) params.set('clientId', resultClientId);
    return `${API}/api/recordings/protected?${params.toString()}`;
  };

  // Step 1: Fetch all campaigns so user can pick one
  useEffect(() => {
    const campaignParams = resultClientId ? `?clientId=${encodeURIComponent(resultClientId)}` : '';
    fetch(`${API}/api/campaigns${campaignParams}`)
      .then(r => r.ok ? r.json() : [])
      .then(data => {
        const arr = Array.isArray(data) ? data : [];
        setCampaigns(arr);
        if (arr.length > 0) {
          const requested = requestedCampaign && arr.find(c => c.id === requestedCampaign);
          setSelectedCampaign(prev => {
            if (requested) return requested.id;
            return prev && arr.some(c => c.id === prev) ? prev : arr[0].id;
          });
        } else {
          setSelectedCampaign('');
          setLeads([]);
          setLoading(false);
        }
      })
      .catch((error) => {
        console.error(error);
        setLoading(false);
      });
  }, [API, resultClientId, requestedCampaign]);

  // Step 2: Poll results for the selected campaign every 5s
  useEffect(() => {
    if (!selectedCampaign) return;
    let active = true;

    const fetchResults = async () => {
      try {
        const campaignId = encodeURIComponent(selectedCampaign);
        const res = await fetch(`${API}/api/campaigns/${campaignId}/results${resultScopeQuery}`);
        const json = await res.json();
        if (active) {
          setLeads(Array.isArray(json) ? json : []);
          setLoading(false);
        }
      } catch (e) {
        console.error('Failed to load results', e);
        if (active) setLoading(false);
      }
    };

    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true);
    fetchResults();
    const int = setInterval(fetchResults, 5000);
    return () => { active = false; clearInterval(int); };
  }, [selectedCampaign, API, resultScopeQuery]);

  const toggleTranscript = async (leadId, shouldFetch = true) => {
    if (expandedRow === leadId) { setExpandedRow(null); return; }
    setExpandedRow(leadId);
    if (shouldFetch && !transcriptsCache[leadId]) {
      setLoadingTranscript(true);
      try {
        const transcriptId = encodeURIComponent(leadId);
        const res = await fetch(`${API}/api/results/${transcriptId}/transcript${resultScopeQuery}`);
        const data = await res.json();
        setTranscriptsCache(prev => ({ ...prev, [leadId]: data }));
      } catch (e) {
        console.error('Failed to load transcript', e);
      } finally {
        setLoadingTranscript(false);
      }
    }
  };

  // Hot lead: interested=Yes AND has a scheduled callback/visit
  const isHotLead = (l) => {
    const interested = l.interested === 'Yes';
    const cb = (l.callback || '').toLowerCase();
    const hasCallback = cb && cb !== '—' && cb !== '';
    const ld = l.lead_data || {};
    const visitAgreed = ld.site_visit_agreed || ld.visit_confirmed ||
      cb.includes('sunday') || cb.includes('saturday') ||
      cb.includes('monday') || cb.includes('friday');
    return interested && (hasCallback || visitAgreed);
  };

  const processed = leads.filter(l => l.processed);
  const connected = processed.filter(l => l.status === 'Connected');
  const hotLeads = leads.filter(isHotLead);

  const visibleLeads = useMemo(() => leads.filter((lead) => {
    if (filter === 'connected') return lead.status === 'Connected';
    if (filter === 'hot') return isHotLead(lead);
    if (filter === 'pending') return !lead.processed;
    return true;
  }), [leads, filter]);

  const interestedLabel = isFinserv ? 'Renewal Confirmed' : 'Interested';
  const currentCampaign = campaigns.find((c) => c.id === selectedCampaign);

  const exportCsv = () => {
    downloadCsv(
      `call-results-${slugForFile(currentCampaign?.name || selectedCampaign)}.csv`,
      [
        { key: 'name', label: 'Name' },
        { key: 'phone', label: 'Phone' },
        { key: 'calledAt', label: 'Called At' },
        { key: 'duration', label: 'Duration' },
        { key: 'status', label: 'Status' },
        { key: 'interested', label: interestedLabel },
        { label: 'Callback / Visit', value: (l) => (l.callback && l.callback !== '—' ? l.callback : '') },
        { label: 'Hot Lead', value: (l) => (isHotLead(l) ? 'Yes' : 'No') },
        { label: 'Has Recording', value: (l) => (l.has_recording ? 'Yes' : 'No') },
      ],
      visibleLeads,
    );
    toast.success('Export ready', `${visibleLeads.length} result${visibleLeads.length === 1 ? '' : 's'} downloaded as CSV.`);
  };

  return (
    <DashboardLayout>
      <PageHeader
        eyebrow="Results"
        title="Call results"
        accent={isFinserv ? '— renewal drive' : '— live campaign'}
        description="Live conversational data securely written to your structured storage. Refreshes every 5 seconds while you watch."
        actions={(
          <Button variant="secondary" icon={<Download size={14} />} onClick={exportCsv} disabled={visibleLeads.length === 0}>
            Export CSV
          </Button>
        )}
      />

      {/* Campaign Selector */}
      <div className="cc-panel p-3 mb-4 d-flex flex-wrap align-items-end gap-3">
        <Field label="Campaign" className="flex-grow-1">
          <Listbox
            ariaLabel="Select campaign"
            value={selectedCampaign}
            onChange={(value) => { setSelectedCampaign(value); setLeads([]); setExpandedRow(null); }}
            placeholder="No campaigns available"
            disabled={campaigns.length === 0}
            options={campaigns.map((c) => ({ value: c.id, label: `${c.name || c.id}`, description: `Status: ${c.status || 'Pending'}` }))}
          />
        </Field>
        {hotLeads.length > 0 && (
          <motion.span initial={{ scale: 0.8, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}>
            <Badge tone="live" size="lg"><Flame size={12} /> {hotLeads.length} hot lead{hotLeads.length > 1 ? 's' : ''}</Badge>
          </motion.span>
        )}
      </div>

      {/* Stats */}
      <Stagger className="row g-3 mb-4">
        <StaggerItem className="col-6 col-xl-3">
          <StatCard label="Total contacts" value={leads.length} icon={<Users size={17} />} loading={loading && !leads.length} />
        </StaggerItem>
        <StaggerItem className="col-6 col-xl-3">
          <StatCard
            label="Called"
            value={processed.length}
            icon={<PhoneOutgoing size={17} />}
            sub={`${leads.length > 0 ? Math.round((processed.length / leads.length) * 100) : 0}% done`}
            loading={loading && !leads.length}
          />
        </StaggerItem>
        <StaggerItem className="col-6 col-xl-3">
          <StatCard
            label="Connected"
            value={connected.length}
            icon={<PhoneCall size={17} />}
            sub={`${processed.length > 0 ? Math.round((connected.length / processed.length) * 100) : 0}% connect rate`}
            loading={loading && !leads.length}
          />
        </StaggerItem>
        <StaggerItem className="col-6 col-xl-3">
          <StatCard
            label="Hot leads"
            value={hotLeads.length}
            icon={<Flame size={17} />}
            tone={hotLeads.length > 0 ? 'live' : undefined}
            sub={hotLeads.length > 0 ? 'Agreed to visit / buy' : 'None yet'}
            loading={loading && !leads.length}
          />
        </StaggerItem>
      </Stagger>

      {/* Table */}
      <Panel
        flush
        icon={<BarChart3 size={16} />}
        title={currentCampaign?.name || currentCampaign?.id || 'Results'}
        subtitle={`${visibleLeads.length} of ${leads.length} contacts`}
      >
        <div className="px-4 py-3" style={{ borderBottom: '1px solid var(--line)' }}>
          <SegmentedControl
            size="sm"
            ariaLabel="Filter results"
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'all', label: 'All', count: leads.length },
              { value: 'connected', label: 'Connected', count: leads.filter((l) => l.status === 'Connected').length },
              { value: 'hot', label: 'Hot leads', count: hotLeads.length },
              { value: 'pending', label: 'Not called yet', count: leads.length - processed.length },
            ]}
          />
        </div>

        {loading && leads.length === 0 ? (
          <SkeletonRows rows={5} columns={6} />
        ) : leads.length === 0 ? (
          <EmptyState art="chart" title="No results yet" description="No results found for this campaign. Start the campaign first." />
        ) : visibleLeads.length === 0 ? (
          <EmptyState compact art="search" title="Nothing in this filter" description="Pick another filter to see more contacts." />
        ) : (
          <div className="cc-table-wrap">
            <table className="cc-table" style={{ whiteSpace: 'nowrap' }}>
              <thead>
                <tr>
                  {['Name', 'Phone', 'Called At', 'Duration', 'Status', interestedLabel, 'Callback / Visit', 'Recording & QA'].map(h => (
                    <th key={h} className={h === 'Recording & QA' ? 'is-right' : undefined}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visibleLeads.map((l, i) => {
                  const leadId = l.lead_id || l.id;
                  const hot = isHotLead(l);
                  const expanded = expandedRow === leadId;
                  const transcript = Array.isArray(transcriptsCache[leadId]) ? transcriptsCache[leadId] : [];
                  return (
                    <Fragment key={leadId || i}>
                      <tr className={hot ? 'is-highlight' : expanded ? 'is-expanded' : undefined}>
                        <td>
                          <div className="d-flex align-items-center gap-2">
                            <Avatar name={l.name} size="sm" />
                            <span className="cc-cell-primary">{l.name}</span>
                            {hot && <Flame size={14} style={{ color: 'var(--warn-600)' }} aria-label="Hot lead" />}
                          </div>
                        </td>
                        <td className="cc-mono" style={{ fontSize: 12.5 }}>{l.phone}</td>
                        <td className="cc-muted" style={{ fontSize: 12.5 }}>{l.calledAt || '—'}</td>
                        <td className="cc-muted cc-num">{l.duration || '—'}</td>
                        <td>
                          <Badge tone={l.status === 'Connected' ? 'live' : l.status === 'No Answer' ? 'outline' : 'neutral'} dot={l.status === 'Connected'}>
                            {l.status}
                          </Badge>
                        </td>
                        <td>
                          {l.interested === 'Yes' ? (
                            <span style={{ color: 'var(--live-700)', fontWeight: 600 }}>✓ Yes</span>
                          ) : l.interested === 'No' ? (
                            <span style={{ color: 'var(--error-600)' }}>✗ No</span>
                          ) : (
                            <span className="cc-faint">—</span>
                          )}
                        </td>
                        <td className="cc-muted" style={{ fontSize: 13 }}>{l.callback && l.callback !== '—' ? l.callback : '—'}</td>
                        <td className="is-right">
                          <div className="cc-table-actions flex-nowrap">
                            {l.has_recording ? (
                              <Badge tone="paper" title="Call recording available"><Headphones size={11} /> Audio</Badge>
                            ) : (
                              <span className="cc-faint" style={{ fontSize: 12, fontStyle: 'italic' }}>No media</span>
                            )}
                            <Button
                              variant={expanded ? 'primary' : 'secondary'}
                              size="sm"
                              icon={expanded ? <X size={13} /> : <FileText size={13} />}
                              onClick={() => toggleTranscript(leadId, l.has_transcript)}
                              disabled={!l.has_transcript && !l.has_recording}
                              aria-expanded={expanded}
                            >
                              {expanded ? 'Hide' : 'Review'}
                            </Button>
                          </div>
                        </td>
                      </tr>
                      {expanded && (
                        <tr className="is-expanded">
                          <td colSpan={8} style={{ padding: 0, whiteSpace: 'normal' }}>
                            <motion.div
                              initial={{ opacity: 0, height: 0 }}
                              animate={{ opacity: 1, height: 'auto' }}
                              transition={{ duration: 0.35, ease: EASE_OUT }}
                              style={{ overflow: 'hidden' }}
                            >
                              <div className="m-3 p-4 cc-panel" style={{ boxShadow: 'none' }}>
                                <div className="row g-4">
                                  {l.has_recording && (
                                    <div className="col-lg-4">
                                      <div className="cc-label mb-2 d-flex align-items-center gap-2"><Headphones size={12} /> Call recording</div>
                                      <div className="cc-tile" style={{ height: 'auto' }}>
                                        <audio
                                          src={recordingPlaybackUrl(l.recording_url)}
                                          controls
                                          preload="metadata"
                                          style={{ width: '100%', height: 40 }}
                                        />
                                        <div className="cc-muted mt-2" style={{ fontSize: 12 }}>
                                          {l.duration ? `Duration ${l.duration}` : 'Duration unavailable'}
                                        </div>
                                      </div>
                                    </div>
                                  )}
                                  <div className={l.has_recording ? 'col-lg-8' : 'col-12'}>
                                    <div className="d-flex align-items-center gap-2 mb-3">
                                      <span className="cc-strong">Conversation transcript</span>
                                      {loadingTranscript && !transcriptsCache[leadId] && <span className="cc-spinner cc-spinner--sm" />}
                                    </div>
                                    {l.has_transcript ? (
                                      <TranscriptFeed
                                        items={transcript}
                                        isAgent={isAgentLine}
                                        agentName="AI Agent"
                                        userName={l.name || 'User'}
                                        emptyTitle={loadingTranscript && !transcriptsCache[leadId] ? 'Loading transcript…' : 'No conversation data available.'}
                                        emptyText=""
                                        maxHeight={300}
                                      />
                                    ) : (
                                      <p className="cc-faint mb-0" style={{ fontSize: 13.5 }}>No transcript was captured for this call.</p>
                                    )}
                                  </div>
                                </div>
                              </div>
                            </motion.div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </DashboardLayout>
  );
}
