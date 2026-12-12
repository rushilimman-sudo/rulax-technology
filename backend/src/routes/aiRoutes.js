const express = require('express');
const aiController = require('../controllers/aiController');
const { aiLimiter } = require('../middleware/rateLimit');
const { optionalAuth, requireAuth } = require('../middleware/auth');

const router = express.Router();

router.post('/chat', aiLimiter, optionalAuth, aiController.chat);
router.get('/voices', optionalAuth, aiController.listVoices);
router.post('/tts', aiLimiter, optionalAuth, aiController.tts);
router.get('/sessions', requireAuth, aiController.listSessions);
router.delete('/sessions', requireAuth, aiController.clearAllSessions);
router.get('/sessions/:sessionId/messages', optionalAuth, aiController.getSessionMessages);
router.delete('/sessions/:sessionId', requireAuth, aiController.deleteSession);

module.exports = router;
