'use client';
import { useCallback, useEffect, useMemo, useState, useRef } from 'react';
import Link from 'next/link';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Activity, Bot, Gauge, Headphones, PhoneOutgoing, Radio, Search, ShieldCheck, Rocket, ScanSearch,
} from 'lucide-react';
import DashboardLayout from '@/components/DashboardLayout';
import { useAuth } from '@/context/AuthContext';
import { formatProviderMetricKey, getProviderLabel, getProviderShortLabel } from '@/lib/providerDisplay';
import {
  Avatar, Badge, ButtonLink, Drawer, EmptyState, KeyValue, PageHeader, Panel, ReadinessPanel,
  SectionHead, SegmentedControl, StatCard, Stagger, StaggerItem, EASE_OUT,
} from '@/components/ui';

const MONITOR_AUTH_PROOF_ENABLED = process.env.NEXT_PUBLIC_MONITOR_AUTH_PROOF_ENABLED === 'true';
const DEMO_RUNTIME_QA_READINESS_ENABLED = process.env.NEXT_PUBLIC_DEMO_RUNTIME_QA_READINESS_ENABLED === 'true';
const TENANT_SECURITY_AUDIT_ENABLED = process.env.NEXT_PUBLIC_TENANT_SECURITY_AUDIT_ENABLED === 'true';
const FINAL_CANARY_ROLLBACK_ENABLED = process.env.NEXT_PUBLIC_FINAL_CANARY_ROLLBACK_ENABLED === 'true';

async function getAdminIdToken(firebaseUser, currentRole) {
  if (currentRole !== 'admin' || !firebaseUser || typeof firebaseUser.getIdToken !== 'function') return null;
  try {
    return await firebaseUser.getIdToken();
  } catch (error) {
    console.error('Monitor auth token unavailable', error);
    return null;
  }
}

function adminAuthHeaders(token) {
  return token ? { Authorization: `Bearer ${token}` } : {};
}

function monitorWsUrl(apiBase, token) {
  const base = apiBase.replace(/^https/, 'wss').replace(/^http/, 'ws').replace(/\/$/, '');
  const url = new URL(`${base}/ws/dashboard`);
  if (MONITOR_AUTH_PROOF_ENABLED && token) {
    url.searchParams.set('access_token', token);
  }
  return url.toString();
}

const STATUS_META = {
  ringing: { tone: 'warn', label: 'Ringing', pulse: true },
  connected: { tone: 'live', label: 'Connected' },
  talking: { tone: 'live', label: 'Talking', pulse: true },
  completed: { tone: 'neutral', label: 'Completed' },
};

const SOCKET_META = {
  connecting: { tone: 'warn', label: 'Connecting' },
  live: { tone: 'live', label: 'Live feed' },
  offline: { tone: 'danger', label: 'Feed offline' },
};

function CallStatus({ status }) {
  const meta = STATUS_META[status] || { tone: 'outline', label: status || 'Unknown' };
  return (
    <Badge tone={meta.tone} dot>
      {meta.label}
    </Badge>
  );
}

function resultRows(result) {
  if (!result || typeof result !== 'object') return [];
  return Object.entries(result)
    .filter(([, value]) => value !== null && value !== undefined && value !== '' && typeof value !== 'object')
    .slice(0, 12)
    .map(([key, value]) => [key.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()), String(value)]);
}

export default function AdminMonitor() {
  const { currentRole, loading, firebaseUser, activeClient } = useAuth();
  const [metrics, setMetrics] = useState({
    totalCalls: 0,
    activeAgents: 0,
    connectRate: 0,
    sysLoad: 'Normal'
  });
  const [liveCalls, setLiveCalls] = useState({});
  const [providerMetrics, setProviderMetrics] = useState({});
  const [demoQa, setDemoQa] = useState(null);
  const [demoQaLoading, setDemoQaLoading] = useState(false);
  const [securityAudit, setSecurityAudit] = useState(null);
  const [securityAuditLoading, setSecurityAuditLoading] = useState(false);
  const [finalGate, setFinalGate] = useState(null);
  const [finalGateLoading, setFinalGateLoading] = useState(false);
  const [socketStatus, setSocketStatus] = useState('connecting');
  const [statusFilter, setStatusFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [inspectId, setInspectId] = useState(null);
  const wsRef = useRef(null);

  useEffect(() => {
    if (loading || currentRole !== 'admin') return undefined;

    let cancelled = false;
    const API = process.env.NEXT_PUBLIC_API_URL || `http://localhost:8000`;

    const connectMonitorSocket = async () => {
      const token = await getAdminIdToken(firebaseUser, currentRole);
      if (cancelled) return;

      const socket = new WebSocket(monitorWsUrl(API, token));
      wsRef.current = socket;

      socket.onopen = () => setSocketStatus('live');
      socket.onerror = () => setSocketStatus('offline');

      socket.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === 'dashboard_update') {
            const callsMap = {};
            let activeCnt = 0;
            let connectedCnt = 0;

            msg.calls.forEach(call => {
              callsMap[call.lead_id] = call;
              if (['ringing', 'connected', 'talking'].includes(call.status)) activeCnt++;
              if (['connected', 'talking'].includes(call.status)) connectedCnt++;
            });

            setLiveCalls(callsMap);
            setMetrics({
              totalCalls: msg.calls.length,
              activeAgents: activeCnt,
              connectRate: msg.calls.length > 0 ? Math.round((connectedCnt / msg.calls.length) * 100) : 0,
              sysLoad: 'Normal'
            });
          } else if (msg.type?.startsWith('call_')) {
            setLiveCalls(prev => {
              const up = { ...prev };
              if (!up[msg.leadId]) up[msg.leadId] = { lead_id: msg.leadId };

              up[msg.leadId] = { ...up[msg.leadId] };
              up[msg.leadId].status = msg.type.replace('call_', '');
              up[msg.leadId].lead_name = msg.leadName || up[msg.leadId].lead_name;
              up[msg.leadId].provider = msg.provider || up[msg.leadId].provider;

              if (msg.type === 'call_talking') {
                up[msg.leadId].last_snippet = msg.snippet;
              }
              if (msg.type === 'call_completed') {
                up[msg.leadId].result = msg.result;
              }
              return up;
            });
          }
        } catch (e) {
          console.error("Dashboard WS parse error", e);
        }
      };

      socket.onclose = (event) => {
        if (!cancelled) setSocketStatus('offline');
        if (event.code === 1008) {
          console.error('Dashboard WS closed by authorization policy');
        }
      };
    };

    connectMonitorSocket();

    return () => {
      cancelled = true;
      if (wsRef.current && [WebSocket.CONNECTING, WebSocket.OPEN].includes(wsRef.current.readyState)) {
        wsRef.current.close();
      }
      wsRef.current = null;
    };
  }, [currentRole, loading, firebaseUser]);

  useEffect(() => {
    if (loading || currentRole !== 'admin') return undefined;

    const API = process.env.NEXT_PUBLIC_API_URL || `http://localhost:8000`;
    let cancelled = false;

    const fetchProviderMetrics = async () => {
      try {
        const token = await getAdminIdToken(firebaseUser, currentRole);
        const res = await fetch(`${API}/api/provider-metrics`, {
          headers: adminAuthHeaders(token),
        });
        if (!res.ok) return;
        const data = await res.json();
        if (!cancelled) setProviderMetrics(data.metrics || {});
      } catch (e) {
        console.error('Provider metrics fetch error', e);
      }
    };

    fetchProviderMetrics();
    const interval = setInterval(fetchProviderMetrics, 5000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [currentRole, loading, firebaseUser]);

  const fetchDemoQaReadiness = useCallback(async () => {
    if (!DEMO_RUNTIME_QA_READINESS_ENABLED || currentRole !== 'admin') return;

    const API = process.env.NEXT_PUBLIC_API_URL || `http://localhost:8000`;
    setDemoQaLoading(true);
    try {
      const token = await getAdminIdToken(firebaseUser, currentRole);
      const res = await fetch(`${API}/api/demo/qa/readiness`, {
        headers: adminAuthHeaders(token),
      });
      if (!res.ok) {
        setDemoQa({
          status: 'disabled',
          blockers: [`HTTP ${res.status}`],
          criteria: [],
        });
        return;
      }
      const data = await res.json();
      setDemoQa(data);
    } catch (e) {
      console.error('Demo QA readiness fetch error', e);
      setDemoQa({
        status: 'unavailable',
        blockers: ['request_failed'],
        criteria: [],
      });
    } finally {
      setDemoQaLoading(false);
    }
  }, [currentRole, firebaseUser]);

  const fetchSecurityAuditReadiness = useCallback(async () => {
    if (!TENANT_SECURITY_AUDIT_ENABLED || currentRole !== 'admin') return;

    const API = process.env.NEXT_PUBLIC_API_URL || `http://localhost:8000`;
    const params = new URLSearchParams();
    if (activeClient) params.set('clientId', activeClient);
    const query = params.toString() ? `?${params.toString()}` : '';
    setSecurityAuditLoading(true);
    try {
      const token = await getAdminIdToken(firebaseUser, currentRole);
      const res = await fetch(`${API}/api/tenant/security-leak-audit/readiness${query}`, {
        headers: adminAuthHeaders(token),
      });
      if (!res.ok) {
        setSecurityAudit({
          status: 'disabled',
          blockers: [`HTTP ${res.status}`],
          criteria: [],
        });
        return;
      }
      const data = await res.json();
      setSecurityAudit(data);
    } catch (e) {
      console.error('Tenant security audit fetch error', e);
      setSecurityAudit({
        status: 'unavailable',
        blockers: ['request_failed'],
        criteria: [],
      });
    } finally {
      setSecurityAuditLoading(false);
    }
  }, [activeClient, currentRole, firebaseUser]);

  const fetchFinalGateReadiness = useCallback(async () => {
    if (!FINAL_CANARY_ROLLBACK_ENABLED || currentRole !== 'admin') return;

    const API = process.env.NEXT_PUBLIC_API_URL || `http://localhost:8000`;
    const params = new URLSearchParams();
    if (activeClient) params.set('clientId', activeClient);
    const query = params.toString() ? `?${params.toString()}` : '';
    setFinalGateLoading(true);
    try {
      const token = await getAdminIdToken(firebaseUser, currentRole);
      const res = await fetch(`${API}/api/tenant/final-canary-rollback/readiness${query}`, {
        headers: adminAuthHeaders(token),
      });
      if (!res.ok) {
        setFinalGate({
          status: 'disabled',
          blockers: [`HTTP ${res.status}`],
          criteria: [],
        });
        return;
      }
      const data = await res.json();
      setFinalGate(data);
    } catch (e) {
      console.error('Final canary rollback readiness fetch error', e);
      setFinalGate({
        status: 'unavailable',
        blockers: ['request_failed'],
        criteria: [],
      });
    } finally {
      setFinalGateLoading(false);
    }
  }, [activeClient, currentRole, firebaseUser]);

  useEffect(() => {
    if (loading || currentRole !== 'admin' || !DEMO_RUNTIME_QA_READINESS_ENABLED) return undefined;

    let cancelled = false;
    const load = async () => {
      if (!cancelled) await fetchDemoQaReadiness();
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [currentRole, loading, firebaseUser, fetchDemoQaReadiness]);

  useEffect(() => {
    if (loading || currentRole !== 'admin' || !TENANT_SECURITY_AUDIT_ENABLED) return undefined;

    let cancelled = false;
    const load = async () => {
      if (!cancelled) await fetchSecurityAuditReadiness();
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [currentRole, loading, firebaseUser, fetchSecurityAuditReadiness]);

  useEffect(() => {
    if (loading || currentRole !== 'admin' || !FINAL_CANARY_ROLLBACK_ENABLED) return undefined;

    let cancelled = false;
    const load = async () => {
      if (!cancelled) await fetchFinalGateReadiness();
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [currentRole, loading, firebaseUser, fetchFinalGateReadiness]);

  const calls = useMemo(() => Object.values(liveCalls), [liveCalls]);
  const statusCounts = useMemo(() => calls.reduce((acc, call) => {
    acc[call.status] = (acc[call.status] || 0) + 1;
    return acc;
  }, {}), [calls]);
  const visibleCalls = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return calls.filter((call) => {
      const matchesStatus = statusFilter === 'all' || call.status === statusFilter;
      const matchesSearch = !needle
        || String(call.lead_name || '').toLowerCase().includes(needle)
        || String(call.lead_id || '').toLowerCase().includes(needle);
      return matchesStatus && matchesSearch;
    });
  }, [calls, statusFilter, search]);
  const inspected = inspectId ? liveCalls[inspectId] : null;

  const latencyEntries = Object.entries(providerMetrics);
  const maxP95 = Math.max(1, ...latencyEntries.map(([, metric]) => Number(metric.p95_ms) || 0));
  const socket = SOCKET_META[socketStatus];

  if (!loading && currentRole !== 'admin') {
    return (
      <DashboardLayout>
        <Panel>
          <EmptyState art="lock" title="Admin access required" description="Live Monitor is available only to platform admins." />
        </Panel>
      </DashboardLayout>
    );
  }

  return (
    <DashboardLayout>
      <PageHeader
        eyebrow="Operate"
        title="Live"
        accent="monitor"
        description="Real-time system oversight and active call tracking. Calls stream in over the dashboard socket; latency and release gates refresh on their own."
        actions={(
          <Badge tone={socket.tone} dot size="lg" aria-live="polite">
            {socket.label}
          </Badge>
        )}
      />

      <Stagger className="row g-3 mb-4">
        <StaggerItem className="col-6 col-xl-3">
          <StatCard label="Total dispatched" value={metrics.totalCalls} icon={<PhoneOutgoing size={17} />} sub="Calls on the current board" />
        </StaggerItem>
        <StaggerItem className="col-6 col-xl-3">
          <StatCard label="Active agents" value={metrics.activeAgents} icon={<Bot size={17} />} tone="ink" sub="Ringing, connected or talking" />
        </StaggerItem>
        <StaggerItem className="col-6 col-xl-3">
          <StatCard label="Connect rate" value={metrics.connectRate} suffix="%" icon={<Activity size={17} />} tone="live" sub="Connected ÷ dispatched" />
        </StaggerItem>
        <StaggerItem className="col-6 col-xl-3">
          <StatCard label="System load" value={metrics.sysLoad} icon={<Gauge size={17} />} sub="Voice pipeline health" />
        </StaggerItem>
      </Stagger>

      <Panel
        className="mb-4"
        icon={<Radio size={16} />}
        title="Active outbound legs"
        subtitle="Every call the dialer is working right now, updated live."
        flush
        actions={(
          <div className="cc-input-group" style={{ width: 220 }}>
            <span className="cc-input-group__icon"><Search size={15} /></span>
            <input
              className="cc-input cc-input--sm"
              placeholder="Search lead or ID"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              aria-label="Search calls"
            />
          </div>
        )}
      >
        <div className="px-4 pt-3 pb-3" style={{ borderBottom: '1px solid var(--line)' }}>
          <SegmentedControl
            size="sm"
            ariaLabel="Filter calls by status"
            value={statusFilter}
            onChange={setStatusFilter}
            options={[
              { value: 'all', label: 'All', count: calls.length },
              { value: 'ringing', label: 'Ringing', count: statusCounts.ringing || 0 },
              { value: 'talking', label: 'Talking', count: statusCounts.talking || 0 },
              { value: 'connected', label: 'Connected', count: statusCounts.connected || 0 },
              { value: 'completed', label: 'Completed', count: statusCounts.completed || 0 },
            ]}
          />
        </div>
        {visibleCalls.length === 0 ? (
          <EmptyState
            compact
            art="phone"
            title={calls.length === 0 ? 'No active calls routing currently' : 'No calls match this filter'}
            description={calls.length === 0
              ? 'Launch a campaign and its legs will appear here the moment the dialer picks them up.'
              : 'Try another status or clear the search.'}
            actions={calls.length === 0 ? <ButtonLink href="/campaigns" variant="secondary" size="sm" icon={<Rocket size={13} />}>Open campaigns</ButtonLink> : null}
          />
        ) : (
          <div className="cc-table-wrap">
            <table className="cc-table">
              <thead>
                <tr>
                  <th>Lead</th>
                  <th>Provider</th>
                  <th>Status</th>
                  <th>Latest transcript</th>
                  <th className="is-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                <AnimatePresence initial={false}>
                  {visibleCalls.map((call) => (
                    <motion.tr
                      key={call.lead_id}
                      layout="position"
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.3, ease: EASE_OUT }}
                    >
                      <td>
                        <div className="d-flex align-items-center gap-3">
                          <Avatar name={call.lead_name || 'Unknown Lead'} size="sm" />
                          <div style={{ minWidth: 0 }}>
                            <div className="cc-cell-primary is-nowrap">{call.lead_name || 'Unknown Lead'}</div>
                            <div className="cc-cell-sub cc-mono">{String(call.lead_id || '').slice(0, 12)}</div>
                          </div>
                        </div>
                      </td>
                      <td><Badge tone="outline" title={getProviderLabel('telephony', call.provider || 'twilio')}>{getProviderShortLabel('telephony', call.provider || 'twilio')}</Badge></td>
                      <td><CallStatus status={call.status} /></td>
                      <td style={{ maxWidth: 320 }}>
                        <div className="cc-truncate cc-muted" style={{ fontStyle: 'italic' }}>
                          {call.last_snippet ? `“${call.last_snippet}”` : (call.status === 'completed' ? 'Call finished.' : 'Listening…')}
                        </div>
                      </td>
                      <td className="is-right">
                        <button type="button" className="cc-btn cc-btn--secondary cc-btn--sm" onClick={() => setInspectId(call.lead_id)}>
                          <ScanSearch size={13} /> Inspect
                        </button>
                      </td>
                    </motion.tr>
                  ))}
                </AnimatePresence>
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <Panel
        className="mb-4"
        icon={<Headphones size={16} />}
        title="Provider latency"
        subtitle="Speech-to-text and text-to-speech timings from recent turns. Refreshes every 5 seconds."
      >
        {latencyEntries.length === 0 ? (
          <EmptyState compact art="chart" title="No STT/TTS samples captured yet" description="Latency appears after the first few conversational turns run through the pipeline." />
        ) : (
          <Stagger className="row g-3" stagger={0.04}>
            {latencyEntries.map(([key, metric]) => {
              const p50 = Math.round(metric.p50_ms || 0);
              const p95 = Math.round(metric.p95_ms || 0);
              return (
                <StaggerItem key={key} className="col-md-6 col-xl-4">
                  <div className="cc-tile">
                    <div className="cc-tile__label" style={{ lineHeight: 1.5 }} title={formatProviderMetricKey(key)}>{formatProviderMetricKey(key).replace(/\s*\([^)]*\)/g, '')}</div>
                    <div className="d-flex align-items-baseline gap-2">
                      <span style={{ fontSize: 26, fontWeight: 600, letterSpacing: '-0.03em' }} className="cc-num">{Math.round(metric.latest_ms || 0)}</span>
                      <span className="cc-muted" style={{ fontSize: 12.5 }}>ms latest</span>
                    </div>
                    <div className="mt-3 d-flex flex-column gap-2" style={{ fontSize: 11.5 }}>
                      {[['p50', p50, 'var(--ink-700)'], ['p95', p95, 'var(--paper-600)']].map(([label, value, color]) => (
                        <div key={label} className="d-flex align-items-center gap-2">
                          <span className="cc-mono cc-muted" style={{ width: 26 }}>{label}</span>
                          <div className="cc-progress flex-grow-1" style={{ height: 5 }}>
                            <motion.div
                              className="cc-progress__bar"
                              style={{ background: color }}
                              initial={{ width: 0 }}
                              animate={{ width: `${Math.max(4, (value / maxP95) * 100)}%` }}
                              transition={{ duration: 0.9, ease: EASE_OUT }}
                            />
                          </div>
                          <span className="cc-mono" style={{ width: 52, textAlign: 'right' }}>{value} ms</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </StaggerItem>
              );
            })}
          </Stagger>
        )}
      </Panel>

      {(FINAL_CANARY_ROLLBACK_ENABLED || TENANT_SECURITY_AUDIT_ENABLED || DEMO_RUNTIME_QA_READINESS_ENABLED) && (
        <SectionHead
          title="Release gates"
          description="Read-only readiness snapshots. Running a check never shifts traffic, flips flags or touches live audio."
        />
      )}

      {FINAL_CANARY_ROLLBACK_ENABLED && (
        <ReadinessPanel
          icon={<Rocket size={16} />}
          title="Final Canary Gate"
          subtitle="Manual canary, rollback, isolation, and production push readiness"
          data={finalGate}
          loading={finalGateLoading}
          onCheck={fetchFinalGateReadiness}
          emptyText="No final canary snapshot loaded yet."
          flags={[
            { show: finalGate?.canary_started === false, label: 'No canary started' },
            { show: finalGate?.traffic_shifted === false, label: 'No traffic shifted' },
            { show: finalGate?.rollback_action_performed === false, label: 'No rollback executed' },
            { show: finalGate?.feature_flags_modified === false, label: 'No flag changes' },
            { show: finalGate?.audio_runtime_changed === false, label: 'Audio unchanged' },
          ]}
          summary={finalGate?.summary ? [
            { label: 'Campaign ready', value: finalGate.summary.campaign_ready ? 'Yes' : 'No' },
            { label: 'Security ready', value: finalGate.summary.tenant_security_ready ? 'Yes' : 'No' },
            { label: 'Observation window', value: `${finalGate.summary.minimum_observation_minutes ?? 0} min` },
            { label: 'Traffic shift', value: `${finalGate.summary.traffic_shift_percent ?? 0}%` },
          ] : []}
        />
      )}

      {TENANT_SECURITY_AUDIT_ENABLED && (
        <ReadinessPanel
          icon={<ShieldCheck size={16} />}
          title="Tenant Security Audit"
          subtitle="Ownership, phone routing, memory, CRM, and asset isolation readiness"
          data={securityAudit}
          loading={securityAuditLoading}
          onCheck={fetchSecurityAuditReadiness}
          emptyText="No tenant audit snapshot loaded yet."
          flags={[
            { show: securityAudit?.db_write_performed === false, label: 'No DB writes' },
            { show: securityAudit?.resource_payload_returned === false, label: 'No payloads returned' },
            { show: securityAudit?.audio_runtime_changed === false, label: 'Audio unchanged' },
            { show: securityAudit?.websocket_contract_changed === false, label: 'Websocket unchanged' },
          ]}
          summary={securityAudit?.summary ? [
            { label: 'Missing owners', value: securityAudit.summary.missing_owner_total ?? 0 },
            { label: 'Scope mismatches', value: securityAudit.summary.relationship_mismatch_total ?? 0 },
            { label: 'Phone mismatches', value: securityAudit.summary.phone_mismatch_total ?? 0 },
            { label: 'Tables checked', value: securityAudit.summary.tenant_tables_checked ?? 0 },
          ] : []}
        />
      )}

      {DEMO_RUNTIME_QA_READINESS_ENABLED && (
        <ReadinessPanel
          icon={<Activity size={16} />}
          title="Demo Call QA"
          subtitle="Latency, intent, fallback, and recording readiness"
          data={demoQa}
          loading={demoQaLoading}
          onCheck={fetchDemoQaReadiness}
          emptyText="No dry-run snapshot loaded yet."
          flags={[
            { show: demoQa?.audio_contract_changed === false, label: 'Audio contract unchanged' },
            { show: demoQa?.websocket_contract_changed === false, label: 'Websocket contract unchanged' },
          ]}
        />
      )}

      <Drawer
        open={Boolean(inspected)}
        onClose={() => setInspectId(null)}
        icon={<ScanSearch size={18} />}
        title={inspected?.lead_name || 'Unknown Lead'}
        subtitle={inspected ? `Lead ${inspected.lead_id}` : ''}
        footer={<ButtonLink href="/logs" variant="secondary">Open call logs</ButtonLink>}
      >
        {inspected && (
          <div className="d-flex flex-column gap-4">
            <div className="d-flex flex-wrap gap-2">
              <CallStatus status={inspected.status} />
              <Badge tone="outline">{getProviderShortLabel('telephony', inspected.provider || 'twilio')}</Badge>
            </div>
            <div>
              <div className="cc-label mb-2">Latest transcript</div>
              {inspected.last_snippet ? (
                <div className="cc-transcript">
                  <div className="cc-bubble cc-bubble--agent" style={{ maxWidth: '100%' }}>
                    <div className="cc-bubble__who">Live snippet</div>
                    {inspected.last_snippet}
                  </div>
                </div>
              ) : (
                <p className="cc-muted mb-0" style={{ fontSize: 13.5 }}>
                  {inspected.status === 'completed' ? 'Call finished — the full transcript is in Call Logs & QA.' : 'Waiting for the first spoken turn…'}
                </p>
              )}
            </div>
            <div>
              <div className="cc-label mb-1">Extracted result</div>
              {resultRows(inspected.result).length ? (
                <KeyValue rows={resultRows(inspected.result)} />
              ) : (
                <p className="cc-muted mb-0" style={{ fontSize: 13.5 }}>Results are written when the call completes.</p>
              )}
            </div>
            <p className="cc-faint mb-0" style={{ fontSize: 12 }}>
              Need recordings? They are attached per lead in <Link href="/logs" className="cc-link">Call Logs &amp; QA</Link>.
            </p>
          </div>
        )}
      </Drawer>
    </DashboardLayout>
  );
}
