const express = require('express');
const actionController = require('../controllers/actionController');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

// Security rule: never bypass authentication for action execution, permissions, or history.
router.use(requireAuth);

router.get('/tools', actionController.listTools);
router.post('/execute', actionController.executeAction);

router.get('/pending', actionController.listPending);
router.post('/pending/:actionId/approve', actionController.approvePending);
router.post('/pending/:actionId/deny', actionController.denyPending);

router.get('/permissions', actionController.listPermissions);
router.patch('/permissions/:permissionKey', actionController.updatePermission);
router.post('/permissions/:permissionKey/revoke', actionController.revokePermission);

router.get('/history', actionController.listHistory);
router.get('/workspace', actionController.listWorkspace);

module.exports = router;
