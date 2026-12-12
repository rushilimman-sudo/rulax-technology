const DeviceBridgeClient = require('../services/deviceBridgeClient');
const ComputerEngine = require('../engines/computerEngine');

exports.getStatus = async (req, res, next) => {
  try {
    const status = await DeviceBridgeClient.getPublicStatus(req.user.id, { probe: true });
    return res.status(200).json({
      success: true,
      device: status
    });
  } catch (err) {
    return next(err);
  }
};

exports.pair = async (req, res, next) => {
  try {
    const { pairingCode, bridgeUrl } = req.body || {};
    const status = await DeviceBridgeClient.pairDevice(req.user.id, { pairingCode, bridgeUrl });
    const folders = await ComputerEngine.listAuthorizedFolders(req.user.id);
    if (folders.length > 0) {
      await DeviceBridgeClient.syncAuthorizedFolders(req.user.id, folders).catch(() => {});
    }
    return res.status(200).json({
      success: true,
      device: status,
      message: `Connected to ${status.deviceName || 'Windows device'}.`
    });
  } catch (err) {
    return next(err);
  }
};

exports.reconnect = async (req, res, next) => {
  try {
    const status = await DeviceBridgeClient.probeConnection(req.user.id);
    if (status.connected) {
      const folders = await ComputerEngine.listAuthorizedFolders(req.user.id);
      if (folders.length > 0) {
        await DeviceBridgeClient.syncAuthorizedFolders(req.user.id, folders).catch(() => {});
      }
    }
    return res.status(200).json({
      success: true,
      device: status
    });
  } catch (err) {
    return next(err);
  }
};

exports.unpair = async (req, res, next) => {
  try {
    const status = await DeviceBridgeClient.unpairDevice(req.user.id);
    return res.status(200).json({
      success: true,
      device: status,
      message: 'Windows device disconnected and unpaired.'
    });
  } catch (err) {
    return next(err);
  }
};

exports.listApps = async (req, res, next) => {
  try {
    const result = await DeviceBridgeClient.listDeviceApps(req.user.id);
    return res.status(result.ok ? 200 : 503).json({
      success: result.ok,
      apps: result.apps || [],
      ...(result.error ? { message: result.error } : {})
    });
  } catch (err) {
    return next(err);
  }
};

function sendBluetoothBridgeResult(res, result) {
  if (!result.confirmed) {
    const status =
      result.code === 'NOT_PAIRED' || result.code === 'BRIDGE_AUTH_FAILED'
        ? 401
        : result.code === 'DEVICE_DISCONNECTED'
        ? 503
        : 422;
    return res.status(status).json({
      success: false,
      confirmed: false,
      code: result.code || 'BLUETOOTH_ERROR',
      message: result.error || 'Bluetooth operation failed.',
      data: result.data || {}
    });
  }
  return res.status(200).json({
    success: true,
    confirmed: true,
    summary: result.summary,
    ...result.data
  });
}

exports.getBluetoothStatus = async (req, res, next) => {
  try {
    const result = await DeviceBridgeClient.getBluetoothStatus(req.user.id);
    return sendBluetoothBridgeResult(res, result);
  } catch (err) {
    return next(err);
  }
};

exports.scanBluetooth = async (req, res, next) => {
  try {
    const { timeoutMs, includeUnnamed } = req.body || {};
    const result = await DeviceBridgeClient.scanBluetoothDevices(req.user.id, { timeoutMs, includeUnnamed });
    return sendBluetoothBridgeResult(res, result);
  } catch (err) {
    return next(err);
  }
};

exports.setBluetoothPower = async (req, res, next) => {
  try {
    const { enabled } = req.body || {};
    if (typeof enabled !== 'boolean') {
      return res.status(400).json({ success: false, message: 'enabled (boolean) is required.' });
    }
    const result = await DeviceBridgeClient.setBluetoothPower(req.user.id, enabled);
    return sendBluetoothBridgeResult(res, result);
  } catch (err) {
    return next(err);
  }
};

exports.connectBluetooth = async (req, res, next) => {
  try {
    const { device, autoEnableRadio = true } = req.body || {};
    if (!device || !String(device).trim()) {
      return res.status(400).json({ success: false, message: 'device is required.' });
    }
    const result = await DeviceBridgeClient.connectBluetoothDevice(req.user.id, String(device).trim(), {
      autoEnableRadio: autoEnableRadio !== false
    });
    return sendBluetoothBridgeResult(res, result);
  } catch (err) {
    return next(err);
  }
};

exports.disconnectBluetooth = async (req, res, next) => {
  try {
    const { device } = req.body || {};
    if (!device || !String(device).trim()) {
      return res.status(400).json({ success: false, message: 'device is required.' });
    }
    const result = await DeviceBridgeClient.disconnectBluetoothDevice(req.user.id, String(device).trim());
    return sendBluetoothBridgeResult(res, result);
  } catch (err) {
    return next(err);
  }
};

exports.pairBluetooth = async (req, res, next) => {
  try {
    const { device } = req.body || {};
    if (!device || !String(device).trim()) {
      return res.status(400).json({ success: false, message: 'device is required.' });
    }
    // Direct authenticated user click in Control Center counts as explicit user approval.
    const result = await DeviceBridgeClient.pairBluetoothDevice(req.user.id, String(device).trim(), {
      userApproved: true
    });
    return sendBluetoothBridgeResult(res, result);
  } catch (err) {
    return next(err);
  }
};

exports.unpairBluetooth = async (req, res, next) => {
  try {
    const { device } = req.body || {};
    if (!device || !String(device).trim()) {
      return res.status(400).json({ success: false, message: 'device is required.' });
    }
    const result = await DeviceBridgeClient.unpairBluetoothDevice(req.user.id, String(device).trim(), {
      userApproved: true
    });
    return sendBluetoothBridgeResult(res, result);
  } catch (err) {
    return next(err);
  }
};

exports.streamEvents = async (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const sendEvent = (eventName, payload) => {
    res.write(`event: ${eventName}\n`);
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  };

  const initial = await DeviceBridgeClient.getPublicStatus(req.user.id, { probe: true }).catch(() => ({
    paired: false,
    connected: false,
    state: 'disconnected'
  }));
  sendEvent('device_status', initial);

  const unsubscribe = DeviceBridgeClient.subscribeEvents(req.user.id, async () => {
    const latest = await DeviceBridgeClient.getPublicStatus(req.user.id, { probe: false }).catch(() => null);
    if (latest) sendEvent('device_status', latest);
  });

  const heartbeat = setInterval(async () => {
    const latest = await DeviceBridgeClient.getPublicStatus(req.user.id, { probe: true }).catch(() => null);
    if (latest) sendEvent('device_status', latest);
  }, 15000);

  req.on('close', () => {
    clearInterval(heartbeat);
    unsubscribe();
  });
};
