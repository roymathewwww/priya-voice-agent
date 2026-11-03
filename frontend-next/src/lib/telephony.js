// Shared helpers for live (Twilio) calling screens.

export const TWILIO_ENV_LINES = [
  'TWILIO_ACCOUNT_SID=ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',
  'TWILIO_AUTH_TOKEN=your_auth_token',
  'WEBHOOK_BASE_URL=https://your-backend.example.com',
];

const CALL_STATUS = {
  queued: { label: 'Queued', tone: 'neutral' },
  initiated: { label: 'Dialing', tone: 'warn' },
  ringing: { label: 'Ringing', tone: 'warn' },
  'in-progress': { label: 'In call', tone: 'live' },
  completed: { label: 'Completed', tone: 'live' },
  busy: { label: 'Busy', tone: 'warn' },
  'no-answer': { label: 'No answer', tone: 'warn' },
  no_answer: { label: 'No answer', tone: 'warn' },
  failed: { label: 'Failed', tone: 'danger' },
  canceled: { label: 'Canceled', tone: 'neutral' },
  voicemail: { label: 'Voicemail', tone: 'neutral' },
  invalid_number: { label: 'Invalid number', tone: 'danger' },
  no_audio: { label: 'No audio', tone: 'danger' },
};

export const ACTIVE_CALL_STATUSES = ['queued', 'initiated', 'ringing', 'in-progress'];

export function callStatusMeta(status, outcome) {
  if (outcome === 'voicemail') return CALL_STATUS.voicemail;
  return CALL_STATUS[status] || CALL_STATUS[outcome] || { label: status || 'Unknown', tone: 'neutral' };
}

/** Result rows use display labels ("No answer", "Busy"); map them to badge tones. */
export function resultStatusTone(status) {
  const value = String(status || '').toLowerCase();
  if (['connected', 'completed', 'interested'].includes(value)) return 'live';
  if (['busy', 'no answer', 'voicemail', 'pending', 'ringing...', 'dialing...'].includes(value)) return 'warn';
  if (['failed', 'invalid number', 'no audio', 'error'].includes(value)) return 'danger';
  return 'neutral';
}

export function formatDuration(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  if (total < 60) return `${total}s`;
  const minutes = Math.floor(total / 60);
  const rest = String(total % 60).padStart(2, '0');
  return `${minutes}m ${rest}s`;
}

export function formatMinutes(seconds) {
  const minutes = (Number(seconds) || 0) / 60;
  return minutes >= 10 ? Math.round(minutes).toLocaleString() : minutes.toFixed(1);
}

// Mirrors Backend/telephony/phone_utils.py so the launch form can preview what will be dialled.
const COUNTRIES = {
  IN: ['91', [10]],
  US: ['1', [10]],
  CA: ['1', [10]],
  GB: ['44', [10]],
  AU: ['61', [9]],
  AE: ['971', [9]],
  SG: ['65', [8]],
  SA: ['966', [9]],
};

export function normalizePhone(raw, country = 'IN') {
  const text = String(raw || '').trim().replace(/\s*(?:ext\.?|x|#)\s*\d+\s*$/i, '');
  const digits = text.replace(/\D/g, '');
  if (!digits) return null;
  let candidate;
  if (text.startsWith('+')) candidate = digits;
  else if (digits.startsWith('00')) candidate = digits.slice(2);
  else {
    const [code, lengths] = COUNTRIES[country] || COUNTRIES.IN;
    const national = digits.startsWith('0') ? digits.slice(1) : digits;
    if (digits.startsWith(code) && lengths.includes(digits.length - code.length)) candidate = digits;
    else if (lengths.includes(national.length)) candidate = code + national;
    else return null;
  }
  const number = `+${candidate}`;
  return /^\+[1-9]\d{7,14}$/.test(number) ? number : null;
}

export const BLOCKER_TEXT = {
  credentials_missing: 'Add your Twilio Account SID and Auth Token to Backend/.env.',
  credentials_rejected: 'Twilio rejected the credentials — check the Account SID and Auth Token.',
  webhook_not_public: 'Set WEBHOOK_BASE_URL to the backend’s public https:// address.',
  no_numbers: 'Import or buy a Twilio number and assign it to a company.',
};

export async function fetchTelephonyStatus(api, clientId, { checkAccount = true } = {}) {
  const params = new URLSearchParams();
  if (clientId) params.set('clientId', clientId);
  if (!checkAccount) params.set('checkAccount', 'false');
  const res = await fetch(`${api}/api/telephony/status${params.toString() ? `?${params}` : ''}`);
  if (!res.ok) throw new Error(`Telephony status failed (HTTP ${res.status})`);
  return res.json();
}

/** Read a FastAPI error body ({detail}) into a sentence. */
export async function errorMessage(res, fallback) {
  const body = await res.json().catch(() => ({}));
  if (typeof body.detail === 'string') return body.detail;
  if (Array.isArray(body.detail)) return body.detail.map((item) => item.msg).filter(Boolean).join(' ') || fallback;
  return fallback;
}
