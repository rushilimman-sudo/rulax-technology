const fs = require('fs');
const path = require('path');
const env = require('../config/env');
const { getSupabaseAdmin } = require('../services/supabaseClient');
const { redactSensitiveData } = require('../services/actionSystem/securityUtils');
const DeviceBridgeClient = require('../services/deviceBridgeClient');

const DATA_DIR = path.join(__dirname, '../../data');
const DATA_FILE = path.join(DATA_DIR, 'integrations.json');

let writeLock = Promise.resolve();
let memoryOnlyMode = false;
let memoryDb = { integrations: {} };

/**
 * Authoritative integration catalog.
 * Integrations must never be reported as connected unless genuinely configured.
 */
const INTEGRATION_CATALOG = [
  {
    key: 'ai_reasoning',
    displayName: 'Rulax Intelligence Core',
    category: 'ai',
    description: 'Natural language reasoning, vision analysis, education, business, and coding assistance.',
    isConfigured: () => Boolean(env.geminiApiKey),
    unconfiguredReason: 'GEMINI_API_KEY is not configured on the server.',
    capabilities: ['reasoning', 'vision', 'coding', 'education', 'business']
  },
  {
    key: 'web_research',
    displayName: 'Live Internet Search & Grounding',
    category: 'internet',
    description: 'Live web search, source verification, URL context analysis, and multi-source synthesis.',
    isConfigured: () => Boolean(env.geminiApiKey),
    unconfiguredReason: 'Requires GEMINI_API_KEY for live Google Search grounding.',
    capabilities: ['web_search', 'source_citations', 'multi_source_comparison']
  },
  {
    key: 'voice_tts',
    displayName: 'Fish Audio Voice Synthesis',
    category: 'voice',
    description: '4 selectable Rulax assistant voices with adjustable speaking speed.',
    isConfigured: () => Boolean(env.fishAudioApiKey),
    unconfiguredReason: 'FISH_AUDIO_API_KEY is not set; browser SpeechSynthesis fallback is used.',
    capabilities: ['4_selectable_voices', 'speech_speed']
  },
  {
    key: 'database_memory',
    displayName: 'Supabase Persistent Memory',
    category: 'memory',
    description: 'Persistent user accounts, chat sessions, memories, and preferences.',
    isConfigured: () => Boolean(env.supabaseUrl && env.supabaseSecretKey),
    unconfiguredReason: 'SUPABASE_SECRET_KEY is not set in backend/.env; using local store fallback.',
    capabilities: ['persistent_sessions', 'long_term_memory', 'preferences']
  },
  {
    key: 'documents',
    displayName: 'Rulax Workspace Documents',
    category: 'documents',
    description: 'Create, organize, and search workspace documents, notes, drafts, and reminders.',
    isConfigured: () => true,
    unconfiguredReason: '',
    capabilities: ['create_document', 'organize_notes', 'search_workspace']
  },
  {
    key: 'development_git',
    displayName: 'Authorized Project Folders & Local Git',
    category: 'development',
    description: 'Read-only inspection of project structures, authorized files, and local Git repositories.',
    isConfigured: () => true,
    unconfiguredReason: '',
    capabilities: ['inspect_project_structure', 'read_authorized_file', 'git_inspect']
  },
  {
    key: 'github',
    displayName: 'GitHub API',
    category: 'development',
    description: 'Manage GitHub repositories, issues, and pull requests.',
    isConfigured: () => Boolean(process.env.GITHUB_TOKEN),
    unconfiguredReason: 'GITHUB_TOKEN is not configured. Add GITHUB_TOKEN to enable remote GitHub operations.',
    capabilities: ['github_repos', 'github_issues', 'github_prs']
  },
  {
    key: 'email',
    displayName: 'External Email (SMTP / Gmail)',
    category: 'communication',
    description: 'Send and read real external emails through an authenticated mail provider.',
    isConfigured: () => Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS),
    unconfiguredReason: 'No SMTP or Gmail OAuth provider is configured. Approval-gated drafts save as local outbox receipts.',
    capabilities: ['send_email', 'read_inbox']
  },
  {
    key: 'calendar',
    displayName: 'External Calendar (Google Calendar)',
    category: 'calendar',
    description: 'Read and schedule events on an external calendar.',
    isConfigured: () => Boolean(process.env.GOOGLE_CALENDAR_API_KEY || process.env.GOOGLE_OAUTH_REFRESH_TOKEN),
    unconfiguredReason: 'Google Calendar credentials are not configured. Local reminders are available instead.',
    capabilities: ['list_events', 'create_event']
  },
  {
    key: 'cloud_storage',
    displayName: 'Cloud Storage (Google Drive / S3)',
    category: 'cloud_storage',
    description: 'Sync and access files in external cloud storage providers.',
    isConfigured: () => Boolean(process.env.CLOUD_STORAGE_BUCKET || process.env.GOOGLE_DRIVE_TOKEN),
    unconfiguredReason: 'No external cloud storage provider credentials are configured.',
    capabilities: ['list_cloud_files', 'upload_cloud_file']
  },
  {
    key: 'smart_home',
    displayName: 'Smart Home (Home Assistant)',
    category: 'smart_home',
    description: 'Control connected smart home devices and scenes.',
    isConfigured: () => Boolean(process.env.HOME_ASSISTANT_URL && process.env.HOME_ASSISTANT_TOKEN),
    unconfiguredReason: 'HOME_ASSISTANT_URL and HOME_ASSISTANT_TOKEN are not configured.',
    capabilities: ['device_status', 'scene_control']
  },
  {
    key: 'desktop_companion',
    displayName: 'Rulax Device Bridge (Windows Control)',
    category: 'computer',
    description: 'Real Windows device control: launch approved apps, open websites, connect Bluetooth devices, read system/battery info, control volume, and navigate windows.',
    isConfigured: () => Boolean(process.env.RULAX_DESKTOP_BRIDGE_URL),
    unconfiguredReason: 'Rulax Device Bridge is not paired or offline. Start Rulax Device Bridge and pair it with your one-time code.',
    capabilities: ['os_app_launch', 'open_website', 'authorized_files', 'system_info', 'battery_status', 'volume_control', 'navigation', 'bluetooth']
  }
];

function readDb() {
  if (memoryOnlyMode) return memoryDb;
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(DATA_FILE)) {
    const initial = { integrations: {} };
    fs.writeFileSync(DATA_FILE, JSON.stringify(initial, null, 2), 'utf8');
    return initial;
  }
  try {
    const raw = fs.readFileSync(DATA_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && parsed.integrations ? parsed : { integrations: {} };
  } catch {
    return { integrations: {} };
  }
}

function writeDb(db) {
  if (memoryOnlyMode) {
    memoryDb = db;
    return;
  }
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${DATA_FILE}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tmp, DATA_FILE);
}

function withWriteLock(fn) {
  const next = writeLock.then(() => fn());
  writeLock = next.catch(() => {});
  return next;
}

async function getUserIntegrationOverrides(userId) {
  if (!userId) return {};
  const supabase = getSupabaseAdmin();
  if (supabase) {
    const { data, error } = await supabase
      .from('user_integrations')
      .select('*')
      .eq('user_id', userId);
    if (error) {
      const msg = String(error.message || '').toLowerCase();
      if (error.code === 'PGRST205' || error.code === '42P01' || msg.includes('unknown table')) {
        const db = readDb();
        return db.integrations[userId] || {};
      }
      throw new Error(error.message || 'Failed to read user integrations.');
    }
    const map = {};
    for (const row of data || []) {
      map[row.integration_key] = {
        status: row.status,
        config: redactSensitiveData(row.config || {}),
        updatedAt: row.updated_at
      };
    }
    return map;
  }

  const db = readDb();
  return db.integrations[userId] || {};
}

/**
 * Extensible Integration Management Engine.
 */
const IntegrationEngine = {
  INTEGRATION_CATALOG,

  async listIntegrations(userId = null) {
    const [overrides, deviceStatus] = await Promise.all([
      userId ? getUserIntegrationOverrides(userId) : Promise.resolve({}),
      userId ? DeviceBridgeClient.getPublicStatus(userId, { probe: false }) : Promise.resolve(null)
    ]);
    return INTEGRATION_CATALOG.map((item) => {
      const serverConfigured = item.isConfigured();
      const userOverride = overrides[item.key] || null;
      const userConnected = userOverride?.status === 'connected' && Boolean(userOverride?.config?.endpoint || userOverride?.config?.enabled);
      const bridgePaired = item.key === 'desktop_companion' && Boolean(deviceStatus?.paired);
      const bridgeOnline = item.key === 'desktop_companion' && Boolean(deviceStatus?.connected);
      const connected = serverConfigured || userConnected || bridgeOnline;

      let reason = connected ? 'Active and ready.' : item.unconfiguredReason;
      if (item.key === 'desktop_companion' && bridgePaired && !bridgeOnline) {
        reason = `Paired with ${deviceStatus.deviceName || 'Windows PC'} (currently disconnected — start Rulax Device Bridge to reconnect).`;
      } else if (item.key === 'desktop_companion' && bridgeOnline) {
        reason = `Connected to ${deviceStatus.deviceName || 'Windows PC'}.`;
      }

      return {
        key: item.key,
        displayName: item.displayName,
        category: item.category,
        description: item.description,
        status: connected ? 'connected' : 'not_configured',
        configured: connected,
        capabilities: item.capabilities,
        reason,
        config: redactSensitiveData(userOverride?.config || {}),
        updatedAt: userOverride?.updatedAt || null
      };
    });
  },

  async getIntegrationStatus(userId, key) {
    const list = await this.listIntegrations(userId);
    return list.find((i) => i.key === key) || null;
  },

  async configureIntegration(userId, key, { enabled = false, endpoint = '', label = '' } = {}) {
    if (!userId) {
      const err = new Error('Authentication required to configure integrations.');
      err.statusCode = 401;
      throw err;
    }

    const descriptor = INTEGRATION_CATALOG.find((item) => item.key === key);
    if (!descriptor) {
      const err = new Error(`Unknown integration "${key}".`);
      err.statusCode = 404;
      throw err;
    }

    const cleanEndpoint = String(endpoint || '').trim().slice(0, 240);
    const cleanLabel = String(label || '').trim().slice(0, 80);
    const nextStatus = enabled && (descriptor.isConfigured() || cleanEndpoint) ? 'connected' : 'not_configured';
    const config = redactSensitiveData({
      enabled: Boolean(enabled),
      ...(cleanEndpoint ? { endpoint: cleanEndpoint } : {}),
      ...(cleanLabel ? { label: cleanLabel } : {})
    });
    const nowIso = new Date().toISOString();

    const supabase = getSupabaseAdmin();
    if (supabase) {
      const { error } = await supabase
        .from('user_integrations')
        .upsert(
          {
            user_id: userId,
            integration_key: key,
            display_name: descriptor.displayName,
            category: descriptor.category,
            status: nextStatus,
            config,
            updated_at: nowIso
          },
          { onConflict: 'user_id,integration_key' }
        );
      if (error) throw new Error(error.message || 'Failed to save integration configuration.');
    } else {
      await withWriteLock(() => {
        const db = readDb();
        if (!db.integrations[userId]) db.integrations[userId] = {};
        db.integrations[userId][key] = {
          status: nextStatus,
          config,
          updatedAt: nowIso
        };
        writeDb(db);
      });
    }

    return this.getIntegrationStatus(userId, key);
  },

  async getCapabilitySummary(userId = null) {
    const integrations = await this.listIntegrations(userId);
    const connected = integrations.filter((i) => i.configured).map((i) => i.key);
    const unconfigured = integrations.filter((i) => !i.configured).map((i) => ({
      key: i.key,
      displayName: i.displayName,
      reason: i.reason
    }));

    return {
      integrations,
      connectedKeys: connected,
      unconfigured,
      plannedCapabilities: [
        {
          key: 'wake_word_hey_rulax',
          displayName: 'Wake-Word Activation ("Hey Rulax")',
          status: 'planned',
          reason: 'Requires dedicated client/native wake-word audio model when supported by the host platform.'
        }
      ]
    };
  },

  _enableMemoryOnlyForTests(enabled = true) {
    memoryOnlyMode = enabled;
    memoryDb = { integrations: {} };
  },

  _resetForTests() {
    memoryDb = { integrations: {} };
    if (!memoryOnlyMode && fs.existsSync(DATA_FILE)) {
      fs.writeFileSync(DATA_FILE, JSON.stringify({ integrations: {} }, null, 2), 'utf8');
    }
  }
};

module.exports = IntegrationEngine;
