import React, { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Check, Volume2, Play, Square, Sparkles, X, Loader2, AlertCircle } from 'lucide-react';
import { aiApi } from '../../services/authApi';

export default function VoiceSelectorModal({
  isOpen,
  voices = [],
  currentVoiceId = null,
  requireSelection = false,
  ttsConfigured = true,
  saving = false,
  error = '',
  onSelectVoice,
  onClose
}) {
  const [draftVoiceId, setDraftVoiceId] = useState(currentVoiceId || voices[0]?.id || '');
  const [previewingId, setPreviewingId] = useState(null);
  const [previewLoadingId, setPreviewLoadingId] = useState(null);
  const [previewError, setPreviewError] = useState('');
  const audioRef = useRef(null);
  const objectUrlRef = useRef(null);

  useEffect(() => {
    if (isOpen) {
      setDraftVoiceId(currentVoiceId || voices[0]?.id || '');
      setPreviewError('');
    }
  }, [isOpen, currentVoiceId, voices]);

  const stopPreview = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.src = '';
      audioRef.current = null;
    }
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setPreviewingId(null);
    setPreviewLoadingId(null);
  };

  useEffect(() => {
    if (!isOpen) {
      stopPreview();
    }
    return () => stopPreview();
  }, [isOpen]);

  const handlePreview = async (e, voice) => {
    e.stopPropagation();
    setPreviewError('');

    if (previewingId === voice.id) {
      stopPreview();
      return;
    }

    stopPreview();
    setPreviewLoadingId(voice.id);

    const playAudioUrl = async (url, isObjectUrl = false) => {
      const audio = new Audio(url);
      audioRef.current = audio;
      if (isObjectUrl) {
        objectUrlRef.current = url;
      }
      audio.onended = () => stopPreview();
      audio.onerror = () => {
        stopPreview();
        setPreviewError(`Unable to play preview for ${voice.name}.`);
      };
      await audio.play();
      setPreviewLoadingId(null);
      setPreviewingId(voice.id);
    };

    try {
      if (voice.sampleAudio) {
        await playAudioUrl(voice.sampleAudio, false);
        return;
      }

      if (ttsConfigured) {
        const blob = await aiApi.synthesizeSpeech({
          text: `Hello, I am ${voice.name}, ready to assist you on Rulax Technology.`,
          voiceId: voice.id,
          speed: 1.0
        });
        const blobUrl = URL.createObjectURL(blob);
        await playAudioUrl(blobUrl, true);
        return;
      }

      setPreviewLoadingId(null);
      setPreviewError('Live voice preview requires a Fish Audio sample or API key.');
    } catch {
      stopPreview();
      setPreviewError(`Could not load audio preview for ${voice.name}.`);
    }
  };

  const handleConfirm = async () => {
    if (!draftVoiceId || saving) return;
    stopPreview();
    await onSelectVoice(draftVoiceId);
  };

  const selectedVoice = voices.find((v) => v.id === draftVoiceId);

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/35 backdrop-blur-md"
          onClick={() => {
            if (!requireSelection && !saving && onClose) onClose();
          }}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.94, y: 16 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 10 }}
            transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="glass-panel-3d electric-rim w-full max-w-2xl rounded-[30px] p-6 sm:p-8 relative overflow-hidden"
          >
            <div className="absolute -top-24 -right-24 w-60 h-60 rounded-full bg-[#38BDF8]/20 blur-3xl pointer-events-none" />

            <div className="relative z-10">
              <div className="flex items-start justify-between gap-4 mb-5">
                <div>
                  <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-blue-50 border border-blue-200/80 text-[#0066FF] text-[11px] font-bold uppercase tracking-wider mb-2">
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>{requireSelection ? 'Personalize Your Assistant' : 'Switch AI Voice'}</span>
                  </div>
                  <h2 className="text-2xl sm:text-[26px] font-extrabold text-slate-900 tracking-tight">
                    Choose Your Assistant Voice
                  </h2>
                  <p className="text-xs sm:text-sm text-slate-500 mt-1">
                    Select one of the Rulax Fish Audio voices below. You can change it anytime from Voice Settings.
                  </p>
                </div>

                {!requireSelection && onClose && (
                  <button
                    type="button"
                    onClick={onClose}
                    disabled={saving}
                    aria-label="Close voice selector"
                    className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-blue-50 transition-colors"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>

              {(error || previewError) && (
                <div className="mb-4 p-3 rounded-2xl bg-amber-50 border border-amber-200 text-amber-800 text-xs font-semibold flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 text-amber-600" />
                  <span>{error || previewError}</span>
                </div>
              )}

              {!ttsConfigured && (
                <div className="mb-4 px-3.5 py-2.5 rounded-2xl bg-blue-50/90 border border-blue-200/80 text-slate-700 text-[11px] font-medium">
                  You can preview each voice sample and save your choice now. Add{' '}
                  <code className="font-mono font-bold text-[#0052E0]">FISH_AUDIO_API_KEY</code> in{' '}
                  <code className="font-mono">backend/.env</code> to enable live Fish Audio speech synthesis.
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                {voices.map((voice) => {
                  const isSelected = draftVoiceId === voice.id;
                  const isPlaying = previewingId === voice.id;
                  const isLoadingPreview = previewLoadingId === voice.id;

                  return (
                    <div
                      key={voice.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => setDraftVoiceId(voice.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setDraftVoiceId(voice.id);
                        }
                      }}
                      className={`group relative text-left rounded-2xl p-4 border transition-all cursor-pointer select-none ${
                        isSelected
                          ? 'bg-gradient-to-br from-[#EEF6FF] to-white border-[#0066FF] shadow-[0_12px_28px_-10px_rgba(0,102,255,0.34)] ring-2 ring-[#0066FF]/15'
                          : 'bg-white/85 border-slate-200/90 hover:border-[#0066FF]/45 hover:bg-white shadow-sm'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2.5">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div
                            className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 transition-colors ${
                              isSelected
                                ? 'bg-gradient-to-br from-[#0066FF] to-[#0EA5E9] text-white shadow-sm'
                                : 'bg-blue-50 text-[#0066FF]'
                            }`}
                          >
                            <Volume2 className="w-4 h-4" />
                          </div>
                          <div className="min-w-0">
                            <h3 className="text-sm font-extrabold text-slate-900 truncate">
                              {voice.name}
                            </h3>
                            <p className="text-[10px] font-mono text-slate-400 truncate">
                              {voice.id.slice(0, 8)}...{voice.id.slice(-4)}
                            </p>
                          </div>
                        </div>

                        <div
                          className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 border transition-all ${
                            isSelected
                              ? 'bg-[#0066FF] border-[#0066FF] text-white scale-100'
                              : 'border-slate-300 bg-white text-transparent'
                          }`}
                        >
                          <Check className="w-3 h-3" strokeWidth={3} />
                        </div>
                      </div>

                      <p className="mt-2.5 text-xs text-slate-600 leading-relaxed line-clamp-2 min-h-[2.25rem]">
                        {voice.description}
                      </p>

                      <div className="mt-3 flex items-center justify-between gap-2">
                        <div className="flex flex-wrap gap-1 min-w-0">
                          {(voice.tags || []).slice(0, 3).map((tag) => (
                            <span
                              key={tag}
                              className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[10px] font-semibold capitalize"
                            >
                              {tag}
                            </span>
                          ))}
                        </div>

                        <button
                          type="button"
                          onClick={(e) => handlePreview(e, voice)}
                          disabled={isLoadingPreview}
                          className={`shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[11px] font-bold transition-colors ${
                            isPlaying
                              ? 'bg-[#0066FF] text-white shadow-sm'
                              : 'bg-blue-50 text-[#0066FF] hover:bg-blue-100'
                          }`}
                        >
                          {isLoadingPreview ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : isPlaying ? (
                            <Square className="w-3 h-3 fill-current" />
                          ) : (
                            <Play className="w-3 h-3 fill-current" />
                          )}
                          <span>{isPlaying ? 'Stop' : 'Preview'}</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="mt-6 pt-4 border-t border-slate-200/80 flex flex-col sm:flex-row items-center justify-between gap-3">
                <p className="text-xs text-slate-500 font-medium">
                  Selected:{' '}
                  <span className="font-bold text-slate-800">
                    {selectedVoice ? selectedVoice.name : 'Choose a voice'}
                  </span>
                </p>

                <button
                  type="button"
                  onClick={handleConfirm}
                  disabled={!draftVoiceId || saving}
                  className="w-full sm:w-auto px-6 py-3 rounded-2xl bg-gradient-to-r from-[#0066FF] via-[#0052E0] to-[#0EA5E9] text-white text-sm font-bold shadow-electric-glow hover:shadow-electric-glow-hover transition-all flex items-center justify-center gap-2 disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  {saving ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Saving Voice...</span>
                    </>
                  ) : (
                    <span>{requireSelection ? 'Continue with Voice' : 'Save Voice'}</span>
                  )}
                </button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
