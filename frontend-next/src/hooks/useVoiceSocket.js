import { useState, useRef, useCallback } from 'react';

// How long to keep retrying the call connection. The free Render backend sleeps when idle
// and takes up to ~90s to wake, and phone browsers give up on a single attempt much sooner.
const CONNECT_DEADLINE_MS = 120000;
const RETRY_DELAY_MS = 3000;
const SINGLE_ATTEMPT_TIMEOUT_MS = 20000;

function micErrorMessage(err) {
  const name = err?.name || '';
  if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') {
    return 'Microphone access was blocked. Allow the microphone for this site in your browser settings, then tap Start again.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'No microphone was found on this device.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') {
    return 'The microphone is busy in another app (for example a phone or video call). Close that app and tap Start again.';
  }
  return 'Could not start the microphone. Please reload the page and try again.';
}

export function useVoiceSocket(agentId, activeClient, options = {}) {
  const [isConnected, setIsConnected] = useState(false);
  const [statusText, setStatusText] = useState('Idle');
  const [errorText, setErrorText] = useState('');
  const [isConnecting, setIsConnecting] = useState(false);
  const [transcripts, setTranscripts] = useState([]);
  const [events, setEvents] = useState([]);
  // The flow node the agent is at ({id, name, type, position, total}), the nodes the call has
  // been through, and the call summary the server sends when the call ends.
  const [currentNode, setCurrentNode] = useState(null);
  const [visitedNodeIds, setVisitedNodeIds] = useState([]);
  const [callResult, setCallResult] = useState(null);

  const wsRef = useRef(null);
  const audioCtxRef = useRef(null);
  const activeGainNodeRef = useRef(null);
  const micStreamRef = useRef(null);
  const micWorkletNodeRef = useRef(null);
  const micSilentGainRef = useRef(null);
  const nextStartTimeRef = useRef(0);
  const pingIntervalRef = useRef(null);
  const reconnectTimeoutRef = useRef(null);
  const attemptTimeoutRef = useRef(null);
  const shouldReconnectRef = useRef(false);
  const sessionRef = useRef(0); // bumps on every connect/disconnect so stale async work stops
  const wakeLockRef = useRef(null);
  const visibilityHandlerRef = useRef(null);
  const endingRef = useRef(false);      // we asked the server to end the call and await its summary
  const hangupTimerRef = useRef(null);
  const isDemoRef = useRef(false);      // /api/voice-demo answers end_call; /api/voice-live doesn't

  // Statistical Jitter Tracking
  const lastPacketAtRef = useRef(0);
  const emaJitterRef = useRef(50); // Default 50ms jitter estimate
  const activeGenIdRef = useRef(0);
  const expectsGenHeaderRef = useRef(false);
  const lastMicStatsAtRef = useRef(0);

  const stopMicCapture = useCallback(() => {
    if (micWorkletNodeRef.current) {
      try {
        if (micWorkletNodeRef.current.port) micWorkletNodeRef.current.port.onmessage = null;
        micWorkletNodeRef.current.onaudioprocess = null;
        micWorkletNodeRef.current.disconnect();
      } catch (_) {}
      micWorkletNodeRef.current = null;
    }
    if (micSilentGainRef.current) {
      try {
        micSilentGainRef.current.disconnect();
      } catch (_) {}
      micSilentGainRef.current = null;
    }
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach(t => { t.onended = null; t.stop(); });
      micStreamRef.current = null;
    }
    if (pingIntervalRef.current) {
      clearInterval(pingIntervalRef.current);
      pingIntervalRef.current = null;
    }
    if (attemptTimeoutRef.current) {
      clearTimeout(attemptTimeoutRef.current);
      attemptTimeoutRef.current = null;
    }
    if (visibilityHandlerRef.current) {
      document.removeEventListener('visibilitychange', visibilityHandlerRef.current);
      visibilityHandlerRef.current = null;
    }
    if (wakeLockRef.current) {
      wakeLockRef.current.release().catch(() => {});
      wakeLockRef.current = null;
    }
  }, []);

  // Close the audio output, after `delayMs` so audio already scheduled (the goodbye) can finish.
  // Only this call's context is closed, even if a new call has started meanwhile.
  const closeAudio = useCallback((delayMs = 0) => {
    const ctx = audioCtxRef.current;
    audioCtxRef.current = null;
    activeGainNodeRef.current = null;
    activeGenIdRef.current = 0;
    expectsGenHeaderRef.current = false;
    nextStartTimeRef.current = 0;
    if (!ctx) return;
    ctx.onstatechange = null;
    const close = () => ctx.close().catch(() => {});
    if (delayMs > 0) setTimeout(close, delayMs);
    else close();
  }, []);

  // How long until the audio already scheduled has played, in ms.
  const remainingPlaybackMs = useCallback(() => {
    const ctx = audioCtxRef.current;
    if (!ctx) return 0;
    return Math.max(0, (nextStartTimeRef.current - ctx.currentTime) * 1000);
  }, []);

  const toPcm16Buffer = useCallback((audioChunk) => {
    if (audioChunk instanceof ArrayBuffer) {
      return audioChunk;
    }
    if (audioChunk instanceof Int16Array) {
      return audioChunk.buffer.slice(audioChunk.byteOffset, audioChunk.byteOffset + audioChunk.byteLength);
    }

    const f32 = audioChunk instanceof Float32Array ? audioChunk : new Float32Array(audioChunk);
    const i16 = new Int16Array(f32.length);
    for (let i = 0; i < f32.length; i++) {
      const s = Math.max(-1, Math.min(1, f32[i]));
      i16[i] = s < 0 ? s * 32768 : s * 32767;
    }
    return i16.buffer;
  }, []);

  const logMicChunkStats = useCallback((audioChunk) => {
    const now = performance.now();
    if (now - lastMicStatsAtRef.current < 1000) return;
    lastMicStatsAtRef.current = now;
    let f32;
    if (audioChunk instanceof ArrayBuffer) {
      const i16 = new Int16Array(audioChunk);
      f32 = new Float32Array(i16.length);
      for (let i = 0; i < i16.length; i++) f32[i] = i16[i] / 32768;
    } else if (audioChunk instanceof Int16Array) {
      f32 = new Float32Array(audioChunk.length);
      for (let i = 0; i < audioChunk.length; i++) f32[i] = audioChunk[i] / 32768;
    } else {
      f32 = audioChunk instanceof Float32Array ? audioChunk : new Float32Array(audioChunk.buffer || audioChunk);
    }
    if (!f32.length) return;
    let energy = 0;
    for (let i = 0; i < f32.length; i++) energy += f32[i] * f32[i];
    console.debug('[VOICE] mic chunk', {
      samples: f32.length,
      rms: Number(Math.sqrt(energy / f32.length).toFixed(4)),
      sampleRate: audioCtxRef.current?.sampleRate || 0,
      wsOpen: wsRef.current?.readyState === WebSocket.OPEN,
    });
  }, []);

  const teardown = useCallback((status = 'Session ended', playOutMs = 0) => {
    sessionRef.current += 1;
    shouldReconnectRef.current = false;
    endingRef.current = false;
    if (hangupTimerRef.current) {
      clearTimeout(hangupTimerRef.current);
      hangupTimerRef.current = null;
    }
    if (wsRef.current) {
      wsRef.current.onopen = null;
      wsRef.current.onclose = null;
      wsRef.current.onerror = null;
      wsRef.current.onmessage = null;
      try { wsRef.current.close(); } catch (_) {}
      wsRef.current = null;
    }
    stopMicCapture();
    closeAudio(playOutMs);
    if (reconnectTimeoutRef.current) {
      clearTimeout(reconnectTimeoutRef.current);
      reconnectTimeoutRef.current = null;
    }

    setIsConnected(false);
    setIsConnecting(false);
    setStatusText(status);
  }, [stopMicCapture, closeAudio]);

  // End the call. On demo calls the server is asked to wrap up first, so the call summary
  // (what the agent collected) arrives before the line closes; a stalled server gets 4s.
  const disconnect = useCallback(() => {
    const ws = wsRef.current;
    if (!isDemoRef.current || !ws || ws.readyState !== WebSocket.OPEN) {
      teardown();
      return;
    }
    endingRef.current = true;
    setStatusText('Ending call...');
    stopMicCapture();
    try { ws.send(JSON.stringify({ type: 'end_call' })); } catch (_) {}
    if (hangupTimerRef.current) clearTimeout(hangupTimerRef.current);
    hangupTimerRef.current = setTimeout(() => teardown('Call ended'), 4000);
  }, [teardown, stopMicCapture]);

  const requestWakeLock = useCallback(async () => {
    // Keeps the phone screen on during the call; a locked screen suspends the mic and audio.
    try {
      if (navigator.wakeLock?.request && document.visibilityState === 'visible') {
        wakeLockRef.current = await navigator.wakeLock.request('screen');
      }
    } catch (_) {}
  }, []);

  const connect = useCallback(async (isDemo = false, leadName = 'Demo User', isReconnect = false, callOptions = {}) => {
    if (!isReconnect) teardown();
    const session = ++sessionRef.current;
    const isStale = () => sessionRef.current !== session;
    isDemoRef.current = Boolean(isDemo);
    setErrorText('');
    setIsConnecting(true);
    if (!isReconnect) {
      setCurrentNode(null);
      setVisitedNodeIds([]);
      setCallResult(null);
    }

    const fail = (message) => {
      if (isStale()) return;
      teardown(message);
      setErrorText(message);
    };

    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      fail('This browser cannot use the microphone here. Open the link in Chrome or Safari (it must start with https://).');
      return;
    }

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) {
      fail('This browser does not support live audio. Please use a recent Chrome or Safari.');
      return;
    }

    setStatusText('Starting microphone...');

    // iPhone (Safari 17+): play through the speaker even when the ringer switch is on silent,
    // and keep the mic and playback in one audio session.
    try {
      if (navigator.audioSession) navigator.audioSession.type = 'play-and-record';
    } catch (_) {}

    // Create and resume the AudioContext and ask for the mic straight away, while we are
    // still inside the tap. Phones (iOS especially) only allow this from a user gesture.
    const ctx = new AudioCtx();
    audioCtxRef.current = ctx;
    const resumed = ctx.resume().catch(() => {});

    let mic;
    try {
      mic = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch (err) {
      console.error('[VOICE] getUserMedia failed', err);
      fail(micErrorMessage(err));
      return;
    }
    if (isStale()) {
      mic.getTracks().forEach(t => t.stop());
      return;
    }
    micStreamRef.current = mic;
    await resumed;

    const newGain = ctx.createGain();
    newGain.gain.value = 1;
    newGain.connect(ctx.destination);
    activeGainNodeRef.current = newGain;

    // Unlock browser autoplay by playing one silent sample.
    try {
      const unlockBuf = ctx.createBuffer(1, 1, 24000);
      const unlockSrc = ctx.createBufferSource();
      unlockSrc.buffer = unlockBuf;
      unlockSrc.connect(newGain);
      unlockSrc.start(0);
    } catch (_) {}

    // Phones suspend audio when the screen locks, the app is switched or a call comes in
    // (iOS reports "interrupted"). Resume as soon as the page is visible again.
    const resumeIfNeeded = () => {
      const live = audioCtxRef.current;
      if (live && live.state !== 'running' && live.state !== 'closed' && document.visibilityState === 'visible') {
        live.resume().catch(() => {});
      }
    };
    ctx.onstatechange = resumeIfNeeded;
    visibilityHandlerRef.current = () => {
      resumeIfNeeded();
      if (document.visibilityState === 'visible' && !wakeLockRef.current) requestWakeLock();
    };
    document.addEventListener('visibilitychange', visibilityHandlerRef.current);
    requestWakeLock();

    mic.getAudioTracks().forEach((track) => {
      track.onended = () => {
        if (isStale()) return;
        fail('The microphone was turned off (another app may have taken it). Tap Start again.');
      };
    });

    // Mic capture -> 16 kHz PCM16. Chunks are only sent once the socket is open.
    const source = ctx.createMediaStreamSource(mic);
    const silentGain = ctx.createGain();
    silentGain.gain.value = 0;
    silentGain.connect(ctx.destination);
    micSilentGainRef.current = silentGain;

    let workletLoaded = false;
    if (ctx.audioWorklet?.addModule) {
      try {
        await ctx.audioWorklet.addModule('/audio-worklet-processor.js');
        workletLoaded = true;
      } catch (e) {
        console.warn('AudioWorklet failed, falling back to ScriptProcessor (Degraded)', e);
      }
    }
    if (isStale()) return;

    if (workletLoaded) {
      const workletNode = new AudioWorkletNode(ctx, 'mic-capture-processor');
      source.connect(workletNode);
      workletNode.connect(silentGain);
      micWorkletNodeRef.current = workletNode;
      // The mic stays open while the agent talks (browser echo cancellation removes
      // its voice), so the caller can interrupt; the server decides what counts.
      workletNode.port.onmessage = (e) => {
        if (wsRef.current?.readyState === WebSocket.OPEN) {
          logMicChunkStats(e.data);
          wsRef.current.send(toPcm16Buffer(e.data));
        }
      };
    } else {
      const processor = ctx.createScriptProcessor(2048, 1, 1);
      source.connect(processor);
      processor.connect(silentGain);
      micWorkletNodeRef.current = processor;

      let buffer = [];
      let inputPointer = 0;
      const ratio = ctx.sampleRate / 16000;

      processor.onaudioprocess = (e) => {
        const inp = e.inputBuffer.getChannelData(0);
        for (let i = 0; i < inp.length; i++) buffer.push(inp[i]);

        const outputSamples = [];
        while (inputPointer < buffer.length) {
          const index = Math.floor(inputPointer);
          const nextIndex = index + 1;
          const frac = inputPointer - index;
          const s0 = buffer[index];
          const s1 = nextIndex < buffer.length ? buffer[nextIndex] : s0;
          outputSamples.push(s0 + frac * (s1 - s0));
          inputPointer += ratio;
        }

        const consumed = Math.floor(inputPointer);
        if (consumed > 0) {
          buffer = buffer.slice(consumed);
          inputPointer -= consumed;
        }

        if (outputSamples.length > 0 && wsRef.current?.readyState === WebSocket.OPEN) {
          const i16 = new Int16Array(outputSamples.length);
          for (let j = 0; j < outputSamples.length; j++) {
            const s = Math.max(-1, Math.min(1, outputSamples[j]));
            i16[j] = s < 0 ? s * 32768 : s * 32767;
          }
          logMicChunkStats(i16.buffer);
          wsRef.current.send(i16.buffer);
        }
      };
    }

    const clientId = encodeURIComponent(activeClient || '');
    const encodedLead = encodeURIComponent(leadName);
    let queryStr = `agentId=${encodeURIComponent(agentId)}&leadName=${encodedLead}`;
    if (isDemo) queryStr += `&clientId=${clientId}`;
    const effectiveTts = callOptions?.ttsProvider || options?.ttsProvider;
    const effectiveVoice = callOptions?.voice || options?.voice;
    const effectiveStt = callOptions?.sttProvider || options?.sttProvider;
    if (effectiveTts) queryStr += `&ttsProvider=${encodeURIComponent(effectiveTts)}`;
    if (effectiveVoice) queryStr += `&voice=${encodeURIComponent(effectiveVoice)}`;
    if (effectiveStt) queryStr += `&sttProvider=${encodeURIComponent(effectiveStt)}`;

    const endpoint = isDemo ? `api/voice-demo?${queryStr}` : `api/voice-live?${queryStr}`;
    const API = process.env.NEXT_PUBLIC_API_URL || `http://localhost:8000`;
    const WS_URL = API.replace(/^https/, 'wss').replace(/^http/, 'ws').replace(/\/$/, '');
    const wsUrl = `${WS_URL}/${endpoint}`;
    const startedAt = Date.now();

    if (!isReconnect) {
      setTranscripts([]);
      setEvents([]);
    }

    const openSocket = (attempt) => {
      if (isStale()) return;
      setStatusText(attempt === 1 ? 'Connecting to Priya...' : 'Waking up the voice server, this can take up to a minute...');
      console.log(`WS URL (attempt ${attempt}):`, wsUrl);

      let opened = false;
      const socket = new WebSocket(wsUrl);
      socket.binaryType = 'arraybuffer';
      wsRef.current = socket;
      shouldReconnectRef.current = true;

      // A sleeping server can leave the handshake hanging; abandon it and try again.
      attemptTimeoutRef.current = setTimeout(() => {
        if (!opened && wsRef.current === socket) {
          try { socket.close(); } catch (_) {}
          retryOrFail();
        }
      }, SINGLE_ATTEMPT_TIMEOUT_MS);

      const retryOrFail = () => {
        if (isStale() || wsRef.current !== socket) return;
        socket.onopen = socket.onclose = socket.onerror = socket.onmessage = null;
        wsRef.current = null;
        clearTimeout(attemptTimeoutRef.current);
        if (Date.now() - startedAt + RETRY_DELAY_MS < CONNECT_DEADLINE_MS) {
          reconnectTimeoutRef.current = setTimeout(() => openSocket(attempt + 1), RETRY_DELAY_MS);
        } else {
          fail('Could not reach the voice server. Check your internet connection and tap Start again.');
        }
      };

      socket.onopen = () => {
        opened = true;
        setIsConnecting(false);
        clearTimeout(attemptTimeoutRef.current);
        console.log('[WS] Connected to', wsUrl);
        setIsConnected(true);
        setStatusText('🔴 Listening — speak now');
        resumeIfNeeded();
        // Handshake: tell the server we are sending exactly 16kHz audio
        socket.send(JSON.stringify({ type: 'mic_ready', sampleRate: 16000 }));
        pingIntervalRef.current = setInterval(() => {
          if (wsRef.current?.readyState === WebSocket.OPEN) {
            wsRef.current.send(JSON.stringify({ type: 'ping' }));
          }
        }, 5000);
      };

      const noteNode = (node) => {
        if (!node?.id) return;
        setCurrentNode(node);
        setVisitedNodeIds((ids) => (ids.includes(node.id) ? ids : [...ids, node.id]));
      };

      socket.onmessage = (e) => {
        if (typeof e.data === 'string') {
          try {
            const msg = JSON.parse(e.data);
            if (msg.type === 'call_completed') {
              setEvents(prev => [...prev, msg]);
              setCallResult(msg.result || null);
              if (endingRef.current) teardown('Call ended');
              return;
            }
          } catch (_) {
            // not JSON: handled below
          }
        }
        const liveCtx = audioCtxRef.current;
        if (!liveCtx) return;

        if (typeof e.data === 'string') {
          try {
            const msg = JSON.parse(e.data);
            if (msg.type === 'transcript') {
              setTranscripts(prev => [...prev, msg]);
              if (msg.node) noteNode(msg.node);
            } else if (msg.type === 'node') {
              noteNode(msg.node);
            } else if (msg.type === 'cancel') {
              activeGenIdRef.current = (activeGenIdRef.current + 1);
              expectsGenHeaderRef.current = false;

              if (activeGainNodeRef.current && liveCtx) {
                const ct = liveCtx.currentTime;
                const oldGain = activeGainNodeRef.current;
                oldGain.gain.cancelScheduledValues(ct);
                oldGain.gain.setValueAtTime(oldGain.gain.value, ct);
                oldGain.gain.linearRampToValueAtTime(0, ct + 0.05);

                const replacementGain = liveCtx.createGain();
                replacementGain.gain.value = 1;
                replacementGain.connect(liveCtx.destination);
                activeGainNodeRef.current = replacementGain;
              }
              nextStartTimeRef.current = 0;
            } else if (msg.type === 'gen_id') {
              activeGenIdRef.current = typeof msg.value === 'number' ? msg.value : (activeGenIdRef.current + 1);
              expectsGenHeaderRef.current = false;

              if (activeGainNodeRef.current) {
                const ct = liveCtx.currentTime;
                const oldGain = activeGainNodeRef.current;
                try {
                  oldGain.gain.cancelScheduledValues(ct);
                  oldGain.gain.setValueAtTime(oldGain.gain.value, ct);
                  oldGain.gain.linearRampToValueAtTime(0, ct + 0.03);
                  setTimeout(() => {
                    try { oldGain.disconnect(); } catch (_) {}
                  }, 50);
                } catch (_) {}
              }
              const replacementGain = liveCtx.createGain();
              replacementGain.gain.value = 1;
              replacementGain.connect(liveCtx.destination);
              activeGainNodeRef.current = replacementGain;
              nextStartTimeRef.current = 0;
              resumeIfNeeded();
            } else if (msg.type?.startsWith('call_')) {
              setEvents(prev => [...prev, msg]);
            } else if (msg.type === 'ping') {
              // Server keepalive — reply with pong so the backend knows we're alive
              if (wsRef.current?.readyState === WebSocket.OPEN) {
                wsRef.current.send(JSON.stringify({ type: 'pong' }));
              }
            }
            // all other types (pong, etc.) are silently ignored
          } catch (_) {
            // plain text (e.g. "pong") — ignore silently
          }
          return;
        }

        // Binary PCM from server (supports both with/without 4-byte GenID header).
        if (e.data.byteLength < 2) return;
        let payloadOffset = 0;
        if (expectsGenHeaderRef.current && e.data.byteLength > 4) {
          const incomingGenId = new DataView(e.data).getInt32(0, true);
          if (incomingGenId < activeGenIdRef.current) return;
          payloadOffset = 4;
        }

        const payloadBytes = e.data.byteLength - payloadOffset;
        if (payloadBytes < 2) return;
        const pcmData = new Int16Array(e.data, payloadOffset, Math.floor(payloadBytes / 2));
        if (pcmData.length === 0) return;

        // Audio can be suspended by the browser (autoplay policy, screen lock); resume first.
        resumeIfNeeded();

        if (!activeGainNodeRef.current) {
          const recoveryGain = liveCtx.createGain();
          recoveryGain.gain.value = 1;
          recoveryGain.connect(liveCtx.destination);
          activeGainNodeRef.current = recoveryGain;
        }

        const floatData = new Float32Array(pcmData.length);
        for (let i = 0; i < pcmData.length; i++) floatData[i] = pcmData[i] / 32768;

        // Statistical adaptive jitter estimate
        const nowReal = performance.now();
        if (lastPacketAtRef.current > 0) {
          const jitter = Math.abs(nowReal - lastPacketAtRef.current - 20); // ideal interval 20ms
          emaJitterRef.current = emaJitterRef.current * 0.9 + jitter * 0.1;
        }
        lastPacketAtRef.current = nowReal;

        const buf = liveCtx.createBuffer(1, floatData.length, 24000);
        buf.getChannelData(0).set(floatData);
        const src = liveCtx.createBufferSource();
        src.buffer = buf;
        src.connect(activeGainNodeRef.current);

        const ctxNow = liveCtx.currentTime;
        // Phones have more output latency and jitter than desktops; give them a bigger head start.
        const initialLead = Math.min(0.15, 0.03 + emaJitterRef.current / 1000);
        if (nextStartTimeRef.current < ctxNow) {
          nextStartTimeRef.current = ctxNow + initialLead;
        }
        src.start(nextStartTimeRef.current);
        nextStartTimeRef.current += buf.duration;
      };

      socket.onclose = (event) => {
        console.log('WebSocket closed', event?.code, event?.reason);
        if (!opened) {
          retryOrFail(); // the server was probably still waking up
          return;
        }
        if (isStale()) return;
        wsRef.current = null;
        // The agent may have just said goodbye: stop listening now, but let the audio already
        // queued finish before closing the speaker.
        teardown(
          event?.reason === 'Conversation completed' ? 'The agent ended the call.' : 'Call ended. Tap Start to talk again.',
          remainingPlaybackMs() + 300,
        );
      };

      socket.onerror = (err) => {
        // onclose always follows and decides whether to retry.
        console.error('WebSocket error', err);
      };
    };

    openSocket(1);
  }, [agentId, activeClient, teardown, logMicChunkStats, toPcm16Buffer, requestWakeLock, remainingPlaybackMs]);

  const clearTranscripts = () => setTranscripts([]);

  return {
    connect, disconnect, isConnected, isConnecting, statusText, errorText, transcripts, events, clearTranscripts,
    currentNode, visitedNodeIds, callResult,
  };
}
