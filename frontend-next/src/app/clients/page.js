'use client';
import { useState, useEffect, useMemo } from 'react';
import { Bot, Building2, Copy, Mail, Play, Plus, Search, Settings2 } from 'lucide-react';
import DashboardLayout from '@/components/DashboardLayout';
import { useAuth } from '@/context/AuthContext';
import {
  Avatar, Badge, Button, ButtonLink, Callout, Drawer, EmptyState, Field, KeyValue, Modal, PageHeader, Panel,
  Skeleton, Stagger, StaggerItem, useToast,
} from '@/components/ui';

const slugify = (value) => value.toLowerCase().replace(/\s+/g, '-');

export default function ClientsPage() {
  const { user } = useAuth();
  const toast = useToast();
  const [showModal, setShowModal] = useState(false);
  const [clients, setClients] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState('');
  const [managedId, setManagedId] = useState(null);

  const [formData, setFormData] = useState({
    id: '',
    name: '',
    email: '',
    agent: '',
    agentId: ''
  });

  const API = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';

  useEffect(() => {
    fetch(`${API}/api/clients`)
      .then(r => r.ok ? r.json() : [])
      .then(data => {
        // Merge with clientProfile if needed, or just use DB data
        // For now, let's just use DB data but add initials for UI
        const dataArray = Array.isArray(data) ? data : [];
        const formatted = dataArray.map(c => ({
          ...c,
          initials: c.name ? c.name.substring(0, 2).toUpperCase() : '??',
          agent: c.agentName || 'None',
          agentId: c.agentId || 'none'
        }));
        setClients(formatted);
        setLoading(false);
      })
      .catch(e => {
        console.error("Failed to load clients", e);
        setLoading(false);
      });
  }, [API]);

  const handleCreate = async (e) => {
    e.preventDefault();
    if (!formData.id || !formData.name) return;

    setSaving(true);
    try {
      const payload = {
        id: slugify(formData.id),
        name: formData.name,
        email: formData.email.trim().toLowerCase(),
        agentName: formData.agent || 'Default',
        agentId: formData.agentId || 'default'
      };

      const res = await fetch(`${API}/api/clients`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      if (res.ok) {
        const saved = await res.json();
        setClients([...clients, {
          ...saved,
          initials: saved.name.substring(0, 2).toUpperCase(),
          agent: saved.agentName,
          agentId: saved.agentId
        }]);
        setShowModal(false);
        setFormData({ id: '', name: '', email: '', agent: '', agentId: '' });
        toast.success('Client added', `${saved.name} can now sign in with ${saved.email || 'their assigned email'}.`);
      } else {
        const body = await res.json().catch(() => ({}));
        toast.error('Could not save client', body.detail || `The server responded with HTTP ${res.status}.`);
      }
    } catch (err) {
      console.error("Failed to create client", err);
      toast.error('Could not save client', 'Check that the backend is reachable and try again.');
    } finally {
      setSaving(false);
    }
  };

  const copyId = async (id) => {
    try {
      await navigator.clipboard.writeText(id);
      toast.success('Client ID copied', id);
    } catch {
      toast.error('Copy failed', 'Your browser blocked clipboard access.');
    }
  };

  const visibleClients = useMemo(() => {
    const needle = search.trim().toLowerCase();
    if (!needle) return clients;
    return clients.filter((client) => [client.name, client.id, client.email, client.agent]
      .some((value) => String(value || '').toLowerCase().includes(needle)));
  }, [clients, search]);

  const managed = clients.find((client) => client.id === managedId) || null;
  const testableAgent = (client) => client?.agentId && !['none', 'default'].includes(client.agentId);

  return (
    <DashboardLayout>
      <PageHeader
        eyebrow="Manage"
        title="Clients"
        description="Manage customer accounts and access — each client maps to a login email and a default voice agent."
        actions={user?.role === 'admin' && (
          <Button icon={<Plus size={15} />} onClick={() => setShowModal(true)}>Add client</Button>
        )}
      />

      {!loading && clients.length > 0 && (
        <div className="d-flex flex-wrap align-items-center justify-content-between gap-3 mb-4">
          <span className="cc-muted" style={{ fontSize: 13.5 }}>
            <span className="cc-strong">{clients.length}</span> client account{clients.length === 1 ? '' : 's'}
          </span>
          <div className="cc-input-group" style={{ width: 280, maxWidth: '100%' }}>
            <span className="cc-input-group__icon"><Search size={15} /></span>
            <input className="cc-input cc-input--sm" placeholder="Search name, ID, email or agent" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search clients" />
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
                  <div className="flex-grow-1 d-flex flex-column gap-2"><Skeleton width="65%" /><Skeleton width="40%" height={10} /></div>
                </div>
                <Skeleton height={10} /><Skeleton height={10} width="70%" />
              </div>
            </div>
          ))}
        </div>
      ) : clients.length === 0 ? (
        <Panel>
          <EmptyState
            art="inbox"
            title="Client directory"
            description="No clients added yet. Add a client to give them a login and a default voice agent."
            actions={user?.role === 'admin' && <Button icon={<Plus size={15} />} onClick={() => setShowModal(true)}>Add client</Button>}
          />
        </Panel>
      ) : visibleClients.length === 0 ? (
        <Panel>
          <EmptyState compact art="search" title="No clients match" description="Try a different name, email or agent." />
        </Panel>
      ) : (
        <Stagger className="row g-4">
          {visibleClients.map((client) => (
            <StaggerItem key={client.id} className="col-md-6 col-xl-4">
              <article className="cc-panel cc-panel--hover h-100 d-flex flex-column">
                <div className="p-4">
                  <div className="d-flex align-items-center gap-3 mb-3">
                    <Avatar initials={client.initials} size="lg" square tone="ink" />
                    <div style={{ minWidth: 0 }}>
                      <h3 className="cc-truncate mb-0" style={{ fontSize: 16 }}>{client.name}</h3>
                      <div className="cc-mono cc-muted cc-truncate" style={{ fontSize: 11.5 }}>ID: {client.id}</div>
                    </div>
                  </div>
                  <dl className="cc-kv mb-0">
                    <div className="cc-kv__row" style={{ fontSize: 13 }}>
                      <dt className="cc-kv__key fw-normal d-flex align-items-center gap-2"><Mail size={13} /> Email</dt>
                      <dd className="cc-kv__value mb-0 cc-truncate">{client.email || '—'}</dd>
                    </div>
                    <div className="cc-kv__row" style={{ fontSize: 13 }}>
                      <dt className="cc-kv__key fw-normal d-flex align-items-center gap-2"><Bot size={13} /> Default agent</dt>
                      <dd className="cc-kv__value mb-0 cc-truncate" title={`${client.agent} (${client.agentId})`}>{client.agent} <span className="cc-faint cc-mono" style={{ fontSize: 11 }}>({client.agentId})</span></dd>
                    </div>
                    <div className="cc-kv__row" style={{ fontSize: 13 }}>
                      <dt className="cc-kv__key fw-normal">Access level</dt>
                      <dd className="cc-kv__value mb-0"><Badge tone="paper">Client</Badge></dd>
                    </div>
                  </dl>
                </div>
                <div className="mt-auto px-4 py-3 d-flex gap-2 flex-wrap" style={{ borderTop: '1px solid var(--line)', background: 'var(--paper-50)', borderRadius: '0 0 20px 20px' }}>
                  <Button variant="secondary" size="sm" icon={<Settings2 size={13} />} onClick={() => setManagedId(client.id)}>Manage</Button>
                  {testableAgent(client) && (
                    <ButtonLink href={`/demo?agentId=${encodeURIComponent(client.agentId)}`} variant="ghost" size="sm" icon={<Play size={11} fill="currentColor" />}>
                      Test agent
                    </ButtonLink>
                  )}
                  <Button variant="ghost" size="sm" icon={<Copy size={13} />} onClick={() => copyId(client.id)} aria-label={`Copy ID for ${client.name}`} title="Copy client ID" className="ms-auto" />
                </div>
              </article>
            </StaggerItem>
          ))}
        </Stagger>
      )}

      <Drawer
        open={Boolean(managed)}
        onClose={() => setManagedId(null)}
        icon={<Building2 size={18} />}
        title={managed?.name || 'Client'}
        subtitle={managed ? `Client ID ${managed.id}` : ''}
        footer={managed && (
          <>
            <Button variant="secondary" icon={<Copy size={14} />} onClick={() => copyId(managed.id)}>Copy ID</Button>
            {testableAgent(managed) && (
              <ButtonLink href={`/demo?agentId=${encodeURIComponent(managed.agentId)}`} icon={<Play size={12} fill="currentColor" />}>
                Test default agent
              </ButtonLink>
            )}
          </>
        )}
      >
        {managed && (
          <div className="d-flex flex-column gap-4">
            <div className="d-flex align-items-center gap-3">
              <Avatar initials={managed.initials} size="xl" square tone="ink" />
              <div>
                <div className="cc-strong" style={{ fontSize: 18 }}>{managed.name}</div>
                <Badge tone="paper">Client access</Badge>
              </div>
            </div>
            <KeyValue
              rows={[
                ['Client ID (login slug)', <span key="id" className="cc-mono">{managed.id}</span>],
                ['User email', managed.email || '—'],
                ['Default agent', managed.agent],
                ['Agent ID map', <span key="agent" className="cc-mono">{managed.agentId}</span>],
              ]}
            />
            <Callout tone="info">
              The client signs in with this email and lands on their own dashboard, scoped to this client ID. Agent assignments are
              matched by email on the Voice Agents page.
            </Callout>
          </div>
        )}
      </Drawer>

      <Modal
        open={showModal}
        onClose={() => setShowModal(false)}
        icon={<Building2 size={18} />}
        title="Add new client"
        subtitle="Creates a client record the platform can match to a login email."
        dismissible={!saving}
        footer={(
          <>
            <Button variant="secondary" onClick={() => setShowModal(false)} disabled={saving}>Cancel</Button>
            <Button type="submit" form="client-form" loading={saving}>Save client</Button>
          </>
        )}
      >
        <form id="client-form" onSubmit={handleCreate} className="d-flex flex-column gap-3">
          <Field label="Company / client name" htmlFor="client-name" required>
            <input
              id="client-name"
              type="text"
              className="cc-input"
              required
              value={formData.name}
              onChange={e => setFormData({...formData, name: e.target.value, id: slugify(e.target.value)})}
              placeholder="e.g. Acme Corp"
            />
          </Field>

          <Field label="Client ID (login slug)" htmlFor="client-id" required hint="Generated from the name — edit if you need a specific slug.">
            <input
              id="client-id"
              type="text"
              className="cc-input cc-input--mono"
              required
              value={formData.id}
              onChange={e => setFormData({...formData, id: e.target.value})}
              placeholder="e.g. acme-corp"
            />
          </Field>

          <Field label="User email" htmlFor="client-email">
            <input
              id="client-email"
              type="email"
              className="cc-input"
              value={formData.email}
              onChange={e => setFormData({...formData, email: e.target.value})}
              placeholder="client@example.com"
            />
          </Field>

          <div className="row g-3">
            <div className="col-md-6">
              <Field label="Default agent name" htmlFor="client-agent">
                <input id="client-agent" type="text" className="cc-input" value={formData.agent} onChange={e => setFormData({...formData, agent: e.target.value})} placeholder="e.g. Sarah" />
              </Field>
            </div>
            <div className="col-md-6">
              <Field label="Agent ID map" htmlFor="client-agent-id">
                <input id="client-agent-id" type="text" className="cc-input cc-input--mono" value={formData.agentId} onChange={e => setFormData({...formData, agentId: e.target.value})} placeholder="e.g. acme-agent-1" />
              </Field>
            </div>
          </div>

          <Callout tone="info">
            Client records persist in the backend and can be matched by email during agent assignment.
          </Callout>
        </form>
      </Modal>
    </DashboardLayout>
  );
}
