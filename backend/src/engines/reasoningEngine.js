const { SYSTEM_INSTRUCTION } = require('../services/geminiService');
const MemoryEngine = require('./memoryEngine');
const IntegrationEngine = require('./integrationEngine');
const ComputerEngine = require('./computerEngine');
const DeviceBridgeClient = require('../services/deviceBridgeClient');
const { getCurrentTemporalContext, isTimeSensitiveQuery } = require('../utils/temporalContext');

const DOMAIN_PATTERNS = [
  {
    domain: 'coding',
    regex:
      /\b(code|bug|debug|error|stack\s*trace|function|class|api|endpoint|react|node|express|python|typescript|javascript|sql|postgres|supabase|database|git|github|commit|branch|repo|refactor|website|html|css|script|algorithm)\b/i
  },
  {
    domain: 'education',
    regex:
      /\b(homework|study|learn|explain|teach|step[- ]by[- ]step|solve|equation|calculus|algebra|geometry|physics|chemistry|biology|history|grammar|translate|vocabulary|quiz|practice|concept)\b/i
  },
  {
    domain: 'business',
    regex:
      /\b(business\s*plan|market\s*research|competitor|go[- ]to[- ]market|pricing|revenue|startup|strategy|proposal|pitch|roadmap|project\s*plan|website\s*plan|swot|okr|kpi|memo|executive\s*summary|productivity)\b/i
  },
  {
    domain: 'research',
    regex:
      /\b(search\s*(?:the\s*)?(?:web|internet|online)|look\s*up|latest|newest|current|currently|today|news|recent|recently|real[- ]?time|live|weather|forecast|stocks?|crypto|bitcoin|prices?|2025|202[6-9]|sources?|citations?|compare\s+sources|website|url|verify|fact[- ]check)\b/i
  },
  {
    domain: 'computer',
    regex:
      /\b(open\s+app|open\s+website|open\s+file|find\s+file|battery|volume|mute|unmute|louder|quieter|system\s+info|cpu|ram|disk|storage|minimize|maximize|desktop|window|scroll|media|pause|next\s+track|lock\s+screen|dark\s+mode|light\s+mode|settings|install|delete\s+file|modify\s+file|notepad|calculator|chrome|edge|explorer|vs\s*code|launch|folder|directory|project\s*structure|read\s+file|workspace|reminder|organize|draft|document|bluetooth|ble|pair|unpair|headphone|headset|earbuds|speaker|wireless\s*device|connect\s+(?:to\s+)?(?:my\s+)?device)\b/i
  }
];

function classifyDomain(prompt, hasAttachments = false) {
  if (hasAttachments) {
    // Check if the prompt with attachment is specifically coding/error debugging
    if (/\b(error|bug|stack\s*trace|code|script|debug)\b/i.test(String(prompt || ''))) {
      return 'coding';
    }
    return 'visual';
  }
  const text = String(prompt || '');
  for (const item of DOMAIN_PATTERNS) {
    if (item.regex.test(text)) {
      return item.domain;
    }
  }
  return 'conversation';
}

function getMaxOutputTokens(domain, responseStyle, hasAttachments) {
  if (hasAttachments || responseStyle === 'detailed' || domain === 'coding' || domain === 'business' || domain === 'education') {
    return 1024;
  }
  if (responseStyle === 'concise') {
    return 384;
  }
  return 512;
}

function buildDomainGuidance(domain, responseStyle, preferredLanguage) {
  const lines = [];

  if (preferredLanguage && preferredLanguage !== 'en-US') {
    lines.push(`- Respond in the user's preferred language (${preferredLanguage}) unless they explicitly write in another language.`);
  }

  if (responseStyle === 'concise') {
    lines.push('- Response Style: CONCISE — keep replies crisp in 1 to 2 clear spoken sentences.');
  } else if (responseStyle === 'detailed') {
    lines.push('- Response Style: DETAILED — provide thorough, well-structured answers with clear explanations.');
  } else {
    lines.push('- Response Style: BALANCED — reply clearly in 1 to 3 natural sentences for simple queries, and structured explanations for complex technical, educational, or business requests.');
  }

  if (domain === 'education') {
    lines.push(
      '- Education Intelligence: Teach step by step, encourage understanding with clear reasoning and examples, and ask a brief check-in question rather than only giving a bare final answer.'
    );
  } else if (domain === 'business') {
    lines.push(
      '- Business Intelligence: Provide structured, actionable business planning, market analysis, project planning, or professional drafting tailored to the user goal.'
    );
  } else if (domain === 'coding') {
    lines.push(
      '- Development Intelligence: Provide accurate code, debugging steps, database guidance, or Git help. If inspecting local project files, use inspect_project_structure, read_authorized_file, or git_inspect on explicitly authorized folders only.'
    );
  } else if (domain === 'visual') {
    lines.push(
      '- Visual Intelligence: Analyze the attached image, screenshot, diagram, or document directly based on what is actually visible. Diagnose errors or explain diagrams clearly without guessing unreadable parts.'
    );
  } else if (domain === 'research') {
    lines.push(
      '- Internet Intelligence: Use the web_research tool for current information, multi-source comparisons, or URLs. Provide verified source links and clearly distinguish verified facts from uncertain claims.'
    );
  }

  lines.push(
    '- Conversation Intelligence: Speak naturally like a capable personal assistant (inspired by JARVIS), avoid repeating "I am Rulax AI" introductions when conversation is already underway, and ask a concise clarifying question if a request is ambiguous.'
  );

  return lines.join('\n');
}

function formatMemoryBlock(memoryContext) {
  if (!memoryContext) return '';
  const sections = [];

  if (Array.isArray(memoryContext.memories) && memoryContext.memories.length > 0) {
    const items = memoryContext.memories
      .map((m) => `- [${m.category}] ${m.title}: ${m.content}`)
      .join('\n');
    sections.push(`Approved User Memories & Projects:\n${items}`);
  }

  if (Array.isArray(memoryContext.pastConversations) && memoryContext.pastConversations.length > 0) {
    const snippets = memoryContext.pastConversations
      .map((c) => `- (${c.role}) ${c.snippet}`)
      .join('\n');
    sections.push(`Relevant Snippets from Previous Conversations:\n${snippets}`);
  }

  return sections.join('\n\n');
}

/**
 * AI Reasoning Engine: classifies domain, loads personalization + memories + real integration status,
 * and constructs adaptive system instructions while preserving Rulax AI identity rules.
 */
const ReasoningEngine = {
  classifyDomain,

  async prepareTurnContext({ prompt, user = null, sessionId = null, attachments = [], domainHint = null } = {}) {
    const hasAttachments = Array.isArray(attachments) && attachments.length > 0;
    const domain = domainHint || classifyDomain(prompt, hasAttachments);

    const [preferences, memoryContext, integrations, authorizedFolders, deviceStatus] = await Promise.all([
      user?.id ? MemoryEngine.getPreferences(user.id) : Promise.resolve(MemoryEngine.DEFAULT_PREFERENCES),
      user?.id
        ? MemoryEngine.retrieveRelevantContext(user.id, prompt, { currentSessionId: sessionId, limit: 6 })
        : Promise.resolve({ memories: [], pastConversations: [], ongoingProjects: [] }),
      IntegrationEngine.listIntegrations(user?.id || null),
      user?.id ? ComputerEngine.listAuthorizedFolders(user.id) : Promise.resolve([]),
      user?.id ? DeviceBridgeClient.getPublicStatus(user.id, { probe: false }) : Promise.resolve(null)
    ]);

    const unconfigured = integrations.filter((i) => !i.configured).map((i) => i.displayName);
    const temporal = getCurrentTemporalContext();
    const needsLiveResearch = domain === 'research' || isTimeSensitiveQuery(prompt);

    const dynamicSections = [
      SYSTEM_INSTRUCTION,
      '',
      '## Current Date & Time',
      `- Today's Date: ${temporal.humanDate} (${temporal.dateIso})`,
      `- Current Local Time: ${temporal.humanTime} (${temporal.timeZone}, UTC: ${temporal.isoTimestamp})`,
      `- Temporal Accuracy Rule: Your built-in training knowledge ends around March 2026 and is OUTDATED relative to today (${temporal.humanDate}). NEVER state March 2026 data as current or treat March 2026 as the present. For any current, recent, live, or post-March-2026 information (news, prices, stocks, weather, sports, officeholders, software releases, events, or dates), use Google Search grounding or the web_research tool to get up-to-date facts as of ${temporal.monthYear} (${temporal.dateIso}).`,
      '',
      '## Active Context & Personalization',
      buildDomainGuidance(domain, preferences.responseStyle, preferences.preferredLanguage)
    ];

    if (needsLiveResearch) {
      dynamicSections.push(
        `- Live Current-Data Required: The user is asking for current, recent, or time-sensitive information as of ${temporal.humanDate}. Ground your answer in live web search results (Google Search grounding or web_research) rather than pre-cutoff March 2026 memory, and mention the relevant date when reporting figures or events.`
      );
    }

    if (user?.name) {
      dynamicSections.push(`- Authenticated User: ${user.name} (${user.role || 'Member'}).`);
    }
    if (authorizedFolders.length > 0) {
      dynamicSections.push(`- Authorized Project Folders: ${authorizedFolders.join(', ')}`);
    } else {
      dynamicSections.push('- Authorized Project Folders: None configured yet (ask the user to authorize a folder in Control Center if they want local file/Git inspection).');
    }

    if (deviceStatus?.connected) {
      dynamicSections.push(
        `- Windows Device Bridge: CONNECTED (${deviceStatus.deviceName || 'Windows PC'}). Use device_* tools (device_open_app, device_open_website, device_find_files, device_open_file, device_system_info, device_battery_status, device_volume, device_navigate, device_modify_file, device_delete_file, device_system_setting, device_install_software, device_bluetooth_status, device_bluetooth_scan, device_bluetooth_power, device_bluetooth_connect, device_bluetooth_pair) for real Windows and Bluetooth actions. Never invent shell commands or claim a Bluetooth device connected without tool confirmation.`
      );
    } else if (deviceStatus?.paired) {
      dynamicSections.push(
        `- Windows Device Bridge: DISCONNECTED (paired with ${deviceStatus.deviceName || 'Windows PC'} but currently offline). Tell the user clearly if they request a Windows action and offer to reconnect.`
      );
    } else {
      dynamicSections.push(
        '- Windows Device Bridge: NOT PAIRED. If the user asks to control their Windows computer, explain briefly that they need to start and pair Rulax Device Bridge first.'
      );
    }

    if (unconfigured.length > 0) {
      dynamicSections.push(
        `- Unconfigured External Integrations (never pretend these are live): ${unconfigured.join(', ')}.`
      );
    }

    const memoryBlock = formatMemoryBlock(memoryContext);
    if (memoryBlock) {
      dynamicSections.push('', '## Persistent User Memory', memoryBlock);
    }

    return {
      domain,
      needsLiveResearch,
      temporalContext: temporal,
      preferences,
      memoryContext,
      authorizedFolders,
      systemInstruction: dynamicSections.join('\n'),
      maxOutputTokens: getMaxOutputTokens(domain, preferences.responseStyle, hasAttachments)
    };
  }
};

module.exports = ReasoningEngine;
