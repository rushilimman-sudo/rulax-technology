import React, { useCallback, useEffect, useState } from 'react';
import {
  X,
  ShieldCheck,
  History,
  FolderKanban,
  Lock,
  CheckCircle2,
  XCircle,
  Clock,
  Ban,
  RefreshCw,
  AppWindow,
  Brain,
  Plug,
  Trash2,
  Plus,
  FolderPlus,
  Sparkles,
  Laptop,
  Link2,
  Unlink,
  Bluetooth,
  BluetoothConnected,
  Radio
} from 'lucide-react';
import { actionsApi, aiApi, capabilitiesApi, memoryApi } from '../../services/authApi';

const STATUS_BADGE = {
  executed: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  granted: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  connected: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  pending_approval: 'bg-amber-50 text-amber-700 border-amber-200',
  not_configured: 'bg-slate-100 text-slate-600 border-slate-200',
  planned: 'bg-sky-50 text-sky-700 border-sky-200',
  denied: 'bg-rose-50 text-rose-700 border-rose-200',
  denied_by_policy: 'bg-rose-50 text-rose-700 border-rose-200',
  revoked: 'bg-amber-50 text-amber-700 border-amber-200',
  ask: 'bg-amber-50 text-amber-700 border-amber-200',
  failed: 'bg-rose-50 text-rose-700 border-rose-200',
  expired: 'bg-slate-100 text-slate-600 border-slate-200'
};

export default function AssistantControlModal({
  isOpen,
  initialTab = 'permissions',
  user,
  deviceBridge = null,
  onClose,
  onConversationsCleared
}) {
  const [activeTab, setActiveTab] = useState(initialTab);
  const [pairingCode, setPairingCode] = useState('');
  const [bridgeUrl, setBridgeUrl] = useState('http://127.0.0.1:48795');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [permissionsData, setPermissionsData] = useState({ tools: [], approvedApps: [], securitySettings: null });
  const [history, setHistory] = useState([]);
  const [workspaceItems, setWorkspaceItems] = useState([]);
  const [memories, setMemories] = useState([]);
  const [preferences, setPreferences] = useState(null);
  const [integrations, setIntegrations] = useState([]);
  const [plannedCapabilities, setPlannedCapabilities] = useState([]);
  const [folders, setFolders] = useState([]);
  const [updatingKey, setUpdatingKey] = useState('');

  const [newMemoryCategory, setNewMemoryCategory] = useState('project');
  const [newMemoryTitle, setNewMemoryTitle] = useState('');
  const [newMemoryContent, setNewMemoryContent] = useState('');
  const [newFolderPath, setNewFolderPath] = useState('');
  const [savingMemory, setSavingMemory] = useState(false);
  const [savingFolder, setSavingFolder] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
      setNotice('');
    }
  }, [initialTab, isOpen]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [permRes, histRes, wsRes, memRes, prefRes, capRes] = await Promise.all([
        actionsApi.listPermissions(),
        actionsApi.listHistory(50),
        actionsApi.listWorkspace(),
        memoryApi.list(),
        memoryApi.getPreferences(),
        capabilitiesApi.getStatus()
      ]);
      setPermissionsData({
        tools: permRes.tools || [],
        approvedApps: permRes.approvedApps || [],
        securitySettings: permRes.securitySettings || null
      });
      setHistory(histRes.history || []);
      setWorkspaceItems(wsRes.items || []);
      setMemories(memRes.memories || []);
      setPreferences(prefRes.preferences || null);
      setIntegrations(capRes.integrations || []);
      setPlannedCapabilities(capRes.plannedCapabilities || []);
      setFolders(capRes.computer?.authorizedFolders || []);
    } catch (err) {
      setError(err?.message || 'Unable to load assistant control data.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isOpen) {
      loadAll();
    }
  }, [isOpen, loadAll]);

  if (!isOpen) return null;

  const handlePermissionChange = async (permissionKey, nextPolicy) => {
    setUpdatingKey(permissionKey);
    setError('');
    try {
      if (nextPolicy === 'ask' || nextPolicy === 'denied') {
        await actionsApi.revokePermission(permissionKey, {
          blockCompletely: nextPolicy === 'denied',
          reason: nextPolicy === 'denied' ? 'Blocked by user' : 'Revoked by user'
        });
      } else {
        await actionsApi.updatePermission(permissionKey, nextPolicy, 'Granted by user');
      }
      await loadAll();
    } catch (err) {
      setError(err?.message || 'Could not update permission.');
    } finally {
      setUpdatingKey('');
    }
  };

  const handleAddMemory = async (e) => {
    e.preventDefault();
    if (!newMemoryTitle.trim() || !newMemoryContent.trim()) return;
    setSavingMemory(true);
    setError('');
    setNotice('');
    try {
      await memoryApi.create({
        category: newMemoryCategory,
        title: newMemoryTitle.trim(),
        content: newMemoryContent.trim()
      });
      setNewMemoryTitle('');
      setNewMemoryContent('');
      setNotice('Memory saved.');
      await loadAll();
    } catch (err) {
      setError(err?.message || 'Could not save memory.');
    } finally {
      setSavingMemory(false);
    }
  };

  const handleDeleteMemory = async (id) => {
    setError('');
    try {
      await memoryApi.remove(id);
      setMemories((prev) => prev.filter((m) => m.id !== id));
    } catch (err) {
      setError(err?.message || 'Could not delete memory.');
    }
  };

  const handleClearAllMemories = async () => {
    setError('');
    setNotice('');
    try {
      await memoryApi.clearAll();
      setMemories([]);
      setNotice('All stored memories deleted.');
    } catch (err) {
      setError(err?.message || 'Could not clear memories.');
    }
  };

  const handleClearAllHistory = async () => {
    setError('');
    setNotice('');
    try {
      await aiApi.clearAllSessions();
      setNotice('All conversation history deleted.');
      onConversationsCleared?.();
    } catch (err) {
      setError(err?.message || 'Could not clear conversation history.');
    }
  };

  const handleToggleMemoryEnabled = async () => {
    if (!preferences) return;
    setError('');
    try {
      const res = await memoryApi.updatePreferences({ memoryEnabled: !preferences.memoryEnabled });
      setPreferences(res.preferences);
    } catch (err) {
      setError(err?.message || 'Could not update memory preference.');
    }
  };

  const handleAuthorizeFolder = async (e) => {
    e.preventDefault();
    if (!newFolderPath.trim()) return;
    setSavingFolder(true);
    setError('');
    setNotice('');
    try {
      const res = await capabilitiesApi.authorizeFolder(newFolderPath.trim());
      setFolders(res.folders || []);
      setNewFolderPath('');
      setNotice('Project folder authorized.');
    } catch (err) {
      setError(err?.message || 'Could not authorize folder.');
    } finally {
      setSavingFolder(false);
    }
  };

  const handleRevokeFolder = async (folderPath) => {
    setError('');
    try {
      const res = await capabilitiesApi.revokeFolder(folderPath);
      setFolders(res.folders || []);
    } catch (err) {
      setError(err?.message || 'Could not remove folder.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/30 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Rulax AI Permissions and Activity Center"
    >
      <div className="w-full max-w-3xl max-h-[86vh] flex flex-col rounded-[28px] glass-panel-3d electric-rim overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-blue-100/80 flex items-center justify-between gap-4 bg-white/60">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-2xl bg-gradient-to-br from-[#0066FF] to-[#0EA5E9] text-white flex items-center justify-center shadow-sm">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-extrabold text-slate-900">
                Rulax AI Control Center
              </h2>
              <p className="text-[11px] text-slate-500">
                Permissions, memories, integrations, folders, and execution log
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {user && (
              <button
                type="button"
                onClick={loadAll}
                disabled={loading}
                title="Refresh"
                className="p-2 rounded-xl text-slate-500 hover:text-[#0066FF] hover:bg-blue-50 transition-colors"
              >
                <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close control center"
              className="p-2 rounded-xl text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {
          <>
            {/* Tabs */}
            <div className="px-6 pt-3 pb-2 border-b border-blue-100/70 flex items-center gap-1.5 flex-wrap bg-white/40">
              {[
                { id: 'device', label: 'Device Bridge', icon: Laptop },
                { id: 'permissions', label: 'Permissions', icon: ShieldCheck },
                { id: 'memories', label: 'Memories', icon: Brain },
                { id: 'integrations', label: 'Integrations & Folders', icon: Plug },
                { id: 'history', label: 'Activity', icon: History },
                { id: 'workspace', label: 'Workspace', icon: FolderKanban }
              ].map((tab) => {
                const Icon = tab.icon;
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-colors ${
                      active
                        ? 'bg-[#0066FF] text-white shadow-sm'
                        : 'text-slate-600 hover:bg-blue-50 hover:text-[#0066FF]'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>

            {error && (
              <div className="mx-6 mt-3 px-3.5 py-2 rounded-xl bg-rose-50 border border-rose-200 text-xs font-medium text-rose-700">
                {error}
              </div>
            )}
            {notice && (
              <div className="mx-6 mt-3 px-3.5 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-medium text-emerald-700">
                {notice}
              </div>
            )}

            {/* Body */}
            <div className="flex-1 overflow-y-auto p-6 space-y-5">
              {activeTab === 'device' && (
                <div className="space-y-4">
                  <div className="rounded-2xl bg-white/90 border border-blue-100/90 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-start gap-3">
                      <div
                        className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${
                          deviceBridge?.deviceStatus?.connected
                            ? 'bg-emerald-50 text-emerald-600 border border-emerald-200'
                            : deviceBridge?.deviceStatus?.state === 'reconnecting'
                            ? 'bg-amber-50 text-amber-600 border border-amber-200'
                            : 'bg-blue-50 text-[#0066FF] border border-blue-200'
                        }`}
                      >
                        <Laptop className="w-5 h-5" />
                      </div>
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="text-xs sm:text-sm font-extrabold text-slate-900">
                            {deviceBridge?.deviceStatus?.deviceName || 'Windows Companion (Rulax Device Bridge)'}
                          </h3>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase border ${
                              deviceBridge?.deviceStatus?.connected
                                ? STATUS_BADGE.connected
                                : deviceBridge?.deviceStatus?.state === 'reconnecting'
                                ? STATUS_BADGE.pending_approval
                                : deviceBridge?.deviceStatus?.state === 'auth_error'
                                ? STATUS_BADGE.failed
                                : STATUS_BADGE.not_configured
                            }`}
                          >
                            {deviceBridge?.deviceStatus?.connected
                              ? 'Connected'
                              : deviceBridge?.deviceStatus?.state === 'reconnecting'
                              ? 'Reconnecting'
                              : deviceBridge?.deviceStatus?.state === 'auth_error'
                              ? 'Auth Error'
                              : deviceBridge?.deviceStatus?.paired
                              ? 'Disconnected'
                              : 'Not Paired'}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 mt-1">
                          {deviceBridge?.deviceStatus?.connected
                            ? `Live authenticated connection active (${deviceBridge.deviceStatus.platform || 'Windows'} ${deviceBridge.deviceStatus.osRelease || ''}).`
                            : deviceBridge?.deviceStatus?.paired
                            ? deviceBridge?.deviceStatus?.lastError || 'Companion is offline. Start Rulax Device Bridge on your Windows PC to reconnect.'
                            : deviceBridge?.deviceStatus?.bridgeDetected
                            ? `Local bridge detected (${deviceBridge.deviceStatus.detectedDeviceName || 'Windows PC'}). Enter your one-time pairing code below.`
                            : 'Start Rulax Device Bridge locally on Windows (127.0.0.1:48795) and pair using the one-time code.'}
                        </p>
                      </div>
                    </div>

                    {deviceBridge?.deviceStatus?.paired && (
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={deviceBridge.deviceBusy}
                          onClick={() => deviceBridge.reconnectDevice()}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-[#0066FF] border border-blue-200 text-[11px] font-bold disabled:opacity-50"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${deviceBridge.deviceBusy ? 'animate-spin' : ''}`} />
                          <span>Reconnect</span>
                        </button>
                        <button
                          type="button"
                          disabled={deviceBridge.deviceBusy}
                          onClick={async () => {
                            await deviceBridge.unpairDevice();
                            setNotice('Device unpaired.');
                            await loadAll();
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-bold disabled:opacity-50"
                        >
                          <Unlink className="w-3.5 h-3.5" />
                          <span>Unpair</span>
                        </button>
                      </div>
                    )}
                  </div>

                  {deviceBridge?.deviceError && (
                    <div className="px-3.5 py-2 rounded-xl bg-rose-50 border border-rose-200 text-xs font-medium text-rose-700">
                      {deviceBridge.deviceError}
                    </div>
                  )}

                  {(!deviceBridge?.deviceStatus?.paired || deviceBridge?.deviceStatus?.state === 'auth_error') && (
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        if (!pairingCode.trim() || !deviceBridge) return;
                        setError('');
                        setNotice('');
                        try {
                          await deviceBridge.pairDevice(pairingCode.trim(), bridgeUrl.trim());
                          setPairingCode('');
                          setNotice('Windows device paired and connected.');
                          await loadAll();
                        } catch {
                          // Error shown via deviceBridge.deviceError
                        }
                      }}
                      className="rounded-2xl bg-white/85 border border-blue-100/90 p-4 space-y-3"
                    >
                      <div>
                        <p className="text-xs font-extrabold text-slate-900">Pair Local Windows Device</p>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          Run <span className="font-mono text-slate-700">device-bridge/start-bridge.bat</span> on Windows and enter the one-time pairing code shown in its console.
                        </p>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <input
                          type="text"
                          value={pairingCode}
                          onChange={(e) => setPairingCode(e.target.value.toUpperCase())}
                          placeholder="RULAX-XXXX-XXXX"
                          className="px-3 py-2 rounded-xl border border-blue-100 bg-white text-xs font-mono uppercase text-slate-800"
                        />
                        <input
                          type="text"
                          value={bridgeUrl}
                          onChange={(e) => setBridgeUrl(e.target.value)}
                          placeholder="http://127.0.0.1:48795"
                          className="px-3 py-2 rounded-xl border border-blue-100 bg-white text-xs font-mono text-slate-700"
                        />
                        <button
                          type="submit"
                          disabled={deviceBridge?.deviceBusy || !pairingCode.trim()}
                          className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-[#0066FF] to-[#0EA5E9] text-white text-xs font-bold shadow-sm disabled:opacity-50"
                        >
                          <Link2 className="w-3.5 h-3.5" />
                          <span>Connect Device</span>
                        </button>
                      </div>
                    </form>
                  )}

                  {deviceBridge?.deviceStatus?.connected && (
                    <div className="rounded-2xl bg-white/90 border border-blue-100/90 p-4 space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5">
                          <div
                            className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                              deviceBridge.bluetoothState?.radioState === 'On'
                                ? 'bg-blue-50 text-[#0066FF] border border-blue-200'
                                : 'bg-slate-100 text-slate-500 border border-slate-200'
                            }`}
                          >
                            <Bluetooth className="w-4 h-4" />
                          </div>
                          <div>
                            <div className="flex items-center gap-2">
                              <h3 className="text-xs font-extrabold text-slate-900">
                                Windows Bluetooth Devices
                              </h3>
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase border ${
                                  deviceBridge.bluetoothState?.radioState === 'On'
                                    ? STATUS_BADGE.connected
                                    : STATUS_BADGE.not_configured
                                }`}
                              >
                                {deviceBridge.bluetoothState?.available
                                  ? `Radio ${deviceBridge.bluetoothState.radioState}`
                                  : 'No Adapter'}
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-500">
                              Real Bluetooth Classic & BLE discovery, pairing, and connection control
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0 flex-wrap">
                          {deviceBridge.bluetoothState?.available && (
                            <button
                              type="button"
                              disabled={deviceBridge.bluetoothBusy}
                              onClick={async () => {
                                const next = deviceBridge.bluetoothState?.radioState !== 'On';
                                try {
                                  await deviceBridge.toggleBluetoothPower(next);
                                  setNotice(`Bluetooth turned ${next ? 'on' : 'off'}.`);
                                } catch {
                                  // Error shown via bluetoothError
                                }
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold disabled:opacity-50"
                            >
                              <Radio className="w-3.5 h-3.5" />
                              <span>
                                {deviceBridge.bluetoothState?.radioState === 'On' ? 'Turn Off' : 'Turn On'}
                              </span>
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={deviceBridge.bluetoothBusy}
                            onClick={async () => {
                              try {
                                await deviceBridge.scanBluetooth();
                                setNotice('Bluetooth scan complete.');
                              } catch {
                                // Error shown via bluetoothError
                              }
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-[#0066FF] border border-blue-200 text-[11px] font-bold disabled:opacity-50"
                          >
                            <RefreshCw className={`w-3.5 h-3.5 ${deviceBridge.bluetoothBusy ? 'animate-spin' : ''}`} />
                            <span>Scan Nearby</span>
                          </button>
                        </div>
                      </div>

                      {deviceBridge.bluetoothError && (
                        <div className="px-3 py-2 rounded-xl bg-rose-50 border border-rose-200 text-[11px] font-medium text-rose-700">
                          {deviceBridge.bluetoothError}
                        </div>
                      )}

                      {deviceBridge.bluetoothState?.devices?.length > 0 ? (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-64 overflow-y-auto pr-1">
                          {deviceBridge.bluetoothState.devices.map((btDev) => {
                            const busyThis =
                              deviceBridge.bluetoothBusy &&
                              (deviceBridge.bluetoothBusyId === btDev.id ||
                                deviceBridge.bluetoothBusyId === btDev.name);
                            return (
                              <div
                                key={btDev.id}
                                className="rounded-xl bg-white/95 border border-blue-100/90 px-3 py-2.5 flex items-center justify-between gap-2"
                              >
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5">
                                    {btDev.isConnected ? (
                                      <BluetoothConnected className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                    ) : (
                                      <Bluetooth className="w-3.5 h-3.5 text-[#0066FF] shrink-0" />
                                    )}
                                    <p className="text-xs font-bold text-slate-900 truncate">
                                      {btDev.name}
                                    </p>
                                  </div>
                                  <p className="text-[10px] text-slate-500 font-mono truncate mt-0.5">
                                    {btDev.address || 'Unknown MAC'} • {btDev.protocol || 'Classic'}
                                  </p>
                                  <div className="mt-1">
                                    <span
                                      className={`px-1.5 py-0.5 rounded-full text-[9px] font-bold uppercase border ${
                                        btDev.isConnected
                                          ? STATUS_BADGE.connected
                                          : btDev.isPaired
                                          ? STATUS_BADGE.planned
                                          : STATUS_BADGE.not_configured
                                      }`}
                                    >
                                      {btDev.isConnected ? 'Connected' : btDev.isPaired ? 'Paired' : 'Nearby'}
                                    </span>
                                  </div>
                                </div>

                                <div className="flex flex-col gap-1 shrink-0">
                                  {btDev.isConnected ? (
                                    <button
                                      type="button"
                                      disabled={deviceBridge.bluetoothBusy}
                                      onClick={async () => {
                                        try {
                                          await deviceBridge.disconnectBluetooth(btDev.id);
                                          setNotice(`Disconnected ${btDev.name}.`);
                                        } catch {
                                          // Error shown in bluetoothError
                                        }
                                      }}
                                      className="px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-[10px] font-bold disabled:opacity-50"
                                    >
                                      {busyThis ? 'Working...' : 'Disconnect'}
                                    </button>
                                  ) : btDev.isPaired ? (
                                    <>
                                      <button
                                        type="button"
                                        disabled={deviceBridge.bluetoothBusy}
                                        onClick={async () => {
                                          try {
                                            await deviceBridge.connectBluetooth(btDev.id);
                                            setNotice(`Connected to ${btDev.name}.`);
                                          } catch {
                                            // Error shown in bluetoothError
                                          }
                                        }}
                                        className="px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-[#0066FF] border border-blue-200 text-[10px] font-bold disabled:opacity-50"
                                      >
                                        {busyThis ? 'Connecting...' : 'Connect'}
                                      </button>
                                      <button
                                        type="button"
                                        disabled={deviceBridge.bluetoothBusy}
                                        onClick={async () => {
                                          try {
                                            await deviceBridge.unpairBluetooth(btDev.id);
                                            setNotice(`Unpaired ${btDev.name}.`);
                                          } catch {
                                            // Error shown in bluetoothError
                                          }
                                        }}
                                        className="px-2.5 py-0.5 rounded-lg text-slate-500 hover:bg-rose-50 hover:text-rose-700 text-[10px] font-semibold disabled:opacity-50"
                                      >
                                        Unpair
                                      </button>
                                    </>
                                  ) : (
                                    <button
                                      type="button"
                                      disabled={deviceBridge.bluetoothBusy}
                                      onClick={async () => {
                                        try {
                                          await deviceBridge.pairBluetooth(btDev.id);
                                          setNotice(`Paired ${btDev.name}.`);
                                        } catch {
                                          // Error shown in bluetoothError
                                        }
                                      }}
                                      className="px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-[10px] font-bold disabled:opacity-50"
                                    >
                                      {busyThis ? 'Pairing...' : 'Pair'}
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <p className="text-[11px] text-slate-500">
                          No paired Bluetooth devices detected yet. Click Scan Nearby to search for Bluetooth devices.
                        </p>
                      )}
                    </div>
                  )}

                  {deviceBridge?.webBluetoothSupported && (
                    <div className="rounded-2xl bg-white/85 border border-blue-100/90 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <Bluetooth className="w-4 h-4 text-[#0066FF] shrink-0" />
                          <p className="text-xs font-bold text-slate-900">
                            Browser Direct BLE (Web Bluetooth)
                          </p>
                          {deviceBridge.browserBleDevice && (
                            <span className={`px-2 py-0.5 rounded-full text-[9px] font-bold uppercase border ${STATUS_BADGE.connected}`}>
                              Connected
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-500 mt-0.5 truncate">
                          {deviceBridge.browserBleDevice
                            ? `Connected to ${deviceBridge.browserBleDevice.name}${
                                deviceBridge.browserBleDevice.batteryPercent !== null
                                  ? ` (Battery: ${deviceBridge.browserBleDevice.batteryPercent}%)`
                                  : ''
                              }`
                            : 'Connect directly to a nearby Bluetooth Low Energy (GATT) peripheral from Chrome/Edge.'}
                        </p>
                      </div>
                      {deviceBridge.browserBleDevice ? (
                        <button
                          type="button"
                          onClick={() => deviceBridge.disconnectBrowserBle()}
                          className="px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-[11px] font-bold shrink-0"
                        >
                          Disconnect BLE
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={deviceBridge.bluetoothBusy}
                          onClick={async () => {
                            try {
                              const dev = await deviceBridge.connectBrowserBle();
                              if (dev) setNotice(`Connected via Web Bluetooth to ${dev.name}.`);
                            } catch {
                              // User cancelled or error shown
                            }
                          }}
                          className="px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-[#0066FF] border border-blue-200 text-[11px] font-bold shrink-0 disabled:opacity-50"
                        >
                          Connect BLE Device
                        </button>
                      )}
                    </div>
                  )}

                  {deviceBridge?.deviceStatus?.connected && deviceBridge?.deviceApps?.length > 0 && (
                    <div>
                      <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-500 mb-2">
                        Detected Windows Applications ({deviceBridge.deviceApps.length})
                      </h3>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-60 overflow-y-auto pr-1">
                        {deviceBridge.deviceApps.slice(0, 24).map((app) => {
                          const existingGrant = permissionsData.approvedApps.find(
                            (a) => a.appId === app.appId || a.name.toLowerCase() === app.name.toLowerCase()
                          );
                          const isGranted = Boolean(existingGrant?.granted);
                          const permKey = `app.${app.appId}`;
                          const busy = updatingKey === permKey;
                          return (
                            <div
                              key={app.appId}
                              className="rounded-xl bg-white/85 border border-blue-100/90 px-3 py-2 flex items-center justify-between gap-2"
                            >
                              <div className="min-w-0">
                                <p className="text-xs font-bold text-slate-900 truncate">{app.name}</p>
                                <p className="text-[10px] text-slate-500">
                                  {isGranted ? 'Approved to open' : 'Asks permission'}
                                </p>
                              </div>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handlePermissionChange(permKey, isGranted ? 'ask' : 'granted')}
                                className={`px-2.5 py-1 rounded-lg text-[10px] font-bold border shrink-0 ${
                                  isGranted
                                    ? 'bg-amber-50 text-amber-800 border-amber-200'
                                    : 'bg-blue-50 text-[#0066FF] border-blue-200'
                                }`}
                              >
                                {isGranted ? 'Revoke' : 'Approve'}
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {activeTab === 'permissions' && (
                <>
                  <div>
                    <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-500 mb-2.5">
                      Tool Capabilities & Policies
                    </h3>
                    <div className="space-y-2.5">
                      {permissionsData.tools.map((tool) => {
                        const busy = updatingKey === tool.permissionKey;
                        const badgeClass = STATUS_BADGE[tool.policy] || STATUS_BADGE.ask;
                        return (
                          <div
                            key={tool.permissionKey}
                            className="rounded-2xl bg-white/85 border border-blue-100/90 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="text-xs font-bold text-slate-900">
                                  {tool.displayName}
                                </span>
                                <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase border ${badgeClass}`}>
                                  {tool.policy === 'granted'
                                    ? 'Autonomous'
                                    : tool.policy === 'denied'
                                    ? 'Blocked'
                                    : 'Ask Every Time'}
                                </span>
                                {tool.isSensitive && (
                                  <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 text-amber-700 border border-amber-200">
                                    Sensitive
                                  </span>
                                )}
                              </div>
                              <p className="text-[11px] text-slate-500 mt-1">{tool.description}</p>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              {tool.allowStandingGrant ? (
                                <>
                                  {tool.policy === 'granted' ? (
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => handlePermissionChange(tool.permissionKey, 'ask')}
                                      className="px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-[11px] font-bold transition-colors disabled:opacity-50"
                                    >
                                      Revoke
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => handlePermissionChange(tool.permissionKey, 'granted')}
                                      className="px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-[#0066FF] border border-blue-200 text-[11px] font-bold transition-colors disabled:opacity-50"
                                    >
                                      Allow Auto
                                    </button>
                                  )}
                                  {tool.policy !== 'denied' && (
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => handlePermissionChange(tool.permissionKey, 'denied')}
                                      className="px-2.5 py-1.5 rounded-xl text-slate-500 hover:bg-rose-50 hover:text-rose-700 text-[11px] font-semibold transition-colors disabled:opacity-50"
                                    >
                                      Block
                                    </button>
                                  )}
                                </>
                              ) : (
                                <div className="flex items-center gap-1.5">
                                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-slate-100 text-slate-600 text-[10px] font-bold">
                                    <Lock className="w-3 h-3" />
                                    Always Protected
                                  </span>
                                  {tool.policy !== 'denied' ? (
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => handlePermissionChange(tool.permissionKey, 'denied')}
                                      className="px-2.5 py-1.5 rounded-xl text-slate-500 hover:bg-rose-50 hover:text-rose-700 text-[11px] font-semibold transition-colors"
                                    >
                                      Block
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => handlePermissionChange(tool.permissionKey, 'ask')}
                                      className="px-2.5 py-1.5 rounded-xl bg-blue-50 text-[#0066FF] text-[11px] font-bold transition-colors"
                                    >
                                      Unblock
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-500 mb-2.5">
                      Approved Applications
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {permissionsData.approvedApps.map((app) => {
                        const permKey = `app.${app.appId}`;
                        const busy = updatingKey === permKey;
                        return (
                          <div
                            key={app.appId}
                            className="rounded-2xl bg-white/85 border border-blue-100/90 p-3 flex items-center justify-between gap-2"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <AppWindow className="w-4 h-4 text-[#0066FF] shrink-0" />
                              <div className="min-w-0">
                                <p className="text-xs font-bold text-slate-900 truncate">{app.name}</p>
                                <p className="text-[10px] text-slate-500 truncate">
                                  {app.granted ? 'Approved to open' : 'Revoked — asks permission'}
                                </p>
                              </div>
                            </div>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                handlePermissionChange(permKey, app.granted ? 'ask' : 'granted')
                              }
                              className={`px-2.5 py-1 rounded-xl text-[11px] font-bold border transition-colors shrink-0 ${
                                app.granted
                                  ? 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
                                  : 'bg-blue-50 text-[#0066FF] border-blue-200 hover:bg-blue-100'
                              }`}
                            >
                              {app.granted ? 'Revoke' : 'Approve'}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </>
              )}

              {activeTab === 'memories' && (
                <div className="space-y-4">
                  <div className="rounded-2xl bg-white/85 border border-blue-100/90 p-3.5 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="text-xs font-bold text-slate-900">Persistent Assistant Memory</p>
                      <p className="text-[11px] text-slate-500">
                        Remember approved preferences, ongoing projects, and relevant context across chats. Sensitive credentials are automatically blocked.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleToggleMemoryEnabled}
                        className={`px-3 py-1.5 rounded-xl text-[11px] font-bold border transition-colors ${
                          preferences?.memoryEnabled !== false
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-slate-100 text-slate-600 border-slate-200'
                        }`}
                      >
                        {preferences?.memoryEnabled !== false ? 'Memory Active' : 'Memory Paused'}
                      </button>
                      <button
                        type="button"
                        onClick={handleClearAllMemories}
                        className="px-3 py-1.5 rounded-xl bg-rose-50 text-rose-700 border border-rose-200 text-[11px] font-bold hover:bg-rose-100"
                      >
                        Clear Memories
                      </button>
                      <button
                        type="button"
                        onClick={handleClearAllHistory}
                        className="px-3 py-1.5 rounded-xl bg-slate-100 text-slate-700 border border-slate-200 text-[11px] font-bold hover:bg-rose-50 hover:text-rose-700"
                      >
                        Clear Chats
                      </button>
                    </div>
                  </div>

                  <form
                    onSubmit={handleAddMemory}
                    className="rounded-2xl bg-white/85 border border-blue-100/90 p-3.5 space-y-2.5"
                  >
                    <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      Add Approved Memory or Ongoing Project
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <select
                        value={newMemoryCategory}
                        onChange={(e) => setNewMemoryCategory(e.target.value)}
                        className="px-3 py-2 rounded-xl border border-blue-100 bg-white text-xs font-semibold text-slate-700"
                      >
                        <option value="project">Project</option>
                        <option value="preference">Preference</option>
                        <option value="fact">Fact</option>
                        <option value="workflow">Workflow</option>
                      </select>
                      <input
                        type="text"
                        value={newMemoryTitle}
                        onChange={(e) => setNewMemoryTitle(e.target.value)}
                        placeholder="Title (e.g. Rulax Q4 Web App)"
                        className="sm:col-span-2 px-3 py-2 rounded-xl border border-blue-100 bg-white text-xs text-slate-800"
                      />
                    </div>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={newMemoryContent}
                        onChange={(e) => setNewMemoryContent(e.target.value)}
                        placeholder="Non-sensitive details to remember..."
                        className="flex-1 px-3 py-2 rounded-xl border border-blue-100 bg-white text-xs text-slate-800"
                      />
                      <button
                        type="submit"
                        disabled={savingMemory || !newMemoryTitle.trim() || !newMemoryContent.trim()}
                        className="inline-flex items-center gap-1 px-4 py-2 rounded-xl bg-[#0066FF] text-white text-xs font-bold disabled:opacity-50"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Save</span>
                      </button>
                    </div>
                  </form>

                  <div className="space-y-2">
                    {memories.length === 0 ? (
                      <p className="text-xs text-slate-500 text-center py-6">
                        No stored memories yet. Rulax AI can remember approved projects and preferences here.
                      </p>
                    ) : (
                      memories.map((mem) => (
                        <div
                          key={mem.id}
                          className="rounded-2xl bg-white/85 border border-blue-100/90 p-3 flex items-start justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-blue-50 text-[#0066FF] border border-blue-200">
                                {mem.category}
                              </span>
                              <span className="text-xs font-bold text-slate-900 truncate">{mem.title}</span>
                            </div>
                            <p className="text-[11px] text-slate-600 mt-1">{mem.content}</p>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleDeleteMemory(mem.id)}
                            aria-label="Delete memory"
                            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}

              {activeTab === 'integrations' && (
                <div className="space-y-5">
                  <div>
                    <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-500 mb-2">
                      Authorized Project Folders (Development & Computer Assistance)
                    </h3>
                    <form onSubmit={handleAuthorizeFolder} className="flex gap-2 mb-2.5">
                      <input
                        type="text"
                        value={newFolderPath}
                        onChange={(e) => setNewFolderPath(e.target.value)}
                        placeholder="Absolute folder path (e.g. C:\Users\...\project)"
                        className="flex-1 px-3 py-2 rounded-xl border border-blue-100 bg-white text-xs text-slate-800"
                      />
                      <button
                        type="submit"
                        disabled={savingFolder || !newFolderPath.trim()}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0066FF] text-white text-xs font-bold disabled:opacity-50"
                      >
                        <FolderPlus className="w-3.5 h-3.5" />
                        <span>Authorize</span>
                      </button>
                    </form>
                    {folders.length === 0 ? (
                      <p className="text-[11px] text-slate-500">
                        No local project folders authorized yet. Rulax AI will only inspect files inside folders you explicitly authorize here.
                      </p>
                    ) : (
                      <div className="space-y-1.5">
                        {folders.map((folder) => (
                          <div
                            key={folder}
                            className="rounded-xl bg-white/85 border border-blue-100 px-3 py-2 flex items-center justify-between gap-2 text-xs"
                          >
                            <span className="font-mono text-[11px] text-slate-700 truncate">{folder}</span>
                            <button
                              type="button"
                              onClick={() => handleRevokeFolder(folder)}
                              className="text-[11px] font-bold text-rose-600 hover:underline shrink-0"
                            >
                              Remove
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div>
                    <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-500 mb-2.5">
                      Connected & Planned Integrations
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {integrations.map((item) => {
                        const badge = STATUS_BADGE[item.status] || STATUS_BADGE.not_configured;
                        return (
                          <div
                            key={item.key}
                            className="rounded-2xl bg-white/85 border border-blue-100/90 p-3 flex flex-col justify-between gap-2"
                          >
                            <div>
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-xs font-bold text-slate-900">{item.displayName}</span>
                                <span className={`px-2 py-0.5 rounded-full text-[9px] font-bold uppercase border shrink-0 ${badge}`}>
                                  {item.configured ? 'Connected' : 'Not Configured'}
                                </span>
                              </div>
                              <p className="text-[11px] text-slate-500 mt-1">{item.reason || item.description}</p>
                            </div>
                          </div>
                        );
                      })}
                      {plannedCapabilities.map((cap) => (
                        <div
                          key={cap.key}
                          className="rounded-2xl bg-white/85 border border-sky-200/80 p-3 flex flex-col justify-between gap-2"
                        >
                          <div>
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-bold text-slate-900 inline-flex items-center gap-1">
                                <Sparkles className="w-3.5 h-3.5 text-sky-500" />
                                {cap.displayName}
                              </span>
                              <span className={`px-2 py-0.5 rounded-full text-[9px] font-bold uppercase border shrink-0 ${STATUS_BADGE.planned}`}>
                                Planned
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-500 mt-1">{cap.reason}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {activeTab === 'history' && (
                <div className="space-y-2.5">
                  {history.length === 0 ? (
                    <p className="text-xs text-slate-500 text-center py-8">
                      No assistant activity recorded yet.
                    </p>
                  ) : (
                    history.map((entry) => {
                      const badge = STATUS_BADGE[entry.status] || STATUS_BADGE.expired;
                      return (
                        <div
                          key={entry.id}
                          className="rounded-2xl bg-white/85 border border-blue-100/90 p-3.5 flex items-start justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              {entry.status === 'executed' || entry.status === 'granted' ? (
                                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                              ) : entry.status === 'pending_approval' ? (
                                <Clock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                              ) : entry.status === 'denied' || entry.status === 'denied_by_policy' ? (
                                <Ban className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                              ) : (
                                <XCircle className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                              )}
                              <span className="text-xs font-bold text-slate-900">
                                {entry.summary}
                              </span>
                            </div>
                            <div className="mt-1 flex items-center gap-2 flex-wrap text-[10px] text-slate-500">
                              <span>Tool: {entry.toolName}</span>
                              <span>•</span>
                              <span>{entry.autonomous ? 'Autonomous' : 'User-controlled'}</span>
                              <span>•</span>
                              <span>{new Date(entry.timestamp).toLocaleString()}</span>
                            </div>
                          </div>
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase border shrink-0 ${badge}`}>
                            {entry.status.replace(/_/g, ' ')}
                          </span>
                        </div>
                      );
                    })
                  )}
                </div>
              )}

              {activeTab === 'workspace' && (
                <div className="space-y-2.5">
                  {workspaceItems.length === 0 ? (
                    <p className="text-xs text-slate-500 text-center py-8">
                      No documents, notes, drafts, or receipts created yet.
                    </p>
                  ) : (
                    workspaceItems.map((item) => (
                      <div
                        key={item.id}
                        className="rounded-2xl bg-white/85 border border-blue-100/90 p-3.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-blue-50 text-[#0066FF] border border-blue-200">
                              {item.kind.replace('_', ' ')}
                            </span>
                            <span className="text-xs font-bold text-slate-900 truncate">
                              {item.title}
                            </span>
                          </div>
                          <span className="text-[10px] font-semibold text-slate-400 shrink-0">
                            {item.folder}
                          </span>
                        </div>
                        {item.content && (
                          <p className="text-[11px] text-slate-600 mt-1.5 whitespace-pre-wrap break-words">
                            {item.content}
                          </p>
                        )}
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          </>
        }
      </div>
    </div>
  );
}
