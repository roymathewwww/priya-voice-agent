'use client';

import { useState } from 'react';
import { motion } from 'framer-motion';
import { CheckCircle2, Sparkles } from 'lucide-react';
import { Button, Callout, ChoiceChips, Field, Modal, EASE_OUT } from '@/components/ui';

const API = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';

const INDUSTRIES = ['Real estate', 'Finance', 'Insurance', 'Education', 'Healthcare', 'Recruitment', 'Other'];
const VOLUMES = [
  { value: '< 1,000', label: '< 1,000 calls' },
  { value: '1,000 - 5,000', label: '1k – 5k' },
  { value: '5,000 - 20,000', label: '5k – 20k' },
  { value: '> 20,000', label: '> 20,000' },
];

const emptyForm = (defaults = {}) => ({
  name: defaults.name || '',
  company: '',
  email: defaults.email || '',
  phone: '',
  industry: '',
  useCase: '',
  monthlyVolume: '< 1,000',
  notes: '',
});

/**
 * Custom agent / demo request form. Posts to the public
 * POST /api/demo-requests endpoint that feeds the admin "Demo Requests" page.
 */
export default function RequestAgentModal({ open, onClose, defaults, onSubmitted, title = 'Request a custom AI agent' }) {
  const [form, setForm] = useState(() => emptyForm(defaults));
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [submitted, setSubmitted] = useState(null);

  const update = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));

  const close = () => {
    if (submitting) return;
    onClose();
    // Reset after the exit animation so the success state doesn't flash.
    window.setTimeout(() => {
      setSubmitted(null);
      setError('');
      setForm(emptyForm(defaults));
    }, 250);
  };

  const submit = async (event) => {
    event.preventDefault();
    setSubmitting(true);
    setError('');
    try {
      const res = await fetch(`${API}/api/demo-requests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: form.name.trim(),
          company: form.company.trim(),
          email: form.email.trim(),
          phone: form.phone.trim(),
          industry: form.industry,
          use_case: form.useCase.trim(),
          monthly_volume: form.monthlyVolume,
          additional_notes: form.notes.trim(),
        }),
      });
      if (!res.ok) throw new Error('We could not save your request. Please try again in a moment.');
      setSubmitted({ name: form.name.trim(), email: form.email.trim() });
      onSubmitted?.();
    } catch (err) {
      setError(err.message || 'Error submitting request.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={close}
      size="lg"
      icon={<Sparkles size={18} />}
      title={submitted ? 'Request received' : title}
      subtitle={submitted ? null : 'Tell us about your calls — scripts, voices, languages and the systems your agent should work with.'}
      dismissible={!submitting}
      footer={submitted ? (
        <Button onClick={close}>Done</Button>
      ) : (
        <>
          <Button variant="secondary" onClick={close} disabled={submitting}>Cancel</Button>
          <Button type="submit" form="request-agent-form" loading={submitting}>
            {submitting ? 'Submitting' : 'Submit request'}
          </Button>
        </>
      )}
    >
      {submitted ? (
        <motion.div
          className="text-center py-4"
          initial={{ opacity: 0, scale: 0.96 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.45, ease: EASE_OUT }}
        >
          <motion.div
            initial={{ scale: 0, rotate: -40 }}
            animate={{ scale: 1, rotate: 0 }}
            transition={{ type: 'spring', stiffness: 260, damping: 16, delay: 0.1 }}
            className="d-inline-grid mb-3"
            style={{ placeItems: 'center', width: 64, height: 64, borderRadius: '50%', background: 'var(--live-50)', color: 'var(--live-600)', border: '1px solid var(--live-100)' }}
          >
            <CheckCircle2 size={30} />
          </motion.div>
          <h3 style={{ fontSize: 20, marginBottom: 8 }}>Thank you, {submitted.name || 'there'}.</h3>
          <p className="cc-muted mx-auto mb-0" style={{ maxWidth: 420, fontSize: 14.5, lineHeight: 1.6 }}>
            Your custom agent request is in the queue. Our team will review it and reach out at{' '}
            <strong className="cc-strong">{submitted.email}</strong>.
          </p>
        </motion.div>
      ) : (
        <form id="request-agent-form" onSubmit={submit}>
          {error && <Callout tone="danger" className="mb-3">{error}</Callout>}
          <div className="row g-3">
            <div className="col-md-6">
              <Field label="Your name" htmlFor="ra-name" required>
                <input id="ra-name" className="cc-input" value={form.name} onChange={update('name')} placeholder="John Doe" required autoComplete="name" />
              </Field>
            </div>
            <div className="col-md-6">
              <Field label="Work email" htmlFor="ra-email" required>
                <input id="ra-email" type="email" className="cc-input" value={form.email} onChange={update('email')} placeholder="john@company.com" required autoComplete="email" />
              </Field>
            </div>
            <div className="col-md-6">
              <Field label="Company" htmlFor="ra-company">
                <input id="ra-company" className="cc-input" value={form.company} onChange={update('company')} placeholder="Acme Realty" autoComplete="organization" />
              </Field>
            </div>
            <div className="col-md-6">
              <Field label="Phone" htmlFor="ra-phone" hint="Optional — include the country code.">
                <input id="ra-phone" type="tel" className="cc-input" value={form.phone} onChange={update('phone')} placeholder="+91 98XXXXXXXX" autoComplete="tel" />
              </Field>
            </div>
            <div className="col-12">
              <Field label="Industry">
                <ChoiceChips
                  ariaLabel="Industry"
                  options={INDUSTRIES}
                  value={form.industry}
                  onChange={(industry) => setForm((current) => ({ ...current, industry: current.industry === industry ? '' : industry }))}
                />
              </Field>
            </div>
            <div className="col-12">
              <Field label="Expected monthly call volume">
                <ChoiceChips
                  ariaLabel="Monthly volume"
                  options={VOLUMES}
                  value={form.monthlyVolume}
                  onChange={(monthlyVolume) => setForm((current) => ({ ...current, monthlyVolume }))}
                />
              </Field>
            </div>
            <div className="col-12">
              <Field label="Primary use case" htmlFor="ra-usecase">
                <input id="ra-usecase" className="cc-input" value={form.useCase} onChange={update('useCase')} placeholder="Lead qualification, renewals, appointment booking…" />
              </Field>
            </div>
            <div className="col-12">
              <Field label="Anything else?" htmlFor="ra-notes" hint="Scripts, voice accents, languages, CRMs or calendars to integrate with.">
                <textarea id="ra-notes" rows={3} className="cc-textarea" value={form.notes} onChange={update('notes')} placeholder="We call 300 property enquiries a day in Pune, mostly in Hinglish…" />
              </Field>
            </div>
          </div>
        </form>
      )}
    </Modal>
  );
}
