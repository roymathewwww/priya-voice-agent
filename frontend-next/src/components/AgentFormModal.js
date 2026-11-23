'use client';

// Create / edit form for a voice agent. Used by the admin Agents page and by clients on their
// dashboard (lockedEmail set: the agent always belongs to the signed-in client).

import { useEffect, useState } from 'react';
import { Bot, FileJson, Zap } from 'lucide-react';
import { getProviderLabel } from '@/lib/providerDisplay';
import {
  AGENT_TYPE_BLURBS, AGENT_TYPE_ICONS, AGENT_TYPE_TEMPLATES, CARTESIA_INDIAN_VOICES, DEFAULT_AGENT_TYPE,
  DEFAULT_SMALLEST_VOICE, EDGE_MALE_VOICES, LANGUAGE_PRESETS, SARVAM_VOICE_NAMES, SMALLEST_FEMALE_VOICES,
  SMALLEST_MALE_VOICES, TTS_OPTIONS, autoAgentName, formDataFromAgent, makeInitialFormData, splitProviderLabel,
} from '@/lib/agentTemplates';
import {
  Badge, Button, ChoiceChips, Field, Modal, OptionCard, OptionGroup, SegmentedControl, useConfirm, useToast,
} from '@/components/ui';

const API = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';

function FormSection({ num, title, description }) {
  return (
    <div className="cc-form-section">
      <span className="cc-form-section__num">{num}</span>
      <div>
        <h3 className="cc-form-section__title">{title}</h3>
        {description && <p className="cc-form-section__desc">{description}</p>}
      </div>
    </div>
  );
}

export default function AgentFormModal({ open, agent = null, onClose, onSaved, lockedEmail = '', headers = {} }) {
  const toast = useToast();
  const confirm = useConfirm();
  const isEdit = Boolean(agent?.id);
  const [formData, setFormData] = useState(makeInitialFormData);
  const [saving, setSaving] = useState(false);
  const [smallestGenderFilter, setSmallestGenderFilter] = useState('all');

  useEffect(() => {
    if (!open) return;
    const base = agent ? formDataFromAgent(agent) : makeInitialFormData();
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setFormData(lockedEmail ? { ...base, assigned_email: lockedEmail } : base);
  }, [open, agent, lockedEmail]);

  const handleFileUpload = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const json = JSON.parse(event.target.result);
        setFormData((current) => ({ ...current, custom_json: json }));
        toast.success('Custom JSON loaded', `${file.name} will be saved with this agent.`);
      } catch {
        toast.error('Invalid JSON file', 'Please check the format.');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    const name = formData.name?.trim() ? formData.name.trim() : autoAgentName(formData);
    const payload = {
      ...formData,
      name,
      assigned_email: lockedEmail || formData.assigned_email,
      data_fields: formData.data_fields.split(',').map((s) => s.trim()).filter(Boolean),
    };
    setSaving(true);
    try {
      const res = await fetch(isEdit ? `${API}/api/agents/${agent.id}` : `${API}/api/agents`, {
        method: isEdit ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(isEdit ? 'Failed to update agent' : 'Failed to create agent', body.detail || 'The server rejected the request. Check the fields and try again.');
        return;
      }
      toast.success(isEdit ? 'Agent updated' : 'Agent created', isEdit ? `${name}: the next call uses these settings.` : name);
      onSaved?.(body);
      onClose();
    } catch (err) {
      console.error(err);
      toast.error('Error connecting to backend', 'Make sure the voice platform API is running.');
    } finally {
      setSaving(false);
    }
  };

  const handleAgentTypeChange = (agentType) => {
    const template = AGENT_TYPE_TEMPLATES[agentType] || AGENT_TYPE_TEMPLATES[DEFAULT_AGENT_TYPE];
    setFormData((current) => ({ ...current, agent_type: agentType, script: template.prompt, data_fields: template.fields }));
  };

  // Switching persona replaces the script — ask first if it was edited by hand.
  const selectAgentType = async (agentType) => {
    if (agentType === formData.agent_type) return;
    const currentTemplate = AGENT_TYPE_TEMPLATES[formData.agent_type];
    const customized = !currentTemplate || formData.script.trim() !== currentTemplate.prompt.trim();
    if (customized) {
      const ok = await confirm({
        title: `Switch to ${AGENT_TYPE_TEMPLATES[agentType].label}?`,
        message: 'This replaces the script and data fields with the template for the new persona. Your edits to the current script will be lost.',
        confirmLabel: 'Switch persona',
      });
      if (!ok) return;
    }
    handleAgentTypeChange(agentType);
  };

  const selectTtsProvider = (nextProvider) => {
    const nextVoice = nextProvider === 'smallest'
      ? (formData.smallest_voice || DEFAULT_SMALLEST_VOICE)
      : nextProvider === 'edge'
        ? 'en-IN-NeerjaExpressiveNeural'
        : ['sarvam', 'indic_parler'].includes(nextProvider)
          ? 'shreya'
          : formData.voice;
    setFormData({ ...formData, tts_provider: nextProvider, voice: nextVoice });
  };

  const selectedSmallestVoice = formData.smallest_voice || DEFAULT_SMALLEST_VOICE;
  const smallestIsFemale = SMALLEST_FEMALE_VOICES.some((v) => v.value === selectedSmallestVoice);
  const parsedDataFields = formData.data_fields.split(',').map((s) => s.trim()).filter(Boolean);

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      icon={<Bot size={18} />}
      title={isEdit ? 'Edit voice agent' : 'Create new voice agent'}
      subtitle={isEdit ? 'Changes apply to the next call once saved.' : 'Pick a persona, a native Indian voice and the details your agent should capture.'}
      dismissible={!saving}
      footer={(
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button type="submit" form="agent-form" loading={saving}>
            {isEdit ? 'Save changes' : 'Create agent'}
          </Button>
        </>
      )}
    >
        <form id="agent-form" onSubmit={handleSubmit}>
          {/* 1 — General */}
          <FormSection num="1" title="General settings" description="The persona sets the default prompt and data fields." />
          <Field label="Agent type (persona)">
            <OptionGroup label="Agent type" columns={2}>
              {Object.entries(AGENT_TYPE_TEMPLATES).map(([value, config]) => {
                const Icon = AGENT_TYPE_ICONS[value] || Bot;
                return (
                  <OptionCard
                    key={value}
                    compact
                    selected={formData.agent_type === value}
                    onSelect={() => selectAgentType(value)}
                    icon={<Icon size={16} />}
                    title={config.label}
                    description={AGENT_TYPE_BLURBS[value]}
                  />
                );
              })}
            </OptionGroup>
          </Field>
          <div className="row g-3 mt-1 mb-4">
            <div className="col-md-6">
              <Field label="Agent name" htmlFor="agent-name" hint="Leave blank to auto-name from persona and voice.">
                <input
                  id="agent-name"
                  className="cc-input"
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  placeholder={autoAgentName(formData)}
                />
              </Field>
            </div>
            <div className="col-md-6">
              {lockedEmail ? (
                <Field label="Owner" htmlFor="agent-email" hint="Agents you create belong to your account.">
                  <input id="agent-email" type="email" className="cc-input" value={lockedEmail} disabled readOnly />
                </Field>
              ) : (
                <Field label="Assign to user email" htmlFor="agent-email" required hint="Isolates agent to this client account.">
                  <input
                    id="agent-email"
                    type="email"
                    className="cc-input"
                    required
                    value={formData.assigned_email}
                    onChange={e => setFormData({...formData, assigned_email: e.target.value})}
                    placeholder="client@example.com"
                  />
                </Field>
              )}
            </div>
          </div>

          {/* 2 — Voice & speech */}
          <FormSection num="2" title="Native Indian voice & speech" description="Speech engine, persona voice, language and telephony." />
          <Field label="Indian speech engine">
            <OptionGroup label="Speech engine">
              {TTS_OPTIONS.map(({ value, Icon, meta }) => {
                const [title, description] = splitProviderLabel(getProviderLabel('tts', value));
                return (
                  <OptionCard
                    key={value}
                    compact
                    selected={formData.tts_provider === value}
                    onSelect={() => selectTtsProvider(value)}
                    icon={<Icon size={15} />}
                    title={title}
                    description={description}
                    meta={meta}
                  />
                );
              })}
            </OptionGroup>
            <div className="d-flex align-items-center gap-2 mt-2 cc-muted" style={{ fontSize: 12 }}>
              <span className="cc-dot cc-dot--live" /> Native Indian accent enforced for primary and fallback audio.
            </div>
          </Field>

          <div className="row g-3 mt-1">
            {formData.tts_provider === 'sarvam' && (
              <div className="col-md-6">
                <Field label="Indian voice persona" htmlFor="sarvam-voice" hint="All listed voices use native Indian speakers.">
                  <select
                    id="sarvam-voice"
                    className="cc-select"
                    value={formData.voice}
                    onChange={e => {
                      const newVoice = e.target.value;
                      const autoTts = SARVAM_VOICE_NAMES.has(newVoice.toLowerCase()) ? 'sarvam' : formData.tts_provider;
                      setFormData({ ...formData, voice: newVoice, tts_provider: autoTts });
                    }}
                  >
                    <optgroup label="Female - Native Indian">
                      <option value="shreya">Shreya - Professional</option>
                      <option value="ishita">Ishita - Conversational</option>
                      <option value="priya">Priya - Warm</option>
                      <option value="neha">Neha - Expressive</option>
                      <option value="pooja">Pooja - Natural</option>
                    </optgroup>
                    <optgroup label="Male - Native Indian">
                      <option value="shubh">Shubh - Friendly</option>
                      <option value="aditya">Aditya - Professional</option>
                      <option value="ashutosh">Ashutosh - Senior Advisory</option>
                      <option value="rohan">Rohan - Conversational</option>
                    </optgroup>
                  </select>
                </Field>
              </div>
            )}
            {formData.tts_provider === 'edge' && (
              <div className="col-md-6">
                <Field label="Microsoft India voice" htmlFor="edge-voice" hint="Hindi and Marathi automatically use their matching India-locale voice.">
                  <select
                    id="edge-voice"
                    className="cc-select"
                    value={EDGE_MALE_VOICES.has(String(formData.voice).toLowerCase()) || String(formData.voice).toLowerCase().includes('prabhat') ? 'en-IN-PrabhatNeural' : 'en-IN-NeerjaExpressiveNeural'}
                    onChange={e => setFormData({ ...formData, voice: e.target.value })}
                  >
                    <option value="en-IN-NeerjaExpressiveNeural">Neerja - Native Indian Female</option>
                    <option value="en-IN-PrabhatNeural">Prabhat - Native Indian Male</option>
                  </select>
                </Field>
              </div>
            )}
            {formData.tts_provider === 'cartesia' && (
              <div className="col-md-6">
                <Field label="Cartesia India-locale voice" htmlFor="cartesia-voice" hint="Only current Indian English, Hinglish, and Marathi voices are offered.">
                  <select
                    id="cartesia-voice"
                    className="cc-select"
                    value={formData.cartesia_voice_id}
                    onChange={e => {
                      const selected = CARTESIA_INDIAN_VOICES.find(voice => voice.value === e.target.value);
                      setFormData({...formData, cartesia_voice_id: e.target.value, voice: selected?.gender || 'female'});
                    }}
                  >
                    {CARTESIA_INDIAN_VOICES.map((voice) => (
                      <option key={voice.value} value={voice.value}>{voice.label}</option>
                    ))}
                  </select>
                </Field>
              </div>
            )}
            <div className={['sarvam', 'edge', 'cartesia'].includes(formData.tts_provider) ? 'col-md-6' : 'col-12'}>
              <Field label="Language" htmlFor="agent-language">
                <input
                  id="agent-language"
                  type="text"
                  className="cc-input"
                  value={formData.language}
                  onChange={e => setFormData({...formData, language: e.target.value})}
                  placeholder="e.g. English, Hindi"
                />
                <ChoiceChips
                  className="mt-1"
                  ariaLabel="Language presets"
                  options={LANGUAGE_PRESETS}
                  value={LANGUAGE_PRESETS.find((preset) => preset.toLowerCase() === String(formData.language).trim().toLowerCase()) || ''}
                  onChange={(language) => setFormData({ ...formData, language })}
                />
              </Field>
            </div>
          </div>

          {formData.tts_provider === 'smallest' && (
            <div className="cc-tile mt-3" style={{ background: 'var(--paper-100)' }}>
              <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
                <div className="d-flex align-items-center gap-2">
                  <span className="cc-strong" style={{ fontSize: 14 }}>Smallest AI — select voice</span>
                  <Badge tone="ink"><Zap size={11} /> ~100ms latency</Badge>
                </div>
                <SegmentedControl
                  size="sm"
                  ariaLabel="Filter voices by gender"
                  value={smallestGenderFilter}
                  onChange={setSmallestGenderFilter}
                  options={[
                    { value: 'all', label: 'All voices' },
                    { value: 'female', label: 'Female' },
                    { value: 'male', label: 'Male' },
                  ]}
                />
              </div>
              <Field label="Voice persona" htmlFor="smallest-voice">
                <select
                  id="smallest-voice"
                  className="cc-select"
                  value={selectedSmallestVoice}
                  onChange={e => e.target.value && setFormData({...formData, smallest_voice: e.target.value, voice: e.target.value})}
                >
                  {(smallestGenderFilter === 'all' || smallestGenderFilter === 'female') && (
                    <optgroup label="Female voices">
                      {SMALLEST_FEMALE_VOICES.map(v => (
                        <option key={v.value} value={v.value}>{v.label}</option>
                      ))}
                    </optgroup>
                  )}
                  {(smallestGenderFilter === 'all' || smallestGenderFilter === 'male') && (
                    <optgroup label="Male voices">
                      {SMALLEST_MALE_VOICES.map(v => (
                        <option key={v.value} value={v.value}>{v.label}</option>
                      ))}
                    </optgroup>
                  )}
                </select>
              </Field>
              <div className="d-flex flex-wrap align-items-center gap-2 mt-2 cc-muted" style={{ fontSize: 12.5 }}>
                Selected voice: <strong className="cc-strong text-capitalize">{selectedSmallestVoice}</strong>
                <Badge tone="paper">{smallestIsFemale ? 'Female' : 'Male'}</Badge>
                · Supports English, Hindi, Hinglish + 30 Indian languages
              </div>
            </div>
          )}

          <div className="row g-3 mt-1 mb-4">
            <div className="col-md-4">
              <Field label="Max duration (sec)" htmlFor="agent-duration">
                <input
                  id="agent-duration"
                  type="number"
                  className="cc-input"
                  value={formData.max_duration}
                  onChange={e => setFormData({...formData, max_duration: parseInt(e.target.value) || 300})}
                />
              </Field>
            </div>
            <div className="col-md-4">
              <Field label="Telephony provider" htmlFor="agent-telephony">
                <select id="agent-telephony" className="cc-select" value={formData.provider} onChange={e => setFormData({...formData, provider: e.target.value})}>
                  <option value="twilio">{getProviderLabel('telephony', 'twilio')}</option>
                  <option value="demo">{getProviderLabel('telephony', 'demo')}</option>
                </select>
              </Field>
            </div>
            <div className="col-md-4">
              <Field label="Speech recognition" htmlFor="agent-stt">
                <select id="agent-stt" className="cc-select" value={formData.stt_provider} onChange={e => setFormData({...formData, stt_provider: e.target.value})}>
                  <option value="sarvam">{getProviderLabel('stt', 'sarvam')}</option>
                  <option value="groq">{getProviderLabel('stt', 'groq')}</option>
                  <option value="deepgram">{getProviderLabel('stt', 'deepgram')}</option>
                  <option value="smallest">{getProviderLabel('stt', 'smallest')}</option>
                </select>
              </Field>
            </div>
          </div>

          {/* 3 — Behaviour */}
          <FormSection num="3" title="Behaviour & integration" description="What the agent extracts during the call and how it talks." />
          <div className="d-flex flex-column gap-3">
            <Field label="Data extraction fields" htmlFor="agent-fields" hint="Comma separated list of variables to extract during the call.">
              <input
                id="agent-fields"
                type="text"
                className="cc-input"
                value={formData.data_fields}
                onChange={e => setFormData({...formData, data_fields: e.target.value})}
                placeholder="interested, budget, location"
              />
              {parsedDataFields.length > 0 && (
                <div className="d-flex flex-wrap gap-1 mt-1">
                  {parsedDataFields.map((field, i) => <span key={`${field}-${i}`} className="cc-chip"><span>{field}</span></span>)}
                </div>
              )}
            </Field>

            <Field
              label="Agent prompt / script (editable)"
              htmlFor="agent-script"
              aside={<span className="cc-faint" style={{ letterSpacing: 0, textTransform: 'none' }}>{formData.script.length.toLocaleString()} chars</span>}
            >
              <textarea
                id="agent-script"
                className="cc-textarea cc-textarea--mono"
                rows="10"
                required
                value={formData.script}
                onChange={e => setFormData({...formData, script: e.target.value})}
                placeholder="You are an AI assistant..."
              />
            </Field>

            <Field label="Import custom JSON schema (optional)" hint="Upload a JSON file to override the default flow structure.">
              <label className="cc-dropzone">
                <input type="file" accept=".json" onChange={handleFileUpload} className="visually-hidden" />
                <span className="cc-dropzone__icon"><FileJson size={18} /></span>
                <span style={{ minWidth: 0 }}>
                  <span className="d-block fw-semibold" style={{ fontSize: 14 }}>
                    {formData.custom_json ? 'Custom JSON loaded and ready to save' : 'Choose a .json file'}
                  </span>
                  <span className="cc-muted" style={{ fontSize: 12.5 }}>
                    {formData.custom_json ? 'It will be stored with this agent when you save.' : 'Click to browse — the file is validated locally first.'}
                  </span>
                </span>
                {formData.custom_json && (
                  <button
                    type="button"
                    className="cc-btn cc-btn--ghost cc-btn--sm ms-auto"
                    onClick={(event) => {
                      event.preventDefault();
                      setFormData({ ...formData, custom_json: null });
                    }}
                  >
                    Remove
                  </button>
                )}
              </label>
            </Field>
          </div>
        </form>
    </Modal>
  );
}
