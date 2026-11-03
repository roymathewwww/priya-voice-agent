const STT_PROVIDER_LABELS = {
  sarvam: 'Sarvam Saaras v4 (Best for Indian Accents)',
  groq: 'Groq Whisper Large v3',
  deepgram: 'Deepgram Nova-2 (Enhanced)',
  smallest: 'Smallest AI Pulse Pro (Ultra-Fast STT)',
  default: 'Sarvam Saaras v4 (Best for Indian Accents)',
};

const TTS_PROVIDER_LABELS = {
  sarvam: 'Sarvam AI Bulbul V3 (Enterprise Indian TTS)',
  smallest: 'Smallest AI Lightning v3.1 (Ultra-Low Latency)',
  edge: 'Microsoft Edge Neural TTS (Free & Fast)',
  cartesia: 'Cartesia Sonic TTS (High Quality)',
  indic_parler: 'Indic Parler (Local Model)',
  default: 'Microsoft Edge Neural TTS (Free & Fast)',
};

const S2S_PROVIDER_LABELS = {
  gemini: 'Gemini 2.0 Flash Multimodal Live (End-to-End S2S)',
  ultravox: 'Ultravox S2S (Native Speech-LLM)',
  local_pytorch: 'Local PyTorch S2S Model',
  default: 'Gemini 2.0 Flash Multimodal Live (End-to-End S2S)',
};

const TELEPHONY_PROVIDER_LABELS = {
  twilio: 'Twilio Voice (Real Phone Calls)',
  demo: 'Web Browser Simulator (Testing)',
  exotel: 'Exotel Voice (India Network)',
  vobiz: 'Vobiz Voice (India Network)',
  knowlarity: 'Knowlarity Voice (India Network)',
  plivo: 'Plivo Voice',
  default: 'Twilio Voice (Real Phone Calls)',
};

const METRIC_LABELS = {
  s2s_latency: 'End-to-End S2S latency',
  stt_latency: 'STT latency',
  tts_latency: 'TTS latency',
};

export function getProviderLabel(kind, value) {
  const slug = String(value || 'default').toLowerCase();
  if (kind === 's2s') return S2S_PROVIDER_LABELS[slug] || S2S_PROVIDER_LABELS.default;
  if (kind === 'stt') return STT_PROVIDER_LABELS[slug] || STT_PROVIDER_LABELS.default;
  if (kind === 'tts') return TTS_PROVIDER_LABELS[slug] || TTS_PROVIDER_LABELS.default;
  return TELEPHONY_PROVIDER_LABELS[slug] || TELEPHONY_PROVIDER_LABELS.default;
}

/** Same label without the trailing "(…)" detail — for compact badges and table cells. */
export function getProviderShortLabel(kind, value) {
  return getProviderLabel(kind, value).replace(/\s*\([^)]*\)\s*$/, '');
}

export function formatProviderMetricKey(key) {
  const [metric, provider] = String(key || '').split(':');
  const metricLabel = METRIC_LABELS[metric] || metric.replace(/_/g, ' ');
  const kind = metric?.startsWith('s2s') ? 's2s' : metric?.startsWith('stt') ? 'stt' : metric?.startsWith('tts') ? 'tts' : 'telephony';
  return provider ? `${metricLabel} / ${getProviderLabel(kind, provider)}` : metricLabel;
}
