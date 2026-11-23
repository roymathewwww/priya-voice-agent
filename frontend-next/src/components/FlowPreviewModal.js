'use client';

import { useState } from 'react';
import { motion } from 'framer-motion';
import { ArrowRight, ClipboardList, Flag, GitBranch, HelpCircle, MessageSquare, Pencil, Play, Plus, Save, ShieldAlert, Trash2, X } from 'lucide-react';
import {
  Badge, Button, Callout, EtchedArt, Field, Modal, Progress, SegmentedControl, Stagger, StaggerItem,
} from '@/components/ui';

const emptyList = [];

function BadgeList({ values }) {
  const items = values?.length ? values : emptyList;
  if (!items.length) return <span className="cc-faint">None</span>;
  return (
    <div className="d-flex flex-wrap gap-1">
      {items.map((value, index) => (
        <span key={`${value}-${index}`} className="cc-chip"><span>{value}</span></span>
      ))}
    </div>
  );
}

function PathList({ title, items }) {
  return (
    <div className="cc-tile h-100" style={{ background: 'var(--color-white)' }}>
      <div className="cc-tile__label mb-2">{title}</div>
      {items?.length ? (
        <div className="d-flex flex-column gap-2">
          {items.map((item, index) => (
            <div key={`${item.from_node_id}-${item.intent}-${index}`} style={{ fontSize: 13 }}>
              <div className="cc-strong">{item.from_label}</div>
              <div className="cc-muted d-flex align-items-center gap-1 flex-wrap">
                <span className="cc-mono" style={{ fontSize: 11.5 }}>{String(item.intent || '').replaceAll('_', ' ')}</span>
                <ArrowRight size={12} /> {item.target_label}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="cc-faint" style={{ fontSize: 13 }}>No paths</div>
      )}
    </div>
  );
}

function AuditChecklist({ audit }) {
  const website = audit?.website_intelligence;
  if (!website) return null;
  const checklist = website.review_checklist || emptyList;
  const evidence = website.evidence_urls || emptyList;
  const warnings = website.quality?.warnings || emptyList;

  return (
    <div className="cc-panel p-4">
      <div className="d-flex justify-content-between align-items-start gap-3 mb-3 flex-wrap">
        <div>
          <div className="cc-strong">Website intelligence audit</div>
          <div className="cc-muted" style={{ fontSize: 12.5 }}>
            {website.domain || audit.source_url || 'Website draft'} · {String(website.industry || audit.industry || 'unknown').replaceAll('_', ' ')}
          </div>
        </div>
        <div className="d-flex gap-2 flex-wrap">
          <Badge tone="paper">{website.quality?.level || 'unknown'} readiness</Badge>
          <Badge tone="warn">Review required</Badge>
          {website.auto_publish === false && <Badge tone="live">Auto-publish off</Badge>}
        </div>
      </div>

      <div className="row g-3" style={{ fontSize: 13 }}>
        <div className="col-lg-5">
          <div className="cc-label mb-2">Review checklist</div>
          {checklist.length ? (
            <div className="d-flex flex-column gap-1">
              {checklist.map((item, index) => (
                <div key={`${item.key || item.label}-${index}`} className="d-flex justify-content-between gap-2 cc-tile" style={{ padding: '7px 10px' }}>
                  <span>{item.label || item.key}</span>
                  <Badge tone={item.passed ? 'live' : 'warn'}>{item.passed ? 'Pass' : 'Review'}</Badge>
                </div>
              ))}
            </div>
          ) : (
            <div className="cc-faint">No checklist stored.</div>
          )}
        </div>

        <div className="col-lg-4">
          <div className="cc-label mb-2">Evidence URLs</div>
          {evidence.length ? (
            <div className="d-flex flex-column gap-1">
              {evidence.map((url) => (
                <a key={url} href={url} target="_blank" rel="noreferrer" className="cc-truncate" style={{ textDecoration: 'underline', color: 'var(--ink-700)' }}>
                  {url}
                </a>
              ))}
            </div>
          ) : (
            <div className="cc-faint">No source evidence stored.</div>
          )}
        </div>

        <div className="col-lg-3">
          <div className="cc-label mb-2">Quality</div>
          <div className="cc-strong">Score {website.quality?.score ?? 0}/100</div>
          {warnings.length ? (
            <ul className="mt-2 mb-0 ps-3 cc-muted">
              {warnings.slice(0, 3).map((warning, index) => (
                <li key={`${warning}-${index}`}>{warning}</li>
              ))}
            </ul>
          ) : (
            <div className="cc-faint mt-2">No warnings.</div>
          )}
        </div>
      </div>
    </div>
  );
}

function GeneratedScriptReview({ review }) {
  if (!review) return null;
  return (
    <Callout
      tone="live"
      title="Generated draft review"
      action={review.published_live === false ? <Badge tone="outline">Live runtime unchanged</Badge> : null}
    >
      Draft {(review.draft_id || '').substring(0, 8)} saved to Flow V2 draft ·{' '}
      <span style={{ textTransform: 'capitalize' }}>{String(review.status || 'flow_draft_saved').replaceAll('_', ' ')}</span>
      <div className="mt-1" style={{ fontSize: 12.5, opacity: 0.85 }}>
        Reviewed {review.reviewed_at || 'now'}
        {review.flow_version_id ? ` · Flow version ${(review.flow_version_id || '').substring(0, 8)}` : ''}
      </div>
    </Callout>
  );
}

function ReviewGatePolicy({ policy }) {
  if (!policy?.enabled) return null;
  const blockers = policy.blockers || emptyList;
  const warnings = policy.warnings || emptyList;
  return (
    <div className="cc-panel p-4">
      <div className="d-flex justify-content-between align-items-start gap-3 flex-wrap">
        <div className="d-flex gap-3">
          <span className="cc-panel__title-icon"><ShieldAlert size={15} /></span>
          <div>
            <div className="cc-strong">Review gate shadow</div>
            <div className="cc-muted" style={{ fontSize: 12.5 }}>
              Future enforcement preview only. Current save behavior is unchanged.
            </div>
          </div>
        </div>
        <div className="d-flex gap-2 flex-wrap">
          <Badge tone="outline">Shadow only</Badge>
          <Badge tone={policy.would_block_if_enforced ? 'warn' : 'live'}>
            {policy.would_block_if_enforced ? 'Would require review' : 'Would pass'}
          </Badge>
        </div>
      </div>
      <div className="row g-2 mt-2">
        {[
          ['Quality', `${policy.quality?.level || 'unknown'} · ${policy.quality?.score ?? 0}/100`],
          ['Checklist', `${policy.checklist?.failed ?? 0} failed / ${policy.checklist?.total ?? 0} total`],
          ['Runtime', 'Live calls unchanged'],
        ].map(([label, value]) => (
          <div key={label} className="col-md-4">
            <div className="cc-tile">
              <div className="cc-tile__label">{label}</div>
              <div className="cc-strong text-capitalize" style={{ fontSize: 13.5 }}>{value}</div>
            </div>
          </div>
        ))}
        {blockers.length > 0 && (
          <div className="col-md-6" style={{ fontSize: 13 }}>
            <div className="cc-label mt-2 mb-1">Shadow blockers</div>
            <ul className="mb-0 ps-3">
              {blockers.map((item) => (
                <li key={item}>{String(item).replaceAll('_', ' ')}</li>
              ))}
            </ul>
          </div>
        )}
        {warnings.length > 0 && (
          <div className="col-md-6" style={{ fontSize: 13 }}>
            <div className="cc-label mt-2 mb-1">Warnings</div>
            <ul className="mb-0 ps-3">
              {warnings.slice(0, 4).map((item, index) => (
                <li key={`${item}-${index}`}>{item}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}

function splitCsv(value) {
  return String(value || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function joinCsv(values) {
  return (values || []).join(', ');
}

const NODE_TYPES = [
  { value: 'message', label: 'Message', icon: MessageSquare },
  { value: 'slot_collection', label: 'Collect details', icon: ClipboardList },
  { value: 'fallback', label: 'Clarify / fallback', icon: HelpCircle },
  { value: 'end', label: 'End call', icon: Flag },
];

const PLACEMENTS = [
  { value: 'after', label: 'After a node' },
  { value: 'before', label: 'Before a node' },
  { value: 'between', label: 'Between two nodes' },
  { value: 'beginning', label: 'At the beginning' },
];

const DEFAULT_INTENTS = ['confirm', 'deny', 'unclear', 'provide_info'];

function nodeTypeMeta(type) {
  return NODE_TYPES.find((item) => item.value === type) || NODE_TYPES[0];
}

function cloneNodes(nodes) {
  return JSON.parse(JSON.stringify(nodes || emptyList));
}

// First intent name not already used by this node's transitions.
function uniqueIntent(transitions) {
  const used = new Set((transitions || []).map((t) => String(t.intent || '').trim().toLowerCase()));
  const free = DEFAULT_INTENTS.find((intent) => !used.has(intent));
  if (free) return free;
  let count = 1;
  while (used.has(`intent_${count}`)) count += 1;
  return `intent_${count}`;
}

function makeNodeId(label, nodes) {
  const slug = String(label || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'step';
  const taken = new Set(nodes.map((node) => node.id));
  let id = `node_${slug}`;
  let suffix = 2;
  while (taken.has(id)) {
    id = `node_${slug}_${suffix}`;
    suffix += 1;
  }
  return id;
}

// Insert `newNode` into the flow and rewire transitions so it sits where the user asked.
// Returns { nodes, startId } or throws an Error with a message to show.
function insertNode(nodes, startId, newNode, placement) {
  const { mode, targetId, fromId, toId } = placement;
  let updated = cloneNodes(nodes);
  const node = { ...newNode, transitions: [] };
  const isEnd = node.type === 'end';
  const linkTo = (target, label = 'Continue') => {
    if (!isEnd && target) node.transitions = [{ intent: 'confirm', label, target }];
  };

  if (mode === 'beginning' || (mode === 'before' && targetId === startId)) {
    if (isEnd) throw new Error('An end node cannot be the first step of the call.');
    linkTo(startId);
    return { nodes: [node, ...updated], startId: node.id };
  }

  if (mode === 'before') {
    if (!targetId) throw new Error('Choose the node to insert before.');
    const target = updated.find((item) => item.id === targetId);
    linkTo(targetId, `To ${target?.label || targetId}`);
    let rewired = false;
    updated = updated.map((item) => ({
      ...item,
      transitions: (item.transitions || []).map((t) => {
        if (t.target !== targetId) return t;
        rewired = true;
        return { ...t, target: node.id };
      }),
    }));
    if (!rewired) throw new Error(`Nothing leads to "${target?.label || targetId}" yet, so there is no "before" to insert into.`);
    const index = updated.findIndex((item) => item.id === targetId);
    updated.splice(index, 0, node);
    return { nodes: updated, startId };
  }

  if (mode === 'after') {
    if (!targetId) throw new Error('Choose the node to insert after.');
    const target = updated.find((item) => item.id === targetId);
    if (!target || target.type === 'end') throw new Error('An end node has no next step to insert after.');
    const oldNext = target.transitions?.[0]?.target || updated.find((item) => item.type === 'end')?.id;
    linkTo(oldNext);
    target.transitions = target.transitions?.length
      ? target.transitions.map((t, index) => (index === 0 ? { ...t, target: node.id } : t))
      : [{ intent: 'confirm', label: 'Continue', target: node.id }];
    const index = updated.findIndex((item) => item.id === targetId);
    updated.splice(index + 1, 0, node);
    return { nodes: updated, startId };
  }

  if (mode === 'between') {
    if (!fromId || !toId) throw new Error('Choose both the "from" and "to" nodes.');
    const from = updated.find((item) => item.id === fromId);
    if (!(from?.transitions || []).some((t) => t.target === toId)) {
      throw new Error('Those two nodes are not directly connected.');
    }
    linkTo(toId);
    from.transitions = from.transitions.map((t) => (t.target === toId ? { ...t, target: node.id } : t));
    const index = updated.findIndex((item) => item.id === fromId);
    updated.splice(index + 1, 0, node);
    return { nodes: updated, startId };
  }

  throw new Error('Choose where to place the new node.');
}

// Remove a node; transitions that led to it are pointed at `reconnectId`, or dropped if empty.
function deleteNode(nodes, nodeId, reconnectId) {
  return nodes
    .filter((node) => node.id !== nodeId)
    .map((node) => ({
      ...node,
      transitions: (node.transitions || [])
        .map((t) => (t.target === nodeId ? (reconnectId ? { ...t, target: reconnectId } : null) : t))
        .filter(Boolean),
    }));
}

// Same rules the backend enforces, checked first so the message names the node by its label.
function validateDraft(nodes, startId) {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const name = (node) => `"${node.label || node.id}"`;
  if (!byId.has(startId)) return 'The flow has no start node.';
  if (!nodes.some((node) => node.type === 'end')) return 'The flow needs at least one "End call" node.';
  for (const node of nodes) {
    if (!String(node.response_en || '').trim()) return `${name(node)} needs text for what the agent says.`;
    const transitions = node.transitions || [];
    if (node.type !== 'end' && transitions.length === 0) return `${name(node)} needs at least one transition to a next step.`;
    const seen = new Set();
    for (const t of transitions) {
      const intent = String(t.intent || '').trim().toLowerCase();
      if (!intent) return `Every transition on ${name(node)} needs an intent.`;
      if (seen.has(intent)) return `${name(node)} uses the intent "${t.intent}" twice. Each intent on a node must be unique.`;
      seen.add(intent);
      if (!byId.has(t.target)) return `A transition on ${name(node)} points to a node that no longer exists.`;
    }
  }
  const reachable = new Set();
  const queue = [startId];
  while (queue.length) {
    const id = queue.shift();
    if (reachable.has(id)) continue;
    reachable.add(id);
    (byId.get(id)?.transitions || []).forEach((t) => queue.push(t.target));
  }
  const orphans = nodes.filter((node) => !reachable.has(node.id));
  if (orphans.length) return `No path leads to ${orphans.map(name).join(', ')}. Connect it from another node or delete it.`;
  return null;
}

function NodeTypeBadge({ type }) {
  const meta = nodeTypeMeta(type);
  const Icon = meta.icon;
  return (
    <Badge tone={type === 'end' ? 'ink' : type === 'fallback' ? 'warn' : 'outline'}>
      <Icon size={11} style={{ marginRight: 4 }} />{meta.label}
    </Badge>
  );
}

/** The flow as a top-to-bottom list of steps. `activeNodeId` marks the step a live call is on. */
export function FlowDiagram({ nodes, startId, activeNodeId = '', visitedIds = emptyList }) {
  const labelOf = (id) => nodes.find((node) => node.id === id)?.label || id;
  if (!nodes.length) return <div className="cc-faint" style={{ fontSize: 13 }}>No nodes in this flow yet.</div>;
  const connector = (
    <div className="d-flex justify-content-center" aria-hidden="true">
      <div style={{ width: 2, height: 18, background: 'var(--line)' }} />
    </div>
  );
  return (
    <div className="mx-auto" style={{ maxWidth: 760 }}>
      <div className="d-flex justify-content-center">
        <Badge tone="ink"><Play size={11} style={{ marginRight: 4 }} />Call starts</Badge>
      </div>
      {nodes.map((node, index) => (
        <div key={node.id}>
          {connector}
          <div
            className="cc-tile"
            aria-current={node.id === activeNodeId ? 'step' : undefined}
            style={{
              background: node.id === activeNodeId ? 'var(--live-50)' : 'var(--color-white)',
              padding: 16,
              borderColor: node.id === activeNodeId ? 'var(--live-600)' : node.id === startId ? 'var(--ink-700)' : undefined,
              boxShadow: node.id === activeNodeId ? '0 0 0 2px var(--live-100)' : undefined,
              transition: 'background 0.3s ease, border-color 0.3s ease',
            }}
          >
            <div className="d-flex align-items-center gap-2 mb-2 flex-wrap">
              <span className="cc-timeline__marker position-static">{index + 1}</span>
              <span className="cc-strong">{node.label || node.id}</span>
              <NodeTypeBadge type={node.type} />
              {node.id === startId && <Badge tone="live">Start</Badge>}
              {node.id === activeNodeId && <Badge tone="live" dot>Active now</Badge>}
              {node.id !== activeNodeId && visitedIds.includes(node.id) && <Badge tone="paper">Done</Badge>}
            </div>
            {node.response_en && (
              <div className="cc-bubble cc-bubble--agent mb-2" style={{ maxWidth: '100%' }}>
                <div className="cc-bubble__who">Agent says</div>
                {node.response_en}
              </div>
            )}
            {node.collects?.length > 0 && (
              <div className="d-flex align-items-center gap-2 flex-wrap mb-2" style={{ fontSize: 12.5 }}>
                <span className="cc-label">Collects</span>
                <BadgeList values={node.collects} />
              </div>
            )}
            {(node.transitions || []).length > 0 && (
              <div className="d-flex align-items-center gap-1 flex-wrap pt-2" style={{ borderTop: '1px solid var(--line)', fontSize: 12.5 }}>
                <span className="cc-label me-1">Goes to</span>
                {node.transitions.map((t, i) => (
                  <span key={`${node.id}-t-${i}`} className="cc-chip">
                    <span className="cc-mono" style={{ fontSize: 11.5 }}>{t.label || String(t.intent || '').replaceAll('_', ' ')}</span>
                    <ArrowRight size={11} style={{ margin: '0 4px' }} />
                    <span className="cc-strong">{labelOf(t.target)}</span>
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      ))}
      {connector}
      <div className="d-flex justify-content-center">
        <Badge tone="outline"><Flag size={11} style={{ marginRight: 4 }} />Call ends</Badge>
      </div>
    </div>
  );
}

export default function FlowPreviewModal({ agent, preview, loading, error, onClose, onSave, activeNodeId = '' }) {
  const steps = preview?.conversation_preview || emptyList;
  const editable = preview?.editable_flow;
  const graphNodes = preview?.graph?.nodes || emptyList;
  const graphEdges = preview?.graph?.edges || emptyList;
  const editableNodes = editable?.nodes?.length
    ? editable.nodes
    : graphNodes.map((node) => ({
      id: node.id,
      type: node.type,
      label: node.label || node.id,
      response_en: node.agent_says || '',
      collects: node.collects || [],
      transitions: graphEdges
        .filter((edge) => edge.from === node.id)
        .map((edge) => ({
          intent: edge.intent || '',
          label: edge.label || edge.intent || '',
          target: edge.to || '',
        })),
    }));
  const previewStartId = preview?.start_node_id || editableNodes[0]?.id || '';
  const canEditFlow = Boolean(onSave && editableNodes.length);

  const [viewMode, setViewMode] = useState('diagram');
  const [editMode, setEditMode] = useState(false);
  const [draftNodes, setDraftNodes] = useState([]);
  const [draftStartId, setDraftStartId] = useState('');
  const [addPanel, setAddPanel] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');

  const draftOptions = draftNodes.map((node) => ({ id: node.id, label: node.label || node.id, type: node.type }));
  const endNodeCount = draftNodes.filter((node) => node.type === 'end').length;
  const labelOf = (id) => draftNodes.find((node) => node.id === id)?.label || id;

  const updateNode = (nodeId, patch) => {
    setDraftNodes((nodes) => nodes.map((node) => (node.id === nodeId ? { ...node, ...patch } : node)));
  };

  const updateTransition = (nodeId, index, patch) => {
    setDraftNodes((nodes) => nodes.map((node) => {
      if (node.id !== nodeId) return node;
      const transitions = [...(node.transitions || [])];
      transitions[index] = { ...transitions[index], ...patch };
      return { ...node, transitions };
    }));
  };

  const addTransition = (nodeId) => {
    setDraftNodes((nodes) => nodes.map((node) => {
      if (node.id !== nodeId) return node;
      const transitions = node.transitions || [];
      const target = nodes.find((item) => item.type === 'end' && item.id !== nodeId)?.id
        || nodes.find((item) => item.id !== nodeId)?.id || '';
      return { ...node, transitions: [...transitions, { intent: uniqueIntent(transitions), label: '', target }] };
    }));
  };

  const removeTransition = (nodeId, index) => {
    setDraftNodes((nodes) => nodes.map((node) => (
      node.id === nodeId ? { ...node, transitions: node.transitions.filter((_, i) => i !== index) } : node
    )));
  };

  const beginEdit = () => {
    setDraftNodes(cloneNodes(editableNodes));
    setDraftStartId(previewStartId);
    setAddPanel(null);
    setDeleting(null);
    setSaveError('');
    setEditMode(true);
  };

  const openAddPanel = () => {
    const firstStep = draftNodes.find((node) => node.type !== 'end');
    const firstLink = firstStep?.transitions?.[0]?.target || '';
    setDeleting(null);
    setSaveError('');
    setAddPanel({
      mode: 'after',
      targetId: firstStep?.id || '',
      fromId: firstStep?.id || '',
      toId: firstLink,
      type: 'message',
      label: 'New step',
      response_en: '',
    });
  };

  const confirmAddNode = () => {
    if (!addPanel.label.trim()) return setSaveError('Give the new node a name.');
    if (!addPanel.response_en.trim()) return setSaveError('Write what the agent says in the new node.');
    try {
      const newNode = {
        id: makeNodeId(addPanel.label, draftNodes),
        type: addPanel.type,
        label: addPanel.label.trim(),
        response_en: addPanel.response_en.trim(),
        collects: [],
      };
      const result = insertNode(draftNodes, draftStartId, newNode, addPanel);
      setDraftNodes(result.nodes);
      setDraftStartId(result.startId);
      setAddPanel(null);
      setSaveError('');
    } catch (err) {
      setSaveError(err.message);
    }
  };

  const askDelete = (node) => {
    if (node.id === draftStartId) return setSaveError('The start node cannot be deleted. Add a node "At the beginning" first to make a new start.');
    if (node.type === 'end' && endNodeCount <= 1) return setSaveError('This is the only "End call" node, and every flow needs one.');
    const fallbackTarget = draftNodes.find((item) => item.type === 'end' && item.id !== node.id)?.id
      || node.transitions?.[0]?.target || '';
    setAddPanel(null);
    setSaveError('');
    setDeleting({ nodeId: node.id, reconnectId: fallbackTarget === node.id ? '' : fallbackTarget });
  };

  const confirmDelete = () => {
    setDraftNodes((nodes) => deleteNode(nodes, deleting.nodeId, deleting.reconnectId));
    setDeleting(null);
  };

  const handleSave = async () => {
    if (!onSave) return;
    const problem = validateDraft(draftNodes, draftStartId);
    if (problem) {
      setSaveError(problem);
      return;
    }
    setSaving(true);
    setSaveError('');
    try {
      await onSave({
        replace_nodes: true,
        start_node_id: draftStartId,
        nodes: draftNodes.map((node) => ({
          id: node.id,
          type: node.type || 'message',
          label: node.label,
          response_en: node.response_en,
          collects: node.collects || [],
          transitions: (node.transitions || []).map((t) => ({
            intent: String(t.intent || '').trim(),
            label: t.label,
            target: t.target,
          })),
        })),
      });
      setEditMode(false);
    } catch (err) {
      setSaveError(err.message || 'Flow save failed');
    } finally {
      setSaving(false);
    }
  };

  const deletingNode = deleting && draftNodes.find((node) => node.id === deleting.nodeId);
  const incomingToDeleting = deleting
    ? draftNodes.filter((node) => (node.transitions || []).some((t) => t.target === deleting.nodeId)).length
    : 0;
  const betweenTargets = addPanel
    ? [...new Set((draftNodes.find((node) => node.id === addPanel.fromId)?.transitions || []).map((t) => t.target))]
    : emptyList;

  return (
    <Modal
      open
      onClose={onClose}
      size="xl"
      icon={<GitBranch size={18} />}
      title={editMode ? 'Edit conversation flow' : 'Conversation flow'}
      subtitle={agent?.name || preview?.agent?.name || 'Voice Agent'}
      paperBody
      dismissible={!saving}
      headerExtra={canEditFlow && !editMode && !loading && (
        <Button variant="secondary" size="sm" icon={<Pencil size={13} />} onClick={beginEdit}>Edit flow</Button>
      )}
      footer={(
        <>
          {editMode && (
            <>
              <Button variant="secondary" onClick={() => setEditMode(false)} disabled={saving}>Cancel edit</Button>
              <Button icon={<Save size={14} />} onClick={handleSave} loading={saving}>
                {saving ? 'Saving' : 'Save flow'}
              </Button>
            </>
          )}
          {!editMode && <Button variant="secondary" onClick={onClose}>Close</Button>}
        </>
      )}
    >
      {loading && (
        <div className="text-center py-5">
          <div className="cc-faint mb-2"><EtchedArt name="agent" size={100} /></div>
          <div className="cc-muted mb-3" style={{ fontSize: 13.5 }}>Loading the conversation flow…</div>
          <div className="mx-auto" style={{ maxWidth: 240 }}><Progress indeterminate label="Loading flow" /></div>
        </div>
      )}

      {!loading && error && <Callout tone="warn">{error}</Callout>}

      {!loading && !error && preview && (
        <div className="d-flex flex-column gap-3">
          <div className="row g-2">
            {[
              ['Runtime', preview.runtime_mode],
              ['Status', preview.status],
              ['Nodes', editMode ? draftNodes.length : (preview.stats?.node_count || 0)],
              ['Transitions', editMode
                ? draftNodes.reduce((sum, node) => sum + (node.transitions || []).length, 0)
                : (preview.stats?.edge_count || 0)],
            ].map(([label, value]) => (
              <div key={label} className="col-6 col-md-3">
                <div className="cc-tile" style={{ background: 'var(--color-white)' }}>
                  <div className="cc-tile__label">{label}</div>
                  <div className="cc-tile__value text-capitalize">{value}</div>
                </div>
              </div>
            ))}
          </div>

          {preview.agent?.engine === 'suncity' && (
            <Callout tone="info" title="Runs the built-in Suncity demo conversation">
              Calls with this agent use the tuned Suncity Apartments script (greeting, discovery, qualification, site visit,
              closing) and the fine-tuned model, not the steps below. Saving a flow edit, or changing the agent&apos;s script,
              switches it to follow its own flow from the next call.
            </Callout>
          )}
          {saveError && <Callout tone="warn">{saveError}</Callout>}
          {!editMode && (
            <>
              <GeneratedScriptReview review={preview.generated_script_review} />
              <ReviewGatePolicy policy={preview.review_policy || preview.generated_script_review?.review_policy} />
              <AuditChecklist audit={preview.audit} />
            </>
          )}

          {editMode ? (
            <div className="cc-panel p-4">
              <div className="d-flex justify-content-between align-items-center gap-3 mb-3 flex-wrap">
                <div>
                  <div className="cc-strong">Nodes</div>
                  <div className="cc-muted" style={{ fontSize: 12.5 }}>
                    Changes apply when you save. Start: <span className="cc-strong">{labelOf(draftStartId)}</span>
                  </div>
                </div>
                {!addPanel && (
                  <Button size="sm" icon={<Plus size={13} />} onClick={openAddPanel}>Add node</Button>
                )}
              </div>

              {addPanel && (
                <div className="cc-tile mb-3" style={{ background: 'var(--color-white)', padding: 16 }}>
                  <div className="d-flex justify-content-between align-items-center mb-3">
                    <div className="cc-strong">Add a node</div>
                    <button type="button" className="cc-icon-btn cc-icon-btn--sm cc-icon-btn--ghost" aria-label="Close" onClick={() => setAddPanel(null)}>
                      <X size={14} />
                    </button>
                  </div>
                  <div className="row g-3">
                    <div className="col-md-4">
                      <Field label="Place it" htmlFor="flow-add-mode">
                        <select id="flow-add-mode" className="cc-select cc-select--sm" value={addPanel.mode} onChange={(e) => setAddPanel({ ...addPanel, mode: e.target.value })}>
                          {PLACEMENTS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
                        </select>
                      </Field>
                    </div>
                    {(addPanel.mode === 'after' || addPanel.mode === 'before') && (
                      <div className="col-md-8">
                        <Field label={addPanel.mode === 'after' ? 'After node' : 'Before node'} htmlFor="flow-add-target">
                          <select id="flow-add-target" className="cc-select cc-select--sm" value={addPanel.targetId} onChange={(e) => setAddPanel({ ...addPanel, targetId: e.target.value })}>
                            {draftOptions
                              .filter((o) => addPanel.mode === 'before' || o.type !== 'end')
                              .map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                          </select>
                        </Field>
                      </div>
                    )}
                    {addPanel.mode === 'between' && (
                      <>
                        <div className="col-md-4">
                          <Field label="From node" htmlFor="flow-add-from">
                            <select
                              id="flow-add-from"
                              className="cc-select cc-select--sm"
                              value={addPanel.fromId}
                              onChange={(e) => {
                                const from = draftNodes.find((node) => node.id === e.target.value);
                                setAddPanel({ ...addPanel, fromId: e.target.value, toId: from?.transitions?.[0]?.target || '' });
                              }}
                            >
                              {draftOptions.filter((o) => o.type !== 'end').map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                            </select>
                          </Field>
                        </div>
                        <div className="col-md-4">
                          <Field label="To node" htmlFor="flow-add-to">
                            <select id="flow-add-to" className="cc-select cc-select--sm" value={addPanel.toId} onChange={(e) => setAddPanel({ ...addPanel, toId: e.target.value })}>
                              {betweenTargets.map((id) => <option key={id} value={id}>{labelOf(id)}</option>)}
                            </select>
                          </Field>
                        </div>
                      </>
                    )}
                    {addPanel.mode === 'beginning' && (
                      <div className="col-md-8 d-flex align-items-end">
                        <div className="cc-muted" style={{ fontSize: 12.5 }}>
                          The new node becomes the first thing the agent says, then continues to “{labelOf(draftStartId)}”.
                        </div>
                      </div>
                    )}
                    <div className="col-md-6">
                      <Field label="Node name" htmlFor="flow-add-label">
                        <input id="flow-add-label" className="cc-input cc-input--sm" value={addPanel.label} onChange={(e) => setAddPanel({ ...addPanel, label: e.target.value })} placeholder="e.g. Ask about budget" />
                      </Field>
                    </div>
                    <div className="col-md-6">
                      <Field label="Type" htmlFor="flow-add-type">
                        <select id="flow-add-type" className="cc-select cc-select--sm" value={addPanel.type} onChange={(e) => setAddPanel({ ...addPanel, type: e.target.value })}>
                          {NODE_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                        </select>
                      </Field>
                    </div>
                    <div className="col-12">
                      <Field label="Agent says" htmlFor="flow-add-response">
                        <textarea id="flow-add-response" className="cc-textarea" rows="2" style={{ minHeight: 64 }} value={addPanel.response_en} onChange={(e) => setAddPanel({ ...addPanel, response_en: e.target.value })} placeholder="What should the agent say or ask at this step?" />
                      </Field>
                    </div>
                  </div>
                  <div className="d-flex justify-content-end gap-2 mt-3">
                    <Button variant="secondary" size="sm" onClick={() => setAddPanel(null)}>Cancel</Button>
                    <Button size="sm" icon={<Plus size={13} />} onClick={confirmAddNode}>Add to flow</Button>
                  </div>
                </div>
              )}

              <div className="d-flex flex-column gap-3">
                {draftNodes.map((node, nodeIndex) => {
                  const isStart = node.id === draftStartId;
                  const isLastEnd = node.type === 'end' && endNodeCount <= 1;
                  return (
                    <motion.div key={node.id} layout className="cc-tile" style={{ padding: 16 }}>
                      <div className="d-flex align-items-center gap-2 mb-3 flex-wrap">
                        <span className="cc-timeline__marker position-static">{nodeIndex + 1}</span>
                        <span className="cc-strong">{node.label || node.id}</span>
                        <NodeTypeBadge type={node.type} />
                        {isStart && <Badge tone="live">Start</Badge>}
                        <div className="ms-auto">
                          <Button
                            variant="danger"
                            size="sm"
                            icon={<Trash2 size={13} />}
                            onClick={() => askDelete(node)}
                            disabled={isStart || isLastEnd}
                            title={isStart ? 'The start node cannot be deleted' : isLastEnd ? 'Every flow needs one End call node' : 'Delete this node'}
                          >
                            Delete
                          </Button>
                        </div>
                      </div>

                      {deleting?.nodeId === node.id && (
                        <Callout tone="warn" title={`Delete "${deletingNode?.label || node.id}"?`}>
                          {incomingToDeleting > 0 ? (
                            <div className="d-flex align-items-end gap-2 flex-wrap mt-2">
                              <Field label={`${incomingToDeleting} node${incomingToDeleting === 1 ? '' : 's'} lead here. Send them to`} htmlFor="flow-reconnect">
                                <select id="flow-reconnect" className="cc-select cc-select--sm" value={deleting.reconnectId} onChange={(e) => setDeleting({ ...deleting, reconnectId: e.target.value })}>
                                  <option value="">Remove those transitions</option>
                                  {draftOptions.filter((o) => o.id !== node.id).map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                                </select>
                              </Field>
                            </div>
                          ) : (
                            <div className="mt-1">No other node leads here.</div>
                          )}
                          <div className="d-flex gap-2 mt-3">
                            <Button variant="secondary" size="sm" onClick={() => setDeleting(null)}>Keep it</Button>
                            <Button variant="danger-solid" size="sm" icon={<Trash2 size={13} />} onClick={confirmDelete}>Delete node</Button>
                          </div>
                        </Callout>
                      )}

                      <div className="row g-3">
                        <div className="col-md-4">
                          <Field label="Node name">
                            <input className="cc-input cc-input--sm" value={node.label || ''} onChange={(event) => updateNode(node.id, { label: event.target.value })} />
                          </Field>
                        </div>
                        <div className="col-md-4">
                          <Field label="Type">
                            <select className="cc-select cc-select--sm" value={node.type || 'message'} onChange={(event) => updateNode(node.id, { type: event.target.value })} disabled={isStart && node.type !== 'end'}>
                              {NODE_TYPES
                                .filter((t) => !(isStart && t.value === 'end'))
                                .map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                            </select>
                          </Field>
                        </div>
                        <div className="col-md-4">
                          <Field label="Collects">
                            <input
                              className="cc-input cc-input--sm"
                              value={joinCsv(node.collects)}
                              onChange={(event) => updateNode(node.id, { collects: splitCsv(event.target.value) })}
                              placeholder="budget, location"
                            />
                          </Field>
                        </div>
                        <div className="col-12">
                          <Field label="Agent says">
                            <textarea
                              className="cc-textarea"
                              rows="2"
                              style={{ minHeight: 64 }}
                              value={node.response_en || ''}
                              onChange={(event) => updateNode(node.id, { response_en: event.target.value })}
                            />
                          </Field>
                        </div>
                      </div>

                      <div className="mt-3">
                        <div className="d-flex align-items-center justify-content-between mb-2">
                          <div className="cc-label">Transitions</div>
                          <Button variant="ghost" size="sm" icon={<Plus size={12} />} onClick={() => addTransition(node.id)}>Add transition</Button>
                        </div>
                        {(node.transitions || []).length === 0 && (
                          <div className="cc-faint" style={{ fontSize: 12.5 }}>
                            {node.type === 'end' ? 'End call nodes finish the conversation.' : 'No next step yet. Add a transition.'}
                          </div>
                        )}
                        <div className="d-flex flex-column gap-2">
                          {(node.transitions || []).map((transition, index) => (
                            <div key={`${node.id}-t-${index}`} className="row g-2 align-items-center">
                              <div className="col-md-3">
                                <input
                                  className="cc-input cc-input--sm cc-input--mono"
                                  value={transition.intent || ''}
                                  onChange={(event) => updateTransition(node.id, index, { intent: event.target.value })}
                                  aria-label="Intent"
                                  placeholder="intent"
                                />
                              </div>
                              <div className="col-md-4">
                                <input
                                  className="cc-input cc-input--sm"
                                  value={transition.label || ''}
                                  onChange={(event) => updateTransition(node.id, index, { label: event.target.value })}
                                  placeholder="When the caller…"
                                  aria-label="Expected response label"
                                />
                              </div>
                              <div className="col-md-4 d-flex align-items-center gap-2">
                                <ArrowRight size={14} className="cc-faint flex-shrink-0" />
                                <select
                                  className="cc-select cc-select--sm"
                                  value={transition.target || ''}
                                  onChange={(event) => updateTransition(node.id, index, { target: event.target.value })}
                                  aria-label="Target node"
                                >
                                  {draftOptions.map((option) => (
                                    <option key={`${node.id}-${index}-${option.id}`} value={option.id}>{option.label}</option>
                                  ))}
                                </select>
                              </div>
                              <div className="col-md-1 d-flex justify-content-end">
                                <button type="button" className="cc-icon-btn cc-icon-btn--sm cc-icon-btn--ghost" aria-label="Remove transition" title="Remove transition" onClick={() => removeTransition(node.id, index)}>
                                  <X size={14} />
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    </motion.div>
                  );
                })}
              </div>
            </div>
          ) : (
            <>
              <div className="cc-panel p-4">
                <div className="d-flex align-items-center justify-content-between gap-2 mb-3 flex-wrap">
                  <div className="cc-strong">Conversation flow</div>
                  <SegmentedControl
                    size="sm"
                    ariaLabel="Flow view"
                    value={viewMode}
                    onChange={setViewMode}
                    options={[
                      { value: 'diagram', label: 'Diagram', count: editableNodes.length },
                      { value: 'path', label: 'Main path', count: steps.length },
                    ]}
                  />
                </div>
                {viewMode === 'diagram' ? (
                  <FlowDiagram nodes={editableNodes} startId={previewStartId} activeNodeId={activeNodeId} />
                ) : steps.length === 0 ? (
                  <div className="cc-faint" style={{ fontSize: 13 }}>No conversation steps in this flow yet.</div>
                ) : (
                  <Stagger className="cc-timeline" stagger={0.05}>
                    {steps.map((step, index) => (
                      <StaggerItem key={step.node_id} className="cc-timeline__item">
                        <span className={`cc-timeline__marker${step.is_terminal ? ' cc-timeline__marker--ink' : ''}`}>{index + 1}</span>
                        <div className="cc-tile" style={{ background: 'var(--color-white)' }}>
                          <div className="d-flex justify-content-between align-items-start gap-3 mb-2 flex-wrap">
                            <div>
                              <div className="cc-strong">{step.label}</div>
                              <div className="cc-label mt-1">{step.type}</div>
                            </div>
                            {step.is_terminal && <Badge tone="live">Terminal</Badge>}
                          </div>
                          {step.agent_says && (
                            <div className="cc-bubble cc-bubble--agent mb-3" style={{ maxWidth: '100%' }}>
                              <div className="cc-bubble__who">Agent says</div>
                              {step.agent_says}
                            </div>
                          )}
                          <div className="row g-3" style={{ fontSize: 12.5 }}>
                            <div className="col-md-5">
                              <div className="cc-label mb-1">Expected responses</div>
                              <BadgeList values={step.expected_user_responses} />
                            </div>
                            <div className="col-md-4">
                              <div className="cc-label mb-1">Collects</div>
                              <BadgeList values={step.collects} />
                            </div>
                            <div className="col-md-3">
                              <div className="cc-label mb-1">Next</div>
                              <span className="cc-mono cc-strong">{step.next_node_id || 'None'}</span>
                            </div>
                          </div>
                        </div>
                      </StaggerItem>
                    ))}
                  </Stagger>
                )}
              </div>

              <div className="row g-3">
                <div className="col-md-6">
                  <PathList title="Fallback paths" items={preview.fallback_paths} />
                </div>
                <div className="col-md-6">
                  <PathList title="Objection paths" items={preview.objection_paths} />
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </Modal>
  );
}
