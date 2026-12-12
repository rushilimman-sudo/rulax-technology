const express = require('express');
const memoryController = require('../controllers/memoryController');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

router.use(requireAuth);

router.get('/', memoryController.listMemories);
router.post('/', memoryController.createMemory);
router.delete('/', memoryController.clearMemories);
router.get('/preferences', memoryController.getPreferences);
router.patch('/preferences', memoryController.updatePreferences);
router.delete('/:id', memoryController.deleteMemory);

module.exports = router;
