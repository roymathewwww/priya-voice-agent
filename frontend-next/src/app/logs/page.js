'use client';
import { Fragment, useState, useEffect, useMemo } from 'react';
import { motion } from 'framer-motion';
import { Download, FileText, Headphones, PhoneCall, Search, X } from 'lucide-react';
import DashboardLayout from '@/components/DashboardLayout';
import { downloadCsv, slugForFile } from '@/lib/csv';
import {
  Avatar, Badge, Button, EmptyState, Field, Listbox, PageHeader, Panel, SegmentedControl, SkeletonRows,
  TranscriptFeed, useToast, EASE_OUT,
} from '@/components/ui';

const isAgentLine = (msg) => msg.speaker !== 'user';

function outcomeTone(log) {
  if (log.status === 'Connected') return 'live';
  if (['Failed', 'Busy'].includes(log.status)) return 'danger';
  return 'neutral';
}

export default function LogsPage() {
  const toast = useToast();
  const [campaigns, setCampaigns] = useState([]);
  const [selectedCampaign, setSelectedCampaign] = useState('');
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');

  // Transcripts lazy loading state
  const [expandedRow, setExpandedRow] = useState(null);
  const [transcriptsCache, setTranscriptsCache] = useState({});
  const [loadingTranscript, setLoadingTranscript] = useState(false);

  const API = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';

  useEffect(() => {
    fetch(`${API}/api/campaigns`)
      .then(r => r.ok ? r.json() : [])
      .then(data => {
        const campaignsArray = Array.isArray(data) ? data : [];
        setCampaigns(campaignsArray);
        if (campaignsArray.length > 0) {
          setSelectedCampaign(campaignsArray[0].id);
        }
        setLoading(false);
      })
      .catch(e => {
        console.error(e);
        setLoading(false);
      });
  }, [API]);

  useEffect(() => {
    if (!selectedCampaign) return;
    let cancelled = false;
    Promise.resolve()
      .then(() => {
        if (!cancelled) setLoading(true);
        return fetch(`${API}/api/campaigns/${selectedCampaign}/results`);
      })
      .then(r => r.ok ? r.json() : [])
      .then(data => {
        if (cancelled) return;
        setLogs(Array.isArray(data) ? data : []);
        setLoading(false);
      })
      .catch(e => {
        if (cancelled) return;
        console.error(e);
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedCampaign, API]);

  const toggleTranscript = async (leadId, shouldFetch = true) => {
    if (expandedRow === leadId) {
      setExpandedRow(null);
      return;
    }

    setExpandedRow(leadId);

    if (shouldFetch && !transcriptsCache[leadId]) {
      setLoadingTranscript(true);
      try {
        const res = await fetch(`${API}/api/results/${leadId}/transcript`);
        const data = await res.json();
        setTranscriptsCache(prev => ({ ...prev, [leadId]: data }));
      } catch (e) {
        console.error("Failed to load transcript", e);
      } finally {
        setLoadingTranscript(false);
      }
    }
  };

  const counts = useMemo(() => ({
    connected: logs.filter((log) => log.status === 'Connected').length,
    interested: logs.filter((log) => log.interested === 'Yes').length,
    notInterested: logs.filter((log) => log.interested === 'No').length,
  }), [logs]);

  const visibleLogs = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return logs.filter((log) => {
      const matchesFilter = filter === 'all'
        || (filter === 'connected' && log.status === 'Connected')
        || (filter === 'interested' && log.interested === 'Yes')
        || (filter === 'not-interested' && log.interested === 'No');
      const matchesSearch = !needle
        || String(log.name || log.lead_name || '').toLowerCase().includes(needle)
        || String(log.phone || '').toLowerCase().includes(needle);
      return matchesFilter && matchesSearch;
    });
  }, [logs, filter, search]);

  const exportLogs = () => {
    const campaign = campaigns.find((c) => c.id === selectedCampaign);
    downloadCsv(
      `call-logs-${slugForFile(campaign?.name || selectedCampaign)}.csv`,
      [
        { label: 'Lead name', value: (log) => log.name || log.lead_name || 'Unknown' },
        { key: 'phone', label: 'Phone' },
        { label: 'Outcome', value: (log) => log.outcome || log.status || 'unknown' },
        { key: 'interested', label: 'Interested' },
        { key: 'duration', label: 'Duration' },
        { label: 'Has recording', value: (log) => (log.has_recording ? 'Yes' : 'No') },
        { label: 'Has transcript', value: (log) => (log.has_transcript ? 'Yes' : 'No') },
      ],
      visibleLogs,
    );
    toast.success('Export ready', `${visibleLogs.length} call log${visibleLogs.length === 1 ? '' : 's'} downloaded as CSV.`);
  };

  return (
    <DashboardLayout>
      <PageHeader
        eyebrow="Operate"
        title="Call logs"
        accent="& QA"
        description="Review transcripts and audio recordings for every call a campaign has completed."
        actions={(
          <Button variant="secondary" icon={<Download size={14} />} disabled={visibleLogs.length === 0} onClick={exportLogs}>
            Export logs
          </Button>
        )}
      />

      <div className="cc-panel p-3 mb-4 d-flex flex-wrap align-items-end gap-3">
        <Field label="Select campaign" className="flex-grow-1" >
          <Listbox
            ariaLabel="Select campaign"
            value={selectedCampaign}
            onChange={(value) => { setSelectedCampaign(value); setExpandedRow(null); }}
            placeholder="No campaigns available"
            disabled={campaigns.length === 0}
            options={campaigns.map((c) => ({ value: c.id, label: c.name || c.id, description: `${c.id} · ${c.status || 'Pending'}` }))}
          />
        </Field>
        <div className="cc-input-group" style={{ width: 260, maxWidth: '100%' }}>
          <span className="cc-input-group__icon"><Search size={15} /></span>
          <input className="cc-input" placeholder="Search lead or phone" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search call logs" />
        </div>
      </div>

      <Panel
        flush
        icon={<PhoneCall size={16} />}
        title="Completed calls"
        subtitle={loading ? 'Loading logs…' : `${visibleLogs.length} of ${logs.length} calls`}
      >
        <div className="px-4 py-3" style={{ borderBottom: '1px solid var(--line)' }}>
          <SegmentedControl
            size="sm"
            ariaLabel="Filter call logs"
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'all', label: 'All', count: logs.length },
              { value: 'connected', label: 'Connected', count: counts.connected },
              { value: 'interested', label: 'Interested', count: counts.interested },
              { value: 'not-interested', label: 'Not interested', count: counts.notInterested },
            ]}
          />
        </div>

        {loading ? (
          <SkeletonRows rows={4} columns={5} />
        ) : logs.length === 0 ? (
          <EmptyState
            art="phone"
            title="No call logs found"
            description="Logs for the selected campaign will appear here once calls are completed."
          />
        ) : visibleLogs.length === 0 ? (
          <EmptyState compact art="search" title="Nothing matches" description="Try another filter or clear the search." />
        ) : (
          <div className="cc-table-wrap">
            <table className="cc-table">
              <thead>
                <tr>
                  <th>Lead name</th>
                  <th>Phone</th>
                  <th>Outcome</th>
                  <th>Interested</th>
                  <th>Duration</th>
                  <th className="is-right">Recording &amp; QA</th>
                </tr>
              </thead>
              <tbody>
                {visibleLogs.map((log) => {
                  const leadId = log.lead_id || log.id;
                  const expanded = expandedRow === leadId;
                  const transcript = Array.isArray(transcriptsCache[leadId]) ? transcriptsCache[leadId] : [];
                  return (
                    <Fragment key={leadId}>
                    <tr className={expanded ? 'is-expanded' : undefined}>
                      <td>
                        <div className="d-flex align-items-center gap-3">
                          <Avatar name={log.name || log.lead_name || 'Unknown'} size="sm" />
                          <span className="cc-cell-primary">{log.name || log.lead_name || 'Unknown'}</span>
                        </div>
                      </td>
                      <td className="cc-mono" style={{ fontSize: 12.5 }}>{log.phone || '—'}</td>
                      <td><Badge tone={outcomeTone(log)} dot={log.status === 'Connected'}>{log.outcome || log.status || 'unknown'}</Badge></td>
                      <td>
                        {log.interested === 'Yes' ? (
                          <span style={{ color: 'var(--live-700)', fontWeight: 600 }}>✓ Yes</span>
                        ) : log.interested === 'No' ? (
                          <span style={{ color: 'var(--error-600)' }}>✗ No</span>
                        ) : (
                          <span className="cc-faint">—</span>
                        )}
                      </td>
                      <td className="cc-muted cc-num">{log.duration || '—'}</td>
                      <td className="is-right">
                        <div className="cc-table-actions flex-nowrap">
                          {log.has_recording ? (
                            <Badge tone="paper" title="Call recording available"><Headphones size={11} /> Audio</Badge>
                          ) : null}
                          <Button
                            variant={expanded ? 'primary' : 'secondary'}
                            size="sm"
                            icon={expanded ? <X size={13} /> : <FileText size={13} />}
                            onClick={() => toggleTranscript(leadId, log.has_transcript)}
                            disabled={!log.has_transcript && !log.has_recording}
                            aria-expanded={expanded}
                          >
                            {expanded ? 'Hide' : 'Review'}
                          </Button>
                        </div>
                      </td>
                    </tr>
                    {expanded && (
                      <tr className="is-expanded">
                        <td colSpan={6} style={{ padding: 0 }}>
                            <motion.div
                              initial={{ opacity: 0, height: 0 }}
                              animate={{ opacity: 1, height: 'auto' }}
                              transition={{ duration: 0.35, ease: EASE_OUT }}
                              style={{ overflow: 'hidden' }}
                            >
                              <div className="m-3 p-4 cc-panel" style={{ boxShadow: 'none' }}>
                                <div className="row g-4">
                                  {log.has_recording && (
                                    <div className="col-lg-4">
                                      <div className="cc-label mb-2 d-flex align-items-center gap-2"><Headphones size={12} /> Call recording</div>
                                      <div className="cc-tile" style={{ height: 'auto' }}>
                                        <audio
                                          src={`${API}${log.recording_url}`}
                                          controls
                                          preload="metadata"
                                          style={{ width: '100%', height: 40 }}
                                        />
                                        <div className="cc-muted mt-2" style={{ fontSize: 12 }}>
                                          {log.duration ? `Duration ${log.duration}` : 'Duration unavailable'}
                                        </div>
                                      </div>
                                    </div>
                                  )}
                                  <div className={log.has_recording ? 'col-lg-8' : 'col-12'}>
                                    <div className="d-flex align-items-center gap-2 mb-3">
                                      <span className="cc-strong">Conversation transcript</span>
                                      {loadingTranscript && !transcriptsCache[leadId] && <span className="cc-spinner cc-spinner--sm" />}
                                    </div>
                                    {log.has_transcript ? (
                                      <TranscriptFeed
                                        items={transcript}
                                        isAgent={isAgentLine}
                                        agentName="AI Agent"
                                        userName={log.name || log.lead_name || 'User'}
                                        emptyTitle={loadingTranscript && !transcriptsCache[leadId] ? 'Loading transcript…' : 'No conversation data available.'}
                                        emptyText=""
                                        maxHeight={320}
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
