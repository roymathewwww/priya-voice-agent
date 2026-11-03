'use client'; // Error boundaries must be Client Components

import { useEffect } from 'react';
import Link from 'next/link';
import { Home, RotateCcw } from 'lucide-react';
import { Button, EtchedArt } from '@/components/ui';

export default function Error({ error, unstable_retry, reset }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  const retry = unstable_retry || reset;

  return (
    <div className="d-flex flex-column align-items-center justify-content-center text-center px-3 py-5" style={{ minHeight: '60vh' }}>
      <div className="cc-faint mb-2"><EtchedArt name="lock" size={120} /></div>
      <span className="cc-eyebrow cc-eyebrow--plain">Something went wrong</span>
      <h1 className="mt-3 mb-2" style={{ fontSize: 'clamp(28px, 4vw, 42px)', letterSpacing: '-0.035em' }}>
        This view hit an <span className="cc-serif">unexpected</span> snag.
      </h1>
      <p className="cc-muted mb-4" style={{ maxWidth: 460, fontSize: 15, lineHeight: 1.6 }}>
        Your data is safe — the page just failed to render. Try again, and if it keeps happening, check that the voice platform API is reachable.
      </p>
      {error?.digest && <p className="cc-mono cc-faint mb-4" style={{ fontSize: 11.5 }}>Reference: {error.digest}</p>}
      <div className="d-flex flex-wrap gap-2 justify-content-center">
        {retry && <Button size="lg" icon={<RotateCcw size={15} />} onClick={() => retry()}>Try again</Button>}
        <Link href="/" className="cc-btn cc-btn--secondary cc-btn--lg"><Home size={15} /> Home</Link>
      </div>
    </div>
  );
}
