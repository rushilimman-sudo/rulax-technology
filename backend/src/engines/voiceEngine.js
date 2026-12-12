const env = require('../config/env');
const fishAudioService = require('../services/fishAudioService');
const MemoryEngine = require('./memoryEngine');

/**
 * Voice Engine facade coordinating Fish Audio's 4 selectable voices,
 * user voice preferences, and real capability reporting.
 */
const VoiceEngine = {
  async listVoices({ refresh = false } = {}) {
    return fishAudioService.listVoices({ refresh });
  },

  getDefaultVoiceId() {
    return fishAudioService.getDefaultVoiceId();
  },

  isValidVoiceId(voiceId) {
    return fishAudioService.isValidVoiceId(voiceId);
  },

  async synthesize({ text, voiceId, speed, userId = null }) {
    let effectiveSpeed = speed;
    if (effectiveSpeed === undefined && userId) {
      const prefs = await MemoryEngine.getPreferences(userId);
      effectiveSpeed = prefs.speechSpeed;
    }
    return fishAudioService.synthesizeSpeech({
      text,
      voiceId: voiceId || this.getDefaultVoiceId(),
      speed: effectiveSpeed ?? 1.0
    });
  },

  getCapabilities() {
    return {
      voicesCount: fishAudioService.VOICE_PRESETS.length,
      ttsProviderConfigured: Boolean(env.fishAudioApiKey),
      browserFallbackAvailable: true,
      supportedFeatures: [
        'microphone_input',
        'natural_speech_recognition',
        'four_selectable_voices',
        'auto_voice_responses',
        'speech_interruption_barge_in',
        'adjustable_speed_and_language'
      ],
      plannedFeatures: [
        {
          key: 'wake_word_hey_rulax',
          phrase: 'Hey Rulax',
          status: 'planned',
          reason: 'Wake-word detection runs only when supported by the host browser/platform audio runtime.'
        }
      ]
    };
  }
};

module.exports = VoiceEngine;
