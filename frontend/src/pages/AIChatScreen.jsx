import React, { useEffect, useRef, useState } from 'react';
import {
  Moon,
  Sun,
  Settings,
  User,
  Mic,
  Send,
  Volume2,
  VolumeX,
  X,
  MessageSquarePlus,
  History,
  Trash2,
  Check,
  AudioLines,
  ShieldCheck,
  CheckCircle2,
  Paperclip,
  FileText,
  ExternalLink,
  Brain,
  Sparkles,
  Laptop
} from 'lucide-react';
import RLBrandMark from '../components/ChatScreen/RLBrandMark';
import CentralRLAnimation from '../components/ChatScreen/CentralRLAnimation';
import AudioWaveform from '../components/ChatScreen/AudioWaveform';
import VoiceSelectorModal from '../components/ChatScreen/VoiceSelectorModal';
import PermissionRequestCard from '../components/ChatScreen/PermissionRequestCard';
import AssistantControlModal from '../components/ChatScreen/AssistantControlModal';
import useVoiceAssistant from '../components/ChatScreen/useVoiceAssistant';
import useDeviceBridge from '../components/ChatScreen/useDeviceBridge';
import { aiApi, authApi } from '../services/authApi';

const GUEST_VOICE_STORAGE_KEY = 'rulax_guest_voice_id';

const FALLBACK_VOICES = [
  {
    id: '0df921d5e269420684e4ab96f1ee576e',
    name: 'Dramatic Villain',
    description: 'A deep, powerful voice with a dramatic, authoritative presence.',
    tags: ['male', 'deep', 'authoritative', 'dramatic']
  },
  {
    id: '79d0bd3e4e5444b18f7b6d89b5927bf1',
    name: 'Jordan',
    description: 'A motivational speaker with a confident, calm delivery.',
    tags: ['male', 'calm', 'confident', 'motivational']
  },
  {
    id: '9aeeedf3016b48ddac2903336654c929',
    name: 'Female',
    description: 'Warm, natural conversational female voice.',
    tags: ['female', 'middle-aged', 'conversational']
  },
  {
    id: '536d3a5e000945adb7038665781a4aca',
    name: 'Ethan',
    description: 'A curious explainer with a clear, calm, professional tone.',
    tags: ['male', 'clear', 'calm', 'professional']
  }
];

export default function AIChatScreen({ user = null, onUserUpdate }) {
  const [inputValue, setInputValue] = useState('');
  const [icyTintMode, setIcyTintMode] = useState(false); // Pure white vs soft icy-blue daylight palette (never dark)
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [sessions, setSessions] = useState([]);
  const [loadingSessions, setLoadingSessions] = useState(false);
  const [voices, setVoices] = useState(FALLBACK_VOICES);
  const [ttsConfigured, setTtsConfigured] = useState(true);
  const [guestVoiceId, setGuestVoiceId] = useState(() => {
    try {
      return localStorage.getItem(GUEST_VOICE_STORAGE_KEY) || FALLBACK_VOICES[0].id;
    } catch {
      return FALLBACK_VOICES[0].id;
    }
  });
  const [voiceModalOpen, setVoiceModalOpen] = useState(false);
  const [controlModalOpen, setControlModalOpen] = useState(false);
  const [controlInitialTab, setControlInitialTab] = useState('permissions');
  const [insightsOpen, setInsightsOpen] = useState(false);
  const [savingVoice, setSavingVoice] = useState(false);
  const [voiceError, setVoiceError] = useState('');
  const headerControlsRef = useRef(null);
  const fileInputRef = useRef(null);

  const needsVoiceOnboarding = Boolean(user && !user.voiceId);
  const activeVoiceId = user ? user.voiceId || null : guestVoiceId;
  const activeVoice = voices.find((v) => v.id === activeVoiceId) || null;

  useEffect(() => {
    const handleOutside = (e) => {
      if (headerControlsRef.current && !headerControlsRef.current.contains(e.target)) {
        setSettingsOpen(false);
        setProfileOpen(false);
      }
    };
    const handleKey = (e) => {
      if (e.key === 'Escape') {
        setSettingsOpen(false);
        setProfileOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, []);

  useEffect(() => {
    let active = true;
    aiApi
      .listVoices()
      .then((res) => {
        if (!active) return;
        if (Array.isArray(res?.voices) && res.voices.length > 0) {
          setVoices(res.voices);
        }
        if (typeof res?.ttsConfigured === 'boolean') {
          setTtsConfigured(res.ttsConfigured);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const deviceBridge = useDeviceBridge(user);
  const { deviceStatus } = deviceBridge;

  const {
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
    micPermission,
    errorMessage,
    sessionId,
    pendingActions,
    recentActions,
    resolvingAction,
    attachments,
    addAttachments,
    removeAttachment,
    lastReply,
    lastSources,
    lastDomain,
    submitQuestion,
    toggleListening,
    stopSpeaking,
    startNewSession,
    resumeSession,
    approvePendingAction,
    denyPendingAction,
    dismissRecentActions
  } = useVoiceAssistant({
    selectedVoiceId: activeVoiceId || voices[0]?.id || null,
    user,
    onClientEffect: (effect) => {
      if (effect?.type === 'open_app' && effect.url === '/#workspace') {
        setControlInitialTab('workspace');
        setControlModalOpen(true);
      } else if (effect?.type === 'open_app' && effect.url === '/#activity') {
        setControlInitialTab('history');
        setControlModalOpen(true);
      }
    }
  });

  const handleSelectVoice = async (nextVoiceId) => {
    if (!nextVoiceId) return;
    setVoiceError('');

    if (!user) {
      setGuestVoiceId(nextVoiceId);
      try {
        localStorage.setItem(GUEST_VOICE_STORAGE_KEY, nextVoiceId);
      } catch {
        // Ignore storage restrictions
      }
      setVoiceModalOpen(false);
      return;
    }

    setSavingVoice(true);
    try {
      const res = await authApi.updateVoice(nextVoiceId);
      if (res?.user && onUserUpdate) {
        onUserUpdate(res.user);
      }
      setVoiceModalOpen(false);
    } catch (err) {
      setVoiceError(err?.message || 'Could not save your voice preference.');
    } finally {
      setSavingVoice(false);
    }
  };

  useEffect(() => {
    if (!user) {
      setSessions([]);
      return;
    }
    if (!profileOpen) return;
    let active = true;
    setLoadingSessions(true);
    aiApi
      .listSessions()
      .then((res) => {
        if (active && Array.isArray(res?.sessions)) {
          setSessions(res.sessions);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingSessions(false);
      });
    return () => {
      active = false;
    };
  }, [user, profileOpen]);

  const handleDeleteSession = async (targetId) => {
    try {
      await aiApi.deleteSession(targetId);
      setSessions((prev) => prev.filter((s) => s.id !== targetId));
      if (sessionId === targetId) {
        startNewSession();
      }
    } catch {
      // Ignore deletion errors in popover
    }
  };

  const handleClearAllSessions = async () => {
    try {
      await aiApi.clearAllSessions();
      setSessions([]);
      startNewSession();
    } catch {
      // Ignore errors in popover
    }
  };

  const handleFileChange = async (e) => {
    const files = e.target.files;
    if (files && files.length > 0) {
      await addAttachments(files);
    }
    e.target.value = '';
  };

  const handleSend = (e) => {
    e.preventDefault();
    const trimmed = inputValue.trim();
    if (!trimmed && attachments.length === 0) return;
    setInputValue(''); // Immediately clear input; never render user text
    submitQuestion(trimmed);
  };

  return (
    <div
      className={`relative min-h-screen w-full overflow-hidden flex flex-col justify-between transition-colors duration-500 ${
        icyTintMode
          ? 'bg-gradient-to-br from-[#F0F7FF] via-[#FFFFFF] to-[#E6F2FF]'
          : 'bg-gradient-to-br from-[#FFFFFF] via-[#F7FBFF] to-[#EEF6FF]'
      }`}
    >
      {/* Background Decorative Sweeping Icy-Blue Glass Ribbons & Faint Orbital Arcs */}
      <div className="fixed inset-0 pointer-events-none overflow-hidden z-0" aria-hidden="true">
        {/* Top-left translucent icy-blue curved wave */}
        <svg
          viewBox="0 0 600 320"
          fill="none"
          className="absolute -top-6 -left-10 w-[340px] sm:w-[480px] lg:w-[560px] h-auto opacity-95"
        >
          <defs>
            <linearGradient id="topWaveGrad" x1="0" y1="0" x2="520" y2="260" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#CBE4FF" stopOpacity="0.88" />
              <stop offset="55%" stopColor="#E6F2FF" stopOpacity="0.65" />
              <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path
            d="M0 0H520C430 145 270 215 0 210V0Z"
            fill="url(#topWaveGrad)"
          />
          <path
            d="M0 198C255 202 415 130 505 0"
            stroke="#60A5FA"
            strokeWidth="1.5"
            opacity="0.55"
          />
          <path
            d="M0 142C195 148 335 92 420 0"
            stroke="#38BDF8"
            strokeWidth="1.2"
            opacity="0.45"
          />
        </svg>

        {/* Bottom-left curved translucent ribbon */}
        <svg
          viewBox="0 0 500 280"
          fill="none"
          className="absolute -bottom-8 -left-8 w-[260px] sm:w-[380px] lg:w-[460px] h-auto opacity-90"
        >
          <defs>
            <linearGradient id="botLeftGrad" x1="0" y1="280" x2="420" y2="60" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#CDE5FF" stopOpacity="0.82" />
              <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d="M0 280V90C155 115 265 185 335 280H0Z" fill="url(#botLeftGrad)" />
          <path d="M0 112C155 135 255 198 320 280" stroke="#60A5FA" strokeWidth="1.4" opacity="0.5" />
        </svg>

        {/* Bottom-right curved icy-blue wave */}
        <svg
          viewBox="0 0 560 300"
          fill="none"
          className="absolute -bottom-6 -right-8 w-[300px] sm:w-[440px] lg:w-[540px] h-auto opacity-95"
        >
          <defs>
            <linearGradient id="botRightGrad" x1="560" y1="300" x2="80" y2="80" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#93C5FD" stopOpacity="0.65" />
              <stop offset="55%" stopColor="#DBEAFE" stopOpacity="0.45" />
              <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d="M560 300H120C225 195 365 115 560 72V300Z" fill="url(#botRightGrad)" />
          <path d="M135 300C235 200 375 125 560 88" stroke="#38BDF8" strokeWidth="1.6" opacity="0.65" />
          <path d="M265 300C350 225 450 170 560 142" stroke="#2563EB" strokeWidth="1.2" opacity="0.35" />
        </svg>

        {/* Faint large background concentric orbital circle lines */}
        <div className="absolute left-1/2 top-[43%] -translate-x-1/2 -translate-y-1/2 w-[720px] h-[720px] sm:w-[920px] sm:h-[920px] rounded-full border border-blue-200/40" />
        <div className="absolute left-1/2 top-[43%] -translate-x-1/2 -translate-y-1/2 w-[960px] h-[960px] sm:w-[1200px] sm:h-[1200px] rounded-full border border-sky-200/30" />

        {/* Subtle outer floating spheres */}
        <span className="hidden md:block absolute left-[10%] bottom-[32%] w-5 h-5 rounded-full bg-gradient-to-br from-[#60A5FA] via-[#0066FF] to-[#003EB3] shadow-[0_8px_18px_rgba(0,102,255,0.35)] rl-orb-float" />
        <span
          className="hidden md:block absolute left-[6%] top-[44%] w-2 h-2 rounded-full bg-[#0072FF] opacity-80 rl-orb-float"
          style={{ animationDelay: '1.5s' }}
        />
        <span
          className="hidden md:block absolute right-[8%] bottom-[34%] w-2.5 h-2.5 rounded-full bg-[#0072FF] opacity-80 rl-orb-float"
          style={{ animationDelay: '2.1s' }}
        />
      </div>

      {/* 2. MINIMAL HEADER */}
      <header className="relative z-30 w-full px-5 sm:px-9 lg:px-12 pt-5 sm:pt-7 flex items-center justify-between">
        {/* Top-left: RL logo + RULAX TECHNOLOGY branding */}
        <div className="flex items-center gap-3 sm:gap-3.5 select-none">
          <RLBrandMark className="w-11 sm:w-12 h-auto drop-shadow-[0_2px_8px_rgba(0,102,255,0.22)]" />
          <div className="h-7 w-[1px] bg-slate-300/80" />
          <div className="flex flex-col leading-none">
            <span className="text-base sm:text-lg font-extrabold tracking-[0.14em] text-[#0F172A]">
              RULAX
            </span>
            <span className="text-[9px] sm:text-[10px] font-semibold tracking-[0.26em] text-slate-600 uppercase mt-0.5">
              TECHNOLOGY
            </span>
          </div>
        </div>

        {/* Top-right: Device status pill, Theme toggle, Settings icon, and Profile icon */}
        <div ref={headerControlsRef} className="relative flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              setProfileOpen(false);
              setSettingsOpen(false);
              setControlInitialTab('device');
              setControlModalOpen(true);
            }}
            title={
              deviceStatus.connected
                ? `Connected to ${deviceStatus.deviceName || 'Windows PC'}`
                : deviceStatus.paired
                ? 'Windows device disconnected — click to reconnect'
                : 'Pair Windows Device Bridge'
            }
            className={`inline-flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3 py-1.5 rounded-full backdrop-blur-md border text-[11px] font-bold shadow-[0_8px_24px_-6px_rgba(0,102,255,0.16)] transition-all ${
              deviceStatus.connected
                ? 'bg-white/90 border-emerald-200 text-emerald-700 hover:bg-emerald-50/70'
                : deviceStatus.state === 'reconnecting'
                ? 'bg-white/90 border-amber-200 text-amber-700 hover:bg-amber-50/70'
                : 'bg-white/85 border-blue-100 text-slate-600 hover:text-[#0066FF] hover:border-blue-200'
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full ${
                deviceStatus.connected
                  ? 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.8)]'
                  : deviceStatus.state === 'reconnecting'
                  ? 'bg-amber-500 animate-pulse'
                  : 'bg-slate-400'
              }`}
            />
            <Laptop className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">
              {deviceStatus.connected
                ? 'PC Connected'
                : deviceStatus.state === 'reconnecting'
                ? 'Reconnecting'
                : deviceStatus.paired
                ? 'PC Offline'
                : 'Pair PC'}
            </span>
          </button>

          <div className="flex items-center bg-white/85 backdrop-blur-md border border-blue-100 rounded-full px-2 py-1.5 shadow-[0_8px_24px_-6px_rgba(0,102,255,0.16)]">
            <button
              type="button"
              onClick={() => setIcyTintMode((prev) => !prev)}
              aria-label="Toggle icy white lighting theme"
              title="Switch white / icy-blue tint"
              className="p-1.5 rounded-full text-slate-700 hover:text-[#0066FF] hover:bg-blue-50/80 transition-colors"
            >
              {icyTintMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <div className="h-4 w-[1px] bg-slate-200 mx-1" />

            <button
              type="button"
              onClick={() => {
                setProfileOpen(false);
                setSettingsOpen(false);
                setControlInitialTab('permissions');
                setControlModalOpen(true);
              }}
              aria-label="Permissions and activity history"
              title="Permissions & Activity"
              className="relative p-1.5 rounded-full text-slate-700 hover:text-[#0066FF] hover:bg-blue-50/80 transition-colors"
            >
              <ShieldCheck className="w-4 h-4" />
              {pendingActions.length > 0 && (
                <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-amber-500 text-white text-[9px] font-extrabold flex items-center justify-center shadow">
                  {pendingActions.length}
                </span>
              )}
            </button>

            <div className="h-4 w-[1px] bg-slate-200 mx-1" />

            <button
              type="button"
              onClick={() => {
                setProfileOpen(false);
                setSettingsOpen((prev) => !prev);
              }}
              aria-label="Voice settings"
              title="Voice Settings"
              className={`p-1.5 rounded-full transition-colors ${
                settingsOpen
                  ? 'text-[#0066FF] bg-blue-50'
                  : 'text-slate-700 hover:text-[#0066FF] hover:bg-blue-50/80'
              }`}
            >
              <Settings className="w-4 h-4" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              setSettingsOpen(false);
              setProfileOpen((prev) => !prev);
            }}
            aria-label="Profile"
            title="Profile & Portal"
            className="w-10 h-10 rounded-full bg-white/90 backdrop-blur-md border border-blue-100 shadow-[0_8px_24px_-6px_rgba(0,102,255,0.22)] hover:shadow-[0_10px_28px_-4px_rgba(0,102,255,0.32)] flex items-center justify-center text-[#0066FF] hover:scale-105 transition-all"
          >
            <User className="w-4 h-4 fill-[#0066FF]" />
          </button>

          {/* Settings Popover */}
          {settingsOpen && (
            <div className="absolute right-0 top-full mt-2.5 w-80 max-h-[80vh] overflow-y-auto rounded-2xl bg-white/95 backdrop-blur-xl border border-blue-100 shadow-[0_20px_48px_-12px_rgba(0,102,255,0.25)] p-4 z-40">
              <div className="flex items-center justify-between pb-2.5 mb-3 border-b border-slate-100">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-700">
                  Voice & Personalization
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setVoiceEnabled((v) => !v)}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0066FF]"
                  >
                    {voiceEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                    <span>{voiceEnabled ? 'Voice On' : 'Muted'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSettingsOpen(false)}
                    aria-label="Close voice settings"
                    className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-blue-50 transition-colors"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between text-[11px] mb-2.5">
                <span className="font-semibold text-slate-600">Microphone Status</span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                    micPermission === 'granted'
                      ? 'bg-emerald-50 text-emerald-700'
                      : micPermission === 'denied' || micPermission === 'unsupported'
                      ? 'bg-amber-50 text-amber-700'
                      : 'bg-blue-50 text-[#0066FF]'
                  }`}
                >
                  {micPermission === 'granted'
                    ? 'Ready'
                    : micPermission === 'denied'
                    ? 'Blocked'
                    : micPermission === 'unsupported'
                    ? 'Browser N/A'
                    : 'Ask on Tap'}
                </span>
              </div>

              <div className="flex items-center justify-between text-[11px] mb-3">
                <span className="font-semibold text-slate-600">Speech Interruption</span>
                <button
                  type="button"
                  onClick={() => setVoiceInterruption((v) => !v)}
                  className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold border transition-colors ${
                    voiceInterruption
                      ? 'bg-blue-50 text-[#0066FF] border-blue-200'
                      : 'bg-slate-100 text-slate-500 border-slate-200'
                  }`}
                >
                  {voiceInterruption ? 'Auto Interrupt On' : 'Manual Only'}
                </button>
              </div>

              <label className="block text-[11px] font-semibold text-slate-600 mb-1.5">
                Speech Speed ({speechRate.toFixed(1)}x)
              </label>
              <input
                type="range"
                min="0.7"
                max="1.6"
                step="0.1"
                value={speechRate}
                onChange={(e) => setSpeechRate(Number(e.target.value))}
                className="w-full accent-[#0066FF]"
              />

              <div className="mt-3 grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                    Response Style
                  </label>
                  <select
                    value={responseStyle}
                    onChange={(e) => setResponseStyle(e.target.value)}
                    className="w-full px-2 py-1.5 rounded-xl border border-blue-100 bg-white text-[11px] font-semibold text-slate-700"
                  >
                    <option value="concise">Concise</option>
                    <option value="balanced">Balanced</option>
                    <option value="detailed">Detailed</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                    Language
                  </label>
                  <select
                    value={preferredLanguage}
                    onChange={(e) => setPreferredLanguage(e.target.value)}
                    className="w-full px-2 py-1.5 rounded-xl border border-blue-100 bg-white text-[11px] font-semibold text-slate-700"
                  >
                    <option value="en-US">English (US)</option>
                    <option value="en-GB">English (UK)</option>
                    <option value="es-ES">Spanish</option>
                    <option value="fr-FR">French</option>
                    <option value="de-DE">German</option>
                    <option value="hi-IN">Hindi</option>
                    <option value="ja-JP">Japanese</option>
                  </select>
                </div>
              </div>

              <div className="mt-3.5 pt-3 border-t border-slate-100">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Assistant Voice
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setSettingsOpen(false);
                      setVoiceModalOpen(true);
                    }}
                    className="text-[11px] font-bold text-[#0066FF] hover:text-[#0052E0] hover:underline underline-offset-2"
                  >
                    Preview & Compare
                  </button>
                </div>

                <div className="space-y-1.5">
                  {voices.map((voice) => {
                    const isSelected = activeVoiceId === voice.id;
                    return (
                      <button
                        key={voice.id}
                        type="button"
                        disabled={savingVoice}
                        onClick={() => handleSelectVoice(voice.id)}
                        className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-left text-xs transition-colors ${
                          isSelected
                            ? 'bg-blue-50 text-[#0066FF] font-bold border border-blue-200/80'
                            : 'text-slate-700 hover:bg-slate-50 border border-transparent'
                        }`}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <AudioLines className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">{voice.name}</span>
                        </span>
                        {isSelected && <Check className="w-3.5 h-3.5 shrink-0 text-[#0066FF]" />}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="mt-3 pt-2.5 border-t border-slate-100 flex items-center justify-between text-[10px] text-slate-500">
                <span className="inline-flex items-center gap-1">
                  <Sparkles className="w-3 h-3 text-[#0066FF]" />
                  Wake Word ("Hey Rulax")
                </span>
                <span className="px-2 py-0.5 rounded-full bg-sky-50 text-sky-700 font-semibold">
                  Planned
                </span>
              </div>
            </div>
          )}

          {/* Minimal Profile Popover */}
          {profileOpen && (
            <div className="absolute right-0 top-full mt-2.5 w-72 rounded-2xl bg-white/95 backdrop-blur-xl border border-blue-100 shadow-[0_20px_48px_-12px_rgba(0,102,255,0.25)] p-3.5 z-40">
              {user ? (
                <>
                  <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-slate-100">
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-slate-900 truncate">{user.name}</p>
                      <p className="text-[11px] text-slate-500 mt-0.5 truncate">{user.email}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        startNewSession();
                        setProfileOpen(false);
                      }}
                      title="Start new conversation"
                      className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-blue-50 text-[#0066FF] hover:bg-blue-100 text-[11px] font-semibold transition-colors"
                    >
                      <MessageSquarePlus className="w-3.5 h-3.5" />
                      <span>New</span>
                    </button>
                  </div>

                  <div className="my-2.5 flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl bg-blue-50/75 border border-blue-100">
                    <div className="flex items-center gap-2 min-w-0">
                      <AudioLines className="w-3.5 h-3.5 text-[#0066FF] shrink-0" />
                      <span className="text-[11px] text-slate-600 truncate">
                        Voice:{' '}
                        <strong className="text-slate-900">
                          {activeVoice ? activeVoice.name : 'Not selected'}
                        </strong>
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setProfileOpen(false);
                        setVoiceModalOpen(true);
                      }}
                      className="shrink-0 text-[11px] font-bold text-[#0066FF] hover:underline underline-offset-2"
                    >
                      Change
                    </button>
                  </div>

                  <div className="my-2.5">
                    <div className="flex items-center justify-between gap-1.5 mb-1.5">
                      <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        <History className="w-3 h-3" />
                        <span>Saved Conversations</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setProfileOpen(false);
                            setControlInitialTab('memories');
                            setControlModalOpen(true);
                          }}
                          className="inline-flex items-center gap-1 text-[10px] font-bold text-[#0066FF] hover:underline"
                        >
                          <Brain className="w-3 h-3" />
                          <span>Memories</span>
                        </button>
                        {sessions.length > 0 && (
                          <button
                            type="button"
                            onClick={handleClearAllSessions}
                            className="text-[10px] font-bold text-rose-500 hover:underline"
                          >
                            Clear
                          </button>
                        )}
                      </div>
                    </div>
                    {loadingSessions ? (
                      <p className="text-[11px] text-slate-400 py-2">Loading history...</p>
                    ) : sessions.length === 0 ? (
                      <p className="text-[11px] text-slate-400 py-1.5">No saved conversations yet.</p>
                    ) : (
                      <div className="max-h-40 overflow-y-auto space-y-1 pr-0.5">
                        {sessions.slice(0, 8).map((item) => (
                          <div
                            key={item.id}
                            className={`group flex items-center justify-between gap-1.5 rounded-xl px-2 py-1.5 text-[11px] transition-colors ${
                              sessionId === item.id
                                ? 'bg-blue-50 text-[#0066FF] font-semibold'
                                : 'text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                resumeSession(item.id);
                                setProfileOpen(false);
                              }}
                              className="flex-1 text-left truncate"
                              title={item.title}
                            >
                              {item.title}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteSession(item.id)}
                              aria-label="Delete conversation"
                              className="opacity-60 hover:opacity-100 p-0.5 text-slate-400 hover:text-rose-500 transition-colors"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                </>
              ) : (
                <p className="text-xs font-bold text-slate-800">Rulax Voice Assistant</p>
              )}
            </div>
          )}
        </div>
      </header>

      {/* 3. CENTRAL RL ANIMATION + 4/5. VOICE-ONLY CHAT INTERFACE */}
      <main className="relative z-20 flex-1 flex flex-col items-center justify-center px-4 sm:px-6 pb-5 pt-1">
        {/* Central Rotating Rings & Stationary RL Core */}
        <CentralRLAnimation isListening={isListening} isSpeaking={isSpeaking} />

        {/* Subtle Assistant Label (Never shows user or AI text messages) */}
        <div className="mt-1 sm:mt-3 mb-3.5 sm:mb-4 flex flex-col items-center text-center w-full max-w-xl">
          <div className="flex items-center justify-center gap-3.5 w-full max-w-md mb-1">
            <span className="h-[1px] flex-1 bg-gradient-to-r from-transparent to-blue-300/70" />
            <span className="text-[11px] sm:text-xs font-bold tracking-[0.28em] text-[#1E3A5F] uppercase whitespace-nowrap">
              YOUR AI ASSISTANT
            </span>
            <span className="h-[1px] flex-1 bg-gradient-to-l from-transparent to-blue-300/70" />
          </div>
          <span
            className={`text-xs sm:text-[13px] font-medium ${
              !isListening && !isThinking && !isSpeaking && errorMessage
                ? 'text-amber-600'
                : 'text-slate-500'
            }`}
          >
            {isListening
              ? 'Listening to your voice...'
              : isThinking
              ? 'Thinking...'
              : isSpeaking
              ? 'Speaking response...'
              : pendingActions.length > 0
              ? 'Action paused — awaiting your approval'
              : errorMessage || 'Voice-first autonomous personal assistant'}
          </span>

          {(lastSources.length > 0 || (lastReply && lastDomain !== 'conversation')) && !isThinking && (
            <button
              type="button"
              onClick={() => setInsightsOpen(true)}
              className="mt-2 inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/85 border border-blue-200/90 text-[11px] font-bold text-[#0066FF] hover:bg-blue-50 shadow-sm transition-colors"
            >
              <ExternalLink className="w-3 h-3" />
              <span>
                {lastSources.length > 0
                  ? `View ${lastSources.length} Verified Source${lastSources.length > 1 ? 's' : ''} & Details`
                  : 'View Detailed Response'}
              </span>
            </button>
          )}
        </div>

        {/* Paused Sensitive Action Permission Card */}
        {pendingActions.length > 0 && (
          <PermissionRequestCard
            action={pendingActions[0]}
            remainingCount={pendingActions.length}
            busy={resolvingAction}
            onApprove={approvePendingAction}
            onDeny={denyPendingAction}
          />
        )}

        {/* Confirmed Action Receipt Banner */}
        {pendingActions.length === 0 && recentActions.length > 0 && (
          <div className="w-full max-w-[660px] mx-auto mb-3 rounded-2xl bg-white/85 backdrop-blur-md border border-emerald-200/90 px-4 py-2.5 flex items-center justify-between gap-3 shadow-sm">
            <div className="flex items-center gap-2 min-w-0">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span className="text-xs font-semibold text-slate-800 truncate">
                {recentActions[0].summary}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setControlInitialTab('history');
                  setControlModalOpen(true);
                }}
                className="text-[11px] font-bold text-[#0066FF] hover:underline"
              >
                Activity
              </button>
              <button
                type="button"
                onClick={dismissRecentActions}
                aria-label="Dismiss action receipt"
                className="p-0.5 text-slate-400 hover:text-slate-700"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* 4. Rounded Rectangular Glass-Style Chat Input Bar */}
        <form onSubmit={handleSend} className="w-full max-w-[660px] mx-auto">
          {attachments.length > 0 && (
            <div className="mb-2 flex flex-wrap items-center gap-1.5 px-2">
              {attachments.map((att) => (
                <span
                  key={att.id}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/90 border border-blue-200 text-[11px] font-semibold text-slate-700 shadow-sm"
                >
                  <FileText className="w-3 h-3 text-[#0066FF]" />
                  <span className="max-w-[160px] truncate">{att.name}</span>
                  <button
                    type="button"
                    onClick={() => removeAttachment(att.id)}
                    aria-label={`Remove ${att.name}`}
                    className="text-slate-400 hover:text-rose-600"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>
          )}

          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="image/png,image/jpeg,image/webp,image/gif,application/pdf,.txt,.md,.csv,.json,.js,.jsx,.py,.html,.css"
            onChange={handleFileChange}
            className="hidden"
          />

          <div className="chat-glass-bar rounded-full p-2 flex items-center gap-2 sm:gap-2.5 transition-all duration-300">
            {/* Left: Microphone Icon Button with Active Feedback */}
            <button
              type="button"
              onClick={toggleListening}
              aria-label={isListening ? 'Stop listening' : 'Activate microphone'}
              title={isListening ? 'Stop listening' : isSpeaking ? 'Interrupt and speak' : 'Tap to speak'}
              className={`relative w-11 h-11 sm:w-12 sm:h-12 rounded-full flex items-center justify-center shrink-0 transition-transform duration-200 ${
                isListening
                  ? 'bg-[#0077FF] text-white shadow-[0_0_24px_rgba(0,180,255,0.65)] scale-105'
                  : 'bg-[#F3F8FF] border border-blue-200/90 text-[#0066FF] hover:border-[#0088FF] hover:bg-[#E7F1FF] shadow-[0_4px_14px_rgba(0,102,255,0.14)]'
              }`}
            >
              {isListening && (
                <span className="absolute inset-0 rounded-full border-2 border-[#00D4FF] animate-ping opacity-75 pointer-events-none" />
              )}
              <Mic className="w-5 h-5 relative z-10" stroke={isListening ? '#FFFFFF' : '#0066FF'} />
            </button>

            {/* Visual & Document Attachment Button */}
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              aria-label="Attach image, screenshot, or document"
              title="Attach image, screenshot, or document"
              className="w-9 h-9 rounded-full flex items-center justify-center shrink-0 text-slate-500 hover:text-[#0066FF] hover:bg-blue-50/90 transition-colors"
            >
              <Paperclip className="w-4 h-4" />
            </button>

            {/* Center: Clean Text Input */}
            <input
              type="text"
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              placeholder="Ask anything... I'm here to help."
              aria-label="Ask anything... I'm here to help."
              className="flex-1 min-w-0 bg-transparent px-1 sm:px-2 py-2.5 text-sm sm:text-[15px] text-slate-800 placeholder-slate-400 font-medium focus:outline-none"
            />

            {/* Right: Electric Blue Send Button */}
            <button
              type="submit"
              aria-label="Send message"
              title="Send"
              className="w-11 h-11 sm:w-12 sm:h-12 rounded-full bg-gradient-to-br from-[#0099FF] via-[#0066FF] to-[#004CE0] hover:from-[#00B4FF] hover:to-[#0052E0] text-white flex items-center justify-center shrink-0 shadow-[0_8px_22px_rgba(0,102,255,0.45)] hover:shadow-[0_10px_28px_rgba(0,136,255,0.62)] hover:scale-105 active:scale-95 transition-all duration-200"
            >
              <Send className="w-4 h-4 sm:w-[18px] sm:h-[18px] -translate-x-[1px] translate-y-[0.5px]" />
            </button>
          </div>
        </form>

        {/* Bottom Animated Audio Waveform */}
        <div className="mt-5 sm:mt-6 flex items-center justify-center gap-4 w-full max-w-md">
          <span className="hidden sm:block h-[1px] flex-1 bg-gradient-to-r from-transparent to-blue-200/70" />
          <AudioWaveform isSpeaking={isSpeaking} isListening={isListening} />
          <span className="hidden sm:block h-[1px] flex-1 bg-gradient-to-l from-transparent to-blue-200/70" />
        </div>
      </main>

      <VoiceSelectorModal
        isOpen={needsVoiceOnboarding || voiceModalOpen}
        voices={voices}
        currentVoiceId={activeVoiceId}
        requireSelection={needsVoiceOnboarding}
        ttsConfigured={ttsConfigured}
        saving={savingVoice}
        error={voiceError}
        onSelectVoice={handleSelectVoice}
        onClose={() => setVoiceModalOpen(false)}
      />

      <AssistantControlModal
        isOpen={controlModalOpen}
        initialTab={controlInitialTab}
        user={user}
        deviceBridge={deviceBridge}
        onClose={() => setControlModalOpen(false)}
        onConversationsCleared={() => {
          setSessions([]);
          startNewSession();
        }}
      />

      {insightsOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/30 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="Response Details and Verified Sources"
          onClick={() => setInsightsOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl max-h-[82vh] flex flex-col rounded-[28px] glass-panel-3d electric-rim overflow-hidden"
          >
            <div className="px-6 py-4 border-b border-blue-100/80 flex items-center justify-between bg-white/60">
              <div>
                <h2 className="text-sm font-extrabold text-slate-900">
                  Assistant Response & Verified Sources
                </h2>
                <p className="text-[11px] text-slate-500 capitalize">Mode: {lastDomain}</p>
              </div>
              <button
                type="button"
                onClick={() => setInsightsOpen(false)}
                className="p-2 rounded-xl text-slate-500 hover:text-slate-800 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-6 space-y-4">
              {lastReply && (
                <div className="rounded-2xl bg-white/85 border border-blue-100 p-4 text-xs sm:text-sm text-slate-800 whitespace-pre-wrap leading-relaxed">
                  {lastReply}
                </div>
              )}
              {lastSources.length > 0 && (
                <div>
                  <h3 className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 mb-2">
                    Verified Web Sources
                  </h3>
                  <div className="space-y-1.5">
                    {lastSources.map((src) => (
                      <a
                        key={src.url}
                        href={src.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center justify-between gap-2 rounded-xl bg-white/90 border border-blue-100 px-3 py-2 text-xs font-semibold text-[#0066FF] hover:bg-blue-50 transition-colors"
                      >
                        <span className="truncate">{src.title || src.url}</span>
                        <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                      </a>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
