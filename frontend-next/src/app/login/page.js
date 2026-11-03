'use client';
import { Suspense, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowLeft, AudioLines, Eye, EyeOff, Languages, Lock, Mail, ShieldCheck, Zap } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { auth } from '@/lib/firebase';
import { ADMIN_ONLY_ROUTES, homePathForRole } from '@/lib/navigation';
import { gsap, SplitText, useGSAP, FULL_MOTION_QUERY } from '@/lib/gsap';
import {
  BrandMark, Button, Callout, Field, Progress, SegmentedControl, Waveform, EASE_OUT,
} from '@/components/ui';
import {
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signInWithPopup,
  GoogleAuthProvider,
  sendPasswordResetEmail,
} from 'firebase/auth';
import styles from './login.module.css';

const googleProvider = new GoogleAuthProvider();

// ── Error messages ───────────────────────────────────────────────────────
function friendlyError(code) {
  const map = {
    'auth/user-not-found':        'No account found with this email.',
    'auth/wrong-password':        'Incorrect password. Try again.',
    'auth/email-already-in-use':  'An account with this email already exists.',
    'auth/weak-password':         'Password must be at least 6 characters.',
    'auth/invalid-email':         'Please enter a valid email address.',
    'auth/too-many-requests':     'Too many attempts. Please try again later.',
    'auth/network-request-failed':'Network error. Check your connection.',
    'auth/invalid-credential':    'Invalid email or password.',
  };
  return map[code] || 'Something went wrong. Please try again.';
}

/** Only allow internal paths, and never send a client to an admin-only page. */
function resolveRedirect(next, role) {
  const home = homePathForRole(role);
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/login')) return home;
  const path = next.split('?')[0];
  if (role !== 'admin' && ADMIN_ONLY_ROUTES.includes(path)) return home;
  return next;
}

function passwordScore(password) {
  let score = 0;
  if (password.length >= 6) score += 1;
  if (password.length >= 10) score += 1;
  if (/[A-Z]/.test(password) && /[0-9]/.test(password)) score += 1;
  if (/[^A-Za-z0-9]/.test(password)) score += 1;
  return Math.min(score, 4);
}

const MODE_COPY = {
  login: { title: <>Welcome <em>back</em></>, sub: 'Sign in to manage your agents, campaigns and call results.' },
  signup: { title: <>Create your <em>account</em></>, sub: 'Start testing voice agents from your browser in minutes.' },
  reset: { title: <>Reset your <em>password</em></>, sub: "We'll email you a secure link to choose a new one." },
};

function BrandPanel() {
  const scope = useRef(null);
  useGSAP(() => {
    const mm = gsap.matchMedia();
    mm.add(FULL_MOTION_QUERY, () => {
      const q = gsap.utils.selector(scope);
      gsap.to(q('[data-orbit]'), { rotation: 360, duration: 60, repeat: -1, ease: 'none' });
      gsap.to(q('[data-rings]'), { rotation: -360, duration: 240, repeat: -1, ease: 'none' });
      const split = SplitText.create(q('[data-brand-title]'), { type: 'words', mask: 'words' });
      gsap.timeline({ defaults: { ease: 'expo.out' } })
        .from(split.words, { yPercent: 115, duration: 1.1, stagger: 0.06, delay: 0.15 })
        .from(q('[data-brand-fade]'), { y: 18, autoAlpha: 0, duration: 0.9, stagger: 0.08 }, '-=0.7');
    });
    return () => mm.revert();
  }, { scope });

  return (
    <aside ref={scope} className={styles.brandPanel} aria-hidden="false">
      <div className={styles.rings} data-rings aria-hidden="true" />
      <div className={styles.orbit} data-orbit aria-hidden="true" />

      <div className={styles.brandTop}>
        <Link href="/" className={styles.brandName}>
          <BrandMark size={34} inverted />
          <span style={{ color: 'var(--paper-50)' }}>Cosmic <span>Chameleon</span></span>
        </Link>
        <span className="cc-badge" style={{ background: 'rgba(255,255,255,0.06)', borderColor: 'rgba(255,255,255,0.12)', color: 'var(--paper-300)' }}>
          v2.0 Beta
        </span>
      </div>

      <div className={styles.brandBody}>
        <span className="cc-eyebrow" style={{ color: 'var(--paper-500)' }} data-brand-fade>Voice Agent Platform</span>
        <h1 className={styles.brandTitle} data-brand-title>
          Every call, <em>answered</em> like your best rep would.
        </h1>
        <p className={styles.brandCopy} data-brand-fade>
          Build agents that qualify leads, book visits and follow up — in the language your customers actually speak.
        </p>
        <ul className={styles.brandList}>
          <li data-brand-fade><span className={styles.brandListIcon}><Zap size={15} /></span> Sub-600ms responses with natural barge-in</li>
          <li data-brand-fade><span className={styles.brandListIcon}><Languages size={15} /></span> Native Indian voices — English, Hindi, Hinglish, Marathi</li>
          <li data-brand-fade><span className={styles.brandListIcon}><AudioLines size={15} /></span> Live transcripts, recordings and extracted lead data</li>
        </ul>
      </div>

      <div className={styles.brandFoot}>
        <span>Plate II — The listening desk</span>
        <span className={styles.wave}><Waveform active bars={16} /></span>
      </div>
    </aside>
  );
}

function LoginContent() {
  const { currentRole, loading } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const nextParam = searchParams?.get('next') || '';

  const [mode, setMode] = useState('login'); // 'login' | 'signup' | 'reset'
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [showPass, setShowPass] = useState(false);

  // Redirect once signed in — back to the page that sent the user here, if any.
  useEffect(() => {
    if (!loading && currentRole) router.replace(resolveRedirect(nextParam, currentRole));
  }, [currentRole, loading, router, nextParam]);

  if (loading || currentRole) {
    return (
      <div className="d-flex flex-column align-items-center justify-content-center gap-3" style={{ minHeight: '100dvh' }}>
        <BrandMark size={52} spin={false} />
        <div style={{ width: 150 }}><Progress indeterminate label="Loading" /></div>
      </div>
    );
  }

  const clearMessages = () => { setError(''); setInfo(''); };
  const switchMode = (next) => { setMode(next); clearMessages(); };

  // ── Email / Password handlers ────────────────────────────────────────────
  const handleEmailAuth = async (e) => {
    e.preventDefault();
    clearMessages();
    if (mode === 'signup' && password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setSubmitting(true);
    try {
      if (mode === 'login') {
        await signInWithEmailAndPassword(auth, email, password);
      } else {
        await createUserWithEmailAndPassword(auth, email, password);
      }
      // onAuthStateChanged in AuthContext handles redirect
    } catch (err) {
      setError(friendlyError(err.code));
    } finally {
      setSubmitting(false);
    }
  };

  const handleReset = async (e) => {
    e.preventDefault();
    clearMessages();
    if (!email) { setError('Enter your email address first.'); return; }
    setSubmitting(true);
    try {
      await sendPasswordResetEmail(auth, email);
      setInfo('Reset link sent! Check your inbox.');
      setMode('login');
    } catch (err) {
      setError(friendlyError(err.code));
    } finally {
      setSubmitting(false);
    }
  };

  // ── Google Sign-in ───────────────────────────────────────────────────────
  const handleGoogle = async () => {
    clearMessages();
    setSubmitting(true);
    try {
      await signInWithPopup(auth, googleProvider);
      // Account is auto-created if it doesn't exist
    } catch (err) {
      if (err.code !== 'auth/popup-closed-by-user') {
        setError(friendlyError(err.code));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const score = passwordScore(password);
  const strengthColor = ['var(--paper-300)', 'var(--error-500)', 'var(--warn-500)', 'var(--live-500)', 'var(--live-600)'][score];
  const copy = MODE_COPY[mode];

  return (
    <div className={styles.root}>
      <BrandPanel />

      <div className={styles.formSide}>
        <Link href="/" className={styles.backLink}>
          <ArrowLeft size={13} /> Home
        </Link>

        <motion.div
          className={styles.card}
          initial={{ opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.55, ease: EASE_OUT, delay: 0.1 }}
        >
          <div className={styles.mobileBrand}>
            <BrandMark size={30} /> Cosmic Chameleon
          </div>

          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={mode}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.22, ease: EASE_OUT }}
            >
              <h2 className={styles.heading}>{copy.title}</h2>
              <p className={styles.sub}>{copy.sub}</p>
            </motion.div>
          </AnimatePresence>

          {/* Mode tabs — only for sign in / sign up */}
          {mode !== 'reset' && (
            <SegmentedControl
              className={styles.tabs}
              ariaLabel="Account mode"
              value={mode}
              onChange={switchMode}
              options={[
                { value: 'login', label: 'Sign in' },
                { value: 'signup', label: 'Sign up' },
              ]}
            />
          )}

          <AnimatePresence initial={false}>
            {error && (
              <motion.div key="error" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}>
                <Callout tone="danger" className="mb-3">{error}</Callout>
              </motion.div>
            )}
            {info && (
              <motion.div key="info" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}>
                <Callout tone="live" className="mb-3">{info}</Callout>
              </motion.div>
            )}
          </AnimatePresence>

          {/* ── Form ── */}
          <form onSubmit={mode === 'reset' ? handleReset : handleEmailAuth} autoComplete="on" className="d-flex flex-column gap-3">
            <Field label="Email" htmlFor="cc-email">
              <div className="cc-input-group">
                <span className="cc-input-group__icon"><Mail size={16} /></span>
                <input
                  id="cc-email"
                  type="email"
                  className="cc-input"
                  placeholder="you@company.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  autoComplete="email"
                />
              </div>
            </Field>

            <AnimatePresence initial={false}>
              {mode !== 'reset' && (
                <motion.div
                  key="password"
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  transition={{ duration: 0.25, ease: EASE_OUT }}
                  style={{ overflow: 'hidden' }}
                >
                  <Field
                    label="Password"
                    htmlFor="cc-password"
                    aside={mode === 'login' ? (
                      <button type="button" className="cc-link" style={{ fontSize: 11, letterSpacing: '0.06em' }} onClick={() => switchMode('reset')}>
                        Forgot?
                      </button>
                    ) : null}
                  >
                    <div className="cc-input-group">
                      <span className="cc-input-group__icon"><Lock size={16} /></span>
                      <input
                        id="cc-password"
                        type={showPass ? 'text' : 'password'}
                        className="cc-input"
                        style={{ paddingRight: 44 }}
                        placeholder={mode === 'signup' ? 'Min 6 characters' : '••••••••'}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        required
                        autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                      />
                      <button
                        type="button"
                        className={styles.passwordToggle}
                        onClick={() => setShowPass((p) => !p)}
                        aria-label={showPass ? 'Hide password' : 'Show password'}
                        aria-pressed={showPass}
                      >
                        {showPass ? <EyeOff size={16} /> : <Eye size={16} />}
                      </button>
                    </div>
                    {mode === 'signup' && (
                      <div className={styles.strength} aria-hidden="true">
                        {[1, 2, 3, 4].map((level) => (
                          <span key={level} style={{ background: score >= level ? strengthColor : undefined }} />
                        ))}
                      </div>
                    )}
                  </Field>
                </motion.div>
              )}
            </AnimatePresence>

            <AnimatePresence initial={false}>
              {mode === 'signup' && (
                <motion.div
                  key="confirm"
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  transition={{ duration: 0.25, ease: EASE_OUT }}
                  style={{ overflow: 'hidden' }}
                >
                  <Field
                    label="Confirm password"
                    htmlFor="cc-confirm"
                    error={confirmPassword && password !== confirmPassword ? 'Passwords do not match yet.' : null}
                  >
                    <div className="cc-input-group">
                      <span className="cc-input-group__icon"><ShieldCheck size={16} /></span>
                      <input
                        id="cc-confirm"
                        type={showPass ? 'text' : 'password'}
                        className="cc-input"
                        placeholder="Re-enter password"
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        required
                        autoComplete="new-password"
                      />
                    </div>
                  </Field>
                </motion.div>
              )}
            </AnimatePresence>

            <Button type="submit" size="lg" block loading={submitting} className="mt-1">
              {mode === 'login' ? 'Sign in' : mode === 'signup' ? 'Create account' : 'Send reset link'}
            </Button>

            {mode === 'reset' && (
              <button type="button" className="cc-link align-self-center" style={{ fontSize: 13 }} onClick={() => switchMode('login')}>
                Back to sign in
              </button>
            )}
          </form>

          {/* ── Google ── (not shown on reset) */}
          {mode !== 'reset' && (
            <>
              <div className={styles.divider}><span>or continue with</span></div>
              <Button variant="secondary" size="lg" className={styles.google} onClick={handleGoogle} disabled={submitting}>
                <svg width="18" height="18" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
                  <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4"/>
                  <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/>
                  <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05"/>
                  <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"/>
                </svg>
                Continue with Google
              </Button>
            </>
          )}

          <div className={styles.footnote}>
            <Lock size={11} /> Secured by Firebase Authentication
          </div>
        </motion.div>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={(
        <div className="d-flex align-items-center justify-content-center" style={{ minHeight: '100dvh' }}>
          <BrandMark size={52} spin={false} />
        </div>
      )}
    >
      <LoginContent />
    </Suspense>
  );
}
