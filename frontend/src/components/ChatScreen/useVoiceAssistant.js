import { useCallback, useEffect, useRef, useState } from 'react';
import { actionsApi, aiApi, getStoredToken, memoryApi } from '../../services/authApi';

const SUPPORTED_ATTACHMENT_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
  'application/pdf',
  'text/plain',
  'text/markdown',
  'text/csv',
  'application/json',
  'text/javascript',
  'application/javascript',
  'text/x-python',
  'text/html',
  'text/css'
]);

const EXTENSION_MIME_MAP = {
  '.md': 'text/markdown',
  '.txt': 'text/plain',
  '.csv': 'text/csv',
  '.json': 'application/json',
  '.js': 'text/javascript',
  '.jsx': 'text/javascript',
  '.py': 'text/x-python',
  '.html': 'text/html',
  '.css': 'text/css',
  '.pdf': 'application/pdf'
};

function resolveAttachmentMimeType(file) {
  if (file.type && SUPPORTED_ATTACHMENT_TYPES.has(file.type.toLowerCase())) {
    return file.type.toLowerCase();
  }
  const name = String(file.name || '').toLowerCase();
  const ext = Object.keys(EXTENSION_MIME_MAP).find((e) => name.endsWith(e));
  return ext ? EXTENSION_MIME_MAP[ext] : '';
}

function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const idx = result.indexOf(',');
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(new Error(`Unable to read "${file.name}".`));
    reader.readAsDataURL(file);
  });
}

function playSubtleChime(type = 'send') {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'sine';
    const now = ctx.currentTime;
    if (type === 'mic') {
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.exponentialRampToValueAtTime(760, now + 0.14);
    } else {
      osc.frequency.setValueAtTime(440, now);
      osc.frequency.exponentialRampToValueAtTime(660, now + 0.16);
    }

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.06, now + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.24);
    setTimeout(() => {
      ctx.close().catch(() => {});
    }, 350);
  } catch {
    // Ignore audio context restrictions
  }
}

export default function useVoiceAssistant({ selectedVoiceId = null, user = null, onClientEffect = null } = {}) {
  const [isListening, setIsListening] = useState(false);
  const [isThinking, setIsThinking] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [voiceEnabled, setVoiceEnabledState] = useState(true);
  const [speechRate, setSpeechRateState] = useState(1.0);
  const [voiceInterruption, setVoiceInterruptionState] = useState(true);
  const [preferredLanguage, setPreferredLanguageState] = useState('en-US');
  const [responseStyle, setResponseStyleState] = useState('balanced');
  const [memoryEnabled, setMemoryEnabledState] = useState(true);
  const [micPermission, setMicPermission] = useState('prompt');
  const [errorMessage, setErrorMessage] = useState('');
  const [sessionId, setSessionId] = useState(null);
  const [pendingActions, setPendingActions] = useState([]);
  const [recentActions, setRecentActions] = useState([]);
  const [resolvingAction, setResolvingAction] = useState(false);
  const [attachments, setAttachments] = useState([]);
  const [lastReply, setLastReply] = useState('');
  const [lastSources, setLastSources] = useState([]);
  const [lastDomain, setLastDomain] = useState('conversation');

  const speakTimerRef = useRef(null);
  const recognitionRef = useRef(null);
  const historyRef = useRef([]);
  const sessionIdRef = useRef(null);
  const requestIdRef = useRef(0);
  const audioRef = useRef(null);
  const audioUrlRef = useRef(null);
  const ttsAbortRef = useRef(null);
  const bargeInCleanupRef = useRef(null);
  const toggleListeningRef = useRef(null);

  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return undefined;
    const warmVoices = () => window.speechSynthesis.getVoices();
    warmVoices();
    window.speechSynthesis.addEventListener?.('voiceschanged', warmVoices);
    return () => {
      window.speechSynthesis.removeEventListener?.('voiceschanged', warmVoices);
    };
  }, []);

  // Inspect browser microphone permission state transparently
  useEffect(() => {
    if (typeof navigator === 'undefined') return undefined;
    const hasSpeechRec =
      typeof window !== 'undefined' && Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
    if (!hasSpeechRec) {
      setMicPermission('unsupported');
      return undefined;
    }

    let statusObj = null;
    let active = true;
    if (navigator.permissions?.query) {
      navigator.permissions
        .query({ name: 'microphone' })
        .then((res) => {
          if (!active) return;
          statusObj = res;
          setMicPermission(res.state || 'prompt');
          res.onchange = () => {
            if (active) setMicPermission(res.state || 'prompt');
          };
        })
        .catch(() => {});
    }
    return () => {
      active = false;
      if (statusObj) statusObj.onchange = null;
    };
  }, []);

  // Load persisted personalization preferences when signed in
  useEffect(() => {
    if (!user?.id) return undefined;
    let active = true;
    memoryApi
      .getPreferences()
      .then((res) => {
        if (!active || !res?.preferences) return;
        const p = res.preferences;
        if (typeof p.speechSpeed === 'number') setSpeechRateState(p.speechSpeed);
        if (typeof p.autoVoiceResponse === 'boolean') setVoiceEnabledState(p.autoVoiceResponse);
        if (typeof p.voiceInterruption === 'boolean') setVoiceInterruptionState(p.voiceInterruption);
        if (typeof p.preferredLanguage === 'string') setPreferredLanguageState(p.preferredLanguage);
        if (typeof p.responseStyle === 'string') setResponseStyleState(p.responseStyle);
        if (typeof p.memoryEnabled === 'boolean') setMemoryEnabledState(p.memoryEnabled);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [user?.id]);

  const persistPreferencePatch = useCallback(
    (patch) => {
      if (!user?.id) return;
      memoryApi.updatePreferences(patch).catch(() => {});
    },
    [user?.id]
  );

  const setVoiceEnabled = useCallback(
    (updater) => {
      setVoiceEnabledState((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : Boolean(updater);
        persistPreferencePatch({ autoVoiceResponse: next });
        return next;
      });
    },
    [persistPreferencePatch]
  );

  const setSpeechRate = useCallback(
    (nextRate) => {
      const clamped = Math.min(Math.max(Number(nextRate) || 1.0, 0.7), 1.6);
      setSpeechRateState(clamped);
      persistPreferencePatch({ speechSpeed: clamped });
    },
    [persistPreferencePatch]
  );

  const setVoiceInterruption = useCallback(
    (updater) => {
      setVoiceInterruptionState((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : Boolean(updater);
        persistPreferencePatch({ voiceInterruption: next });
        return next;
      });
    },
    [persistPreferencePatch]
  );

  const setPreferredLanguage = useCallback(
    (lang) => {
      const next = String(lang || 'en-US').trim() || 'en-US';
      setPreferredLanguageState(next);
      persistPreferencePatch({ preferredLanguage: next });
    },
    [persistPreferencePatch]
  );

  const setResponseStyle = useCallback(
    (style) => {
      setResponseStyleState(style);
      persistPreferencePatch({ responseStyle: style });
    },
    [persistPreferencePatch]
  );

  const setMemoryEnabled = useCallback(
    (updater) => {
      setMemoryEnabledState((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : Boolean(updater);
        persistPreferencePatch({ memoryEnabled: next });
        return next;
      });
    },
    [persistPreferencePatch]
  );

  const clearTimers = useCallback(() => {
    if (speakTimerRef.current) {
      clearTimeout(speakTimerRef.current);
      speakTimerRef.current = null;
    }
  }, []);

  const stopBargeInMonitor = useCallback(() => {
    if (bargeInCleanupRef.current) {
      bargeInCleanupRef.current();
      bargeInCleanupRef.current = null;
    }
  }, []);

  const stopSpeaking = useCallback(() => {
    clearTimers();
    stopBargeInMonitor();
    if (ttsAbortRef.current) {
      ttsAbortRef.current.abort();
      ttsAbortRef.current = null;
    }
    if (audioRef.current) {
      audioRef.current.onended = null;
      audioRef.current.onerror = null;
      audioRef.current.pause();
      audioRef.current.src = '';
      audioRef.current = null;
    }
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      if (window.speechSynthesis.speaking || window.speechSynthesis.pending) {
        window.speechSynthesis.cancel();
      }
    }
    setIsSpeaking(false);
  }, [clearTimers, stopBargeInMonitor]);

  // Hands-free speech interruption (barge-in) while speaking when mic permission is already granted
  useEffect(() => {
    if (!isSpeaking || !voiceEnabled || !voiceInterruption || micPermission !== 'granted') {
      stopBargeInMonitor();
      return undefined;
    }
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      return undefined;
    }

    let cancelled = false;
    let stream = null;
    let audioCtx = null;
    let rafId = null;

    navigator.mediaDevices
      .getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
      .then((mediaStream) => {
        if (cancelled) {
          mediaStream.getTracks().forEach((t) => t.stop());
          return;
        }
        stream = mediaStream;
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        audioCtx = new AudioCtx();
        const source = audioCtx.createMediaStreamSource(mediaStream);
        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 512;
        source.connect(analyser);

        const data = new Uint8Array(analyser.frequencyBinCount);
        let speechFrames = 0;
        const startedAt = Date.now();

        const sample = () => {
          if (cancelled) return;
          if (Date.now() - startedAt > 650) {
            analyser.getByteFrequencyData(data);
            let sum = 0;
            for (let i = 0; i < data.length; i += 1) sum += data[i];
            const avg = sum / data.length;
            if (avg > 42) {
              speechFrames += 1;
              if (speechFrames >= 5) {
                stopSpeaking();
                toggleListeningRef.current?.();
                return;
              }
            } else {
              speechFrames = Math.max(0, speechFrames - 1);
            }
          }
          rafId = requestAnimationFrame(sample);
        };
        rafId = requestAnimationFrame(sample);
      })
      .catch(() => {});

    bargeInCleanupRef.current = () => {
      cancelled = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (stream) stream.getTracks().forEach((t) => t.stop());
      if (audioCtx) audioCtx.close().catch(() => {});
    };

    return () => {
      stopBargeInMonitor();
    };
  }, [isSpeaking, micPermission, stopBargeInMonitor, stopSpeaking, voiceEnabled, voiceInterruption]);

  const speakWithBrowserFallback = useCallback(
    (replyText, startedAt, minimumVisualMs) => {
      const finishSpeakingSafely = () => {
        const elapsed = Date.now() - startedAt;
        const remaining = minimumVisualMs - elapsed;
        if (remaining > 50) {
          clearTimers();
          speakTimerRef.current = setTimeout(() => {
            setIsSpeaking(false);
          }, remaining);
        } else {
          clearTimers();
          setIsSpeaking(false);
        }
      };

      if (voiceEnabled && typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          const utterance = new SpeechSynthesisUtterance(replyText);
          utterance.rate = speechRate;
          utterance.pitch = 1.04;
          utterance.lang = preferredLanguage;

          const voices = window.speechSynthesis.getVoices();
          const langPrefix = preferredLanguage.split('-')[0].toLowerCase();
          const preferredVoice =
            voices.find((v) => v.lang.toLowerCase().startsWith(langPrefix) && /natural|google|samantha|aria/i.test(v.name)) ||
            voices.find((v) => v.lang.toLowerCase().startsWith(langPrefix)) ||
            voices.find((v) => v.lang.startsWith('en'));
          if (preferredVoice) {
            utterance.voice = preferredVoice;
          }

          utterance.onend = finishSpeakingSafely;
          utterance.onerror = finishSpeakingSafely;

          window.speechSynthesis.resume?.();
          window.speechSynthesis.speak(utterance);
        } catch {
          // Fallback timer handles visual completion
        }
      }

      const estimatedDurationMs = Math.min(Math.max(replyText.length * 62, 2400), 18000);
      speakTimerRef.current = setTimeout(() => {
        setIsSpeaking(false);
      }, estimatedDurationMs);
    },
    [clearTimers, preferredLanguage, speechRate, voiceEnabled]
  );

  const speakResponse = useCallback(
    async (replyText, requestId) => {
      stopSpeaking();
      const startedAt = Date.now();
      const minimumVisualMs = 2000;

      if (!voiceEnabled) {
        setIsThinking(false);
        setIsSpeaking(false);
        return;
      }

      if (selectedVoiceId) {
        const controller = new AbortController();
        ttsAbortRef.current = controller;
        try {
          const audioBlob = await aiApi.synthesizeSpeech({
            text: replyText.slice(0, 2400),
            voiceId: selectedVoiceId,
            speed: speechRate,
            signal: controller.signal
          });

          if (requestId !== requestIdRef.current || controller.signal.aborted) {
            return;
          }

          const url = URL.createObjectURL(audioBlob);
          audioUrlRef.current = url;
          const audio = new Audio(url);
          audioRef.current = audio;

          const finishAudio = () => {
            clearTimers();
            if (audioUrlRef.current === url) {
              URL.revokeObjectURL(url);
              audioUrlRef.current = null;
            }
            if (audioRef.current === audio) {
              audioRef.current = null;
            }
            setIsSpeaking(false);
          };

          audio.onended = finishAudio;
          audio.onerror = finishAudio;

          setIsThinking(false);
          setIsSpeaking(true);
          await audio.play();
          return;
        } catch (err) {
          if (err?.name === 'AbortError' || requestId !== requestIdRef.current) {
            return;
          }
          // Fall back gracefully to browser SpeechSynthesis when Fish Audio is unavailable
        } finally {
          if (ttsAbortRef.current === controller) {
            ttsAbortRef.current = null;
          }
        }
      }

      if (requestId !== requestIdRef.current) return;
      setIsThinking(false);
      setIsSpeaking(true);
      speakWithBrowserFallback(replyText, startedAt, minimumVisualMs);
    },
    [clearTimers, selectedVoiceId, speakWithBrowserFallback, speechRate, stopSpeaking, voiceEnabled]
  );

  const triggerClientEffects = useCallback(
    (effects = []) => {
      if (!Array.isArray(effects) || effects.length === 0) return;
      for (const effect of effects) {
        if (!effect) continue;
        if (effect.type === 'open_app' && effect.url && /^https?:\/\//i.test(effect.url)) {
          window.open(effect.url, '_blank', 'noopener,noreferrer');
        }
        if (typeof onClientEffect === 'function') {
          onClientEffect(effect);
        }
      }
    },
    [onClientEffect]
  );

  useEffect(() => {
    if (!user) {
      setPendingActions([]);
      return;
    }
    let active = true;
    actionsApi
      .listPending()
      .then((res) => {
        if (active && Array.isArray(res?.pendingActions)) {
          setPendingActions(res.pendingActions);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [user]);

  const addAttachments = useCallback(async (fileList) => {
    const files = Array.from(fileList || []);
    if (files.length === 0) return;

    setErrorMessage('');
    const next = [];
    for (const file of files) {
      const mimeType = resolveAttachmentMimeType(file);
      if (!mimeType) {
        setErrorMessage(`Unsupported file "${file.name}". Use PNG, JPEG, WEBP, GIF, PDF, TXT, MD, CSV, JSON, or code files.`);
        continue;
      }
      if (file.size > 4 * 1024 * 1024) {
        setErrorMessage(`"${file.name}" exceeds the 4 MB attachment limit.`);
        continue;
      }
      const data = await readFileAsBase64(file);
      next.push({
        id: `${file.name}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: file.name,
        mimeType,
        sizeBytes: file.size,
        data
      });
    }

    if (next.length > 0) {
      setAttachments((prev) => [...prev, ...next].slice(0, 3));
    }
  }, []);

  const removeAttachment = useCallback((id) => {
    setAttachments((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const clearAttachments = useCallback(() => {
    setAttachments([]);
  }, []);

  const answerPrompt = useCallback(
    async (questionText, activeAttachments = []) => {
      const trimmed = String(questionText || '').trim();
      const hasFiles = Array.isArray(activeAttachments) && activeAttachments.length > 0;
      if (!trimmed && !hasFiles) return;

      const requestId = ++requestIdRef.current;
      stopSpeaking();
      setErrorMessage('');
      setIsThinking(true);

      let replyText = '';
      let nextError = '';

      try {
        const token = getStoredToken();
        const response = await fetch('/api/ai/chat', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {})
          },
          credentials: 'include',
          signal:
            typeof AbortSignal !== 'undefined' && AbortSignal.timeout
              ? AbortSignal.timeout(hasFiles ? 30000 : 22000)
              : undefined,
          body: JSON.stringify({
            prompt: trimmed || 'Please analyze the attached file(s).',
            history: historyRef.current,
            ...(sessionIdRef.current ? { sessionId: sessionIdRef.current } : {}),
            ...(hasFiles
              ? {
                  attachments: activeAttachments.map(({ name, mimeType, data }) => ({
                    name,
                    mimeType,
                    data
                  }))
                }
              : {})
          })
        });
        const payload = await response.json().catch(() => ({}));
        if (response.ok && payload?.success && typeof payload.reply === 'string' && payload.reply.trim()) {
          replyText = payload.reply.trim();
          setLastReply(replyText);
          setLastSources(Array.isArray(payload.sources) ? payload.sources : []);
          setLastDomain(payload.domain || 'conversation');
          if (hasFiles) {
            setAttachments([]);
          }
          if (payload.sessionId) {
            sessionIdRef.current = payload.sessionId;
            setSessionId(payload.sessionId);
          }
          if (Array.isArray(payload.pendingActions) && payload.pendingActions.length > 0) {
            setPendingActions((prev) => {
              const existingIds = new Set(prev.map((p) => p.id));
              const incoming = payload.pendingActions.filter((p) => !existingIds.has(p.id));
              return [...incoming, ...prev];
            });
          }
          if (Array.isArray(payload.actions) && payload.actions.length > 0) {
            const confirmed = payload.actions.filter((a) => a && a.confirmed === true);
            if (confirmed.length > 0) {
              setRecentActions((prev) => [...confirmed, ...prev].slice(0, 5));
            }
          }
          if (Array.isArray(payload.clientEffects) && payload.clientEffects.length > 0) {
            triggerClientEffects(payload.clientEffects);
          }
          historyRef.current = [
            ...historyRef.current.slice(-8),
            { role: 'user', text: trimmed || 'Attached file(s) for analysis' },
            { role: 'model', text: replyText }
          ];
        } else {
          nextError = payload?.message || `Rulax AI request failed (${response.status}).`;
          replyText = nextError;
        }
      } catch (err) {
        if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
          nextError = 'Rulax AI timed out while responding. Please try again.';
          replyText = 'Rulax AI took a little too long to respond. Please try asking again.';
        } else {
          nextError = 'Backend service is currently unreachable. Please ensure the Rulax server is running.';
          replyText = nextError;
        }
      }

      if (requestId !== requestIdRef.current) return;
      setErrorMessage(nextError);
      await speakResponse(replyText, requestId);
    },
    [speakResponse, stopSpeaking, triggerClientEffects]
  );

  const approvePendingAction = useCallback(
    async (actionId, approveAppForFuture = false) => {
      if (!actionId || resolvingAction) return;
      setResolvingAction(true);
      setErrorMessage('');
      const requestId = ++requestIdRef.current;
      try {
        const res = await actionsApi.approve(actionId, approveAppForFuture);
        setPendingActions((prev) => prev.filter((a) => a.id !== actionId));
        if (res?.confirmed) {
          setRecentActions((prev) =>
            [
              {
                toolName: res.toolName,
                displayName: res.displayName,
                summary: res.summary,
                confirmed: true,
                autonomous: false,
                receipt: res.receipt
              },
              ...prev
            ].slice(0, 5)
          );
          if (res.clientEffect) {
            triggerClientEffects([res.clientEffect]);
          }
          setLastReply(res.summary || 'Action approved and confirmed.');
          await speakResponse(res.summary || 'Action approved and confirmed.', requestId);
        } else {
          const msg = res?.message || 'Action could not be confirmed by the connected tool.';
          setErrorMessage(msg);
          await speakResponse(msg, requestId);
        }
      } catch (err) {
        if (err?.status === 410 || err?.status === 409 || err?.status === 404) {
          setPendingActions((prev) => prev.filter((a) => a.id !== actionId));
        }
        const msg = err?.message || 'Failed to approve action.';
        setErrorMessage(msg);
      } finally {
        setResolvingAction(false);
      }
    },
    [resolvingAction, speakResponse, triggerClientEffects]
  );

  const denyPendingAction = useCallback(
    async (actionId) => {
      if (!actionId || resolvingAction) return;
      setResolvingAction(true);
      setErrorMessage('');
      const requestId = ++requestIdRef.current;
      try {
        const res = await actionsApi.deny(actionId);
        setPendingActions((prev) => prev.filter((a) => a.id !== actionId));
        await speakResponse(res?.message || 'Action denied and cancelled.', requestId);
      } catch (err) {
        if (err?.status === 409 || err?.status === 404) {
          setPendingActions((prev) => prev.filter((a) => a.id !== actionId));
        }
        setErrorMessage(err?.message || 'Failed to deny action.');
      } finally {
        setResolvingAction(false);
      }
    },
    [resolvingAction, speakResponse]
  );

  const submitQuestion = useCallback(
    (questionText) => {
      const hasFiles = attachments.length > 0;
      if ((!questionText || !questionText.trim()) && !hasFiles) return;
      if (isListening) {
        recognitionRef.current?.stop?.();
        setIsListening(false);
      }
      playSubtleChime('send');
      answerPrompt(questionText, attachments);
    },
    [answerPrompt, attachments, isListening]
  );

  const toggleListening = useCallback(() => {
    if (isListening) {
      clearTimers();
      recognitionRef.current?.stop?.();
      setIsListening(false);
      return;
    }

    requestIdRef.current += 1;
    setErrorMessage('');
    setIsThinking(false);
    stopSpeaking();

    const SpeechRec =
      typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition);

    if (!SpeechRec) {
      setMicPermission('unsupported');
      setErrorMessage('Speech recognition is not supported in this browser. Please type your message below.');
      return;
    }

    playSubtleChime('mic');
    setIsListening(true);

    try {
      const recognition = new SpeechRec();
      recognition.lang = preferredLanguage || 'en-US';
      recognition.interimResults = false;
      recognition.maxAlternatives = 1;
      let receivedTranscript = false;

      recognition.onstart = () => {
        setMicPermission('granted');
      };

      recognition.onresult = (event) => {
        receivedTranscript = true;
        const spoken = event.results?.[0]?.[0]?.transcript || '';
        setIsListening(false);
        if (spoken.trim()) {
          answerPrompt(spoken, attachments);
        } else {
          setErrorMessage('No speech detected. Tap the microphone or type below.');
        }
      };

      recognition.onerror = (event) => {
        if (receivedTranscript) return;
        setIsListening(false);
        const code = event?.error;
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          setMicPermission('denied');
          setErrorMessage('Microphone access denied. Enable microphone permission in your browser settings or type below.');
        } else if (code === 'no-speech') {
          setErrorMessage('No speech detected. Tap the microphone or type below.');
        } else if (code !== 'aborted') {
          setErrorMessage('Voice capture unavailable right now. Please type your message below.');
        }
      };

      recognition.onend = () => {
        if (!receivedTranscript) {
          setIsListening(false);
        }
      };

      recognitionRef.current = recognition;
      recognition.start();
    } catch {
      setIsListening(false);
      setErrorMessage('Could not start microphone recognition. Please check microphone permissions.');
    }
  }, [answerPrompt, attachments, clearTimers, isListening, preferredLanguage, stopSpeaking]);

  toggleListeningRef.current = toggleListening;

  useEffect(() => {
    return () => {
      requestIdRef.current += 1;
      clearTimers();
      stopBargeInMonitor();
      recognitionRef.current?.stop?.();
      if (ttsAbortRef.current) {
        ttsAbortRef.current.abort();
      }
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.src = '';
      }
      if (audioUrlRef.current) {
        URL.revokeObjectURL(audioUrlRef.current);
      }
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, [clearTimers, stopBargeInMonitor]);

  const startNewSession = useCallback(() => {
    requestIdRef.current += 1;
    stopSpeaking();
    setIsThinking(false);
    setErrorMessage('');
    setLastReply('');
    setLastSources([]);
    setLastDomain('conversation');
    sessionIdRef.current = null;
    historyRef.current = [];
    setSessionId(null);
  }, [stopSpeaking]);

  const resumeSession = useCallback(
    async (targetSessionId) => {
      if (!targetSessionId) return;
      stopSpeaking();
      setErrorMessage('');
      try {
        const data = await aiApi.getSessionMessages(targetSessionId);
        const msgs = Array.isArray(data?.messages) ? data.messages : [];
        sessionIdRef.current = targetSessionId;
        setSessionId(targetSessionId);
        historyRef.current = msgs.slice(-10).map((m) => ({
          role: m.role,
          text: m.text
        }));
        const lastModelMsg = [...msgs].reverse().find((m) => m.role === 'model');
        setLastReply(lastModelMsg?.text || '');
        setLastSources([]);
      } catch (err) {
        setErrorMessage(err?.message || 'Unable to load conversation.');
      }
    },
    [stopSpeaking]
  );

  return {
    isListening,
    isThinking,
    isSpeaking,
    voiceEnabled,
    setVoiceEnabled,
    speechRate,
    setSpeechRate,
    voiceInterruption,
    setVoiceInterruption,
    preferredLanguage,
    setPreferredLanguage,
    responseStyle,
    setResponseStyle,
    memoryEnabled,
    setMemoryEnabled,
    micPermission,
    errorMessage,
    sessionId,
    pendingActions,
    recentActions,
    resolvingAction,
    attachments,
    addAttachments,
    removeAttachment,
    clearAttachments,
    lastReply,
    lastSources,
    lastDomain,
    clearInsights: () => {
      setLastReply('');
      setLastSources([]);
    },
    submitQuestion,
    toggleListening,
    stopSpeaking,
    startNewSession,
    resumeSession,
    approvePendingAction,
    denyPendingAction,
    dismissRecentActions: () => setRecentActions([])
  };
}
