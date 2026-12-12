const systemActions = require('./windows/systemActions');
const bluetoothActions = require('./windows/bluetooth');
const { resolveApplication, listAvailableApps } = require('./windows/appCatalog');
const { resolveAuthorizedTarget } = require('./windows/pathSecurity');

const NAV_COMMANDS = new Set([
  'show_desktop',
  'switch_window',
  'minimize_window',
  'maximize_window',
  'restore_window',
  'open_authorized_folder',
  'scroll_up',
  'scroll_down',
  'back',
  'forward',
  'next_desktop',
  'prev_desktop',
  'media_play_pause',
  'media_next',
  'media_prev'
]);

const VOLUME_ACTIONS = new Set(['get', 'set', 'up', 'down', 'mute', 'unmute']);

const SYSTEM_SETTINGS = new Set([
  'lock_screen',
  'dark_mode_on',
  'dark_mode_off',
  'open_settings_display',
  'open_settings_sound',
  'open_settings_bluetooth',
  'open_settings_network',
  'open_settings_windowsupdate'
]);

const ACTION_ALLOWLIST = {
  open_app: {
    actionType: 'open_app',
    sensitive: false,
    validate(args) {
      if (!args || typeof args.appName !== 'string' || !args.appName.trim()) {
        return { valid: false, error: 'appName is required.' };
      }
      const check = resolveApplication(args.appName);
      if (!check.ok) return { valid: false, error: check.error, code: check.code };
      return { valid: true, normalizedArgs: { appName: args.appName.trim() }, resolvedTarget: check.app };
    },
    execute: (args) => systemActions.openApp(args)
  },

  open_website: {
    actionType: 'open_website',
    sensitive: false,
    validate(args) {
      if (!args || typeof args.url !== 'string') {
        return { valid: false, error: 'url is required.' };
      }
      const check = systemActions.validateWebsiteUrl(args.url);
      if (!check.ok) return { valid: false, error: check.error };
      return { valid: true, normalizedArgs: { url: check.url } };
    },
    execute: (args) => systemActions.openWebsite(args)
  },

  find_files: {
    actionType: 'find_files',
    sensitive: false,
    validate(args, context) {
      if (!args || typeof args.query !== 'string' || !args.query.trim()) {
        return { valid: false, error: 'query is required.' };
      }
      if (!context.authorizedFolders || context.authorizedFolders.length === 0) {
        return {
          valid: false,
          code: 'NO_AUTHORIZED_FOLDERS',
          error: 'No folders are authorized yet. Add an authorized folder in Control Center -> Integrations & Folders.'
        };
      }
      return {
        valid: true,
        normalizedArgs: {
          query: args.query.trim(),
          folderPath: typeof args.folderPath === 'string' ? args.folderPath.trim() : '',
          maxResults: args.maxResults ? Number(args.maxResults) : 20
        }
      };
    },
    execute: (args, context) => systemActions.findFiles(args, context)
  },

  open_file: {
    actionType: 'open_file',
    sensitive: false,
    validate(args, context) {
      if (!args || typeof args.filePath !== 'string' || !args.filePath.trim()) {
        return { valid: false, error: 'filePath is required.' };
      }
      const check = resolveAuthorizedTarget(args.filePath, context.authorizedFolders || [], {
        mustExist: true,
        allowExecutable: false
      });
      if (!check.ok) return { valid: false, error: check.error, code: check.code };
      return { valid: true, normalizedArgs: { filePath: check.resolved } };
    },
    execute: (args, context) => systemActions.openFile(args, context)
  },

  system_info: {
    actionType: 'system_info',
    sensitive: false,
    validate() {
      return { valid: true, normalizedArgs: {} };
    },
    execute: () => systemActions.getSystemInfo()
  },

  battery_status: {
    actionType: 'battery_status',
    sensitive: false,
    validate() {
      return { valid: true, normalizedArgs: {} };
    },
    execute: () => systemActions.getBatteryStatus()
  },

  volume: {
    actionType: 'volume',
    sensitive: false,
    validate(args) {
      const action = String(args?.action || 'get').trim().toLowerCase();
      if (!VOLUME_ACTIONS.has(action)) {
        return { valid: false, error: `Unsupported volume action "${action}".` };
      }
      if (action === 'set') {
        const level = Number(args.level);
        if (!Number.isFinite(level) || level < 0 || level > 100) {
          return { valid: false, error: 'Volume level must be between 0 and 100.' };
        }
      }
      return {
        valid: true,
        normalizedArgs: {
          action,
          ...(args?.level !== undefined ? { level: Number(args.level) } : {}),
          ...(args?.step !== undefined ? { step: Number(args.step) } : {})
        }
      };
    },
    execute: (args) => systemActions.controlVolume(args)
  },

  navigate: {
    actionType: 'navigate',
    sensitive: false,
    validate(args, context) {
      const command = String(args?.command || '').trim();
      if (!NAV_COMMANDS.has(command)) {
        return { valid: false, error: `Unsupported navigation command "${command}".` };
      }
      if (command === 'open_authorized_folder') {
        const target = args.folderPath || (context.authorizedFolders || [])[0] || '';
        const check = resolveAuthorizedTarget(target, context.authorizedFolders || [], {
          mustExist: true,
          allowExecutable: true
        });
        if (!check.ok) return { valid: false, error: check.error, code: check.code };
      }
      return {
        valid: true,
        normalizedArgs: {
          command,
          ...(args?.folderPath ? { folderPath: String(args.folderPath).trim() } : {})
        }
      };
    },
    execute: (args, context) => systemActions.navigateComputer(args, context)
  },

  modify_file: {
    actionType: 'modify_file',
    sensitive: true,
    validate(args, context) {
      if (!args || typeof args.filePath !== 'string' || !args.filePath.trim()) {
        return { valid: false, error: 'filePath is required.' };
      }
      const mode = args.mode === 'append' ? 'append' : 'write';
      const check = resolveAuthorizedTarget(args.filePath, context.authorizedFolders || [], {
        mustExist: mode === 'append',
        allowExecutable: false
      });
      if (!check.ok) return { valid: false, error: check.error, code: check.code };
      return {
        valid: true,
        normalizedArgs: {
          filePath: check.resolved,
          mode,
          content: String(args.content ?? '')
        }
      };
    },
    execute: (args, context) => systemActions.modifyAuthorizedFile(args, context)
  },

  delete_file: {
    actionType: 'delete_file',
    sensitive: true,
    validate(args, context) {
      if (!args || typeof args.filePath !== 'string' || !args.filePath.trim()) {
        return { valid: false, error: 'filePath is required.' };
      }
      const check = resolveAuthorizedTarget(args.filePath, context.authorizedFolders || [], {
        mustExist: true,
        allowExecutable: true
      });
      if (!check.ok) return { valid: false, error: check.error, code: check.code };
      return {
        valid: true,
        normalizedArgs: {
          filePath: check.resolved,
          permanent: Boolean(args.permanent)
        }
      };
    },
    execute: (args, context) => systemActions.deleteAuthorizedFile(args, context)
  },

  system_setting: {
    actionType: 'system_setting',
    sensitive: true,
    validate(args) {
      const setting = String(args?.setting || '').trim();
      if (!SYSTEM_SETTINGS.has(setting)) {
        return { valid: false, error: `Unsupported system setting "${setting}".` };
      }
      return { valid: true, normalizedArgs: { setting } };
    },
    execute: (args) => systemActions.changeSystemSetting(args)
  },

  install_software: {
    actionType: 'install_software',
    sensitive: true,
    validate(args) {
      const pkgId = String(args?.packageId || '').trim();
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]{1,100}$/.test(pkgId)) {
        return { valid: false, error: 'Invalid Winget package ID format.' };
      }
      return { valid: true, normalizedArgs: { packageId: pkgId } };
    },
    execute: (args) => systemActions.installSoftware(args)
  },

  bluetooth_status: {
    actionType: 'bluetooth_status',
    sensitive: false,
    validate() {
      return { valid: true, normalizedArgs: {} };
    },
    execute: () => bluetoothActions.getBluetoothStatus()
  },

  bluetooth_scan: {
    actionType: 'bluetooth_scan',
    sensitive: false,
    validate(args) {
      const timeoutMs = args?.timeoutMs !== undefined ? Number(args.timeoutMs) : 4500;
      if (!Number.isFinite(timeoutMs) || timeoutMs < 1500 || timeoutMs > 10000) {
        return { valid: false, error: 'timeoutMs must be between 1500 and 10000.' };
      }
      return {
        valid: true,
        normalizedArgs: {
          timeoutMs: Math.round(timeoutMs),
          includeUnnamed: Boolean(args?.includeUnnamed)
        }
      };
    },
    execute: (args) => bluetoothActions.scanBluetoothDevices(args)
  },

  bluetooth_power: {
    actionType: 'bluetooth_power',
    sensitive: false,
    validate(args) {
      if (typeof args?.enabled !== 'boolean') {
        return { valid: false, error: 'enabled (boolean true or false) is required.' };
      }
      return { valid: true, normalizedArgs: { enabled: args.enabled } };
    },
    execute: (args) => bluetoothActions.setBluetoothPower(args)
  },

  bluetooth_connect: {
    actionType: 'bluetooth_connect',
    sensitive: false,
    validate(args) {
      const action = String(args?.action || 'connect').trim().toLowerCase();
      if (action !== 'connect' && action !== 'disconnect') {
        return { valid: false, error: 'action must be "connect" or "disconnect".' };
      }
      const device = String(args?.device || '').trim();
      if (!device || device.length > 220) {
        return { valid: false, error: 'device (name, MAC address, or ID) is required.' };
      }
      return {
        valid: true,
        normalizedArgs: {
          action,
          device,
          autoEnableRadio: args?.autoEnableRadio !== false
        }
      };
    },
    execute: (args) =>
      args.action === 'disconnect'
        ? bluetoothActions.disconnectBluetoothDevice(args)
        : bluetoothActions.connectBluetoothDevice(args)
  },

  bluetooth_pair: {
    actionType: 'bluetooth_pair',
    sensitive: true,
    validate(args) {
      const action = String(args?.action || 'pair').trim().toLowerCase();
      if (action !== 'pair' && action !== 'unpair') {
        return { valid: false, error: 'action must be "pair" or "unpair".' };
      }
      const device = String(args?.device || '').trim();
      if (!device || device.length > 220) {
        return { valid: false, error: 'device (name, MAC address, or ID) is required.' };
      }
      return {
        valid: true,
        normalizedArgs: {
          action,
          device
        }
      };
    },
    execute: (args) =>
      args.action === 'unpair'
        ? bluetoothActions.unpairBluetoothDevice(args)
        : bluetoothActions.pairBluetoothDevice(args)
  }
};

function getActionDefinition(actionType) {
  return ACTION_ALLOWLIST[String(actionType || '').trim()] || null;
}

function listSupportedActions() {
  return Object.values(ACTION_ALLOWLIST).map(({ actionType, sensitive }) => ({
    actionType,
    sensitive
  }));
}

module.exports = {
  getActionDefinition,
  listSupportedActions,
  listAvailableApps
};
