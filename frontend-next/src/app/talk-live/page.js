'use client';
import { useState } from 'react';
import { useAuth, clientProfile } from '@/context/AuthContext';
import DashboardLayout from '@/components/DashboardLayout';
import VoiceStudio from '@/components/VoiceStudio';
import { useVoiceSocket } from '@/hooks/useVoiceSocket';
import { Eraser, FlaskConical, MessageSquare, Mic } from 'lucide-react';
import { Badge, Button, Callout, Field, PageHeader, Panel, TranscriptFeed } from '@/components/ui';

const isAgentLine = (msg) => msg.speaker === 'agent';

export default function TalkLive() {
  const { activeClient, currentRole, user, clientAssignment } = useAuth();
  const profile = currentRole === 'client' && user?.agentId
    ? { name: user.clientName || user.name, agent: user.agentName || 'Assigned Agent', agentId: user.agentId }
    : clientProfile[activeClient];
  const myAgents = clientAssignment?.agents || [];
  const [selectedAgentId, setSelectedAgentId] = useState('');
  const agentId = selectedAgentId || profile?.agentId || user?.agentId || myAgents[0]?.id || 'default';
  const agent = myAgents.find((a) => a.id === agentId);
  const agentName = agent?.name || profile?.agent || 'Assigned Agent';
  const options = { ttsProvider: agent?.tts_provider, voice: agent?.voice, sttProvider: agent?.stt_provider };

  const {
    connect, disconnect, isConnected, statusText, transcripts, clearTranscripts, currentNode,
  } = useVoiceSocket(agentId, user?.clientId || activeClient, options);

  const toggleCall = () => {
    if (isConnected) disconnect();
    else connect(false, user?.name || profile?.name || 'Demo User', false, options); // isDemo = false
  };

  return (
    <DashboardLayout>
      <PageHeader
        eyebrow="Workspace"
        title="Talk"
        accent="live"
        description={<>Test your agent (<strong className="cc-strong">{agentName}</strong>) directly from your browser mic — instantly, no phone number needed.</>}
        actions={<Badge tone={isConnected ? 'live' : 'outline'} dot size="lg">{isConnected ? 'Connected' : 'Not connected'}</Badge>}
      />

      <div className="row g-4">
        <div className="col-lg-5 d-flex flex-column gap-3">
          {myAgents.length > 1 && (
            <Field label="Agent" htmlFor="talk-agent">
              <select
                id="talk-agent"
                className="cc-select"
                value={agentId}
                onChange={(e) => setSelectedAgentId(e.target.value)}
                disabled={isConnected}
              >
                {myAgents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </Field>
          )}
          <VoiceStudio
            agentName={agentName}
            icon={<Mic size={34} strokeWidth={1.5} />}
            statusText={statusText}
            isConnected={isConnected}
            onToggle={toggleCall}
            startLabel="Connect & start talking"
            meta={[profile?.name, 'Sandbox']}
          />
          {currentNode && (
            <div className="cc-panel p-3">
              <div className="cc-label mb-1">Current step</div>
              <div className="d-flex align-items-center gap-2 flex-wrap">
                <span className="cc-strong">{currentNode.name}</span>
                {currentNode.position && currentNode.total && <Badge tone="paper">Step {currentNode.position} of {currentNode.total}</Badge>}
              </div>
            </div>
          )}
          <Callout tone="info" icon={<FlaskConical size={17} />} title="Sandbox testing">
            Use this tab for sandbox testing before launching campaigns. Nothing here dials a real phone number.
          </Callout>
        </div>

        <div className="col-lg-7">
          <Panel
            className="h-100"
            icon={<MessageSquare size={16} />}
            title="Live transcript"
            subtitle="Low-latency browser audio, streamed through your agent's configured speech-to-text and voice providers."
            actions={(
              <Button variant="ghost" size="sm" icon={<Eraser size={13} />} onClick={clearTranscripts} disabled={!transcripts.length}>
                Clear
              </Button>
            )}
          >
            <TranscriptFeed
              items={transcripts}
              isAgent={isAgentLine}
              agentName={agentName}
              userName="You"
              emptyTitle="Speech will appear here as you talk"
              emptyText="Connect, allow microphone access and start speaking — your agent answers in real time."
              maxHeight={520}
              minHeight={360}
            />
          </Panel>
        </div>
      </div>
    </DashboardLayout>
  );
}
