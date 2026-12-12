const API_BASE = '/api';

const TOKEN_STORAGE_KEY = 'rulax_auth_token';

export function getStoredToken() {
  return localStorage.getItem(TOKEN_STORAGE_KEY) || sessionStorage.getItem(TOKEN_STORAGE_KEY) || null;
}

export function setStoredToken(token, rememberMe) {
  localStorage.removeItem(TOKEN_STORAGE_KEY);
  sessionStorage.removeItem(TOKEN_STORAGE_KEY);
  if (!token) return;
  if (rememberMe) {
    localStorage.setItem(TOKEN_STORAGE_KEY, token);
  } else {
    sessionStorage.setItem(TOKEN_STORAGE_KEY, token);
  }
}

export function clearStoredToken() {
  localStorage.removeItem(TOKEN_STORAGE_KEY);
  sessionStorage.removeItem(TOKEN_STORAGE_KEY);
}

async function apiFetch(endpoint, options = {}) {
  const token = getStoredToken();
  const headers = {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(options.headers || {})
  };

  const response = await fetch(`${API_BASE}${endpoint}`, {
    ...options,
    credentials: 'include',
    headers
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(payload.message || `Request failed (${response.status})`);
    error.status = response.status;
    error.payload = payload;
    throw error;
  }

  return payload;
}

export const authApi = {
  login: (data) =>
    apiFetch('/auth/login', {
      method: 'POST',
      body: JSON.stringify(data)
    }),

  register: (data) =>
    apiFetch('/auth/register', {
      method: 'POST',
      body: JSON.stringify(data)
    }),

  googleAuth: (data) =>
    apiFetch('/auth/google', {
      method: 'POST',
      body: JSON.stringify(data)
    }),

  forgotPassword: (email) =>
    apiFetch('/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email })
    }),

  resetPassword: (data) =>
    apiFetch('/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify(data)
    }),

  me: () => apiFetch('/auth/me'),

  updateVoice: (voiceId) =>
    apiFetch('/auth/voice', {
      method: 'PATCH',
      body: JSON.stringify({ voiceId })
    }),

  logout: () =>
    apiFetch('/auth/logout', {
      method: 'POST'
    })
};

export const aiApi = {
  listSessions: () => apiFetch('/ai/sessions'),

  getSessionMessages: (sessionId) =>
    apiFetch(`/ai/sessions/${encodeURIComponent(sessionId)}/messages`),

  deleteSession: (sessionId) =>
    apiFetch(`/ai/sessions/${encodeURIComponent(sessionId)}`, {
      method: 'DELETE'
    }),

  clearAllSessions: () =>
    apiFetch('/ai/sessions', {
      method: 'DELETE'
    }),

  listVoices: () => apiFetch('/ai/voices'),

  synthesizeSpeech: async ({ text, voiceId, speed = 1.0, signal }) => {
    const token = getStoredToken();
    const response = await fetch(`${API_BASE}/ai/tts`, {
      method: 'POST',
      credentials: 'include',
      signal,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {})
      },
      body: JSON.stringify({ text, voiceId, speed })
    });

    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      const error = new Error(payload.message || `TTS request failed (${response.status})`);
      error.status = response.status;
      error.code = payload.code;
      throw error;
    }

    return response.blob();
  }
};

export const actionsApi = {
  listTools: () => apiFetch('/actions/tools'),

  execute: (payload) =>
    apiFetch('/actions/execute', {
      method: 'POST',
      body: JSON.stringify(payload)
    }),

  listPending: () => apiFetch('/actions/pending'),

  approve: (actionId, approveAppForFuture = false) =>
    apiFetch(`/actions/pending/${encodeURIComponent(actionId)}/approve`, {
      method: 'POST',
      body: JSON.stringify({ approveAppForFuture })
    }),

  deny: (actionId) =>
    apiFetch(`/actions/pending/${encodeURIComponent(actionId)}/deny`, {
      method: 'POST'
    }),

  listPermissions: () => apiFetch('/actions/permissions'),

  updatePermission: (permissionKey, policy, reason = '') =>
    apiFetch(`/actions/permissions/${encodeURIComponent(permissionKey)}`, {
      method: 'PATCH',
      body: JSON.stringify({ policy, reason })
    }),

  revokePermission: (permissionKey, options = {}) =>
    apiFetch(`/actions/permissions/${encodeURIComponent(permissionKey)}/revoke`, {
      method: 'POST',
      body: JSON.stringify(options)
    }),

  listHistory: (limit = 50) => apiFetch(`/actions/history?limit=${encodeURIComponent(limit)}`),

  listWorkspace: (kind = '') =>
    apiFetch(`/actions/workspace${kind ? `?kind=${encodeURIComponent(kind)}` : ''}`)
};

export const memoryApi = {
  list: (params = {}) => {
    const qs = new URLSearchParams();
    if (params.category) qs.set('category', params.category);
    if (params.q) qs.set('q', params.q);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiFetch(`/memory${suffix}`);
  },

  create: (payload) =>
    apiFetch('/memory', {
      method: 'POST',
      body: JSON.stringify(payload)
    }),

  remove: (id) =>
    apiFetch(`/memory/${encodeURIComponent(id)}`, {
      method: 'DELETE'
    }),

  clearAll: () =>
    apiFetch('/memory', {
      method: 'DELETE'
    }),

  getPreferences: () => apiFetch('/memory/preferences'),

  updatePreferences: (patch) =>
    apiFetch('/memory/preferences', {
      method: 'PATCH',
      body: JSON.stringify(patch)
    })
};

export const capabilitiesApi = {
  getStatus: () => apiFetch('/capabilities/status'),

  research: (payload) =>
    apiFetch('/capabilities/research', {
      method: 'POST',
      body: JSON.stringify(payload)
    }),

  analyzeVision: (payload) =>
    apiFetch('/capabilities/vision', {
      method: 'POST',
      body: JSON.stringify(payload)
    }),

  listIntegrations: () => apiFetch('/capabilities/integrations'),

  configureIntegration: (key, payload) =>
    apiFetch(`/capabilities/integrations/${encodeURIComponent(key)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload)
    }),

  listFolders: () => apiFetch('/capabilities/folders'),

  authorizeFolder: (folderPath) =>
    apiFetch('/capabilities/folders', {
      method: 'POST',
      body: JSON.stringify({ folderPath })
    }),

  revokeFolder: (folderPath) =>
    apiFetch('/capabilities/folders', {
      method: 'DELETE',
      body: JSON.stringify({ folderPath })
    }),

  inspectProject: (folderPath = '') =>
    apiFetch('/capabilities/project/inspect', {
      method: 'POST',
      body: JSON.stringify({ folderPath })
    })
};

export const deviceApi = {
  getStatus: () => apiFetch('/device/status'),

  pair: (pairingCode, bridgeUrl = '') =>
    apiFetch('/device/pair', {
      method: 'POST',
      body: JSON.stringify({
        pairingCode,
        ...(bridgeUrl ? { bridgeUrl } : {})
      })
    }),

  reconnect: () =>
    apiFetch('/device/reconnect', {
      method: 'POST'
    }),

  unpair: () =>
    apiFetch('/device/unpair', {
      method: 'POST'
    }),

  listApps: () => apiFetch('/device/apps'),

  getBluetoothStatus: () => apiFetch('/device/bluetooth/status'),

  scanBluetooth: (options = {}) =>
    apiFetch('/device/bluetooth/scan', {
      method: 'POST',
      body: JSON.stringify(options)
    }),

  setBluetoothPower: (enabled) =>
    apiFetch('/device/bluetooth/power', {
      method: 'POST',
      body: JSON.stringify({ enabled: Boolean(enabled) })
    }),

  connectBluetooth: (device, autoEnableRadio = true) =>
    apiFetch('/device/bluetooth/connect', {
      method: 'POST',
      body: JSON.stringify({ device, autoEnableRadio })
    }),

  disconnectBluetooth: (device) =>
    apiFetch('/device/bluetooth/disconnect', {
      method: 'POST',
      body: JSON.stringify({ device })
    }),

  pairBluetooth: (device) =>
    apiFetch('/device/bluetooth/pair', {
      method: 'POST',
      body: JSON.stringify({ device })
    }),

  unpairBluetooth: (device) =>
    apiFetch('/device/bluetooth/unpair', {
      method: 'POST',
      body: JSON.stringify({ device })
    })
};
