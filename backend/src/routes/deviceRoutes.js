const express = require('express');
const deviceController = require('../controllers/deviceController');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

// Security rule: device pairing and control routes require an authenticated Rulax user.
router.use(requireAuth);

router.get('/status', deviceController.getStatus);
router.post('/pair', deviceController.pair);
router.post('/reconnect', deviceController.reconnect);
router.post('/unpair', deviceController.unpair);
router.get('/apps', deviceController.listApps);
router.get('/events', deviceController.streamEvents);

router.get('/bluetooth/status', deviceController.getBluetoothStatus);
router.post('/bluetooth/scan', deviceController.scanBluetooth);
router.post('/bluetooth/power', deviceController.setBluetoothPower);
router.post('/bluetooth/connect', deviceController.connectBluetooth);
router.post('/bluetooth/disconnect', deviceController.disconnectBluetooth);
router.post('/bluetooth/pair', deviceController.pairBluetooth);
router.post('/bluetooth/unpair', deviceController.unpairBluetooth);

module.exports = router;
