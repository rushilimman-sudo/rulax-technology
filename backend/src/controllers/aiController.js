const { handleAssistantTurn } = require('../services/actionSystem/assistantOrchestrator');
const ChatStore = require('../services/chatStore');
const env = require('../config/env');
const VoiceEngine = require('../engines/voiceEngine');

const MAX_PROMPT_LENGTH = 4000;

exports.chat = async (req, res, next) => {
  try {
    const { prompt, history, sessionId, attachments, domainHint } = req.body || {};
    const trimmed = typeof prompt === 'string' ? prompt.trim() : '';
    const hasAttachments = Array.isArray(attachments) && attachments.length > 0;
    const userId = req.user?.id || null;

    if (!trimmed && !hasAttachments) {
      return res.status(400).json({
        success: false,
        message: 'A non-empty prompt or attachment is required.'
      });
    }

    if (trimmed.length > MAX_PROMPT_LENGTH) {
      return res.status(400).json({
        success: false,
        message: `Prompt must be ${MAX_PROMPT_LENGTH} characters or fewer.`
      });
    }

    const effectivePrompt = trimmed || 'Please analyze the attached file(s).';

    let effectiveHistory = Array.isArray(history) ? history : [];
    if (sessionId) {
      if (!ChatStore.isValidUuid(sessionId)) {
        return res.status(400).json({
          success: false,
          message: 'Invalid chat session ID.'
        });
      }
      const existingSession = await ChatStore.getSession(sessionId);
      if (existingSession && existingSession.userId && existingSession.userId !== userId) {
        return res.status(403).json({
          success: false,
          message: 'You do not have access to this chat session.'
        });
      }
      if (existingSession && effectiveHistory.length === 0) {
        const savedMessages = await ChatStore.getSessionMessages(sessionId, 10);
        effectiveHistory = savedMessages.map((m) => ({ role: m.role, text: m.text }));
      }
    }

    const result = await handleAssistantTurn({
      prompt: effectivePrompt,
      history: effectiveHistory,
      user: req.user || null,
      sessionId: sessionId || null,
      attachments: hasAttachments ? attachments : [],
      domainHint: typeof domainHint === 'string' ? domainHint : null
    });
    const saved = await ChatStore.appendExchange({
      sessionId: sessionId || null,
      userId,
      prompt: effectivePrompt,
      reply: result.reply,
      model: result.model
    });

    return res.status(200).json({
      success: true,
      reply: result.reply,
      domain: result.domain,
      sessionId: saved.session.id,
      session: saved.session,
      actions: result.actions,
      pendingActions: result.pendingActions,
      blockedActions: result.blockedActions,
      clientEffects: result.clientEffects,
      sources: result.sources || [],
      attachmentsAnalyzed: result.attachmentsAnalyzed || []
    });
  } catch (err) {
    return next(err);
  }
};

exports.listSessions = async (req, res, next) => {
  try {
    const limit = req.query.limit ? Number(req.query.limit) : 20;
    const sessions = await ChatStore.listSessionsByUser(req.user.id, limit);
    return res.status(200).json({
      success: true,
      sessions
    });
  } catch (err) {
    return next(err);
  }
};

exports.getSessionMessages = async (req, res, next) => {
  try {
    const { sessionId } = req.params;
    if (!ChatStore.isValidUuid(sessionId)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid chat session ID.'
      });
    }

    const session = await ChatStore.getSession(sessionId);
    if (!session) {
      return res.status(404).json({
        success: false,
        message: 'Chat session not found.'
      });
    }

    if (session.userId && session.userId !== req.user?.id) {
      return res.status(403).json({
        success: false,
        message: 'You do not have access to this chat session.'
      });
    }

    const messages = (await ChatStore.getSessionMessages(sessionId, 50)).map(
      ({ model, ...publicMessage }) => publicMessage
    );
    return res.status(200).json({
      success: true,
      session,
      messages
    });
  } catch (err) {
    return next(err);
  }
};

exports.deleteSession = async (req, res, next) => {
  try {
    const { sessionId } = req.params;
    if (!ChatStore.isValidUuid(sessionId)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid chat session ID.'
      });
    }

    const deleted = await ChatStore.deleteSession(sessionId, req.user.id);
    if (!deleted) {
      return res.status(404).json({
        success: false,
        message: 'Chat session not found.'
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Chat session deleted.'
    });
  } catch (err) {
    return next(err);
  }
};

exports.clearAllSessions = async (req, res, next) => {
  try {
    const deletedCount = await ChatStore.clearSessionsByUser(req.user.id);
    return res.status(200).json({
      success: true,
      deletedCount,
      message: 'All conversation history cleared.'
    });
  } catch (err) {
    return next(err);
  }
};

exports.listVoices = async (req, res, next) => {
  try {
    const refresh = req.query.refresh === '1' || req.query.refresh === 'true';
    const voices = await VoiceEngine.listVoices({ refresh });
    return res.status(200).json({
      success: true,
      ttsConfigured: Boolean(env.fishAudioApiKey),
      defaultVoiceId: VoiceEngine.getDefaultVoiceId(),
      capabilities: VoiceEngine.getCapabilities(),
      voices
    });
  } catch (err) {
    return next(err);
  }
};

exports.tts = async (req, res, next) => {
  try {
    const { text, voiceId, speed } = req.body || {};
    const effectiveVoiceId = voiceId || req.user?.voiceId || VoiceEngine.getDefaultVoiceId();
    const { audioBuffer, contentType } = await VoiceEngine.synthesize({
      text,
      voiceId: effectiveVoiceId,
      speed,
      userId: req.user?.id || null
    });

    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).send(audioBuffer);
  } catch (err) {
    return next(err);
  }
};
