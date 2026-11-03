'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  BarChart3, Building2, CheckCircle2, CircleDashed, Clock, Copy, Download, KeyRound, Link2, PhoneCall,
  PhoneIncoming, PhoneOutgoing, Radar, RefreshCw, Route, Search, ShoppingCart, Signal, Webhook, XCircle,
} from 'lucide-react';
import DashboardLayout from '@/components/DashboardLayout';
import { useAuth } from '@/context/AuthContext';
import { getProviderLabel, getProviderShortLabel } from '@/lib/providerDisplay';
import {
  ACTIVE_CALL_STATUSES, BLOCKER_TEXT, TWILIO_ENV_LINES, callStatusMeta, errorMessage, fetchTelephonyStatus,
  formatDuration, formatMinutes, normalizePhone,
} from '@/lib/telephony';
import {
  Badge, Button, Callout, ChoiceChips, EmptyState, Field, PageHeader, Panel, ReadinessPanel, SegmentedControl,
  SkeletonRows, useToast, EASE_OUT,
} from '@/components/ui';

const API = process.env.NEXT_PUBLIC_API_URL || '';
const TELEPHONY_LIVE_QA_READINESS_ENABLED = process.env.NEXT_PUBLIC_TELEPHONY_LIVE_QA_READINESS_ENABLED === 'true';

const COUNTRIES = [
  { value: 'IN', label: 'India' },
  { value: 'US', label: 'United States' },
  { value: 'GB', label: 'United Kingdom' },
  { value: 'CA', label: 'Canada' },
  { value: 'AU', label: 'Australia' },
];

const NUMBER_TYPES = [
  { value: 'local', label: 'Local' },
  { value: 'mobile', label: 'Mobile' },
  { value: 'toll_free', label: 'Toll-free' },
];

function postJson(url, body) {
  return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
}

export default function TelephonyPage() {
  const { activeClient, user } = useAuth();
  const toast = useToast();
  const isAdmin = user?.role === 'admin';

  const [clients, setClients] = useState([]);
  const [companyId, setCompanyId] = useState('');
  const [status, setStatus] = useState(null);
  const [statusError, setStatusError] = useState('');
  const [statusLoading, setStatusLoading] = useState(true);
  const [numbers, setNumbers] = useState([]);
  const [numbersLoading, setNumbersLoading] = useState(true);
  const [agents, setAgents] = useState([]);
  const [liveQa, setLiveQa] = useState(null);
  const [liveQaLoading, setLiveQaLoading] = useState(false);

  const twilioReady = Boolean(status?.configured && status?.account?.ok !== false);
  const companyName = useCallback(
    (id) => clients.find((client) => client.id === id)?.name || id || 'Unassigned',
    [clients],
  );

  const loadStatus = useCallback(async () => {
    setStatusLoading(true);
    try {
      setStatus(await fetchTelephonyStatus(API, companyId));
      setStatusError('');
    } catch (err) {
      setStatus(null);
      setStatusError(err.message || 'Could not reach the backend.');
    } finally {
      setStatusLoading(false);
    }
  }, [companyId]);

  const loadNumbers = useCallback(async () => {
    setNumbersLoading(true);
    try {
      const res = await fetch(`${API}/api/telephony/numbers${companyId ? `?client_id=${encodeURIComponent(companyId)}` : ''}`);
      const json = res.ok ? await res.json() : [];
      setNumbers(Array.isArray(json) ? json : []);
    } catch {
      setNumbers([]);
    } finally {
      setNumbersLoading(false);
    }
  }, [companyId]);

  const refreshAll = useCallback(async () => {
    await Promise.all([loadStatus(), loadNumbers()]);
  }, [loadStatus, loadNumbers]);

  useEffect(() => {
    if (!isAdmin) return undefined;
    let active = true;
    Promise.all([
      fetch(`${API}/api/clients`).then((res) => (res.ok ? res.json() : [])).catch(() => []),
      fetch(`${API}/api/agents`).then((res) => (res.ok ? res.json() : [])).catch(() => []),
    ]).then(([clientRows, agentRows]) => {
      if (!active) return;
      const list = Array.isArray(clientRows) ? clientRows : [];
      setClients(list);
      setAgents(Array.isArray(agentRows) ? agentRows : []);
      if (activeClient && list.some((client) => client.id === activeClient)) setCompanyId(activeClient);
    });
    return () => {
      active = false;
    };
  }, [isAdmin, activeClient]);

  useEffect(() => {
    if (!isAdmin) return undefined;
    let active = true;
    Promise.resolve().then(() => {
      if (active) refreshAll();
    });
    return () => {
      active = false;
    };
  }, [isAdmin, refreshAll]);

  const handleLiveQa = async (includeProviderProbe = false) => {
    if (!TELEPHONY_LIVE_QA_READINESS_ENABLED || user?.role !== 'admin') return;
    setLiveQaLoading(true);
    try {
      const params = new URLSearchParams({
        provider: 'twilio',
        countryCode: status?.default_country || 'IN',
        includeProviderProbe: includeProviderProbe ? 'true' : 'false',
      });
      if (companyId) params.set('clientId', companyId);
      const res = await fetch(`${API}/api/telephony/live-qa/readiness?${params.toString()}`);
      const json = await res.json().catch(() => ({}));
      setLiveQa(res.ok ? json : { status: 'disabled', blockers: [json.detail || `HTTP ${res.status}`], criteria: [], summary: {} });
    } catch {
      setLiveQa({ status: 'unavailable', blockers: ['request_failed'], criteria: [], summary: {} });
    } finally {
      setLiveQaLoading(false);
    }
  };

  if (user?.role !== 'admin') {
    return (
      <DashboardLayout>
        <Panel>
          <EmptyState art="lock" title="Telephony access restricted" description="Phone provisioning is available only to platform admins." />
        </Panel>
      </DashboardLayout>
    );
  }

  const companyOptions = [{ value: '', label: 'All companies' }, ...clients.map((client) => ({ value: client.id, label: client.name || client.id }))];

  return (
    <DashboardLayout>
      <PageHeader
        eyebrow="Build"
        title="Telephony"
        accent="Twilio"
        description="Connect Twilio once, give every company its own phone numbers, and check live calling end to end before a campaign goes out."
        actions={(
          <div className="d-flex flex-wrap align-items-center gap-2">
            {status && (
              <Badge tone={status.ready_for_live_calls ? 'live' : 'warn'} dot size="lg">
                {status.ready_for_live_calls ? 'Live calling ready' : 'Live calling not ready'}
              </Badge>
            )}
            <Button variant="secondary" size="sm" icon={<RefreshCw size={13} />} onClick={refreshAll} loading={statusLoading}>
              Recheck
            </Button>
          </div>
        )}
      />

      <Panel className="mb-4" icon={<Building2 size={16} />} title="Company" subtitle="Numbers, test calls and usage below are shown for this company.">
        <div className="d-flex flex-wrap align-items-end gap-3">
          <Field label="Managing" htmlFor="telephony-company" className="cc-field--inline">
            <select
              id="telephony-company"
              className="cc-select"
              style={{ minWidth: 260 }}
              value={companyId}
              onChange={(e) => setCompanyId(e.target.value)}
            >
              {companyOptions.map((option) => <option key={option.value || 'all'} value={option.value}>{option.label}</option>)}
            </select>
          </Field>
          {!clients.length && <span className="cc-muted" style={{ fontSize: 13 }}>No companies yet — add one on the Clients page.</span>}
        </div>
      </Panel>

      {statusError && (
        <Callout tone="danger" className="mb-4" title="Couldn’t load telephony status">{statusError}</Callout>
      )}

      <TwilioSetupPanel status={status} loading={statusLoading} />

      {TELEPHONY_LIVE_QA_READINESS_ENABLED && (
        <ReadinessPanel
          icon={<Radar size={16} />}
          title="Telephony Live QA"
          subtitle="Provider setup, tenant routes, and webhook readiness"
          data={liveQa}
          loading={liveQaLoading}
          onCheck={() => handleLiveQa(false)}
          checkLabel="Check readiness"
          extraActions={(
            <Button size="sm" icon={<Signal size={13} />} onClick={() => handleLiveQa(true)} disabled={liveQaLoading}>
              Live provider probe
            </Button>
          )}
          emptyText="No telephony preflight loaded yet."
          meta={liveQa && <Badge tone="outline">Provider: {getProviderShortLabel('telephony', liveQa.provider || 'twilio')}</Badge>}
          failLabel={(item) => (item.required ? 'Blocker' : 'Review')}
          flags={[
            { show: liveQa?.outbound_calls_started === false, label: 'No calls started' },
            { show: liveQa?.numbers_purchased === false, label: 'No numbers purchased' },
            { show: liveQa?.tenant_routes_modified === false, label: 'Routes unchanged' },
          ]}
        />
      )}

      <CompanyNumbersPanel
        key={`numbers-${companyId}`}
        numbers={numbers}
        loading={numbersLoading}
        agents={agents}
        clients={clients}
        companyId={companyId}
        companyName={companyName}
        twilioReady={twilioReady}
        onChanged={refreshAll}
        toast={toast}
      />

      {twilioReady && (
        <AccountNumbersPanel companyId={companyId} companyName={companyName} onChanged={refreshAll} toast={toast} />
      )}

      <BuyNumberPanel
        twilioReady={twilioReady}
        defaultCountry={status?.default_country || 'IN'}
        companyId={companyId}
        companyName={companyName}
        onChanged={refreshAll}
        toast={toast}
      />

      <TestCallPanel
        key={`test-${companyId}`}
        status={status}
        numbers={numbers}
        agents={agents}
        companyId={companyId}
        companyName={companyName}
        toast={toast}
      />

      <UsagePanel companyId={companyId} companyName={companyName} />
    </DashboardLayout>
  );
}

/* ── Setup checklist ─────────────────────────────────────────────── */

function SetupStep({ state, title, children }) {
  const icon = {
    done: <CheckCircle2 size={18} />,
    error: <XCircle size={18} />,
    todo: <CircleDashed size={18} />,
  }[state] || <CircleDashed size={18} />;
  return (
    <li className={`cc-setup__step is-${state}`}>
      <span className="cc-setup__icon" aria-hidden="true">{icon}</span>
      <div className="cc-setup__body">
        <div className="cc-setup__title">{title}</div>
        <div className="cc-setup__text">{children}</div>
      </div>
    </li>
  );
}

function CopyBlock({ lines }) {
  const [copied, setCopied] = useState(false);
  const text = lines.join('\n');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div className="cc-codeblock">
      <pre>{text}</pre>
      <Button variant="secondary" size="sm" icon={<Copy size={12} />} onClick={copy}>{copied ? 'Copied' : 'Copy'}</Button>
    </div>
  );
}

function TwilioSetupPanel({ status, loading }) {
  if (loading && !status) {
    return (
      <Panel className="mb-4" icon={<KeyRound size={16} />} title="Twilio connection">
        <SkeletonRows rows={4} columns={2} />
      </Panel>
    );
  }
  if (!status) return null;

  const account = status.account;
  const credentialsState = !status.configured ? 'todo' : account?.ok === false ? 'error' : 'done';
  const callingWindow = status.calling_window || {};
  const dialer = status.dialer || {};

  return (
    <Panel
      className="mb-4"
      icon={<KeyRound size={16} />}
      title="Twilio connection"
      subtitle="Live calls need all four steps. Demo campaigns keep working without them."
    >
      <ol className="cc-setup">
        <SetupStep state={credentialsState} title="Account credentials">
          {credentialsState === 'done' && (
            <>
              Connected to <strong>{account?.friendly_name || 'your Twilio account'}</strong> ({status.credentials?.account_sid}).{' '}
              <Badge tone={account?.trial ? 'warn' : 'live'}>{account?.trial ? 'Trial account' : `${account?.type || 'Full'} account`}</Badge>
              {account?.trial && (
                <div className="mt-2">Trial accounts can only call numbers verified in the Twilio Console, and play a short Twilio notice first. Upgrade before calling real leads.</div>
              )}
            </>
          )}
          {credentialsState === 'error' && <>{account?.message || BLOCKER_TEXT.credentials_rejected}</>}
          {credentialsState === 'todo' && (
            <>
              Add these lines to <code>Backend/.env</code>, then restart the backend. Find the values in the Twilio Console under Account Info.
              <CopyBlock lines={TWILIO_ENV_LINES} />
            </>
          )}
        </SetupStep>

        <SetupStep state={status.webhook?.public ? 'done' : 'todo'} title="Public webhook address">
          {status.webhook?.public ? (
            <>Twilio will reach the backend at <code>{status.webhook.base_url}</code>{status.webhook.signature_validation ? ' — every request is signature-checked.' : '.'}</>
          ) : (
            <>
              Set <code>WEBHOOK_BASE_URL</code> to the backend’s public <strong>https://</strong> address (for example your Railway URL).
              {status.webhook?.base_url ? <> The current value <code>{status.webhook.base_url}</code> isn’t reachable from the internet.</> : null}
              {' '}For local testing, expose port 8000 with an https tunnel such as ngrok.
            </>
          )}
        </SetupStep>

        <SetupStep state={status.numbers?.total ? 'done' : 'todo'} title="Phone numbers for each company">
          {status.numbers?.total ? (
            <>{status.numbers.total} Twilio number{status.numbers.total === 1 ? '' : 's'} · {status.numbers.companies} compan{status.numbers.companies === 1 ? 'y' : 'ies'} can call.</>
          ) : (
            <>Import a number you own in Twilio, or buy one below, and assign it to a company. Each company calls from its own caller ID.</>
          )}
        </SetupStep>

        <SetupStep state="done" title="Calling rules">
          Calls go out {callingWindow.enforced ? <>only between <strong>{callingWindow.start}–{callingWindow.end}</strong> ({callingWindow.timezone})</> : 'at any time'}
          {callingWindow.enforced && <> · {callingWindow.open_now ? 'open now' : 'closed now'}</>}
          {' '}· up to {dialer.max_concurrent_calls} at once per campaign · {dialer.ring_timeout_s}s ring time · max {Math.round((dialer.max_call_seconds || 0) / 60)} min per call
          {' '}· voicemail detection {dialer.machine_detection === 'off' ? 'off' : 'on'}.
        </SetupStep>
      </ol>
      {(status.blockers || []).length > 0 && (
        <div className="cc-muted mt-3" style={{ fontSize: 12.5 }}>
          Full guide: <code>TWILIO_SETUP.md</code> in the project root.
        </div>
      )}
    </Panel>
  );
}

/* ── Company numbers ─────────────────────────────────────────────── */

function CompanyNumbersPanel({ numbers, loading, agents, clients, companyId, companyName, twilioReady, onChanged, toast }) {
  const [drafts, setDrafts] = useState({});
  const [busyKey, setBusyKey] = useState('');

  const draftFor = (number) => drafts[number.id] || {
    clientId: number.client_id || companyId || '',
    agentId: number.route_agent_id || number.route?.agent_id || '',
  };

  const setDraft = (number, patch) => setDrafts((current) => ({ ...current, [number.id]: { ...draftFor(number), ...patch } }));

  const saveRoute = async (number) => {
    const draft = draftFor(number);
    if (!draft.clientId) {
      toast.error('Pick a company', 'Choose which company this number belongs to.');
      return;
    }
    setBusyKey(`route:${number.id}`);
    try {
      const res = await postJson(`${API}/api/telephony/numbers/routes`, {
        numberId: number.id,
        clientId: draft.clientId,
        agentId: draft.agentId || null,
        routingMode: 'tenant_default',
        metadata: { source: 'numbers_ui' },
      });
      if (!res.ok) {
        const assign = await postJson(`${API}/api/telephony/numbers/assign`, { numberId: number.id, clientId: draft.clientId });
        if (!assign.ok) throw new Error(await errorMessage(assign, 'Saving the number failed.'));
      }
      toast.success('Number saved', `${number.phone} → ${companyName(draft.clientId)}`);
      await onChanged();
    } catch (err) {
      toast.error('Couldn’t save the number', err.message);
    } finally {
      setBusyKey('');
    }
  };

  const connectInbound = async (number) => {
    setBusyKey(`inbound:${number.id}`);
    try {
      const res = await fetch(`${API}/api/telephony/numbers/${number.id}/connect-inbound`, { method: 'POST' });
      if (!res.ok) throw new Error(await errorMessage(res, 'Connecting inbound calls failed.'));
      toast.success('Inbound calls connected', `Calls to ${number.phone} now reach the company’s agent.`);
    } catch (err) {
      toast.error('Couldn’t connect inbound calls', err.message);
    } finally {
      setBusyKey('');
    }
  };

  return (
    <Panel
      className="mb-4"
      flush
      icon={<PhoneCall size={16} />}
      title={companyId ? `${companyName(companyId)} numbers` : 'All numbers'}
      subtitle="Each number belongs to one company. Its agent answers inbound calls; campaigns use it as caller ID."
    >
      {loading ? (
        <SkeletonRows rows={3} columns={5} />
      ) : numbers.length === 0 ? (
        <EmptyState
          compact
          art="phone"
          title="No numbers yet"
          description={twilioReady ? 'Import a number from your Twilio account or buy one below.' : 'Connect Twilio above, then import or buy a number.'}
        />
      ) : (
        <div className="cc-table-wrap">
          <table className="cc-table">
            <thead>
              <tr>
                <th>Number</th>
                <th>Company</th>
                <th>Answers inbound calls</th>
                <th>Provider</th>
                <th className="is-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {numbers.map((number) => {
                const draft = draftFor(number);
                const companyAgents = agents.filter((agent) => !agent.client_id || agent.client_id === draft.clientId);
                const isTwilio = String(number.provider || 'twilio').toLowerCase() === 'twilio';
                return (
                  <tr key={number.id || number.phone}>
                    <td className="cc-cell-primary cc-mono">{number.phone}</td>
                    <td style={{ minWidth: 190 }}>
                      {number.client_id ? (
                        <Badge tone="outline"><Building2 size={11} /> {companyName(number.client_id)}</Badge>
                      ) : (
                        <select
                          className="cc-select cc-select--sm"
                          value={draft.clientId}
                          onChange={(e) => setDraft(number, { clientId: e.target.value, agentId: '' })}
                          aria-label={`Company for ${number.phone}`}
                        >
                          <option value="">Unassigned</option>
                          {clients.map((client) => <option key={client.id} value={client.id}>{client.name || client.id}</option>)}
                        </select>
                      )}
                    </td>
                    <td style={{ minWidth: 210 }}>
                      <select
                        className="cc-select cc-select--sm"
                        value={draft.agentId}
                        onChange={(e) => setDraft(number, { agentId: e.target.value })}
                        aria-label={`Agent route for ${number.phone}`}
                        disabled={!draft.clientId}
                      >
                        <option value="">Company default agent</option>
                        {companyAgents.map((agent) => <option key={agent.id} value={agent.id}>{agent.name || agent.id}</option>)}
                      </select>
                    </td>
                    <td><Badge tone="outline" title={getProviderLabel('telephony', number.provider)}>{getProviderShortLabel('telephony', number.provider)}</Badge></td>
                    <td className="is-right">
                      <div className="cc-table-actions flex-nowrap">
                        {isTwilio && number.sid && twilioReady && (
                          <Button
                            variant="ghost"
                            size="sm"
                            icon={<PhoneIncoming size={13} />}
                            onClick={() => connectInbound(number)}
                            loading={busyKey === `inbound:${number.id}`}
                            title="Point this number’s Twilio voice webhook at the platform"
                          >
                            Connect inbound
                          </Button>
                        )}
                        <Button
                          variant="secondary"
                          size="sm"
                          icon={<Route size={13} />}
                          onClick={() => saveRoute(number)}
                          loading={busyKey === `route:${number.id}`}
                        >
                          Save
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

/* ── Numbers already in the Twilio account ───────────────────────── */

function AccountNumbersPanel({ companyId, companyName, onChanged, toast }) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [busyPhone, setBusyPhone] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`${API}/api/telephony/twilio/account-numbers`);
      if (!res.ok) throw new Error(await errorMessage(res, 'Couldn’t list your Twilio numbers.'));
      setRows(await res.json());
      setError('');
    } catch (err) {
      setRows([]);
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) load();
    });
    return () => {
      active = false;
    };
  }, [load]);

  const importNumber = async (row) => {
    if (!companyId) {
      toast.error('Pick a company first', 'Choose the company this number belongs to at the top of the page.');
      return;
    }
    setBusyPhone(row.phone);
    try {
      const res = await postJson(`${API}/api/telephony/numbers/import`, {
        phoneNumber: row.phone,
        sid: row.sid,
        clientId: companyId,
        connectInbound: true,
      });
      if (!res.ok) throw new Error(await errorMessage(res, 'Import failed.'));
      const body = await res.json();
      toast.success('Number imported', `${row.phone} now belongs to ${companyName(companyId)}${body.inbound?.error ? ` (inbound: ${body.inbound.error})` : ''}.`);
      await Promise.all([load(), onChanged()]);
    } catch (err) {
      toast.error('Couldn’t import the number', err.message);
    } finally {
      setBusyPhone('');
    }
  };

  return (
    <Panel
      className="mb-4"
      flush
      icon={<Download size={16} />}
      title="Numbers in your Twilio account"
      subtitle="Bought a number in the Twilio Console? Import it here and give it to a company."
      actions={<Button variant="ghost" size="sm" icon={<RefreshCw size={13} />} onClick={load} loading={loading}>Refresh</Button>}
    >
      {error && <div className="px-4 pt-3"><Callout tone="danger">{error}</Callout></div>}
      {rows === null ? (
        <SkeletonRows rows={2} columns={4} />
      ) : rows.length === 0 ? (
        <EmptyState compact art="search" title="No numbers in this Twilio account" description="Buy one below, or in the Twilio Console (Phone Numbers → Buy a number)." />
      ) : (
        <div className="cc-table-wrap">
          <table className="cc-table">
            <thead>
              <tr>
                <th>Number</th>
                <th>Name in Twilio</th>
                <th>Status here</th>
                <th>Inbound</th>
                <th className="is-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.sid || row.phone}>
                  <td className="cc-cell-primary cc-mono">{row.phone}</td>
                  <td className="cc-muted">{row.friendly_name || '-'}</td>
                  <td>
                    {row.imported
                      ? <Badge tone="live" dot>{row.client_id ? companyName(row.client_id) : 'Imported'}</Badge>
                      : <Badge tone="outline">Not imported</Badge>}
                  </td>
                  <td>{row.inbound_connected ? <Badge tone="live">Connected</Badge> : <span className="cc-muted">—</span>}</td>
                  <td className="is-right">
                    {!row.imported && (
                      <Button
                        variant="secondary"
                        size="sm"
                        icon={<Link2 size={13} />}
                        onClick={() => importNumber(row)}
                        loading={busyPhone === row.phone}
                        disabled={!companyId}
                        title={companyId ? `Import to ${companyName(companyId)}` : 'Pick a company at the top first'}
                      >
                        Import{companyId ? ` to ${companyName(companyId)}` : ''}
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

/* ── Search and buy ──────────────────────────────────────────────── */

function BuyNumberPanel({ twilioReady, defaultCountry, companyId, companyName, onChanged, toast }) {
  const [country, setCountry] = useState(defaultCountry);
  const [numberType, setNumberType] = useState('local');
  const [contains, setContains] = useState('');
  const [results, setResults] = useState(null);
  const [searchError, setSearchError] = useState('');
  const [searching, setSearching] = useState(false);
  const [buying, setBuying] = useState('');

  const search = async () => {
    setSearching(true);
    setSearchError('');
    try {
      const params = new URLSearchParams({ provider: 'twilio', country_code: country, number_type: numberType });
      if (contains.trim()) params.set('contains', contains.trim());
      const res = await fetch(`${API}/api/telephony/numbers/search?${params.toString()}`, { method: 'POST' });
      if (!res.ok) throw new Error(await errorMessage(res, 'Search failed.'));
      const json = await res.json();
      setResults(Array.isArray(json) ? json : []);
    } catch (err) {
      setResults([]);
      setSearchError(err.message);
    } finally {
      setSearching(false);
    }
  };

  const buy = async (number) => {
    if (!companyId) {
      toast.error('Pick a company first', 'Choose who the number is for at the top of the page.');
      return;
    }
    setBuying(number.phone);
    try {
      const res = await postJson(`${API}/api/telephony/numbers/purchase`, { phoneNumber: number.phone, provider: 'twilio', clientId: companyId });
      if (!res.ok) throw new Error(await errorMessage(res, 'Purchase failed.'));
      toast.success('Number bought', `${number.phone} is assigned to ${companyName(companyId)}.`);
      setResults((current) => (current || []).filter((item) => item.phone !== number.phone));
      await onChanged();
    } catch (err) {
      toast.error('Couldn’t buy the number', err.message);
    } finally {
      setBuying('');
    }
  };

  return (
    <Panel
      className="mb-4"
      icon={<ShoppingCart size={16} />}
      title="Buy a new number"
      subtitle="Twilio charges the number’s monthly rent to your account."
    >
      {!twilioReady ? (
        <Callout tone="neutral">Connect Twilio first — number search uses your Twilio account.</Callout>
      ) : (
        <div className="d-flex flex-column gap-4">
          {country === 'IN' && (
            <Callout tone="warn" title="Indian numbers need paperwork">
              Twilio only sells Indian numbers to accounts with an approved regulatory bundle. If nothing shows up, buy the number in the Twilio Console and use “Import” above.
            </Callout>
          )}
          <div className="d-flex flex-wrap align-items-end gap-3">
            <Field label="Country">
              <ChoiceChips ariaLabel="Country" options={COUNTRIES} value={country} onChange={setCountry} />
            </Field>
            <Field label="Type">
              <SegmentedControl size="sm" ariaLabel="Number type" options={NUMBER_TYPES} value={numberType} onChange={setNumberType} />
            </Field>
            <Field label="Contains digits" htmlFor="number-contains">
              <input id="number-contains" className="cc-input cc-input--sm" style={{ width: 150 }} value={contains} onChange={(e) => setContains(e.target.value.replace(/[^\d*]/g, ''))} placeholder="e.g. 80" />
            </Field>
            <Button icon={<Search size={15} />} onClick={search} loading={searching}>Search numbers</Button>
          </div>
          {searchError && <Callout tone="danger">{searchError}</Callout>}
          <AnimatePresence>
            {results !== null && !searchError && (
              <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0, transition: { duration: 0.35, ease: EASE_OUT } }} exit={{ opacity: 0 }}>
                {results.length === 0 ? (
                  <EmptyState compact art="search" title="No numbers found" description="Try another type, remove the digits filter, or pick another country." />
                ) : (
                  <div className="cc-table-wrap">
                    <table className="cc-table">
                      <thead>
                        <tr>
                          <th>Number</th>
                          <th>Area</th>
                          <th>Monthly rent</th>
                          <th>Paperwork</th>
                          <th className="is-right">Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {results.map((number) => (
                          <tr key={number.phone}>
                            <td className="cc-cell-primary cc-mono">{number.phone}</td>
                            <td className="cc-muted">{[number.locality, number.region].filter(Boolean).join(', ') || '-'}</td>
                            <td className="cc-muted">{number.monthly_cost || '-'}</td>
                            <td className="cc-muted">{number.address_requirements && number.address_requirements !== 'none' ? `Needs ${number.address_requirements} address` : 'None'}</td>
                            <td className="is-right">
                              <Button
                                variant="secondary"
                                size="sm"
                                icon={<ShoppingCart size={13} />}
                                onClick={() => buy(number)}
                                loading={buying === number.phone}
                                disabled={!companyId}
                                title={companyId ? `Buy for ${companyName(companyId)}` : 'Pick a company at the top first'}
                              >
                                Buy
                              </Button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}
    </Panel>
  );
}

/* ── Test call ───────────────────────────────────────────────────── */

const TEST_CALL_STEPS = ['queued', 'ringing', 'in-progress', 'completed'];

function TestCallPanel({ status, numbers, agents, companyId, companyName, toast }) {
  const companyNumbers = useMemo(
    () => numbers.filter((number) => String(number.provider || 'twilio').toLowerCase() === 'twilio' && (!companyId || number.client_id === companyId)),
    [numbers, companyId],
  );
  const companyAgents = useMemo(
    () => agents.filter((agent) => !companyId || !agent.client_id || agent.client_id === companyId),
    [agents, companyId],
  );
  const [numberId, setNumberId] = useState('');
  const [agentId, setAgentId] = useState('');
  const [toNumber, setToNumber] = useState('');
  const [placing, setPlacing] = useState(false);
  const [call, setCall] = useState(null);
  const pollRef = useRef(null);
  const stopPolling = useCallback(() => window.clearInterval(pollRef.current), []);

  useEffect(() => stopPolling, [stopPolling]);

  const country = status?.default_country || 'IN';
  const preview = toNumber.trim() ? normalizePhone(toNumber, country) : null;
  const ready = Boolean(status?.configured && status?.webhook?.public && status?.account?.ok !== false);

  const poll = (callId) => {
    stopPolling();
    pollRef.current = window.setInterval(async () => {
      try {
        const res = await fetch(`${API}/api/telephony/calls/${callId}`);
        if (!res.ok) return;
        const latest = await res.json();
        setCall(latest);
        if (!ACTIVE_CALL_STATUSES.includes(latest.status)) stopPolling();
      } catch {
        // keep polling; the next tick may succeed
      }
    }, 1500);
  };

  const placeCall = async () => {
    if (!preview) {
      toast.error('Check the number', 'Enter the full phone number, for example +91 98765 43210.');
      return;
    }
    setPlacing(true);
    setCall(null);
    try {
      const res = await postJson(`${API}/api/telephony/test-call`, {
        toNumber: preview,
        clientId: companyId || null,
        numberId: numberId || null,
        agentId: agentId || null,
      });
      if (!res.ok) throw new Error(await errorMessage(res, 'The test call could not be placed.'));
      const body = await res.json();
      setCall({ id: body.callId, status: 'queued', to_number: body.toNumber, from_number: body.fromNumber });
      poll(body.callId);
    } catch (err) {
      toast.error('Test call failed', err.message);
    } finally {
      setPlacing(false);
    }
  };

  const meta = call ? callStatusMeta(call.status, call.outcome) : null;
  const reached = call ? TEST_CALL_STEPS.indexOf(call.status === 'initiated' ? 'queued' : call.status) : -1;

  return (
    <Panel
      className="mb-4"
      icon={<PhoneOutgoing size={16} />}
      title="Place a test call"
      subtitle={`Rings a phone you choose with the real agent${companyId ? ` for ${companyName(companyId)}` : ''} — the quickest end-to-end check after adding your keys.`}
    >
      {!ready ? (
        <Callout tone="neutral">Finish the Twilio connection steps above to enable test calls.</Callout>
      ) : (
        <div className="d-flex flex-column gap-4">
          <div className="row g-3">
            <div className="col-md-4">
              <Field label="Call from" htmlFor="test-from" hint={companyNumbers.length ? undefined : 'No number for this company — the platform default (TWILIO_FROM_NUMBER) is used if set.'}>
                <select id="test-from" className="cc-select" value={numberId} onChange={(e) => setNumberId(e.target.value)}>
                  <option value="">{companyNumbers.length ? 'Company default number' : 'Platform default'}</option>
                  {companyNumbers.map((number) => <option key={number.id} value={number.id}>{number.phone}</option>)}
                </select>
              </Field>
            </div>
            <div className="col-md-4">
              <Field label="Agent" htmlFor="test-agent">
                <select id="test-agent" className="cc-select" value={agentId} onChange={(e) => setAgentId(e.target.value)}>
                  <option value="">Company’s assigned agent</option>
                  {companyAgents.map((agent) => <option key={agent.id} value={agent.id}>{agent.name || agent.id}</option>)}
                </select>
              </Field>
            </div>
            <div className="col-md-4">
              <Field
                label="Phone to ring"
                htmlFor="test-to"
                hint={toNumber.trim() ? (preview ? `Will dial ${preview}` : 'Not a valid phone number yet') : 'Your own phone works best.'}
              >
                <input id="test-to" className="cc-input cc-input--mono" value={toNumber} onChange={(e) => setToNumber(e.target.value)} placeholder="+91 98765 43210" />
              </Field>
            </div>
          </div>
          <div className="d-flex flex-wrap align-items-center gap-3">
            <Button icon={<PhoneCall size={15} />} onClick={placeCall} loading={placing} disabled={!preview || (call && ACTIVE_CALL_STATUSES.includes(call.status))}>
              Call now
            </Button>
            {status?.account?.trial && <span className="cc-muted" style={{ fontSize: 12.5 }}>Trial account: the phone must be verified in Twilio.</span>}
          </div>
          {call && (
            <div className="cc-callprogress" aria-live="polite">
              <ol className="cc-callprogress__steps">
                {TEST_CALL_STEPS.map((step, index) => (
                  <li key={step} className={index <= reached ? 'is-done' : ''}>{callStatusMeta(step).label}</li>
                ))}
              </ol>
              <div className="d-flex flex-wrap align-items-center gap-2">
                <Badge tone={meta.tone} dot>{call.status_label || meta.label}</Badge>
                <span className="cc-muted cc-mono" style={{ fontSize: 12.5 }}>{call.from_number} → {call.to_number}</span>
                {call.duration_s > 0 && <span className="cc-muted" style={{ fontSize: 12.5 }}><Clock size={12} /> {formatDuration(call.duration_s)}</span>}
              </div>
              {call.error_message && <Callout tone="danger" className="mt-2">{call.error_message}</Callout>}
              {!ACTIVE_CALL_STATUSES.includes(call.status) && call.status === 'completed' && (
                <div className="cc-muted mt-2" style={{ fontSize: 12.5 }}>The transcript and recording are in Call Logs under “Test calls”.</div>
              )}
            </div>
          )}
        </div>
      )}
    </Panel>
  );
}

/* ── Usage ───────────────────────────────────────────────────────── */

function UsagePanel({ companyId, companyName }) {
  const [days, setDays] = useState('30');
  const [usage, setUsage] = useState(null);

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams({ days });
    if (companyId) params.set('clientId', companyId);
    fetch(`${API}/api/telephony/usage?${params.toString()}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (active) setUsage(json || { companies: [], totals: {} });
      })
      .catch(() => {
        if (active) setUsage({ companies: [], totals: {} });
      });
    return () => {
      active = false;
    };
  }, [days, companyId]);

  const rows = usage?.companies || [];
  return (
    <Panel
      flush
      icon={<BarChart3 size={16} />}
      title="Usage by company"
      subtitle="Billed minutes round each call up to the next minute, the way carriers charge."
      actions={(
        <SegmentedControl
          size="sm"
          ariaLabel="Usage period"
          value={days}
          onChange={setDays}
          options={[{ value: '7', label: '7 days' }, { value: '30', label: '30 days' }, { value: '90', label: '90 days' }]}
        />
      )}
    >
      {usage === null ? (
        <SkeletonRows rows={2} columns={6} />
      ) : rows.length === 0 ? (
        <EmptyState compact art="chart" title="No live calls yet" description="Usage appears here once campaigns or test calls go through Twilio." />
      ) : (
        <div className="cc-table-wrap">
          <table className="cc-table">
            <thead>
              <tr>
                <th>Company</th>
                <th className="is-right">Calls</th>
                <th className="is-right">Answered</th>
                <th className="is-right">Unanswered</th>
                <th className="is-right">Failed</th>
                <th className="is-right">Talk time</th>
                <th className="is-right">Billed min</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.client_id || 'platform'}>
                  <td className="cc-cell-primary">{row.client_name || (row.client_id ? companyName(row.client_id) : 'Platform (no company)')}</td>
                  <td className="is-right cc-num">{row.calls}</td>
                  <td className="is-right cc-num">{row.connected}</td>
                  <td className="is-right cc-num">{row.unanswered}</td>
                  <td className="is-right cc-num">{row.failed}</td>
                  <td className="is-right cc-num">{formatMinutes(row.seconds)} min</td>
                  <td className="is-right cc-num cc-strong">{row.billed_minutes}</td>
                </tr>
              ))}
            </tbody>
            {rows.length > 1 && (
              <tfoot>
                <tr>
                  <td className="cc-strong">Total</td>
                  <td className="is-right cc-num">{usage.totals.calls}</td>
                  <td className="is-right cc-num">{usage.totals.connected}</td>
                  <td className="is-right cc-num">{usage.totals.unanswered}</td>
                  <td className="is-right cc-num">{usage.totals.failed}</td>
                  <td className="is-right cc-num">{formatMinutes(usage.totals.seconds)} min</td>
                  <td className="is-right cc-num cc-strong">{usage.totals.billed_minutes}</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      )}
      <div className="px-4 py-3 cc-muted" style={{ fontSize: 12, borderTop: '1px solid var(--line)' }}>
        <Webhook size={12} /> Twilio’s own invoice is the source of truth for cost; use these minutes to bill each company.
      </div>
    </Panel>
  );
}
