'use client';

// Public voice demo: anyone with the link can talk to Priya, no login needed.
// Lives outside DASHBOARD_ROUTES (lib/navigation.js), so the auth gate never applies.

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Headphones, Mic, PhoneCall, PhoneOff } from 'lucide-react';
import { useVoiceSocket } from '@/hooks/useVoiceSocket';
import { Badge, BrandMark, Button, Callout, StatusDot, TranscriptFeed, VoiceOrb } from '@/components/ui';

const API = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';
const DEMO_AGENT_ID = process.env.NEXT_PUBLIC_PUBLIC_DEMO_AGENT_ID || '2cac8068-0f66-4140-800c-067f0415b102';

export default function TryPriyaPage() {
  const [agent, setAgent] = useState(null);
  const [serverState, setServerState] = useState('waking'); // waking | ready | slow

  // The free backend sleeps when idle and needs up to ~90s to wake. Keep knocking instead of
  // giving up after one try (phone browsers time out fast), and never lock the button.
  useEffect(() => {
    let cancelled = false;
    let timer;
    const startedAt = Date.now();
    const load = async () => {
      const ctrl = new AbortController();
      const abort = setTimeout(() => ctrl.abort(), 25000);
      try {
        const res = await fetch(`${API}/api/agents/${DEMO_AGENT_ID}`, { signal: ctrl.signal, cache: 'no-store' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (!cancelled) { setAgent(data); setServerState('ready'); }
        return;
      } catch {
        if (cancelled) return;
        if (Date.now() - startedAt > 100000) setServerState('slow');
        timer = setTimeout(load, 4000);
      } finally {
        clearTimeout(abort);
      }
    };
    load();
    return () => { cancelled = true; clearTimeout(timer); };
  }, []);

  const options = {
    ttsProvider: agent?.tts_provider,
    voice: agent?.voice,
    sttProvider: agent?.stt_provider,
  };
  const { connect, disconnect, isConnected, isConnecting, statusText, errorText, transcripts } = useVoiceSocket(DEMO_AGENT_ID, '', options);

  const toggleCall = () => {
    if (isConnected || isConnecting) {
      disconnect();
      return;
    }
    // Called straight from the tap (no await before it) so phones allow the mic and audio.
    connect(true, 'Guest', false, options);
  };

  const live = isConnected || isConnecting;
  const notice = errorText
    || (serverState === 'slow' && !live ? 'The voice server is taking longer than usual to start. You can still tap Start talking; it will keep trying.' : '')
    || (serverState === 'waking' && !live ? 'Waking up the voice server (free hosting sleeps when idle). This can take up to a minute; you can tap Start talking now.' : '');

  return (
    <main style={{ minHeight: '100vh', background: 'var(--paper-50)', padding: '32px 16px' }}>
      <div className="mx-auto d-flex flex-column gap-4" style={{ maxWidth: 720 }}>
        <header className="d-flex align-items-center justify-content-between gap-3 flex-wrap">
          <Link href="/" className="d-flex align-items-center gap-2" style={{ color: 'var(--ink-950)', textDecoration: 'none' }}>
            <BrandMark size={30} />
            <span className="cc-strong">Suncity Apartments</span>
          </Link>
          <Badge tone="outline">Live voice demo</Badge>
        </header>

        <section className="cc-panel p-4 text-center d-flex flex-column align-items-center gap-3">
          <VoiceOrb live={live} icon={<Mic size={30} strokeWidth={1.5} />} />
          <div>
            <h1 className="cc-page-title mb-1" style={{ fontSize: 28 }}>Talk to Priya</h1>
            <p className="cc-muted mb-0" style={{ fontSize: 14.5, maxWidth: 460 }}>
              Priya is an AI property advisor for homes in Jaipur, Jodhpur and Madurai. Ask her anything, in English or Hindi, and interrupt her whenever you like.
            </p>
          </div>

          <div className="d-flex align-items-center gap-2 cc-muted" style={{ fontSize: 13 }} aria-live="polite">
            <StatusDot tone={live ? 'live' : 'idle'} pulse={live} />
            {live ? (statusText || 'Connected') : (serverState === 'ready' ? 'Ready when you are' : 'Getting Priya ready...')}
          </div>

          <Button
            size="lg"
            variant={live ? 'secondary' : 'primary'}
            icon={live ? <PhoneOff size={16} /> : <PhoneCall size={16} />}
            onClick={toggleCall}
            style={{ minWidth: 220 }}
          >
            {isConnected ? 'End call' : isConnecting ? 'Cancel' : 'Start talking'}
          </Button>

          <div className="d-flex align-items-center gap-2 cc-faint" style={{ fontSize: 12.5 }}>
            <Headphones size={13} /> Headphones work best, so Priya does not hear herself through your speakers.
          </div>
        </section>

        {notice && <Callout tone={errorText ? 'warn' : 'info'}>{notice}</Callout>}

        <section className="cc-panel p-4">
          <div className="cc-strong mb-3">Conversation</div>
          <TranscriptFeed
            items={transcripts}
            agentName="Priya"
            userName="You"
            emptyTitle="Nothing said yet"
            emptyText="Press Start talking and allow the microphone. Priya will greet you first."
            maxHeight={420}
          />
        </section>

        <p className="cc-faint text-center mb-0" style={{ fontSize: 12 }}>
          Calls are processed by AI services to generate replies. Please do not share sensitive personal information.
        </p>
      </div>
    </main>
  );
}
