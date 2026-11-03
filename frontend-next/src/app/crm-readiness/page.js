'use client';
import { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { ArrowRight, FlaskConical, Radar, Rocket, ShieldCheck, Search } from 'lucide-react';
import DashboardLayout from '@/components/DashboardLayout';
import { useAuth } from '@/context/AuthContext';
import {
  Badge, Button, EmptyState, EtchedArt, Field, PageHeader, Panel, Stagger, StaggerItem,
} from '@/components/ui';

const CRM_READINESS_UI_ENABLED = process.env.NEXT_PUBLIC_CRM_READINESS_UI_ENABLED === 'true';

function valueText(value) {
  if (value === true) return 'Yes';
  if (value === false) return 'No';
  if (value === null || value === undefined || value === '') return 'None';
  return String(value);
}

function gateStatus(gate, payload) {
  if (!gate) return { label: 'Waiting', tone: 'outline' };
  if (gate.error) {
    return {
      label: gate.status === 403 ? 'Disabled' : 'Blocked',
      tone: gate.status === 403 ? 'warn' : 'danger',
    };
  }
  const readiness = payload?.readiness || {};
  const execution = payload?.execution || {};
  if (execution.canary_manifest_ready || execution.sandbox_ready || payload?.future_live_prerequisites_met) {
    return { label: 'Ready', tone: 'live' };
  }
  if ((readiness.blockers || []).length > 0) return { label: 'Blocked', tone: 'danger' };
  return { label: 'Checked', tone: 'ink' };
}

function GatePanel({ step, title, description, icon, gate, payloadKey, loading }) {
  const payload = gate?.data?.[payloadKey];
  const status = gateStatus(gate, payload);
  const blockers = payload?.readiness?.blockers || [];
  const safety = payload?.safety || {};
  const approval = payload?.approval || {};
  const execution = payload?.execution || {};

  return (
    <Panel
      className="h-100"
      icon={icon}
      title={<span className="d-inline-flex align-items-center gap-2"><span className="cc-label">Gate {step}</span>{title}</span>}
      subtitle={description}
      actions={<Badge tone={status.tone} dot size="lg">{loading ? 'Checking' : status.label}</Badge>}
    >
      {gate?.error ? (
        <div className="cc-muted" style={{ fontSize: 13.5 }}>{gate.error}</div>
      ) : payload ? (
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>
          <dl className="cc-kv mb-3">
            {[
              ['Provider', valueText(payload.provider)],
              ['Object', valueText(payload.object_type)],
              ['Approval', valueText(approval.approval_status)],
              ['Records', valueText(payload.record_count ?? payload.canary?.available_record_count)],
            ].map(([key, value]) => (
              <div key={key} className="cc-kv__row" style={{ fontSize: 13 }}>
                <dt className="cc-kv__key fw-normal">{key}</dt>
                <dd className="cc-kv__value mb-0">{value}</dd>
              </div>
            ))}
          </dl>

          <div className="cc-label mb-2">Safety guarantees</div>
          <div className="d-flex flex-wrap gap-1 mb-3">
            {[
              ['Network', safety.network_call_performed],
              ['Provider sent', safety.sent_to_provider],
              ['Payload shown', safety.provider_payload_included],
              ['Body shown', safety.request_body_included],
              ['Credentials shown', safety.credential_value_included],
              ['Dispatch', execution.dispatch_allowed],
            ].map(([label, value]) => (
              <Badge key={label} tone={value === true ? 'warn' : 'outline'}>{label}: {valueText(value)}</Badge>
            ))}
          </div>

          {blockers.length > 0 && (
            <>
              <div className="cc-label mb-2" style={{ color: 'var(--warn-700)' }}>Blockers</div>
              <div className="d-flex flex-wrap gap-1">
                {blockers.map((blocker) => <Badge key={blocker} tone="warn">{blocker}</Badge>)}
              </div>
            </>
          )}
        </motion.div>
      ) : (
        <div className="d-flex align-items-center gap-3 cc-muted" style={{ fontSize: 13 }}>
          <span className="cc-faint"><EtchedArt name="chart" size={52} /></span>
          {loading ? 'Running this gate…' : 'No check loaded.'}
        </div>
      )}
    </Panel>
  );
}

export default function CRMReadinessPage() {
  const { activeClient, user } = useAuth();
  const [clientId, setClientId] = useState(activeClient || '');
  const [outboxId, setOutboxId] = useState('');
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState({});
  const API = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';

  const headers = useMemo(() => ({
    'X-Tenant-Id': clientId,
    'X-User-Email': user?.email || '',
  }), [clientId, user?.email]);

  const fetchGate = async (key, path) => {
    const res = await fetch(`${API}${path}`, { method: 'GET', headers });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { key, status: res.status, error: body.detail || 'Request failed' };
    }
    return { key, status: res.status, data: body };
  };

  const loadReadiness = async (event) => {
    event.preventDefault();
    const cleanOutboxId = outboxId.trim();
    const cleanClientId = clientId.trim();
    if (!cleanOutboxId || !cleanClientId) return;

    setLoading(true);
    setResults({});
    const query = `clientId=${encodeURIComponent(cleanClientId)}`;
    const gates = await Promise.all([
      fetchGate('live', `/api/crm/outbox/${encodeURIComponent(cleanOutboxId)}/live-readiness?${query}`),
      fetchGate('sandbox', `/api/crm/outbox/${encodeURIComponent(cleanOutboxId)}/provider-sandbox?${query}`),
      fetchGate('canary', `/api/crm/outbox/${encodeURIComponent(cleanOutboxId)}/dispatch-canary?${query}`),
    ]);
    setResults(Object.fromEntries(gates.map((gate) => [gate.key, gate])));
    setLoading(false);
  };

  if (user?.role !== 'admin') {
    return (
      <DashboardLayout>
        <Panel>
          <EmptyState art="lock" title="CRM readiness access restricted" description="CRM rollout checks are available only to platform admins." />
        </Panel>
      </DashboardLayout>
    );
  }

  if (!CRM_READINESS_UI_ENABLED) {
    return (
      <DashboardLayout>
        <Panel>
          <EmptyState art="document" title="CRM readiness UI disabled" description="Enable NEXT_PUBLIC_CRM_READINESS_UI_ENABLED to view CRM rollout checks." />
        </Panel>
      </DashboardLayout>
    );
  }

  return (
    <DashboardLayout>
      <PageHeader
        eyebrow="Manage"
        title="CRM"
        accent="readiness"
        description="Read-only rollout gates for approved CRM outbox items. Each check inspects configuration only — nothing is sent to your CRM."
        actions={<Badge tone="outline" size="lg"><ShieldCheck size={12} /> No external dispatch</Badge>}
      />

      <form className="cc-panel p-4 mb-4" onSubmit={loadReadiness}>
        <div className="row g-3 align-items-end">
          <div className="col-md-4">
            <Field label="Client ID" htmlFor="crm-client">
              <input id="crm-client" className="cc-input cc-input--mono" value={clientId} onChange={(event) => setClientId(event.target.value)} placeholder="client-1" />
            </Field>
          </div>
          <div className="col-md-5">
            <Field label="Outbox ID" htmlFor="crm-outbox">
              <input id="crm-outbox" className="cc-input cc-input--mono" value={outboxId} onChange={(event) => setOutboxId(event.target.value)} placeholder="crm outbox id" />
            </Field>
          </div>
          <div className="col-md-3 d-grid">
            <Button type="submit" size="lg" icon={<Search size={15} />} loading={loading} disabled={!clientId.trim() || !outboxId.trim()}>
              {loading ? 'Checking' : 'Check gates'}
            </Button>
          </div>
        </div>
        <div className="d-flex flex-wrap align-items-center gap-2 mt-3 cc-muted" style={{ fontSize: 12.5 }}>
          Gates run in order: <Badge tone="neutral">Live readiness</Badge><ArrowRight size={12} />
          <Badge tone="neutral">Provider sandbox</Badge><ArrowRight size={12} /><Badge tone="neutral">Dispatch canary</Badge>
        </div>
      </form>

      <Stagger className="row g-4">
        <StaggerItem className="col-lg-4">
          <GatePanel step="1" icon={<Radar size={16} />} title="Live readiness" description="Credentials, mapping and approval state." gate={results.live} payloadKey="readiness" loading={loading} />
        </StaggerItem>
        <StaggerItem className="col-lg-4">
          <GatePanel step="2" icon={<FlaskConical size={16} />} title="Provider sandbox" description="Dry-run against the provider sandbox." gate={results.sandbox} payloadKey="provider_sandbox" loading={loading} />
        </StaggerItem>
        <StaggerItem className="col-lg-4">
          <GatePanel step="3" icon={<Rocket size={16} />} title="Dispatch canary" description="Canary manifest before any real dispatch." gate={results.canary} payloadKey="dispatch_canary" loading={loading} />
        </StaggerItem>
      </Stagger>
    </DashboardLayout>
  );
}
