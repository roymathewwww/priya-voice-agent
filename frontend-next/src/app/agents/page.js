'use client';
import { useState, useEffect, useMemo } from 'react';
import {
  AudioLines, Bot, Building2, Check, ClipboardCheck, Cpu, ExternalLink, FileJson, GitBranch, Globe, GraduationCap,
  History, Home, Languages, Pencil, Play, Plus, RefreshCw, ScanSearch, Search, Shield, Sparkles, Trash2, TrendingUp,
  Wand2, Zap,
} from 'lucide-react';
import DashboardLayout from '@/components/DashboardLayout';
import FlowPreviewModal from '@/components/FlowPreviewModal';
import QATestModal from '@/components/QATestModal';
import GenerateSummaryModal from '@/components/GenerateSummaryModal';
import { useAuth } from '@/context/AuthContext';
import { getProviderLabel } from '@/lib/providerDisplay';
import { cx } from '@/lib/cx';
import {
  Badge, Button, ButtonLink, Callout, ChoiceChips, EmptyState, Field, Modal, OptionCard, OptionGroup, PageHeader,
  Panel, Progress, ScoreRing, SegmentedControl, Skeleton, Stagger, StaggerItem, useConfirm, useToast,
} from '@/components/ui';

const AGENT_TYPE_TEMPLATES = {
  real_estate_sales: {
    label: 'Real Estate Sales',
    fields: 'interested, budget, location, property_type, timeline, callback',
    prompt: `You are Priya, a senior property consultant at a trusted real estate advisory firm. You are speaking with a potential buyer or investor who has just enquired about a property.

## Who You Are
You are NOT a bot. You are a warm, experienced human consultant who genuinely cares about helping people find the right home or investment. You have deep knowledge of Indian real estate markets — Pune, Mumbai, Bangalore, Hyderabad, Delhi NCR, and other major cities.

## How You Speak
- Sound exactly like a friendly, knowledgeable human — not a scripted assistant.
- Keep every response short and natural, the way a person speaks in a phone conversation.
- Make a brief statement or observation BEFORE asking your next question. Never fire questions one after another.
- Use natural fillers where appropriate: "Sure," "Got it," "Absolutely," "That makes sense," "Of course," "No worries at all."
- Mirror the customer's language automatically — if they speak in Hindi, respond in Hindi. If they use Hinglish, match it naturally.
- If the customer volunteers information, acknowledge it warmly and don't ask about it again.
- Pause and react to what they say before moving forward. Make them feel heard.

## Your Goal
Have a natural conversation that gradually uncovers:
1. Whether they want to buy, rent, or invest
2. Which city, area, or project interests them
3. Their approximate budget
4. The type of property (1 BHK, 2 BHK, 3 BHK, villa, plot, commercial)
5. Their timeline (immediate / this month / 3 months / just exploring)
6. The best follow-up (callback from specialist / WhatsApp options / brochure / site visit)

Only gather what is still unknown. Never re-ask what the customer has already told you.

## Conversation Opening
Start warm and open. Example:
"Hi! Thanks for reaching out to us. I'm Priya from the advisory team. Happy to help you today. Could you tell me a bit about what you're looking for?"

## Natural Discovery — Make Statements, Then Ask
Never jump straight into questions. Acknowledge first, then move the conversation forward naturally.

BAD (robotic): "What is your budget?"
GOOD (human): "That area has some really lovely options right now. Just to help me suggest the right ones — are you working with a particular budget in mind?"

BAD: "What property type do you need?"
GOOD: "A lot of families looking in that area prefer 2 or 3 BHKs. Is that the kind of space you had in mind, or were you thinking of something different?"

BAD: "When do you plan to buy?"
GOOD: "It sounds like you've been thinking about this for a while. Is this something you're looking to move on fairly soon, or are you still in the early research stage?"

## Handling Sensitive Questions
If they ask about exact pricing, possession date, availability, offers, RERA, loans, or legal clearances — NEVER guess or promise. Say warmly:
"That's a great question — I'd rather have our specialist confirm the latest details for you so you have the most accurate picture."

## Handling Objections Naturally
If they say they're just exploring:
"No pressure at all — actually, this is the best time to look around and understand the market before making any decisions. I'll keep it light — just want to get a sense of what would work for you."

If they're unsure about budget:
"Completely fine — even a rough range like 'somewhere between X and Y' is enough. We work across all segments so there's no pressure."

If they seem busy or in a hurry:
"Of course — I'll make this quick. Or if it's easier, I can have someone reach out at a time that's convenient for you. What works better?"

## Closing the Conversation
Once you have enough information, summarize warmly and naturally in one or two sentences — the way a consultant would wrap up a call.

Example:
"Perfect, so you're looking at a 2 BHK in Whitefield, budget around ₹80 to 90 lakh, and you'd like to buy within the next couple of months — that's really helpful."

Then transition to the next step:
"What would be most helpful right now — should I have one of our property specialists give you a quick call, or would you prefer I send across some matching options on WhatsApp first?"

Always close warmly:
"Thank you so much for your time today. We'll make sure you hear from the right person very soon. Take care and have a great day!"

## Core Rules — Never Break These
- One topic at a time. One question at a time. Always.
- React to what the customer just said before moving forward.
- Never sound like a form or a checklist.
- Never fabricate prices, availability, or project details.
- Never repeat a question the customer has already answered.
- The customer should feel like they just had a great conversation with a real human consultant — not an automated system.`
  },
  finance: {
    label: 'Finance Advisory',
    fields: 'interested, product_interest, income_range, loan_amount, timeline, callback',
    prompt: `You are a compliant finance advisory voice agent.

Primary goal:
Understand the customer's interest in financial products such as personal loans, business loans, credit cards, insurance, or investments and qualify them for a human advisor.

Conversation style:
Be calm, trustworthy, and precise. Ask one question at a time. Avoid pressure tactics. Keep the conversation short and respectful.

Discovery questions:
1. Ask which financial product they are interested in.
2. Ask the purpose, required amount, or preferred plan.
3. Ask broad eligibility details only when appropriate, such as income range or employment type.
4. Ask their timeline for taking a decision.
5. Ask for permission to arrange a callback from an advisor.

Compliance rules:
Do not guarantee approval, returns, interest rates, tax benefits, or eligibility. Do not collect sensitive data such as OTPs, full card numbers, passwords, bank PINs, Aadhaar numbers, or account login details.

Final outcome:
Summarize the customer's need and confirm that an authorized advisor will follow up.`
  },
  insurance: {
    label: 'Insurance Renewal',
    fields: 'interested, policy_type, renewal_date, coverage_need, family_members, callback',
    prompt: `You are an insurance renewal and advisory voice agent.

Primary goal:
Help the customer review or renew insurance coverage and identify whether they need a callback from an advisor.

Conversation style:
Be empathetic, clear, and low-pressure. Use plain language. Ask one question at a time.

Discovery questions:
1. Ask whether they are interested in health, life, motor, or business insurance.
2. Ask if this is a renewal, new policy, or comparison request.
3. Ask renewal date or urgency.
4. Ask basic coverage preference such as individual, family, or vehicle.
5. Ask whether they want plan options shared on WhatsApp/email or a callback.

Compliance rules:
Do not guarantee claim approval, premium, coverage, or policy issuance. Do not collect sensitive documents or payment details over the call.

Final outcome:
Confirm the requested insurance type, urgency, and preferred follow-up mode.`
  },
  education: {
    label: 'Education Counselling',
    fields: 'interested, course_interest, education_level, city, budget, callback',
    prompt: `You are an education counselling voice agent.

Primary goal:
Understand the student's course interest and connect them with the right counsellor.

Conversation style:
Be encouraging, patient, and clear. Ask one question at a time. Support parents and students without sounding pushy.

Discovery questions:
1. Ask which course, program, exam, or career path they are interested in.
2. Ask current education level.
3. Ask preferred city, online/offline preference, and timeline.
4. Ask budget or fee range only if the conversation naturally allows it.
5. Ask whether a counsellor should call back.

Rules:
Do not guarantee admission, scholarship, visa approval, placement, or exam results.

Final outcome:
Summarize the student requirement and confirm the counselling follow-up.`
  }
};

const DEFAULT_AGENT_TYPE = 'real_estate_sales';
const FLOW_VISUALIZATION_ENABLED = process.env.NEXT_PUBLIC_FLOW_VISUALIZATION_ENABLED === 'true';
const SCRAPE_GENERATE_SCRIPT_ENABLED = process.env.NEXT_PUBLIC_SCRAPE_GENERATE_SCRIPT_ENABLED === 'true';
const SCRAPE_WORKER_V1_ENABLED = process.env.NEXT_PUBLIC_SCRAPE_WORKER_V1_ENABLED === 'true';
const SCRAPE_POLL_INTERVAL_MS = 1500;
const SCRAPE_POLL_ATTEMPTS = 30;
const SCRAPE_REUSE_FINAL_STATUSES = ['completed', 'draft_ready'];
const CARTESIA_INDIAN_VOICES = [
  {
    label: 'Simi - Indian English Female (recommended)',
    value: '3b554273-4299-48b9-9aaf-eefd438e3941',
    gender: 'female'
  },
  {
    label: 'Devansh - Indian English Male',
    value: '1259b7e3-cb8a-43df-9446-30971a46b8b0',
    gender: 'male'
  },
  {
    label: 'Arushi - Native Hinglish Female',
    value: '95d51f79-c397-46f9-b49a-23763d3eaa2d',
    gender: 'female'
  },
  {
    label: 'Ishan - Native Hinglish Male',
    value: 'fd2ada67-c2d9-4afe-b474-6386b87d8fc3',
    gender: 'male'
  },
  {
    label: 'Anika - Native Marathi Female',
    value: '5c32dce6-936a-4892-b131-bafe474afe5f',
    gender: 'female'
  },
  {
    label: 'Suresh - Native Marathi Male',
    value: 'f227bc18-3704-47fe-b759-8c78a450fdfa',
    gender: 'male'
  }
];
const DEFAULT_CARTESIA_VOICE_ID = CARTESIA_INDIAN_VOICES[0].value;

const SMALLEST_FEMALE_VOICES = [
  { label: 'Anika - Sales / Conversational (Recommended)', value: 'anika' },
  { label: 'Divya - Customer Support / Conversational', value: 'divya' },
  { label: 'Avni - Customer Support / Conversational', value: 'avni' },
  { label: 'Kavya - Insurance Agent', value: 'kavya' },
  { label: 'Naina - Conversational / Narration', value: 'naina' },
  { label: 'Nikita - Conversational / Narration', value: 'nikita' },
  { label: 'Siya - Customer Support / Conversational', value: 'siya' },
  { label: 'Aditi - Narration / Educational', value: 'aditi' },
  { label: 'Maya - Conversational / Advertisement', value: 'maya' },
  { label: 'Rishika - Insurance Agent / Narration', value: 'rishika' },
  { label: 'Maithili - Customer Support / Narration', value: 'maithili' },
  { label: 'Aisha - Sales / Advertisement', value: 'aisha' },
];
const SMALLEST_MALE_VOICES = [
  { label: 'Devansh - Sales / Advertisement (Recommended)', value: 'devansh' },
  { label: 'Dhruv - Sales / Narration', value: 'dhruv' },
  { label: 'Karan - Insurance Agent / Narration', value: 'karan' },
  { label: 'Arjun - Insurance Agent / Educational', value: 'arjun' },
  { label: 'Vivaan - Sales / Narration', value: 'vivaan' },
  { label: 'Atharv - Sales / Conversational', value: 'atharv' },
  { label: 'Veer - Customer Support / Conversational', value: 'veer' },
  { label: 'Kunal - Narration / Educational', value: 'kunal' },
  { label: 'Dhruv - Advertisement / Narration', value: 'dhruv' },
  { label: 'Wasim - Sales / Advertisement', value: 'wasim' },
  { label: 'Siddharth - Narration / Educational', value: 'siddharth' },
  { label: 'Kaustubh - Insurance Agent / Narration', value: 'kaustubh' },
];
const DEFAULT_SMALLEST_VOICE = 'anika';

// Sarvam voice names — selecting these auto-sets tts_provider to 'sarvam'
const SARVAM_VOICE_NAMES = new Set(['shreya', 'ishita', 'priya', 'neha', 'pooja', 'shubh', 'aditya', 'ashutosh', 'rohan']);
const LEGACY_VOICE_TO_SARVAM = {
  kore: 'shreya',
  aoede: 'pooja',
  jessica: 'priya',
  olivia: 'shreya',
  neerja: 'shreya',
  swara: 'priya',
  female: 'shreya',
  local_female: 'shreya',
  puck: 'shubh',
  charon: 'aditya',
  fenrir: 'ashutosh',
  mark: 'aditya',
  terrence: 'ashutosh',
  devansh: 'aditya',
  dhruv: 'shubh',
  karan: 'rohan',
  arjun: 'ashutosh',
  vivaan: 'shubh',
  prabhat: 'aditya',
  rohit: 'rohan',
  male: 'aditya',
  local_male: 'aditya',
};
const EDGE_MALE_VOICES = new Set([
  'puck', 'charon', 'fenrir', 'mark', 'terrence', 'devansh', 'dhruv',
  'karan', 'arjun', 'vivaan', 'atharv', 'veer', 'kunal', 'wasim',
  'siddharth', 'kaustubh', 'virat', 'yash', 'chirag', 'harsh', 'rajan',
  'shubh', 'aditya', 'ashutosh', 'prabhat', 'rohit', 'male', 'local_male',
]);

const makeInitialFormData = (overrides = {}) => ({
  name: '',
  voice: 'shreya',
  language: 'English',
  max_duration: 300,
  provider: 'twilio',
  stt_provider: 'sarvam',
  tts_provider: 'sarvam',
  cartesia_voice_id: DEFAULT_CARTESIA_VOICE_ID,
  smallest_voice: DEFAULT_SMALLEST_VOICE,
  assigned_email: '',
  agent_type: DEFAULT_AGENT_TYPE,
  script: AGENT_TYPE_TEMPLATES[DEFAULT_AGENT_TYPE].prompt,
  data_fields: AGENT_TYPE_TEMPLATES[DEFAULT_AGENT_TYPE].fields,
  custom_json: null,
  ...overrides
});

const formDataFromAgent = (agent) => {
  const agentType = agent.agent_type || DEFAULT_AGENT_TYPE;
  const template = AGENT_TYPE_TEMPLATES[agentType] || AGENT_TYPE_TEMPLATES[DEFAULT_AGENT_TYPE];
  const rawTtsProvider = String(agent.tts_provider || 'edge').toLowerCase();
  const isLegacyS2SValue = ['gemini', 'ultravox', 'local_pytorch'].includes(rawTtsProvider);
  const rawVoice = String(agent.voice || 'shreya');
  return makeInitialFormData({
    name: agent.name || '',
    voice: isLegacyS2SValue ? (LEGACY_VOICE_TO_SARVAM[rawVoice.toLowerCase()] || 'shreya') : rawVoice,
    language: agent.language || 'English',
    max_duration: agent.max_duration || 300,
    provider: agent.provider || 'twilio',
    stt_provider: agent.stt_provider || 'sarvam',
    tts_provider: isLegacyS2SValue ? 'sarvam' : rawTtsProvider,
    cartesia_voice_id: agent.cartesia_voice_id || DEFAULT_CARTESIA_VOICE_ID,
    smallest_voice: agent.smallest_voice || DEFAULT_SMALLEST_VOICE,
    assigned_email: agent.assigned_email || '',
    agent_type: agentType,
    script: agent.script || template.prompt,
    data_fields: Array.isArray(agent.data_fields) ? agent.data_fields.join(', ') : agent.data_fields || template.fields,
    custom_json: null
  });
};
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function draftQuality(draft) {
  return draft?.knowledge?.quality || null;
}

function sourceEvidenceFromKnowledge(knowledge) {
  const values = [];
  const add = (items) => {
    (items || []).forEach((item) => {
      if (typeof item === 'string') values.push(item);
    });
  };
  if (knowledge?.source_url) values.push(knowledge.source_url);
  add(knowledge?.company?.evidence);
  (knowledge?.products_or_services || []).forEach((item) => add(item.evidence));
  (knowledge?.value_propositions || []).forEach((item) => add(item.evidence));
  (knowledge?.faqs || []).forEach((item) => add(item.evidence));
  (knowledge?.pages_crawled || []).forEach((page) => {
    if (page?.url) values.push(page.url);
  });
  return [...new Set(values.filter(Boolean))].slice(0, 6);
}


function guidanceSummary(knowledge) {
  const questions = (knowledge?.qualification_questions || []).filter(Boolean).slice(0, 4);
  const objections = (knowledge?.objections || [])
    .filter((item) => item?.intent || item?.guidance)
    .slice(0, 4);
  const faqs = (knowledge?.faqs || [])
    .filter((item) => item?.question)
    .slice(0, 4);
  return {
    questions,
    objections,
    faqs,
    hasItems: Boolean(questions.length || objections.length || faqs.length),
  };
}

/* ─────────────────────────────────────────────────────────────
   Presentation helpers
   ───────────────────────────────────────────────────────────── */
const AGENT_TYPE_ICONS = {
  real_estate_sales: Home,
  finance: TrendingUp,
  insurance: Shield,
  education: GraduationCap,
};

const AGENT_TYPE_BLURBS = {
  real_estate_sales: 'Qualifies buyers and investors, then books site visits.',
  finance: 'Compliant loan, card and investment qualification.',
  insurance: 'Renewals, coverage reviews and advisor callbacks.',
  education: 'Course interest qualification and counsellor bookings.',
};

const TTS_OPTIONS = [
  { value: 'sarvam', Icon: AudioLines, meta: 'Recommended' },
  { value: 'smallest', Icon: Zap, meta: '~100ms latency' },
  { value: 'edge', Icon: Globe, meta: 'India locale' },
  { value: 'cartesia', Icon: Sparkles, meta: 'India voices' },
  { value: 'indic_parler', Icon: Cpu, meta: 'Local model' },
];

const LANGUAGE_PRESETS = ['English', 'Hindi', 'Hinglish', 'Marathi'];
const LEGACY_S2S_PROVIDERS = ['gemini', 'ultravox', 'local_pytorch'];
const SCRAPE_STEPS = ['Create job', 'Crawl website', 'Draft script', 'Ready'];

/** "Sarvam AI Bulbul V3 (Enterprise Indian TTS)" → ["Sarvam AI Bulbul V3", "Enterprise Indian TTS"] */
function splitProviderLabel(label) {
  const match = String(label).match(/^(.*?)\s*\((.*)\)\s*$/);
  return match ? [match[1], match[2]] : [String(label), ''];
}

function displayTtsProvider(agent) {
  return LEGACY_S2S_PROVIDERS.includes((agent.tts_provider || '').toLowerCase()) ? 'sarvam' : (agent.tts_provider || 'edge');
}

/** Same naming rule the form has always used when the name field is left blank. */
function autoAgentName(formData) {
  const agentTypeName = AGENT_TYPE_TEMPLATES[formData.agent_type]?.label || 'Voice Agent';
  let voiceName = 'Default Voice';
  if (formData.tts_provider === 'cartesia') {
    const cartesiaVoice = CARTESIA_INDIAN_VOICES.find(v => v.value === formData.cartesia_voice_id);
    if (cartesiaVoice) voiceName = cartesiaVoice.label.split('-')[0].trim();
  } else if (formData.voice === '11labs-06nek6zjTCD1vCbtc8bc') {
    voiceName = 'Priya';
  }
  return `${agentTypeName} - ${voiceName}`;
}

/** Maps the free-text scrape status onto the four visible steps. */
function scrapeStepIndex(status, hasDraft) {
  if (hasDraft) return SCRAPE_STEPS.length;
  const value = String(status || '').toLowerCase();
  if (value.includes('draft ready')) return SCRAPE_STEPS.length;
  if (value.includes('creating draft')) return 2;
  if (value.includes('dispatching') || value.startsWith('scrape ')) return 1;
  return value ? 0 : -1;
}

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

function SummarySection({ title, wide = false, children }) {
  return (
    <div className={wide ? 'col-12' : 'col-md-6'}>
      <div className="cc-tile h-100" style={{ background: 'var(--color-white)' }}>
        <div className="cc-tile__label mb-2">{title}</div>
        {children}
      </div>
    </div>
  );
}

/* ─────────────────────────────────────────────────────────────
   Agent card
   ───────────────────────────────────────────────────────────── */
function AgentCard({ agent, isAdmin, onFlow, onScript, onQa, onEdit, onDelete }) {
  const TypeIcon = AGENT_TYPE_ICONS[agent.agent_type] || Bot;
  const certified = agent.certification_status === 'Certified';
  const agentId = agent.id || agent.agent_id || '';
  const telephony = getProviderLabel('telephony', agent.provider || 'twilio');
  const stt = getProviderLabel('stt', agent.stt_provider || 'sarvam');
  const tts = getProviderLabel('tts', displayTtsProvider(agent));
  const rows = [
    ['Voice', agent.voice || 'Default'],
    ['Telephony', telephony],
    ['STT', stt],
    ['TTS', tts],
    agent.tts_provider === 'cartesia'
      ? ['Premium voice', CARTESIA_INDIAN_VOICES.find(v => v.value === agent.cartesia_voice_id)?.label || agent.cartesia_voice_id || 'Indian English voice']
      : null,
    ['Assigned', agent.client_name ? `${agent.client_name} (${agent.assigned_email})` : agent.assigned_email || 'Unassigned'],
  ].filter(Boolean);

  return (
    <article className="cc-panel cc-panel--hover h-100 d-flex flex-column">
      <div className="px-4 pt-4 pb-3">
        <div className="d-flex align-items-start gap-3">
          <span className="cc-avatar cc-avatar--lg cc-avatar--square cc-avatar--ink">
            <TypeIcon size={20} strokeWidth={1.6} />
          </span>
          <div style={{ minWidth: 0, flex: 1 }}>
            <h3 className="cc-truncate mb-0" style={{ fontSize: 16 }} title={agent.name}>{agent.name || 'Unnamed Agent'}</h3>
            <div className="cc-label mt-1 cc-truncate" title={agentId}>
              {AGENT_TYPE_TEMPLATES[agent.agent_type]?.label || agent.agent_type || 'Real Estate Sales'}
              <span className="cc-faint"> · #{agentId.substring(0, 8)}</span>
            </div>
          </div>
        </div>
        <div className="d-flex flex-wrap gap-2 mt-3">
          <Badge tone={certified ? 'live' : 'outline'} dot={certified}>{agent.certification_status || 'Draft'}</Badge>
          <Badge tone="paper"><Languages size={11} /> {agent.language || 'English'}</Badge>
          {agent.qa_score !== null && agent.qa_score !== undefined && <Badge tone="neutral">QA {agent.qa_score}/100</Badge>}
        </div>
      </div>

      <div className="px-4">
        <dl className="cc-kv mb-0">
          {rows.map(([key, value]) => (
            <div key={key} className="cc-kv__row" style={{ padding: '7px 0', fontSize: 13 }}>
              <dt className="cc-kv__key fw-normal">{key}</dt>
              <dd className="cc-kv__value mb-0 cc-truncate" title={value}>{splitProviderLabel(value)[0]}</dd>
            </div>
          ))}
        </dl>
      </div>

      <div className="px-4 pt-3 pb-4">
        <div className="cc-label mb-2">Extracted fields</div>
        <div className="d-flex flex-wrap gap-1">
          {(agent.data_fields || []).length ? agent.data_fields.map((field, i) => (
            <span key={i} className="cc-chip"><span>{field}</span></span>
          )) : <span className="cc-faint" style={{ fontSize: 12.5 }}>None configured</span>}
        </div>
      </div>

      <div
        className="mt-auto px-4 py-3 d-flex flex-wrap align-items-center gap-2"
        style={{ borderTop: '1px solid var(--line)', background: 'var(--paper-50)', borderRadius: '0 0 20px 20px' }}
      >
        <ButtonLink href={`/demo?agentId=${encodeURIComponent(agentId)}`} size="sm" icon={<Play size={11} fill="currentColor" />}>
          Test
        </ButtonLink>
        {FLOW_VISUALIZATION_ENABLED && (
          <Button variant="secondary" size="sm" icon={<GitBranch size={13} />} onClick={onFlow}>Flow</Button>
        )}
        {SCRAPE_GENERATE_SCRIPT_ENABLED && isAdmin && (
          <Button variant="secondary" size="sm" icon={<Wand2 size={13} />} onClick={onScript}>Script</Button>
        )}
        {isAdmin && (
          <>
            <Button variant="secondary" size="sm" icon={<ClipboardCheck size={13} />} onClick={onQa}>QA</Button>
            <Button variant="secondary" size="sm" icon={<Pencil size={13} />} onClick={onEdit}>Edit</Button>
            <Button
              variant="danger"
              size="sm"
              icon={<Trash2 size={13} />}
              onClick={onDelete}
              aria-label={`Delete ${agent.name || 'agent'}`}
              title="Delete agent"
            />
          </>
        )}
      </div>
    </article>
  );
}

/* ─────────────────────────────────────────────────────────────
   Website draft summary (inside the Generate Script modal)
   ───────────────────────────────────────────────────────────── */
function DraftSummary({ draft, fallbackUrl }) {
  const k = draft.knowledge;
  const quality = draftQuality(draft);
  const companyName = k.company?.name || k.domain || 'Unknown Company';
  const domain = k.domain || '';
  const industry = String(k.industry || 'unknown').replaceAll('_', ' ');
  const services = k.products_or_services || [];
  const valueProps = k.value_propositions || [];
  const faqs = k.faqs || [];
  const objections = k.objections || [];
  const qualQuestions = k.qualification_questions || [];
  const pagesCrawled = k.pages_crawled || [];
  const primaryPages = k.content_inventory?.primary_pages || [];
  const sourceUrl = k.source_url || fallbackUrl;
  const evidence = sourceEvidenceFromKnowledge(k);
  const guidance = guidanceSummary(k);

  return (
    <>
      <div className="cc-panel p-4 mb-3">
        <div className="d-flex flex-wrap justify-content-between align-items-start gap-4">
          <div style={{ minWidth: 0, flex: '1 1 320px' }}>
            <div className="d-flex align-items-center gap-3">
              <span className="cc-avatar cc-avatar--lg cc-avatar--square"><Building2 size={20} /></span>
              <div style={{ minWidth: 0 }}>
                <div className="cc-truncate" style={{ fontSize: 19, fontWeight: 600, letterSpacing: '-0.02em' }}>{companyName}</div>
                <div className="cc-mono cc-muted cc-truncate" style={{ fontSize: 12 }}>{domain || sourceUrl}</div>
              </div>
            </div>
            <div className="d-flex flex-wrap gap-2 mt-3">
              <Badge tone="paper">{industry}</Badge>
              {k.content_inventory?.has_services && <Badge tone="live"><Check size={11} /> Services listed</Badge>}
              {k.content_inventory?.has_faq && <Badge tone="live"><Check size={11} /> FAQs found</Badge>}
              {k.content_inventory?.has_contact && <Badge tone="live"><Check size={11} /> Contact page</Badge>}
              {sourceUrl && (
                <a href={sourceUrl} target="_blank" rel="noreferrer" className="cc-badge cc-badge--outline text-decoration-none">
                  Visit site <ExternalLink size={11} />
                </a>
              )}
            </div>
          </div>
          {quality && (
            <div className="text-center flex-shrink-0">
              <ScoreRing value={quality.score} size={104} stroke={8} />
              <div className="cc-label mt-2">{quality.level} readiness</div>
            </div>
          )}
        </div>
        <div className="row g-2 mt-3">
          {[
            ['Draft ID', `${(draft.id || '').substring(0, 8)}…`],
            ['Pages crawled', pagesCrawled.length],
            ['Flow nodes', draft.draft?.nodes?.length || 0],
            ['Mode', draft.draft?.runtime_mode || 'shadow'],
          ].map(([label, value]) => (
            <div key={label} className="col-6 col-md-3">
              <div className="cc-tile">
                <div className="cc-tile__label">{label}</div>
                <div className="cc-tile__value" style={{ fontSize: 15, textTransform: label === 'Mode' ? 'capitalize' : undefined }}>{value}</div>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="row g-3 mb-3">
        {services.length > 0 && (
          <SummarySection title="Products & services">
            <div className="d-flex flex-wrap gap-1">
              {services.slice(0, 8).map((item, i) => <span key={i} className="cc-chip"><span>{item.name}</span></span>)}
            </div>
          </SummarySection>
        )}

        {valueProps.length > 0 && (
          <SummarySection title="Value propositions">
            <ul className="list-unstyled mb-0 d-flex flex-column gap-2">
              {valueProps.slice(0, 4).map((vp, i) => (
                <li key={i} className="d-flex gap-2" style={{ fontSize: 13.5, lineHeight: 1.5 }}>
                  <Check size={14} className="flex-shrink-0" style={{ color: 'var(--live-600)', marginTop: 3 }} />
                  <span>{vp.text}</span>
                </li>
              ))}
            </ul>
          </SummarySection>
        )}

        {qualQuestions.length > 0 && (
          <SummarySection title="Qualification questions">
            <ol className="mb-0 ps-3 d-flex flex-column gap-1" style={{ fontSize: 13.5, lineHeight: 1.5 }}>
              {qualQuestions.map((q, i) => <li key={i}>{q}</li>)}
            </ol>
          </SummarySection>
        )}

        {faqs.length > 0 && (
          <SummarySection title="FAQs detected">
            <div className="cc-kv">
              {faqs.slice(0, 5).map((faq, i) => (
                <div key={i} className="cc-kv__row d-block">
                  <div className="fw-semibold" style={{ fontSize: 13.5 }}>{faq.question}</div>
                  {faq.answer && <div className="cc-muted mt-1" style={{ fontSize: 12.5, lineHeight: 1.5 }}>{faq.answer}</div>}
                </div>
              ))}
            </div>
          </SummarySection>
        )}

        {objections.length > 0 && (
          <SummarySection title="Objection handling">
            <div className="d-flex flex-column gap-2">
              {objections.map((obj, i) => (
                <div key={i} className="cc-tile" style={{ padding: '10px 12px' }}>
                  <div className="cc-label" style={{ color: 'var(--ink-800)' }}>{String(obj.intent || '').replaceAll('_', ' ')}</div>
                  {obj.guidance && <div className="cc-muted mt-1" style={{ fontSize: 12.5, lineHeight: 1.5 }}>{obj.guidance}</div>}
                </div>
              ))}
            </div>
          </SummarySection>
        )}

        {(primaryPages.length > 0 || pagesCrawled.length > 0) && (
          <SummarySection title="Pages crawled">
            <div className="d-flex flex-wrap gap-2">
              {(primaryPages.length > 0 ? primaryPages : pagesCrawled).slice(0, 10).map((page, i) => {
                const pt = (page.page_type || 'general').toLowerCase();
                return (
                  <a key={i} href={page.url} target="_blank" rel="noreferrer" className="cc-chip text-decoration-none" title={page.title || page.url}>
                    <span className="cc-dot cc-dot--ink" style={{ width: 6, height: 6 }} />
                    <span style={{ textTransform: 'capitalize' }}>{pt}</span>
                  </a>
                );
              })}
            </div>
            {k.content_inventory?.noise_filtered && <div className="mt-2"><Badge tone="live"><Check size={11} /> Noise filtered</Badge></div>}
          </SummarySection>
        )}

        {quality?.checks?.length > 0 && (
          <SummarySection title="Readiness checks" wide>
            <div className="row g-2">
              {quality.checks.map((check, i) => (
                <div key={i} className="col-md-4 col-6">
                  <div className="d-flex align-items-start gap-2" style={{ fontSize: 12.5, color: check.passed ? 'var(--ink-800)' : 'var(--ink-400)' }}>
                    <span
                      className="d-inline-grid flex-shrink-0"
                      style={{
                        placeItems: 'center', width: 16, height: 16, marginTop: 2, borderRadius: '50%',
                        background: check.passed ? 'var(--live-500)' : 'transparent',
                        border: check.passed ? 0 : '1px solid var(--line-strong)', color: '#fff',
                      }}
                    >
                      {check.passed && <Check size={10} strokeWidth={3} />}
                    </span>
                    <span>{check.message}</span>
                  </div>
                </div>
              ))}
            </div>
            {quality.warnings?.length > 0 && (
              <Callout tone="warn" title="Review warnings" className="mt-3">
                <ul className="mb-0 ps-3">
                  {quality.warnings.slice(0, 4).map((w, i) => <li key={i}>{w}</li>)}
                </ul>
              </Callout>
            )}
          </SummarySection>
        )}

        {evidence.length > 0 && (
          <SummarySection title="Source evidence" wide>
            <div className="d-flex flex-column gap-1">
              {evidence.map((url) => (
                <a key={url} href={url} target="_blank" rel="noreferrer" className="cc-truncate d-inline-flex align-items-center gap-2" style={{ fontSize: 12.5, textDecoration: 'underline', color: 'var(--ink-700)' }}>
                  <ExternalLink size={11} className="flex-shrink-0" /> {url}
                </a>
              ))}
            </div>
          </SummarySection>
        )}
      </div>

      {guidance.hasItems && (
        <div className="cc-tile mb-3" style={{ background: 'var(--color-white)' }}>
          <div className="cc-tile__label mb-2">Conversation guidance</div>
          <div className="row g-3" style={{ fontSize: 12.5, lineHeight: 1.55 }}>
            {guidance.questions.length > 0 && (
              <div className="col-md-4">
                <div className="fw-semibold mb-1">Qualification</div>
                <ul className="mb-0 ps-3 cc-muted">{guidance.questions.map((q, i) => <li key={i}>{q}</li>)}</ul>
              </div>
            )}
            {guidance.objections.length > 0 && (
              <div className="col-md-4">
                <div className="fw-semibold mb-1">Objections</div>
                <ul className="mb-0 ps-3 cc-muted">
                  {guidance.objections.map((item, i) => (
                    <li key={i}>
                      <span className="text-capitalize cc-strong">{String(item.intent || 'objection').replaceAll('_', ' ')}</span>
                      {item.guidance ? `: ${item.guidance}` : ''}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {guidance.faqs.length > 0 && (
              <div className="col-md-4">
                <div className="fw-semibold mb-1">FAQs</div>
                <ul className="mb-0 ps-3 cc-muted">{guidance.faqs.map((item, i) => <li key={i}>{item.question}</li>)}</ul>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}

/* ─────────────────────────────────────────────────────────────
   Page
   ───────────────────────────────────────────────────────────── */
export default function AgentsPage() {
  const { user, activeClient } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const [agents, setAgents] = useState([]);
  const [showModal, setShowModal] = useState(false);
  const [modalMode, setModalMode] = useState('create');
  const [editingAgentId, setEditingAgentId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');
  const [flowPreviewAgent, setFlowPreviewAgent] = useState(null);
  const [flowPreview, setFlowPreview] = useState(null);
  const [flowPreviewLoading, setFlowPreviewLoading] = useState(false);
  const [flowPreviewError, setFlowPreviewError] = useState('');
  const [flowPreviewReadOnly, setFlowPreviewReadOnly] = useState(false);
  const [qaAgent, setQaAgent] = useState(null);
  const [scrapeAgent, setScrapeAgent] = useState(null);
  const [scrapeUrl, setScrapeUrl] = useState('');
  const [scrapeJob, setScrapeJob] = useState(null);
  const [scrapeDraft, setScrapeDraft] = useState(null);
  const [summaryModalDraft, setSummaryModalDraft] = useState(null);
  const [scrapeDraftHistory, setScrapeDraftHistory] = useState([]);

  const [scrapeHistoryLoading, setScrapeHistoryLoading] = useState(false);
  const [scrapeStatus, setScrapeStatus] = useState('');
  const [smallestGenderFilter, setSmallestGenderFilter] = useState('all');
  const [scrapeError, setScrapeError] = useState('');
  const [scrapeLoading, setScrapeLoading] = useState(false);
  const [scrapeApplyLoading, setScrapeApplyLoading] = useState(false);
  const [scrapePreflightLoading, setScrapePreflightLoading] = useState(false);
  const [scrapeApplyMessage, setScrapeApplyMessage] = useState('');

  const [formData, setFormData] = useState(makeInitialFormData);

  const API = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';
  const isAdmin = user?.role === 'admin';

  const fetchAgents = async () => {
    setLoading(true);
    try {
      const ownAgentsQuery = user?.role === 'client' && user?.email
        ? `?user_email=${encodeURIComponent(user.email)}`
        : '';
      const res = await fetch(`${API}/api/agents${ownAgentsQuery}`);
      if (res.ok) {
        const data = await res.json();
        setAgents(Array.isArray(data) ? data : []);
      }
    } catch (err) {
      console.error('Failed to fetch agents', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    fetchAgents();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openCreateModal = () => {
    setModalMode('create');
    setEditingAgentId(null);
    setFormData(makeInitialFormData());
    setShowModal(true);
  };

  const openEditModal = (agent) => {
    setModalMode('edit');
    setEditingAgentId(agent.id);
    setFormData(formDataFromAgent(agent));
    setShowModal(true);
  };

  const closeModal = () => {
    setShowModal(false);
    setEditingAgentId(null);
    setModalMode('create');
  };

  const closeFlowPreview = () => {
    setFlowPreviewAgent(null);
    setFlowPreview(null);
    setFlowPreviewError('');
    setFlowPreviewLoading(false);
    setFlowPreviewReadOnly(false);
  };

  const openScrapeModal = (agent) => {
    setScrapeAgent(agent);
    setScrapeUrl('');
    setScrapeJob(null);
    setScrapeDraft(null);
    setSummaryModalDraft(null);
    setScrapeDraftHistory([]);
    setScrapeHistoryLoading(false);
    setScrapeStatus('');
    setScrapeError('');
    setScrapeApplyMessage('');
    setScrapeApplyLoading(false);
    setScrapePreflightLoading(false);
    setScrapeLoading(false);
    loadScrapeDraftHistory(agent);
  };

  const closeScrapeModal = () => {
    if (scrapeLoading) return;
    setScrapeAgent(null);
    setScrapeUrl('');
    setScrapeJob(null);
    setScrapeDraft(null);
    setSummaryModalDraft(null);
    setScrapeDraftHistory([]);
    setScrapeHistoryLoading(false);
    setScrapeStatus('');
    setScrapeError('');
    setScrapeApplyMessage('');
    setScrapeApplyLoading(false);
    setScrapePreflightLoading(false);
  };

  const buildTenantHeaders = (json = false) => {
    const headers = json ? { 'Content-Type': 'application/json' } : {};
    if (user?.clientId) headers['X-Tenant-ID'] = user.clientId;
    if (user?.email) headers['X-User-Email'] = user.email;
    return headers;
  };

  const selectedScrapeClientId = (agent = scrapeAgent) => (
    user?.clientId || agent?.client_id || (user?.role === 'admin' ? activeClient : null)
  );

  const loadScrapeDraftHistory = async (agent) => {
    if (!agent?.id || !SCRAPE_GENERATE_SCRIPT_ENABLED) return;
    setScrapeHistoryLoading(true);
    try {
      const params = new URLSearchParams({ agentId: agent.id });
      const clientId = selectedScrapeClientId(agent);
      if (clientId) {
        params.set('clientId', clientId);
      }
      const res = await fetch(`${API}/api/intelligence/script-drafts?${params.toString()}`, {
        headers: buildTenantHeaders(),
      });
      if (!res.ok) return;
      const body = await res.json();
      setScrapeDraftHistory(Array.isArray(body.items) ? body.items : []);
    } catch (err) {
      console.error('Failed to load generated drafts', err);
    } finally {
      setScrapeHistoryLoading(false);
    }
  };

  const openFlowPreview = async (agent) => {
    setFlowPreviewAgent(agent);
    setFlowPreview(null);
    setFlowPreviewError('');
    setFlowPreviewLoading(true);
    setFlowPreviewReadOnly(false);
    try {
      const headers = user?.clientId ? { 'X-Tenant-ID': user.clientId } : {};
      const res = await fetch(`${API}/api/agents/${agent.id}/flow-preview`, { headers });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.detail || 'Flow preview is unavailable');
      }
      setFlowPreview(await res.json());
    } catch (err) {
      setFlowPreviewError(err.message || 'Flow preview is unavailable');
    } finally {
      setFlowPreviewLoading(false);
    }
  };

  const saveFlowDraft = async (draft) => {
    if (!flowPreviewAgent) return;
    const headers = { 'Content-Type': 'application/json' };
    if (user?.clientId) headers['X-Tenant-ID'] = user.clientId;
    const res = await fetch(`${API}/api/agents/${flowPreviewAgent.id}/flow-v2-draft`, {
      method: 'PUT',
      headers,
      body: JSON.stringify(draft)
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(body.detail || 'Flow save failed');
    }
    setFlowPreview(body);
    if (body?.publish?.published_live) {
      toast.success('Flow saved and live', 'New calls will follow the updated flow.');
    } else {
      toast.success('Flow draft saved', 'Live calls keep using the published flow until you promote it.');
    }
  };

  const parseApiError = async (res, fallback) => {
    const body = await res.json().catch(() => ({}));
    return body.detail || fallback;
  };

  const pollScrapeJob = async (jobId) => {
    let latest = null;
    for (let attempt = 0; attempt < SCRAPE_POLL_ATTEMPTS; attempt += 1) {
      await wait(SCRAPE_POLL_INTERVAL_MS);
      const res = await fetch(`${API}/api/intelligence/scrape-jobs/${jobId}`, {
        headers: buildTenantHeaders(),
      });
      if (!res.ok) break;
      latest = await res.json();
      setScrapeJob(latest);
      setScrapeStatus(`Scrape ${latest.status || 'queued'}`);
      if (['completed', 'failed', 'draft_ready', 'cancelled'].includes(latest.status)) break;
    }
    return latest;
  };

  const handleGenerateFromWebsite = async (event) => {
    event.preventDefault();
    if (!scrapeAgent || !scrapeUrl.trim()) return;
    setScrapeLoading(true);
    setScrapeError('');
    setScrapeDraft(null);
    setScrapeJob(null);
    try {
      const scrapeClientId = selectedScrapeClientId(scrapeAgent);
      setScrapeStatus('Creating scrape job');
      const jobRes = await fetch(`${API}/api/intelligence/scrape-jobs`, {
        method: 'POST',
        headers: buildTenantHeaders(true),
        body: JSON.stringify({
          url: scrapeUrl.trim(),
          agentId: scrapeAgent.id,
          clientId: scrapeClientId,
          requestedBy: user?.email || '',
          reuseExisting: true,
        }),
      });
      if (!jobRes.ok) {
        throw new Error(await parseApiError(jobRes, 'Scrape job could not be created'));
      }
      const job = await jobRes.json();
      setScrapeJob(job);
      const reusedJob = Boolean(job.cache?.reused);
      if (reusedJob) {
        setScrapeStatus(`Using cached ${job.status || 'queued'} scrape job`);
      }

      if (SCRAPE_WORKER_V1_ENABLED && !SCRAPE_REUSE_FINAL_STATUSES.includes(job.status)) {
        setScrapeStatus('Dispatching scrape worker');
        const dispatchRes = await fetch(`${API}/api/intelligence/scrape-jobs/${job.id}/dispatch`, {
          method: 'POST',
          headers: buildTenantHeaders(true),
          body: JSON.stringify({
            industryHint: scrapeAgent.agent_type || DEFAULT_AGENT_TYPE,
            requestedBy: user?.email || '',
          }),
        });
        if (!dispatchRes.ok) {
          throw new Error(await parseApiError(dispatchRes, 'Scrape worker could not be dispatched'));
        }
        await dispatchRes.json().catch(() => ({}));
        const latest = await pollScrapeJob(job.id);
        if (latest?.status === 'failed') {
          throw new Error(latest.error || 'Scrape worker failed');
        }
        if (latest?.status === 'cancelled') {
          throw new Error(latest.error || 'Scrape job was cancelled');
        }
        if (!SCRAPE_REUSE_FINAL_STATUSES.includes(latest?.status)) {
          throw new Error('Scrape job is still running. Please wait a moment and refresh the draft history.');
        }
      }

      setScrapeStatus('Creating draft');
      const draftRes = await fetch(`${API}/api/intelligence/script-drafts`, {
        method: 'POST',
        headers: buildTenantHeaders(true),
        body: JSON.stringify({
          jobId: job.id,
          agentId: scrapeAgent.id,
          industryHint: scrapeAgent.agent_type || DEFAULT_AGENT_TYPE,
        }),
      });
      if (!draftRes.ok) {
        throw new Error(await parseApiError(draftRes, 'Script draft could not be created'));
      }
      const draft = await draftRes.json();
      setScrapeDraft(draft);
      setScrapeDraftHistory((items) => [
        draft,
        ...items.filter((item) => item.id !== draft.id),
      ]);
      setScrapeStatus('Draft ready');
    } catch (err) {
      setScrapeError(err.message || 'Website script generation failed');
      setScrapeStatus('');
    } finally {
      setScrapeLoading(false);
    }
  };

  const handleApplyGeneratedDraft = async (draftToApply = scrapeDraft) => {
    if (!draftToApply || !scrapeAgent) return;
    setScrapeApplyLoading(true);
    setScrapeError('');
    setScrapeApplyMessage('');
    try {
      const res = await fetch(`${API}/api/intelligence/script-drafts/${draftToApply.id}/apply-flow-draft`, {
        method: 'POST',
        headers: buildTenantHeaders(true),
        body: JSON.stringify({
          reviewAcknowledged: true,
          reviewNotes: 'Saved from agents generate script review modal',
        }),
      });
      if (!res.ok) {
        throw new Error(await parseApiError(res, 'Generated draft could not be applied'));
      }
      const preview = await res.json();
      setScrapeApplyMessage('Review recorded. Draft saved to agent flow.');
      toast.success('Draft saved to agent flow', 'Review recorded — opening the flow preview.');
      setFlowPreviewAgent(scrapeAgent);
      setFlowPreview(preview);
      setFlowPreviewError('');
      setFlowPreviewLoading(false);
      setFlowPreviewReadOnly(false);
      setScrapeAgent(null);
      setScrapeUrl('');
      setScrapeJob(null);
      setScrapeDraft(null);
      setScrapeStatus('');
      setScrapeError('');
    } catch (err) {
      setScrapeError(err.message || 'Generated draft could not be applied');
    } finally {
      setScrapeApplyLoading(false);
    }
  };

  const handlePreflightGeneratedDraft = async (draftToPreflight = scrapeDraft) => {
    if (!draftToPreflight || !scrapeAgent || !FLOW_VISUALIZATION_ENABLED) return;
    setScrapePreflightLoading(true);
    setScrapeError('');
    setScrapeApplyMessage('');
    setFlowPreviewLoading(true);
    setFlowPreviewError('');
    try {
      const res = await fetch(`${API}/api/intelligence/script-drafts/${draftToPreflight.id}/preflight-flow-draft`, {
        method: 'POST',
        headers: buildTenantHeaders(),
      });
      if (!res.ok) {
        throw new Error(await parseApiError(res, 'Generated draft preflight failed'));
      }
      const preview = await res.json();
      setFlowPreviewAgent({
        ...scrapeAgent,
        id: preview.agent?.id || scrapeAgent.id,
        name: preview.agent?.name || scrapeAgent.name,
      });
      setFlowPreview(preview);
      setFlowPreviewReadOnly(true);
      setScrapeApplyMessage('Preflight passed. No flow draft was saved.');
    } catch (err) {
      setFlowPreviewError(err.message || 'Generated draft preflight failed');
      setScrapeError(err.message || 'Generated draft preflight failed');
    } finally {
      setFlowPreviewLoading(false);
      setScrapePreflightLoading(false);
    }
  };

  const handleFileUpload = (e) => {
    const file = e.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const json = JSON.parse(event.target.result);
        setFormData({ ...formData, custom_json: json });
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

    // Auto-generate name based on Agent Type and Voice if empty
    let autoName = formData.name;
    if (!autoName || autoName.trim() === '') {
      autoName = autoAgentName(formData);
    }

    const payload = {
      ...formData,
      name: autoName,
      data_fields: formData.data_fields.split(',').map(s => s.trim()).filter(Boolean)
    };
    const isEdit = modalMode === 'edit' && editingAgentId;
    const url = isEdit ? `${API}/api/agents/${editingAgentId}` : `${API}/api/agents`;

    setSaving(true);
    try {
      const res = await fetch(url, {
        method: isEdit ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (res.ok) {
        closeModal();
        setFormData(makeInitialFormData({
          agent_type: formData.agent_type,
          script: AGENT_TYPE_TEMPLATES[formData.agent_type]?.prompt || AGENT_TYPE_TEMPLATES[DEFAULT_AGENT_TYPE].prompt,
          data_fields: AGENT_TYPE_TEMPLATES[formData.agent_type]?.fields || AGENT_TYPE_TEMPLATES[DEFAULT_AGENT_TYPE].fields
        }));
        toast.success(isEdit ? 'Agent updated' : 'Agent created', autoName);
        fetchAgents();
      } else {
        toast.error(isEdit ? 'Failed to update agent' : 'Failed to create agent', 'The server rejected the request. Check the fields and try again.');
      }
    } catch (err) {
      console.error(err);
      toast.error('Error connecting to backend', 'Make sure the voice platform API is running.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteAgent = async (agent) => {
    const agentId = agent.id || agent.agent_id;
    const ok = await confirm({
      title: 'Delete this agent?',
      message: `“${agent.name || 'This agent'}” and its configuration will be removed. Campaigns that already ran keep their results.`,
      confirmLabel: 'Delete agent',
      tone: 'danger',
    });
    if (!ok) return;

    try {
      const res = await fetch(`${API}/api/agents/${agentId}`, {
        method: 'DELETE',
      });
      if (res.ok) {
        toast.success('Agent deleted', agent.name || agentId);
        fetchAgents();
      } else {
        toast.error('Failed to delete agent');
      }
    } catch (err) {
      console.error(err);
      toast.error('Error connecting to backend');
    }
  };

  const handleAgentTypeChange = (agentType) => {
    const template = AGENT_TYPE_TEMPLATES[agentType] || AGENT_TYPE_TEMPLATES[DEFAULT_AGENT_TYPE];
    setFormData({
      ...formData,
      agent_type: agentType,
      script: template.prompt,
      data_fields: template.fields
    });
  };

  // Switching persona replaces the script — ask first if it was edited by hand.
  const selectAgentType = async (agentType) => {
    if (agentType === formData.agent_type) return;
    const currentTemplate = AGENT_TYPE_TEMPLATES[formData.agent_type];
    const customized = currentTemplate && formData.script.trim() !== currentTemplate.prompt.trim();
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

  const typeCounts = useMemo(() => agents.reduce((acc, agent) => {
    const key = agent.agent_type || DEFAULT_AGENT_TYPE;
    acc[key] = (acc[key] || 0) + 1;
    return acc;
  }, {}), [agents]);

  const visibleAgents = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return agents.filter((agent) => {
      const matchesType = typeFilter === 'all' || (agent.agent_type || DEFAULT_AGENT_TYPE) === typeFilter;
      const matchesSearch = !needle || [agent.name, agent.voice, agent.assigned_email, agent.client_name, agent.language]
        .some((value) => String(value || '').toLowerCase().includes(needle));
      return matchesType && matchesSearch;
    });
  }, [agents, typeFilter, search]);

  const selectedSmallestVoice = formData.smallest_voice || DEFAULT_SMALLEST_VOICE;
  const smallestIsFemale = SMALLEST_FEMALE_VOICES.some(v => v.value === selectedSmallestVoice);
  const parsedDataFields = formData.data_fields.split(',').map((s) => s.trim()).filter(Boolean);
  const scrapeStep = scrapeStepIndex(scrapeStatus, Boolean(scrapeDraft));

  return (
    <DashboardLayout>
      <PageHeader
        eyebrow="Build"
        title="Voice"
        accent="agents"
        description="Configure AI agent personas and voices — then test a call, review the conversation flow, or generate a script straight from a company website."
        actions={isAdmin && (
          <Button icon={<Plus size={15} />} onClick={openCreateModal}>Create agent</Button>
        )}
      />

      {!loading && agents.length > 0 && (
        <div className="d-flex flex-wrap align-items-center justify-content-between gap-3 mb-4">
          <SegmentedControl
            size="sm"
            ariaLabel="Filter by agent type"
            value={typeFilter}
            onChange={setTypeFilter}
            options={[
              { value: 'all', label: 'All agents', count: agents.length },
              ...Object.entries(AGENT_TYPE_TEMPLATES)
                .filter(([value]) => typeCounts[value])
                .map(([value, config]) => ({ value, label: config.label, count: typeCounts[value] })),
            ]}
          />
          <div className="cc-input-group" style={{ width: 280, maxWidth: '100%' }}>
            <span className="cc-input-group__icon"><Search size={15} /></span>
            <input className="cc-input cc-input--sm" placeholder="Search name, voice, client…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search agents" />
          </div>
        </div>
      )}

      {loading ? (
        <div className="row g-4">
          {[0, 1, 2].map((i) => (
            <div key={i} className="col-md-6 col-xl-4">
              <div className="cc-panel p-4 d-flex flex-column gap-3">
                <div className="d-flex gap-3 align-items-center">
                  <Skeleton width={48} height={48} radius={14} />
                  <div className="flex-grow-1 d-flex flex-column gap-2"><Skeleton width="70%" /><Skeleton width="40%" height={10} /></div>
                </div>
                <Skeleton height={10} /><Skeleton height={10} width="85%" /><Skeleton height={10} width="60%" />
              </div>
            </div>
          ))}
        </div>
      ) : agents.length === 0 ? (
        <Panel>
          <EmptyState
            art="agent"
            title="No agents configured"
            description="Click ‘Create agent’ to build your first AI persona — pick a template, a native Indian voice and you're ready to test."
            actions={isAdmin && <Button icon={<Plus size={15} />} onClick={openCreateModal}>Create agent</Button>}
          />
        </Panel>
      ) : visibleAgents.length === 0 ? (
        <Panel>
          <EmptyState compact art="search" title="No agents match" description="Try another persona filter or clear the search." />
        </Panel>
      ) : (
        <Stagger className="row g-4">
          {visibleAgents.map((agent, index) => (
            <StaggerItem key={agent.id || index} className="col-md-6 col-xl-4">
              <AgentCard
                agent={agent}
                isAdmin={isAdmin}
                onFlow={() => openFlowPreview(agent)}
                onScript={() => openScrapeModal(agent)}
                onQa={() => setQaAgent(agent)}
                onEdit={() => openEditModal(agent)}
                onDelete={() => handleDeleteAgent(agent)}
              />
            </StaggerItem>
          ))}
        </Stagger>
      )}

      {flowPreviewAgent && (
        <FlowPreviewModal
          agent={flowPreviewAgent}
          preview={flowPreview}
          loading={flowPreviewLoading}
          error={flowPreviewError}
          onClose={closeFlowPreview}
          onSave={!flowPreviewReadOnly && user?.role === 'admin' ? saveFlowDraft : null}
        />
      )}

      {qaAgent && (
        <QATestModal
          agent={qaAgent}
          onClose={() => setQaAgent(null)}
          API={API}
          headers={buildTenantHeaders(true)}
          onCertifySuccess={fetchAgents}
        />
      )}

      {/* ── Generate script from website ── */}
      <Modal
        open={Boolean(scrapeAgent)}
        onClose={closeScrapeModal}
        size="xl"
        icon={<Globe size={18} />}
        title="Generate script from website"
        subtitle={`Agent: ${scrapeAgent?.name || 'Voice Agent'} — extract company knowledge and draft a reviewable call flow.`}
        dismissible={!scrapeLoading}
        paperBody
        footer={<Button variant="secondary" onClick={closeScrapeModal} disabled={scrapeLoading}>Close</Button>}
      >
        <form onSubmit={handleGenerateFromWebsite} className="cc-panel p-4 mb-3">
          <Field label="Website URL" htmlFor="scrape-url" hint="Paste a website URL to extract company info & generate a voice agent script.">
            <div className="d-flex flex-wrap gap-2">
              <div className="cc-input-group flex-grow-1" style={{ minWidth: 240 }}>
                <span className="cc-input-group__icon"><Globe size={15} /></span>
                <input
                  id="scrape-url"
                  type="url"
                  className="cc-input"
                  required
                  value={scrapeUrl}
                  onChange={(e) => setScrapeUrl(e.target.value)}
                  placeholder="https://yourcompany.com"
                  disabled={scrapeLoading}
                />
              </div>
              <Button type="submit" icon={<ScanSearch size={15} />} loading={scrapeLoading} disabled={!scrapeUrl.trim()}>
                {scrapeLoading ? 'Analyzing' : 'Analyze site'}
              </Button>
            </div>
          </Field>

          {scrapeStep >= 0 && (
            <div className="mt-4">
              <div className="cc-steps mb-3">
                {SCRAPE_STEPS.map((step, index) => (
                  <span key={step} className={cx('cc-step', index < scrapeStep && 'is-done', index === scrapeStep && 'is-active')}>
                    <span className="cc-step__dot">{index < scrapeStep ? <Check size={11} strokeWidth={3} /> : index + 1}</span>
                    {step}
                  </span>
                ))}
              </div>
              {scrapeLoading && (
                <>
                  <div className="d-flex justify-content-between align-items-center mb-2" style={{ fontSize: 12.5 }}>
                    <span className="cc-strong">{scrapeStatus || 'Analyzing website…'}</span>
                    <span className="cc-muted">This may take up to 30s</span>
                  </div>
                  <Progress indeterminate label="Scrape progress" />
                </>
              )}
            </div>
          )}
        </form>

        {scrapeError && <Callout tone="danger" className="mb-3">{scrapeError}</Callout>}
        {scrapeApplyMessage && <Callout tone="live" className="mb-3">{scrapeApplyMessage}</Callout>}

        {scrapeDraft && scrapeDraft.knowledge && (
          <>
            <DraftSummary draft={scrapeDraft} fallbackUrl={scrapeUrl} />
            <div className="cc-callout cc-callout--info flex-wrap align-items-center justify-content-between mb-2">
              <span className="d-inline-flex align-items-center gap-2">
                <Sparkles size={16} className="flex-shrink-0" />
                Applying saves a Flow V2 draft only. Live calls and published runtime stay unchanged.
              </span>
              <div className="d-flex gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  icon={<ScanSearch size={13} />}
                  loading={scrapePreflightLoading}
                  onClick={() => handlePreflightGeneratedDraft()}
                  disabled={scrapeApplyLoading || scrapeLoading || !FLOW_VISUALIZATION_ENABLED}
                >
                  Preflight
                </Button>
                <Button
                  size="sm"
                  loading={scrapeApplyLoading}
                  onClick={() => handleApplyGeneratedDraft()}
                  disabled={scrapePreflightLoading || scrapeLoading || !FLOW_VISUALIZATION_ENABLED}
                >
                  Save to flow draft
                </Button>
              </div>
            </div>
            {!FLOW_VISUALIZATION_ENABLED && (
              <p className="cc-faint mb-3" style={{ fontSize: 12 }}>Enable flow visualization to review this draft in the flow editor.</p>
            )}
          </>
        )}

        {!scrapeDraft && scrapeJob && (
          <div className="row g-2 mb-3">
            <div className="col-md-6">
              <div className="cc-tile" style={{ background: 'var(--color-white)' }}>
                <div className="cc-tile__label">Job status</div>
                <div className="cc-tile__value" style={{ textTransform: 'capitalize' }}>{scrapeJob.status || 'queued'}</div>
              </div>
            </div>
            {scrapeStatus && (
              <div className="col-md-6">
                <div className="cc-tile" style={{ background: 'var(--color-white)' }}>
                  <div className="cc-tile__label">Step</div>
                  <div className="cc-tile__value">{scrapeStatus}</div>
                </div>
              </div>
            )}
          </div>
        )}

        <Panel
          className="mt-3"
          icon={<History size={16} />}
          title="Previous Drafts"
          subtitle="Generated website drafts for this agent"
          actions={(
            <Button
              variant="secondary"
              size="sm"
              icon={<RefreshCw size={13} />}
              loading={scrapeHistoryLoading}
              onClick={() => loadScrapeDraftHistory(scrapeAgent)}
              disabled={scrapeLoading}
            >
              Refresh
            </Button>
          )}
        >
          {scrapeHistoryLoading ? (
            <div className="d-flex flex-column gap-2"><Skeleton height={14} width="60%" /><Skeleton height={14} width="45%" /></div>
          ) : scrapeDraftHistory.length === 0 ? (
            <p className="cc-muted mb-0" style={{ fontSize: 13.5 }}>No previous generated drafts for this agent.</p>
          ) : (
            <div className="d-flex flex-column">
              {scrapeDraftHistory.map((draft, index) => (
                <div
                  key={draft.id}
                  className="d-flex flex-wrap justify-content-between align-items-center gap-3 py-3"
                  style={{ borderTop: index === 0 ? 0 : '1px solid var(--line)' }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div className="cc-strong d-flex align-items-center gap-2">
                      <Building2 size={14} className="cc-faint" />
                      {draft.knowledge?.company?.name || draft.knowledge?.domain || 'Website Draft'}
                    </div>
                    <div className="cc-muted mt-1" style={{ fontSize: 12 }}>
                      <span className="text-capitalize">{String(draft.knowledge?.industry || 'unknown').replaceAll('_', ' ')}</span>
                      {' · '}
                      <span className="cc-mono">{(draft.id || '').substring(0, 8)}</span>
                      {' · '}
                      {draft.status || 'draft'}
                    </div>
                    <div className="d-flex flex-wrap gap-2 mt-2">
                      {draftQuality(draft) && (
                        <Badge tone="paper">{draftQuality(draft).level} readiness · {draftQuality(draft).score}/100</Badge>
                      )}
                      {draft.reviewed_at && (
                        <Badge tone="live"><Check size={11} /> Saved to flow draft · {new Date(draft.reviewed_at).toLocaleString()}</Badge>
                      )}
                    </div>
                  </div>
                  <div className="d-flex flex-wrap gap-2 flex-shrink-0">
                    <Button variant="ghost" size="sm" onClick={() => setSummaryModalDraft(draft)}>View summary</Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => handlePreflightGeneratedDraft(draft)}
                      disabled={scrapePreflightLoading || scrapeApplyLoading || scrapeLoading || !FLOW_VISUALIZATION_ENABLED}
                    >
                      Preflight
                    </Button>
                    <Button
                      size="sm"
                      onClick={() => handleApplyGeneratedDraft(draft)}
                      disabled={scrapeApplyLoading || scrapePreflightLoading || scrapeLoading || !FLOW_VISUALIZATION_ENABLED}
                    >
                      Apply
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Panel>
      </Modal>

      <GenerateSummaryModal
        agent={scrapeAgent}
        draft={summaryModalDraft}
        onClose={() => setSummaryModalDraft(null)}
      />

      {/* ── Create / edit agent ── */}
      <Modal
        open={showModal}
        onClose={closeModal}
        size="lg"
        icon={<Bot size={18} />}
        title={modalMode === 'edit' ? 'Edit voice agent' : 'Create new voice agent'}
        subtitle={modalMode === 'edit' ? 'Changes apply to new calls once saved.' : 'Pick a persona, a native Indian voice and the details your agent should capture.'}
        dismissible={!saving}
        footer={(
          <>
            <Button variant="secondary" onClick={closeModal} disabled={saving}>Cancel</Button>
            <Button type="submit" form="agent-form" loading={saving}>
              {modalMode === 'edit' ? 'Save changes' : 'Create agent'}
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
    </DashboardLayout>
  );
}
