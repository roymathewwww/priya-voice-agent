import Link from 'next/link';
import { ArrowLeft, Compass } from 'lucide-react';
import { BrandMark, EtchedArt } from '@/components/ui';

export const metadata = {
  title: 'Page not found · Cosmic Chameleon',
};

export default function NotFound() {
  return (
    <main
      className="d-flex flex-column align-items-center justify-content-center text-center px-3 pattern-dots"
      style={{ minHeight: '100dvh', backgroundSize: '18px 18px' }}
    >
      <Link href="/" className="d-inline-flex align-items-center gap-2 text-decoration-none mb-5" aria-label="Cosmic Chameleon home">
        <BrandMark size={32} />
        <span className="cc-brand-word">Cosmic <span>Chameleon</span></span>
      </Link>

      <div className="cc-faint mb-2"><EtchedArt name="search" size={140} /></div>
      <span className="cc-eyebrow cc-eyebrow--plain">Plate 404 — Uncharted</span>
      <h1 className="mt-3 mb-2" style={{ fontSize: 'clamp(34px, 5vw, 56px)', letterSpacing: '-0.04em', lineHeight: 1.05 }}>
        This page <span className="cc-serif">wandered</span> off the map.
      </h1>
      <p className="cc-muted mb-4" style={{ maxWidth: 440, fontSize: 15.5, lineHeight: 1.6 }}>
        The link may be broken or the page may have moved. Head back home, or jump into your workspace.
      </p>
      <div className="d-flex flex-wrap gap-2 justify-content-center">
        <Link href="/" className="cc-btn cc-btn--primary cc-btn--lg"><ArrowLeft size={15} /> Back to home</Link>
        <Link href="/login" className="cc-btn cc-btn--secondary cc-btn--lg"><Compass size={15} /> Go to workspace</Link>
      </div>
    </main>
  );
}
