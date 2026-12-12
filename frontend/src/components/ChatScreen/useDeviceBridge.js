import { useCallback, useEffect, useRef, useState } from 'react';
import { deviceApi, getStoredToken } from '../../services/authApi';

const DEFAULT_DEVICE_STATE = {
  paired: false,
  connected: false,
  state: 'unpaired',
  bridgeDetected: false,
  deviceName: null,
  platform: null,
  osRelease: null,
  lastSeenAt: null,
  lastError: ''
};

const DEFAULT_BLUETOOTH_STATE = {
  available: false,
  radioName: '',
  radioState: 'Unknown',
  devices: [],
  lastScannedAt: null
};

export default function useDeviceBridge(user) {
  const [deviceStatus, setDeviceStatus] = useState(DEFAULT_DEVICE_STATE);
  const [deviceApps, setDeviceApps] = useState([]);
  const [bluetoothState, setBluetoothState] = useState(DEFAULT_BLUETOOTH_STATE);
  const [bluetoothBusy, setBluetoothBusy] = useState(false);
  const [bluetoothBusyId, setBluetoothBusyId] = useState('');
  const [bluetoothError, setBluetoothError] = useState('');
  const [browserBleDevice, setBrowserBleDevice] = useState(null);
  const browserBleRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [deviceError, setDeviceError] = useState('');
  const retryTimerRef = useRef(null);

  const refreshStatus = useCallback(async () => {
    if (!user?.id) {
      setDeviceStatus(DEFAULT_DEVICE_STATE);
      setDeviceApps([]);
      return null;
    }
    try {
      const res = await deviceApi.getStatus();
      if (res?.device) {
        setDeviceStatus(res.device);
        return res.device;
      }
    } catch {
      // Ignore transient status fetch failure; SSE/reconnect handles recovery
    }
    return null;
  }, [user?.id]);

  const refreshApps = useCallback(async () => {
    if (!user?.id) return;
    try {
      const res = await deviceApi.listApps();
      if (res?.success && Array.isArray(res.apps)) {
        setDeviceApps(res.apps);
      }
    } catch {
      setDeviceApps([]);
    }
  }, [user?.id]);

  useEffect(() => {
    if (!user?.id) {
      setDeviceStatus(DEFAULT_DEVICE_STATE);
      setDeviceApps([]);
      return undefined;
    }

    let cancelled = false;
    let controller = null;

    const connectStream = async () => {
      if (cancelled) return;
      controller = new AbortController();
      const token = getStoredToken();
      try {
        const response = await fetch('/api/device/events', {
          method: 'GET',
          credentials: 'include',
          signal: controller.signal,
          headers: token ? { Authorization: `Bearer ${token}` } : {}
        });

        if (!response.ok || !response.body) {
          throw new Error('SSE unavailable');
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (!cancelled) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split('\n\n');
          buffer = frames.pop() || '';
          for (const frame of frames) {
            const dataLine = frame
              .split('\n')
              .find((line) => line.startsWith('data:'));
            if (!dataLine) continue;
            try {
              const parsed = JSON.parse(dataLine.slice(5).trim());
              if (!cancelled && parsed) {
                setDeviceStatus(parsed);
              }
            } catch {
              // Ignore malformed SSE chunk
            }
          }
        }
      } catch {
        // Fall back to safe retry on stream interruption
      }

      if (!cancelled) {
        retryTimerRef.current = setTimeout(() => {
          refreshStatus();
          connectStream();
        }, 5000);
      }
    };

    refreshStatus();
    connectStream();

    return () => {
      cancelled = true;
      if (retryTimerRef.current) {
        clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      controller?.abort();
    };
  }, [user?.id, refreshStatus]);

  const refreshBluetooth = useCallback(async () => {
    if (!user?.id) {
      setBluetoothState(DEFAULT_BLUETOOTH_STATE);
      return null;
    }
    setBluetoothBusy(true);
    setBluetoothError('');
    try {
      const res = await deviceApi.getBluetoothStatus();
      const next = {
        available: Boolean(res?.available),
        radioName: res?.radioName || '',
        radioState: res?.radioState || 'Unknown',
        devices: Array.isArray(res?.devices) ? res.devices : [],
        lastScannedAt: new Date().toISOString()
      };
      setBluetoothState(next);
      return next;
    } catch (err) {
      setBluetoothError(err?.message || 'Could not read Bluetooth status.');
      return null;
    } finally {
      setBluetoothBusy(false);
    }
  }, [user?.id]);

  useEffect(() => {
    if (deviceStatus.connected) {
      refreshApps();
      refreshBluetooth();
    } else {
      setDeviceApps([]);
      setBluetoothState(DEFAULT_BLUETOOTH_STATE);
    }
  }, [deviceStatus.connected, refreshApps, refreshBluetooth]);

  const scanBluetooth = useCallback(async () => {
    setBluetoothBusy(true);
    setBluetoothError('');
    try {
      const res = await deviceApi.scanBluetooth({ timeoutMs: 4500 });
      setBluetoothState((prev) => ({
        ...prev,
        available: true,
        radioName: res?.radioName || prev.radioName,
        radioState: res?.radioState || prev.radioState,
        devices: Array.isArray(res?.devices) ? res.devices : prev.devices,
        lastScannedAt: new Date().toISOString()
      }));
      return res;
    } catch (err) {
      setBluetoothError(err?.message || 'Bluetooth scan failed.');
      throw err;
    } finally {
      setBluetoothBusy(false);
    }
  }, []);

  const toggleBluetoothPower = useCallback(
    async (enabled) => {
      setBluetoothBusy(true);
      setBluetoothError('');
      try {
        const res = await deviceApi.setBluetoothPower(enabled);
        await refreshBluetooth();
        return res;
      } catch (err) {
        setBluetoothError(err?.message || 'Could not toggle Bluetooth radio.');
        throw err;
      } finally {
        setBluetoothBusy(false);
      }
    },
    [refreshBluetooth]
  );

  const runBluetoothDeviceAction = useCallback(
    async (deviceIdOrName, fn, fallbackMsg) => {
      setBluetoothBusy(true);
      setBluetoothBusyId(String(deviceIdOrName || ''));
      setBluetoothError('');
      try {
        const res = await fn();
        await refreshBluetooth();
        return res;
      } catch (err) {
        setBluetoothError(err?.message || fallbackMsg);
        throw err;
      } finally {
        setBluetoothBusy(false);
        setBluetoothBusyId('');
      }
    },
    [refreshBluetooth]
  );

  const connectBluetooth = useCallback(
    (device) => runBluetoothDeviceAction(device, () => deviceApi.connectBluetooth(device, true), 'Could not connect Bluetooth device.'),
    [runBluetoothDeviceAction]
  );

  const disconnectBluetooth = useCallback(
    (device) => runBluetoothDeviceAction(device, () => deviceApi.disconnectBluetooth(device), 'Could not disconnect Bluetooth device.'),
    [runBluetoothDeviceAction]
  );

  const pairBluetooth = useCallback(
    (device) => runBluetoothDeviceAction(device, () => deviceApi.pairBluetooth(device), 'Could not pair Bluetooth device.'),
    [runBluetoothDeviceAction]
  );

  const unpairBluetooth = useCallback(
    (device) => runBluetoothDeviceAction(device, () => deviceApi.unpairBluetooth(device), 'Could not unpair Bluetooth device.'),
    [runBluetoothDeviceAction]
  );

  const connectBrowserBle = useCallback(async () => {
    if (typeof navigator === 'undefined' || !navigator.bluetooth) {
      const err = new Error('Web Bluetooth is not supported in this browser. Use Chrome or Edge on desktop/Android.');
      setBluetoothError(err.message);
      throw err;
    }
    setBluetoothBusy(true);
    setBluetoothError('');
    try {
      const dev = await navigator.bluetooth.requestDevice({
        acceptAllDevices: true,
        optionalServices: ['battery_service', 'device_information', 'generic_access']
      });
      const server = await dev.gatt.connect();
      let batteryPercent = null;
      try {
        const batterySvc = await server.getPrimaryService('battery_service');
        const levelChar = await batterySvc.getCharacteristic('battery_level');
        const val = await levelChar.readValue();
        batteryPercent = val.getUint8(0);
      } catch {
        // Optional service not exposed by every BLE peripheral
      }
      dev.addEventListener('gattserverdisconnected', () => {
        browserBleRef.current = null;
        setBrowserBleDevice(null);
      });
      browserBleRef.current = dev;
      const summary = {
        id: dev.id,
        name: dev.name || 'Unnamed BLE Device',
        connected: Boolean(server.connected),
        batteryPercent
      };
      setBrowserBleDevice(summary);
      return summary;
    } catch (err) {
      if (err?.name !== 'NotFoundError') {
        setBluetoothError(err?.message || 'Browser BLE connection failed.');
      }
      throw err;
    } finally {
      setBluetoothBusy(false);
    }
  }, []);

  const disconnectBrowserBle = useCallback(() => {
    try {
      browserBleRef.current?.gatt?.disconnect();
    } catch {
      // Ignore disconnect errors
    }
    browserBleRef.current = null;
    setBrowserBleDevice(null);
  }, []);

  const pairDevice = useCallback(async (pairingCode, bridgeUrl = '') => {
    setBusy(true);
    setDeviceError('');
    try {
      const res = await deviceApi.pair(pairingCode, bridgeUrl);
      if (res?.device) {
        setDeviceStatus(res.device);
      }
      return res;
    } catch (err) {
      setDeviceError(err?.message || 'Could not pair Windows device.');
      throw err;
    } finally {
      setBusy(false);
    }
  }, []);

  const reconnectDevice = useCallback(async () => {
    setBusy(true);
    setDeviceError('');
    try {
      const res = await deviceApi.reconnect();
      if (res?.device) {
        setDeviceStatus(res.device);
        if (!res.device.connected && res.device.lastError) {
          setDeviceError(res.device.lastError);
        }
      }
      return res;
    } catch (err) {
      setDeviceError(err?.message || 'Reconnect attempt failed.');
      throw err;
    } finally {
      setBusy(false);
    }
  }, []);

  const unpairDevice = useCallback(async () => {
    setBusy(true);
    setDeviceError('');
    try {
      const res = await deviceApi.unpair();
      if (res?.device) {
        setDeviceStatus(res.device);
      } else {
        setDeviceStatus(DEFAULT_DEVICE_STATE);
      }
      setDeviceApps([]);
      return res;
    } catch (err) {
      setDeviceError(err?.message || 'Failed to unpair device.');
      throw err;
    } finally {
      setBusy(false);
    }
  }, []);

  return {
    deviceStatus,
    deviceApps,
    deviceBusy: busy,
    deviceError,
    setDeviceError,
    pairDevice,
    reconnectDevice,
    unpairDevice,
    refreshStatus,
    bluetoothState,
    bluetoothBusy,
    bluetoothBusyId,
    bluetoothError,
    browserBleDevice,
    webBluetoothSupported: typeof navigator !== 'undefined' && Boolean(navigator.bluetooth),
    refreshBluetooth,
    scanBluetooth,
    toggleBluetoothPower,
    connectBluetooth,
    disconnectBluetooth,
    pairBluetooth,
    unpairBluetooth,
    connectBrowserBle,
    disconnectBrowserBle
  };
}
