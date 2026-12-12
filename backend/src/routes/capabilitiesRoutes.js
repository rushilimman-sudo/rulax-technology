const express = require('express');
const capabilitiesController = require('../controllers/capabilitiesController');
const { optionalAuth, requireAuth } = require('../middleware/auth');
const { aiLimiter } = require('../middleware/rateLimit');

const router = express.Router();

router.get('/status', optionalAuth, capabilitiesController.getStatus);
router.post('/research', aiLimiter, requireAuth, capabilitiesController.runResearch);
router.post('/vision', aiLimiter, requireAuth, capabilitiesController.analyzeVision);
router.get('/integrations', requireAuth, capabilitiesController.listIntegrations);
router.patch('/integrations/:key', requireAuth, capabilitiesController.configureIntegration);
router.get('/folders', requireAuth, capabilitiesController.listFolders);
router.post('/folders', requireAuth, capabilitiesController.authorizeFolder);
router.delete('/folders', requireAuth, capabilitiesController.revokeFolder);
router.post('/project/inspect', requireAuth, capabilitiesController.inspectProject);

module.exports = router;
