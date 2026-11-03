'use client';

import React from 'react';
import { Copy, FileText } from 'lucide-react';
import { Badge, Button, Modal, useToast } from '@/components/ui';

function extractSummary(draft) {
  if (draft?.conversationFlow?.global_prompt) {
    const match = draft.conversationFlow.global_prompt.match(/Complete Company Knowledge Summary:\n([\s\S]*)/);
    return match ? match[1] : draft.conversationFlow.global_prompt;
  }
  if (draft?.knowledge?.company?.name) {
    return `* Company: ${draft.knowledge.company.name}\n\nNo detailed summary found.`;
  }
  return 'No summary available for this draft.';
}

export default function GenerateSummaryModal({ agent, draft, onClose }) {
  const toast = useToast();
  const summary = extractSummary(draft);
  const knowledge = draft?.knowledge || {};
  const nodeCount = draft?.draft?.nodes?.length || 0;
  const mode = draft?.draft?.runtime_mode || 'shadow';
  const source = knowledge.domain || knowledge.source_url || knowledge.company?.name || 'Website draft';

  const copySummary = async () => {
    try {
      await navigator.clipboard.writeText(summary);
      toast.success('Summary copied', 'Paste it into a script or share it with your team.');
    } catch {
      toast.error('Copy failed', 'Your browser blocked clipboard access.');
    }
  };

  return (
    <Modal
      open={Boolean(agent && draft)}
      onClose={onClose}
      size="lg"
      stacked
      icon={<FileText size={18} />}
      title="Generated summary"
      subtitle={agent ? `${agent.name || 'Agent'} (${agent.tts_provider === 'indic_parler' ? 'Parler TTS' : agent.tts_provider})` : ''}
      footer={(
        <>
          <Button variant="secondary" icon={<Copy size={14} />} onClick={copySummary}>Copy</Button>
          <Button onClick={onClose}>Close</Button>
        </>
      )}
    >
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 pb-3 mb-3" style={{ borderBottom: '1px solid var(--line)' }}>
        <span className="cc-mono cc-muted cc-truncate" style={{ fontSize: 12.5, maxWidth: '60%' }}>{source}</span>
        <div className="d-flex gap-2">
          {knowledge.industry && <Badge tone="paper">{String(knowledge.industry).replaceAll('_', ' ')}</Badge>}
          <Badge tone="outline">{nodeCount} nodes / {mode}</Badge>
        </div>
      </div>

      <div className="cc-label mb-2">Company knowledge summary</div>
      <div className="cc-tile pattern-ruled" style={{ maxHeight: 420, overflowY: 'auto', background: 'var(--paper-50)' }}>
        <pre className="mb-0" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontFamily: 'inherit', fontSize: 14, lineHeight: 1.7, color: 'var(--ink-800)' }}>
          {summary}
        </pre>
      </div>
    </Modal>
  );
}
