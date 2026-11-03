'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarCheck, ClipboardEdit, Inbox, Mail, Phone, RefreshCw, Search, Sparkles, Trophy } from 'lucide-react';
import DashboardLayout from '@/components/DashboardLayout';
import { useAuth } from '@/context/AuthContext';
import {
  Avatar, Badge, Button, Drawer, EmptyState, Field, KeyValue, PageHeader, Panel, SegmentedControl, SkeletonRows,
  StatCard, Stagger, StaggerItem, Callout, useToast,
} from '@/components/ui';

const API = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';

async function getAdminIdToken(firebaseUser, currentRole) {
  if (currentRole !== 'admin' || !firebaseUser || typeof firebaseUser.getIdToken !== 'function') return null;
  try {
    return await firebaseUser.getIdToken();
  } catch (error) {
    console.error('Demo requests auth token unavailable', error);
    return null;
  }
}

function adminAuthHeaders(token) {
  return token ? { Authorization: `Bearer ${token}` } : {};
}

const STATUS_OPTIONS = ['New', 'Contacted', 'Demo Scheduled', 'Converted', 'Closed'];

const STATUS_TONES = {
  New: 'warn',
  Contacted: 'ink',
  'Demo Scheduled': 'paper',
  Converted: 'live',
  Closed: 'neutral',
};

function formatDate(dateStr) {
  try {
    const date = new Date(dateStr);
    return date.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' }) + ' ' +
           date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return dateStr;
  }
}

function dateParts(dateStr) {
  const date = new Date(dateStr);
  if (Number.isNaN(date.getTime())) return [String(dateStr || '—'), ''];
  return [
    date.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' }),
    date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
  ];
}

function StatusSelect({ request, updatingId, onChange }) {
  return (
    <div className="d-inline-flex align-items-center gap-2">
      <select
        className="cc-select cc-select--sm"
        style={{ width: 150 }}
        value={request.status || 'New'}
        onChange={(e) => onChange(request.id, e.target.value)}
        disabled={updatingId === request.id}
        aria-label={`Status for ${request.name}`}
      >
        {STATUS_OPTIONS.map((opt) => (
          <option key={opt} value={opt}>{opt}</option>
        ))}
      </select>
      {updatingId === request.id && <span className="cc-spinner cc-spinner--sm" role="status" aria-label="Updating" />}
    </div>
  );
}

export default function DemoRequestsAdmin() {
  const { currentRole, loading: authLoading, firebaseUser } = useAuth();
  const toast = useToast();
  const [requests, setRequests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // Filtering & Search
  const [selectedStatusTab, setSelectedStatusTab] = useState('All');
  const [searchQuery, setSearchQuery] = useState('');

  // Status updating indicator
  const [updatingId, setUpdatingId] = useState(null);
  const [openId, setOpenId] = useState(null);

  const fetchRequests = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const token = await getAdminIdToken(firebaseUser, currentRole);
      const res = await fetch(`${API}/api/demo-requests`, {
        headers: adminAuthHeaders(token),
      });
      if (!res.ok) {
        throw new Error(`Failed to load requests (HTTP ${res.status})`);
      }
      const data = await res.json();
      setRequests(Array.isArray(data) ? data : []);
    } catch (err) {
      console.error(err);
      setError(err.message || 'Failed to fetch demo requests.');
    } finally {
      setLoading(false);
    }
  }, [currentRole, firebaseUser]);

  useEffect(() => {
    if (!authLoading && currentRole === 'admin') {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      fetchRequests();
    }
  }, [authLoading, currentRole, fetchRequests]);

  const handleStatusChange = async (requestId, newStatus) => {
    setUpdatingId(requestId);
    try {
      const token = await getAdminIdToken(firebaseUser, currentRole);
      const res = await fetch(`${API}/api/demo-requests/${requestId}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          ...adminAuthHeaders(token),
        },
        body: JSON.stringify({ status: newStatus }),
      });

      if (!res.ok) {
        throw new Error('Failed to update status.');
      }

      // Update local state
      setRequests((prev) =>
        prev.map((req) => (req.id === requestId ? { ...req, status: newStatus } : req))
      );
      toast.success('Status updated', `Request moved to “${newStatus}”.`);
    } catch (err) {
      toast.error('Error updating status', err.message || 'Error updating status.');
    } finally {
      setUpdatingId(null);
    }
  };

  // Filter requests based on selected tab and search query
  const filteredRequests = useMemo(() => {
    return requests.filter((req) => {
      const matchesTab = selectedStatusTab === 'All' || req.status === selectedStatusTab;

      const query = searchQuery.toLowerCase().trim();
      const matchesSearch = !query ||
        (req.name || '').toLowerCase().includes(query) ||
        (req.email || '').toLowerCase().includes(query) ||
        (req.company || '').toLowerCase().includes(query) ||
        (req.industry || '').toLowerCase().includes(query) ||
        (req.use_case || '').toLowerCase().includes(query);

      return matchesTab && matchesSearch;
    });
  }, [requests, selectedStatusTab, searchQuery]);

  const counts = useMemo(() => requests.reduce((acc, req) => {
    const status = req.status || 'New';
    acc[status] = (acc[status] || 0) + 1;
    return acc;
  }, {}), [requests]);

  const opened = requests.find((req) => req.id === openId) || null;

  // Access guard
  if (!authLoading && currentRole !== 'admin') {
    return (
      <DashboardLayout>
        <Panel>
          <EmptyState art="lock" title="Admin access required" description="Custom Demo Requests dashboard is available only to platform administrators." />
        </Panel>
      </DashboardLayout>
    );
  }

  return (
    <DashboardLayout>
      <PageHeader
        eyebrow="Manage"
        title="Custom"
        accent="demo requests"
        description="Follow up and update the lifecycle of custom voice agent requests — from the landing page and from client dashboards."
        actions={(
          <Button variant="secondary" icon={<RefreshCw size={14} />} onClick={fetchRequests} loading={loading}>
            {loading ? 'Refreshing' : 'Refresh list'}
          </Button>
        )}
      />

      {error && <Callout tone="danger" className="mb-3">{error}</Callout>}

      <Stagger className="row g-3 mb-4">
        <StaggerItem className="col-6 col-xl-3">
          <StatCard label="All requests" value={requests.length} icon={<Inbox size={17} />} loading={loading && !requests.length} />
        </StaggerItem>
        <StaggerItem className="col-6 col-xl-3">
          <StatCard label="Awaiting contact" value={counts.New || 0} icon={<Sparkles size={17} />} tone="ink" sub="Status: New" loading={loading && !requests.length} />
        </StaggerItem>
        <StaggerItem className="col-6 col-xl-3">
          <StatCard label="In progress" value={(counts.Contacted || 0) + (counts['Demo Scheduled'] || 0)} icon={<CalendarCheck size={17} />} sub="Contacted or demo scheduled" loading={loading && !requests.length} />
        </StaggerItem>
        <StaggerItem className="col-6 col-xl-3">
          <StatCard label="Converted" value={counts.Converted || 0} icon={<Trophy size={17} />} tone="live" sub={requests.length ? `${Math.round(((counts.Converted || 0) / requests.length) * 100)}% of all requests` : 'No requests yet'} loading={loading && !requests.length} />
        </StaggerItem>
      </Stagger>

      <Panel
        flush
        icon={<ClipboardEdit size={16} />}
        title="Request pipeline"
        subtitle={`${filteredRequests.length} of ${requests.length} shown`}
        actions={(
          <div className="cc-input-group" style={{ width: 280, maxWidth: '100%' }}>
            <span className="cc-input-group__icon"><Search size={15} /></span>
            <input
              type="text"
              className="cc-input cc-input--sm"
              placeholder="Search by name, company, email..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              aria-label="Search requests"
            />
          </div>
        )}
      >
        <div className="px-4 py-3" style={{ borderBottom: '1px solid var(--line)' }}>
          <SegmentedControl
            size="sm"
            ariaLabel="Status filter"
            value={selectedStatusTab}
            onChange={setSelectedStatusTab}
            options={['All', ...STATUS_OPTIONS].map((tab) => ({
              value: tab,
              label: tab,
              count: tab === 'All' ? requests.length : counts[tab] || 0,
            }))}
          />
        </div>

        {loading && requests.length === 0 ? (
          <SkeletonRows rows={4} columns={5} />
        ) : filteredRequests.length === 0 ? (
          <EmptyState
            compact
            art="inbox"
            title={requests.length === 0 ? 'No requests yet' : 'No matching custom requests found'}
            description={requests.length === 0
              ? 'Requests submitted from the landing page or a client dashboard will land here.'
              : 'Try another status or clear the search.'}
          />
        ) : (
          <div className="cc-table-wrap">
            <table className="cc-table">
              <thead>
                <tr>
                  <th>Submitted</th>
                  <th>Submitter / company</th>
                  <th>Industry / use case</th>
                  <th>Volume / notes</th>
                  <th>Status</th>
                  <th className="is-right">Lifecycle action</th>
                </tr>
              </thead>
              <tbody>
                {filteredRequests.map((req) => (
                  <tr key={req.id}>
                    <td className="is-nowrap" style={{ fontSize: 12.5 }}>
                      <div style={{ fontWeight: 500 }}>{dateParts(req.created_at || req.id)[0]}</div>
                      <div className="cc-cell-sub">{dateParts(req.created_at || req.id)[1]}</div>
                    </td>
                    <td>
                      <button type="button" className="d-flex align-items-center gap-3 border-0 bg-transparent p-0 text-start" onClick={() => setOpenId(req.id)}>
                        <Avatar name={req.name} size="sm" />
                        <span style={{ minWidth: 0 }}>
                          <span className="cc-cell-primary d-block cc-truncate">{req.name}</span>
                          <span className="cc-cell-sub d-block cc-truncate">{req.email}</span>
                        </span>
                      </button>
                      <div className="mt-2"><Badge tone="outline">{req.company || 'Individual'}</Badge></div>
                    </td>
                    <td>
                      <div className="cc-strong" style={{ fontSize: 13.5 }}>{req.use_case || 'General Outbound Agent'}</div>
                      <div className="cc-cell-sub">Industry: {req.industry || 'Not specified'}</div>
                    </td>
                    <td style={{ maxWidth: 230 }}>
                      <div style={{ fontSize: 13 }}><span className="cc-muted">Est. vol:</span> <span className="cc-strong">{req.monthly_volume || 'N/A'}</span></div>
                      {req.additional_notes ? (
                        <button type="button" className="cc-link cc-truncate d-block mt-1 text-start" style={{ fontSize: 12.5, fontStyle: 'italic', maxWidth: 210 }} title={req.additional_notes} onClick={() => setOpenId(req.id)}>
                          “{req.additional_notes}”
                        </button>
                      ) : (
                        <span className="cc-faint" style={{ fontSize: 12.5, fontStyle: 'italic' }}>No notes</span>
                      )}
                    </td>
                    <td><Badge tone={STATUS_TONES[req.status] || 'neutral'} dot>{req.status || 'New'}</Badge></td>
                    <td className="is-right">
                      <StatusSelect request={req} updatingId={updatingId} onChange={handleStatusChange} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <Drawer
        open={Boolean(opened)}
        onClose={() => setOpenId(null)}
        icon={<ClipboardEdit size={18} />}
        title={opened?.name || 'Request'}
        subtitle={opened ? `${opened.company || 'Individual'} · submitted ${formatDate(opened.created_at || opened.id)}` : ''}
        footer={opened && (
          <>
            {opened.phone && (
              <a className="cc-btn cc-btn--secondary" href={`tel:${opened.phone}`}><Phone size={14} /> Call</a>
            )}
            <a className="cc-btn cc-btn--primary" href={`mailto:${opened.email}?subject=${encodeURIComponent('Your custom AI voice agent request')}`}>
              <Mail size={14} /> Email requester
            </a>
          </>
        )}
      >
        {opened && (
          <div className="d-flex flex-column gap-4">
            <Field label="Lifecycle status">
              <StatusSelect request={opened} updatingId={updatingId} onChange={handleStatusChange} />
            </Field>
            <KeyValue
              rows={[
                ['Email', opened.email],
                ['Phone', opened.phone || '—'],
                ['Company', opened.company || 'Individual'],
                ['Industry', opened.industry || 'Not specified'],
                ['Use case', opened.use_case || 'General Outbound Agent'],
                ['Monthly volume', opened.monthly_volume || 'N/A'],
              ]}
            />
            <div>
              <div className="cc-label mb-2">Additional notes</div>
              {opened.additional_notes ? (
                <div className="cc-tile pattern-ruled" style={{ fontSize: 14, lineHeight: 1.7, whiteSpace: 'pre-wrap' }}>{opened.additional_notes}</div>
              ) : (
                <p className="cc-faint mb-0" style={{ fontSize: 13.5 }}>No notes were added to this request.</p>
              )}
            </div>
          </div>
        )}
      </Drawer>
    </DashboardLayout>
  );
}
