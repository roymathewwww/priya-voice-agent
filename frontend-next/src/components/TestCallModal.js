'use client';

// Test-call an agent from the browser, right where it was built: live transcript, the flow with
// the step the call is on highlighted, and what the agent collected once the call ends.

import { useEffect, useMemo, useState } from 'react';
import { GitBranch, Mic, PhoneCall, PhoneOff } from 'lucide-react';
import { useVoiceSocket } from '@/hooks/useVoiceSocket';
import { FlowDiagram } from '@/components/FlowPreviewModal';
import { AGENT_TYPE_TEMPLATES } from '@/lib/agentTemplates';
import {
  Badge, Button, Callout, Modal, Skeleton, StatusDot, TranscriptFeed, VoiceOrb,
} from '@/components/ui';

const API = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';

function labelFor(key) {
  return String(key).replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

export default function TestCallModal({ agent, clientId = '', leadName = 'Guest', headers = {}, onClose }) {
  const [flow, setFlow] = useState(null);
  const [flowError, setFlowError] = useState('');
  const options = useMemo(() => ({
    ttsProvider: agent?.tts_provider,
    voice: agent?.voice,
    sttProvider: agent?.stt_provider,
  }), [agent?.tts_provider, agent?.voice, agent?.stt_provider]);
  const {
    connect, disconnect, isConnected, isConnecting, statusText, errorText, transcripts,
    currentNode, visitedNodeIds, callResult,
  } = useVoiceSocket(agent?.id, clientId, options);
  const suncity = agent?.engine === 'suncity';
  const live = isConnected || isConnecting;

  useEffect(() => {
    if (!agent?.id) return undefined;
    let cancelled = false;
    fetch(`${API}/api/agents/${agent.id}/flow-preview`, { headers })
      .then((res) => (res.ok ? res.json() : res.json().then((b) => Promise.reject(new Error(b.detail || `HTTP ${res.status}`)))))
      .then((data) => { if (!cancelled) setFlow(data); })
      .catch((err) => { if (!cancelled) setFlowError(err.message || 'The flow could not be loaded.'); });
    return () => { cancelled = true; };
    // headers is rebuilt on every render by callers; the agent id is what matters here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agent?.id]);

  // Hang up if the modal closes mid-call.
  useEffect(() => () => disconnect(), [disconnect]);

  const nodes = flow?.editable_flow?.nodes || [];
  const startId = flow?.start_node_id || nodes[0]?.id || '';
  const collected = Object.entries(callResult?.lead_data || {}).filter(([key]) => !['user_name'].includes(key));

  const toggle = () => {
    if (live) disconnect();
    else connect(true, leadName || 'Guest', false, options);
  };

  return (
    <Modal
      open
      onClose={() => { if (live) disconnect(); onClose(); }}
      size="xl"
      icon={<PhoneCall size={18} />}
      title={`Test call: ${agent?.name || 'Voice agent'}`}
      subtitle={`${AGENT_TYPE_TEMPLATES[agent?.agent_type]?.label || 'Voice agent'} · talks through your browser microphone, no phone number needed.`}
      paperBody
      footer={<Button variant="secondary" onClick={() => { if (live) disconnect(); onClose(); }}>Close</Button>}
    >
      <div className="row g-4">
        <div className="col-lg-5 d-flex flex-column gap-3">
          <section className="cc-panel p-4 text-center d-flex flex-column align-items-center gap-3">
            <VoiceOrb live={live} icon={<Mic size={28} strokeWidth={1.5} />} />
            <div className="d-flex align-items-center gap-2 cc-muted" style={{ fontSize: 13 }} aria-live="polite">
              <StatusDot tone={live ? 'live' : 'idle'} pulse={live} />
              {live ? (statusText || 'Connected') : (statusText && statusText !== 'Idle' ? statusText : 'Ready when you are')}
            </div>
            <Button
              size="lg"
              variant={live ? 'secondary' : 'primary'}
              icon={live ? <PhoneOff size={16} /> : <PhoneCall size={16} />}
              onClick={toggle}
              style={{ minWidth: 200 }}
            >
              {isConnected ? 'End call' : isConnecting ? 'Cancel' : 'Start test call'}
            </Button>
            {errorText && <Callout tone="warn" className="text-start w-100">{errorText}</Callout>}
          </section>

          <section className="cc-panel p-3">
            <div className="cc-label mb-1">Current step</div>
            {currentNode ? (
              <div className="d-flex align-items-center gap-2 flex-wrap">
                <span className="cc-strong" style={{ fontSize: 15 }}>{currentNode.name}</span>
                {currentNode.position && currentNode.total && (
                  <Badge tone="paper">Step {currentNode.position} of {currentNode.total}</Badge>
                )}
                {currentNode.type === 'end' && <Badge tone="ink">Ends the call</Badge>}
              </div>
            ) : (
              <div className="cc-faint" style={{ fontSize: 13 }}>Shows the active step once the agent starts talking.</div>
            )}
          </section>

          {callResult && (
            <section className="cc-panel p-3">
              <div className="d-flex align-items-center justify-content-between mb-2">
                <span className="cc-strong">What the agent collected</span>
                <Badge tone={callResult.interested === 'Yes' ? 'live' : 'neutral'}>Interested: {callResult.interested || '—'}</Badge>
              </div>
              {collected.length ? (
                <dl className="cc-kv mb-0">
                  {collected.map(([key, value]) => (
                    <div key={key} className="cc-kv__row" style={{ padding: '6px 0', fontSize: 13 }}>
                      <dt className="cc-kv__key fw-normal">{labelFor(key)}</dt>
                      <dd className="cc-kv__value mb-0">{String(value)}</dd>
                    </div>
                  ))}
                </dl>
              ) : (
                <div className="cc-faint" style={{ fontSize: 13 }}>Nothing was collected on this call.</div>
              )}
              <div className="cc-faint mt-2" style={{ fontSize: 12 }}>Saved to Call Results.</div>
            </section>
          )}
        </div>

        <div className="col-lg-7 d-flex flex-column gap-3">
          <section className="cc-panel p-4">
            <div className="cc-strong mb-3">Conversation</div>
            <TranscriptFeed
              items={transcripts}
              agentName={agent?.name || 'Agent'}
              userName="You"
              emptyTitle="Nothing said yet"
              emptyText="Start the test call and allow the microphone. The agent speaks first."
              maxHeight={300}
            />
          </section>

          <section className="cc-panel p-4">
            <div className="d-flex align-items-center gap-2 mb-3">
              <GitBranch size={15} />
              <span className="cc-strong">Conversation flow</span>
              {currentNode && <Badge tone="live" dot>Live</Badge>}
            </div>
            {suncity ? (
              <Callout tone="info">
                This agent runs the built-in Suncity demo conversation, so its steps are greeting, discovery, qualification,
                site visit and closing. Edit its flow or script to make it follow its own steps.
              </Callout>
            ) : flowError ? (
              <Callout tone="warn">{flowError}</Callout>
            ) : !flow ? (
              <div className="d-flex flex-column gap-2"><Skeleton height={14} /><Skeleton height={14} width="70%" /></div>
            ) : (
              <div style={{ maxHeight: 420, overflowY: 'auto' }}>
                <FlowDiagram nodes={nodes} startId={startId} activeNodeId={currentNode?.id || ''} visitedIds={visitedNodeIds} />
              </div>
            )}
          </section>
        </div>
      </div>
    </Modal>
  );
}
