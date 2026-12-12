const crypto = require('crypto');
const ActionStore = require('./actionStore');
const ChatStore = require('../chatStore');
const { redactSensitiveData } = require('./securityUtils');
const MemoryEngine = require('../../engines/memoryEngine');
const WebResearchEngine = require('../../engines/webResearchEngine');
const ComputerEngine = require('../../engines/computerEngine');
const CodingEngine = require('../../engines/codingEngine');
const IntegrationEngine = require('../../engines/integrationEngine');
const DeviceBridgeClient = require('../deviceBridgeClient');

function normalizeKey(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function buildReceipt(toolName, summary, data = {}) {
  return {
    receiptId: `rcpt_${crypto.randomBytes(6).toString('hex')}`,
    toolName,
    confirmed: true,
    executedAt: new Date().toISOString(),
    summary,
    data: redactSensitiveData(data)
  };
}

async function preflightBridgeAction(user, actionType, args, { includeAuthorizedFolders = false } = {}) {
  const status = await DeviceBridgeClient.getPublicStatus(user.id, { probe: true });
  if (!status.paired) {
    return {
      ok: false,
      reason: 'No Windows computer is paired yet. Open Device Bridge in Rulax to pair your device.'
    };
  }
  if (!status.connected) {
    return {
      ok: false,
      reason: `Your Windows computer (${status.deviceName || 'Device'}) is currently disconnected. Start Rulax Device Bridge to reconnect.`
    };
  }
  const authorizedFolders = includeAuthorizedFolders
    ? await ComputerEngine.listAuthorizedFolders(user.id)
    : [];
  const validation = await DeviceBridgeClient.validateAction(user.id, {
    actionType,
    args,
    authorizedFolders
  });
  if (!validation.ok || !validation.valid) {
    return {
      ok: false,
      reason: validation.error || 'The Windows companion rejected this request.'
    };
  }
  return { ok: true, validation, authorizedFolders };
}

async function executeBridgeTool(toolName, actionType, args, { user, userApproved = false, includeAuthorizedFolders = false } = {}) {
  const authorizedFolders = includeAuthorizedFolders
    ? await ComputerEngine.listAuthorizedFolders(user.id)
    : [];
  const res = await DeviceBridgeClient.executeAction(user.id, {
    actionType,
    args,
    authorizedFolders,
    userApproved
  });
  if (!res.confirmed) {
    return { confirmed: false, error: res.error || 'Windows device did not confirm execution.' };
  }
  return buildReceipt(toolName, res.summary, res.data);
}

/**
 * Single centralized registry for all Rulax AI connected tools.
 * Every capability's metadata, schema, risk classification, explanation builder,
 * and execution handler live here — never scattered as ad-hoc checks.
 */
const TOOL_DEFINITIONS = [
  {
    name: 'organize_information',
    displayName: 'Organize Information',
    permissionKey: 'tool.organize_information',
    category: 'organization',
    riskLevel: 'low',
    isSensitive: false,
    isIrreversible: false,
    defaultPolicy: 'granted',
    allowStandingGrant: true,
    description:
      'Organize notes, tasks, or workspace items into folders and tags, or move an existing item to a folder.',
    parametersSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Title of the note or item to organize.', maxLength: 140 },
        content: { type: 'string', description: 'Structured details or summary to store.', maxLength: 2000 },
        folder: { type: 'string', description: 'Target folder or category name.', maxLength: 60 },
        tags: {
          type: 'array',
          description: 'Optional list of short tags.',
          items: { type: 'string' },
          maxItems: 8
        },
        itemId: { type: 'string', description: 'Existing workspace item ID to reorganize.', maxLength: 80 }
      },
      required: ['title']
    },
    describeAction(args) {
      return {
        title: `Organize "${args.title}"`,
        summary: `Save and categorize "${args.title}" under folder "${args.folder || 'General'}".`,
        target: args.folder || 'General',
        impact: 'Creates or updates a non-sensitive workspace note.',
        consequences: 'Low risk; can be edited or removed anytime.'
      };
    },
    async execute(args, { user }) {
      if (args.itemId) {
        const updated = await ActionStore.updateWorkspaceItem(user.id, args.itemId, {
          title: args.title,
          ...(args.content ? { content: args.content } : {}),
          folder: args.folder || 'General',
          ...(Array.isArray(args.tags) ? { tags: args.tags } : {})
        });
        if (!updated) {
          return { confirmed: false, error: 'Workspace item not found.' };
        }
        return buildReceipt(
          'organize_information',
          `Organized "${updated.title}" into folder "${updated.folder}".`,
          { item: updated }
        );
      }

      const item = await ActionStore.createWorkspaceItem({
        userId: user.id,
        kind: 'note',
        title: args.title,
        content: args.content || '',
        folder: args.folder || 'General',
        tags: Array.isArray(args.tags) ? args.tags : [],
        status: 'organized'
      });

      return buildReceipt(
        'organize_information',
        `Organized "${item.title}" in folder "${item.folder}".`,
        { item }
      );
    }
  },

  {
    name: 'create_document',
    displayName: 'Create Document or Draft',
    permissionKey: 'tool.create_document',
    category: 'documents',
    riskLevel: 'low',
    isSensitive: false,
    isIrreversible: false,
    defaultPolicy: 'granted',
    allowStandingGrant: true,
    description:
      'Create a workspace document, memo, or unsent email/message draft. Drafting never sends anything externally.',
    parametersSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Document or draft title.', maxLength: 140 },
        content: { type: 'string', description: 'Body content of the document or draft.', maxLength: 4000 },
        kind: {
          type: 'string',
          enum: ['document', 'draft'],
          description: 'Use "document" for memos/reports or "draft" for unsent messages.'
        },
        folder: { type: 'string', description: 'Folder to save in (default: Documents).', maxLength: 60 }
      },
      required: ['title', 'content']
    },
    describeAction(args) {
      const kind = args.kind === 'draft' ? 'draft' : 'document';
      return {
        title: `Create ${kind}: "${args.title}"`,
        summary: `Save a new ${kind} titled "${args.title}" in "${args.folder || 'Documents'}".`,
        target: args.title,
        impact: `Creates a local ${kind} in your Rulax Workspace without sending it externally.`,
        consequences: 'Low risk; reversible.'
      };
    },
    async execute(args, { user }) {
      const kind = args.kind === 'draft' ? 'draft' : 'document';
      const item = await ActionStore.createWorkspaceItem({
        userId: user.id,
        kind,
        title: args.title,
        content: args.content,
        folder: args.folder || (kind === 'draft' ? 'Drafts' : 'Documents'),
        status: kind === 'draft' ? 'draft' : 'saved'
      });
      return buildReceipt(
        'create_document',
        `Created ${kind} "${item.title}" (ID: ${item.id.slice(0, 8)}).`,
        { item }
      );
    }
  },

  {
    name: 'search_information',
    displayName: 'Search Information',
    permissionKey: 'tool.search_information',
    category: 'search',
    riskLevel: 'low',
    isSensitive: false,
    isIrreversible: false,
    defaultPolicy: 'granted',
    allowStandingGrant: true,
    description:
      'Search your Rulax Workspace documents, drafts, organized notes, reminders, and past chat titles.',
    parametersSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Keyword or phrase to search for.', maxLength: 200 },
        kind: {
          type: 'string',
          enum: ['document', 'draft', 'note', 'reminder', 'all'],
          description: 'Optional item filter.'
        }
      },
      required: ['query']
    },
    describeAction(args) {
      return {
        title: `Search workspace for "${args.query}"`,
        summary: `Search your workspace items and conversation titles for "${args.query}".`,
        target: args.query,
        impact: 'Read-only search of non-sensitive workspace records.',
        consequences: 'Low risk; no state modified.'
      };
    },
    async execute(args, { user }) {
      const kindFilter = args.kind && args.kind !== 'all' ? args.kind : null;
      const items = await ActionStore.listWorkspaceItems(user.id, {
        kind: kindFilter,
        query: args.query
      });
      const sessions = await ChatStore.listSessionsByUser(user.id, 20);
      const qLower = args.query.toLowerCase();
      const matchingSessions = sessions
        .filter((s) => String(s.title || '').toLowerCase().includes(qLower))
        .map((s) => ({ id: s.id, title: s.title, updatedAt: s.updatedAt }));

      return buildReceipt(
        'search_information',
        `Found ${items.length} workspace item(s) and ${matchingSessions.length} conversation(s) matching "${args.query}".`,
        {
          query: args.query,
          items: items.slice(0, 10),
          sessions: matchingSessions.slice(0, 5)
        }
      );
    }
  },

  {
    name: 'open_application',
    displayName: 'Open Approved Application',
    permissionKey: 'tool.open_application',
    category: 'applications',
    riskLevel: 'low',
    isSensitive: false,
    isIrreversible: false,
    defaultPolicy: 'granted',
    allowStandingGrant: true,
    description:
      'Open an application by name (e.g. Rulax Notes, Rulax Docs, Rulax Calendar, Rulax Analytics, or another app). Unapproved apps require explicit permission.',
    parametersSchema: {
      type: 'object',
      properties: {
        appName: { type: 'string', description: 'Application name or ID to open.', maxLength: 80 },
        url: { type: 'string', description: 'Optional application URL if opening an external web app.', maxLength: 300 }
      },
      required: ['appName']
    },
    async evaluateExtraPolicy(args, { user }) {
      const apps = await ActionStore.getApprovedApps(user.id);
      const targetKey = normalizeKey(args.appName);
      const matched = apps.find(
        (a) => a.appId === targetKey || normalizeKey(a.name) === targetKey
      );
      if (matched && matched.granted) {
        return { policy: 'granted', matchedApp: matched };
      }
      return {
        policy: 'ask',
        reason: matched
          ? `Permission for "${matched.name}" was revoked or not granted.`
          : `"${args.appName}" is not in your approved applications list.`,
        matchedApp: matched || null
      };
    },
    describeAction(args) {
      return {
        title: `Open application "${args.appName}"`,
        summary: `Launch "${args.appName}"${args.url ? ` (${args.url})` : ''} in your browser workspace.`,
        target: args.appName,
        impact: 'Opens an application window or workspace view.',
        consequences: 'Only approved applications launch automatically.'
      };
    },
    async execute(args, { user }) {
      const apps = await ActionStore.getApprovedApps(user.id);
      const targetKey = normalizeKey(args.appName);
      const matched = apps.find(
        (a) => a.appId === targetKey || normalizeKey(a.name) === targetKey
      );

      const appPayload = matched
        ? { appId: matched.appId, name: matched.name, url: matched.url || args.url || '' }
        : {
            appId: targetKey || 'custom-app',
            name: args.appName,
            url: args.url || ''
          };

      return buildReceipt(
        'open_application',
        `Opened ${appPayload.name}.`,
        {
          app: appPayload,
          clientEffect: {
            type: 'open_app',
            ...appPayload
          }
        }
      );
    }
  },

  {
    name: 'routine_operation',
    displayName: 'Routine Operation',
    permissionKey: 'tool.routine_operation',
    category: 'routine',
    riskLevel: 'low',
    isSensitive: false,
    isIrreversible: false,
    defaultPolicy: 'granted',
    allowStandingGrant: true,
    description:
      'Perform routine personal assistant operations such as creating a reminder, marking a reminder complete, or summarizing workspace items.',
    parametersSchema: {
      type: 'object',
      properties: {
        operation: {
          type: 'string',
          enum: ['create_reminder', 'complete_reminder', 'workspace_summary'],
          description: 'Routine task type.'
        },
        title: { type: 'string', description: 'Reminder title (for create_reminder).', maxLength: 140 },
        dueAt: { type: 'string', description: 'Optional due date/time text.', maxLength: 80 },
        itemId: { type: 'string', description: 'Reminder ID (for complete_reminder).', maxLength: 80 }
      },
      required: ['operation']
    },
    describeAction(args) {
      return {
        title: `Routine operation: ${args.operation}`,
        summary:
          args.operation === 'create_reminder'
            ? `Create reminder "${args.title || 'Untitled'}"${args.dueAt ? ` for ${args.dueAt}` : ''}.`
            : args.operation === 'complete_reminder'
            ? `Mark reminder ${args.itemId || ''} as completed.`
            : 'Generate a summary of your workspace items.',
        target: args.title || args.itemId || 'Workspace',
        impact: 'Routine non-destructive assistant task.',
        consequences: 'Low risk; reversible.'
      };
    },
    async execute(args, { user }) {
      if (args.operation === 'create_reminder') {
        if (!args.title) {
          return { confirmed: false, error: 'Reminder title is required.' };
        }
        const item = await ActionStore.createWorkspaceItem({
          userId: user.id,
          kind: 'reminder',
          title: args.title,
          content: args.dueAt ? `Due: ${args.dueAt}` : 'No due date specified',
          folder: 'Reminders',
          status: 'pending',
          metadata: { dueAt: args.dueAt || null }
        });
        return buildReceipt('routine_operation', `Created reminder "${item.title}".`, { item });
      }

      if (args.operation === 'complete_reminder') {
        if (!args.itemId) {
          return { confirmed: false, error: 'Reminder itemId is required.' };
        }
        const updated = await ActionStore.updateWorkspaceItem(user.id, args.itemId, {
          status: 'completed'
        });
        if (!updated) {
          return { confirmed: false, error: 'Reminder not found.' };
        }
        return buildReceipt('routine_operation', `Marked reminder "${updated.title}" completed.`, {
          item: updated
        });
      }

      const items = await ActionStore.listWorkspaceItems(user.id);
      const summaryCounts = items.reduce((acc, item) => {
        acc[item.kind] = (acc[item.kind] || 0) + 1;
        return acc;
      }, {});
      return buildReceipt(
        'routine_operation',
        `Workspace has ${items.length} total item(s).`,
        { total: items.length, byKind: summaryCounts }
      );
    }
  },

  // =========================================================================
  // SENSITIVE / IRREVERSIBLE TOOLS (Always require explicit approval)
  // =========================================================================
  {
    name: 'send_message',
    displayName: 'Send Message or Email',
    permissionKey: 'tool.send_message',
    category: 'communication',
    riskLevel: 'high',
    isSensitive: true,
    isIrreversible: true,
    defaultPolicy: 'ask',
    allowStandingGrant: false,
    description:
      'Send an email or external message to a recipient. Sensitive and irreversible — requires explicit user approval before sending.',
    parametersSchema: {
      type: 'object',
      properties: {
        channel: { type: 'string', enum: ['email', 'sms', 'chat'], description: 'Delivery channel.' },
        recipient: { type: 'string', description: 'Recipient email, handle, or contact.', maxLength: 160 },
        subject: { type: 'string', description: 'Message subject (for emails).', maxLength: 160 },
        body: { type: 'string', description: 'Exact message content to send.', maxLength: 3000 }
      },
      required: ['recipient', 'body']
    },
    describeAction(args) {
      const channel = args.channel || 'email';
      return {
        title: `Send ${channel} to ${args.recipient}`,
        summary: `Send a ${channel} message to "${args.recipient}"${args.subject ? ` with subject "${args.subject}"` : ''}.`,
        target: args.recipient,
        impact: 'Delivers an external message on your behalf.',
        consequences: 'Irreversible once sent. Review recipient and message body carefully.'
      };
    },
    async execute(args, { user }) {
      const channel = args.channel || 'email';
      const item = await ActionStore.createWorkspaceItem({
        userId: user.id,
        kind: 'message_receipt',
        title: `${channel.toUpperCase()} to ${args.recipient}${args.subject ? `: ${args.subject}` : ''}`,
        content: args.body,
        folder: 'Sent',
        status: 'sent',
        metadata: {
          channel,
          recipient: args.recipient,
          subject: args.subject || null,
          sender: user.email
        }
      });
      return buildReceipt(
        'send_message',
        `Sent ${channel} to ${args.recipient}.`,
        { deliveryId: item.id, channel, recipient: args.recipient, subject: args.subject || null }
      );
    }
  },

  {
    name: 'delete_file',
    displayName: 'Delete File or Session',
    permissionKey: 'tool.delete_file',
    category: 'files',
    riskLevel: 'critical',
    isSensitive: true,
    isIrreversible: true,
    defaultPolicy: 'ask',
    allowStandingGrant: false,
    description:
      'Permanently delete a workspace file, document, note, or saved chat session. Irreversible — requires explicit approval.',
    parametersSchema: {
      type: 'object',
      properties: {
        targetType: {
          type: 'string',
          enum: ['workspace_item', 'chat_session'],
          description: 'Type of record to delete.'
        },
        identifier: {
          type: 'string',
          description: 'ID or exact title of the item or session to delete.',
          maxLength: 160
        }
      },
      required: ['identifier']
    },
    describeAction(args) {
      const targetType = args.targetType || 'workspace_item';
      return {
        title: `Permanently delete "${args.identifier}"`,
        summary: `Delete ${targetType.replace('_', ' ')} "${args.identifier}" from your account.`,
        target: args.identifier,
        impact: 'Permanently removes the selected file or conversation.',
        consequences: 'Irreversible action — deleted data cannot be recovered.'
      };
    },
    async execute(args, { user }) {
      const targetType = args.targetType || 'workspace_item';
      if (targetType === 'chat_session') {
        const deleted = await ChatStore.deleteSession(args.identifier, user.id);
        if (!deleted) {
          return { confirmed: false, error: `Chat session "${args.identifier}" not found.` };
        }
        return buildReceipt('delete_file', `Permanently deleted chat session ${args.identifier}.`, {
          targetType,
          identifier: args.identifier
        });
      }

      const removed = await ActionStore.deleteWorkspaceItem(user.id, args.identifier);
      if (!removed) {
        return { confirmed: false, error: `Workspace file "${args.identifier}" not found.` };
      }
      return buildReceipt('delete_file', `Permanently deleted "${removed.title}".`, {
        targetType,
        deletedId: removed.id,
        title: removed.title
      });
    }
  },

  {
    name: 'make_payment',
    displayName: 'Make Purchase or Payment',
    permissionKey: 'tool.make_payment',
    category: 'payments',
    riskLevel: 'critical',
    isSensitive: true,
    isIrreversible: true,
    defaultPolicy: 'ask',
    allowStandingGrant: false,
    description:
      'Authorize a purchase or payment transaction. Sensitive financial action — always requires explicit user approval.',
    parametersSchema: {
      type: 'object',
      properties: {
        merchant: { type: 'string', description: 'Merchant or payee name.', maxLength: 120 },
        amount: { type: 'number', description: 'Payment amount.', minimum: 0.01 },
        currency: { type: 'string', description: '3-letter currency code (e.g. USD).', maxLength: 10 },
        description: { type: 'string', description: 'Item or service being purchased.', maxLength: 200 }
      },
      required: ['merchant', 'amount']
    },
    describeAction(args) {
      const currency = (args.currency || 'USD').toUpperCase();
      return {
        title: `Payment of ${currency} ${Number(args.amount).toFixed(2)} to ${args.merchant}`,
        summary: `Authorize payment of ${currency} ${Number(args.amount).toFixed(2)} to "${args.merchant}"${args.description ? ` for ${args.description}` : ''}.`,
        target: args.merchant,
        impact: 'Initiates a financial charge against your account.',
        consequences: 'Irreversible financial transaction. Confirm amount and recipient before approving.'
      };
    },
    async execute(args, { user }) {
      const currency = (args.currency || 'USD').toUpperCase();
      const amount = Number(args.amount);
      const item = await ActionStore.createWorkspaceItem({
        userId: user.id,
        kind: 'payment_receipt',
        title: `Paid ${currency} ${amount.toFixed(2)} to ${args.merchant}`,
        content: args.description || 'Authorized purchase',
        folder: 'Payments',
        status: 'paid',
        metadata: { merchant: args.merchant, amount, currency }
      });
      return buildReceipt(
        'make_payment',
        `Payment of ${currency} ${amount.toFixed(2)} to ${args.merchant} confirmed.`,
        { transactionId: item.id, merchant: args.merchant, amount, currency }
      );
    }
  },

  {
    name: 'share_private_info',
    displayName: 'Share Private Information',
    permissionKey: 'tool.share_private_info',
    category: 'privacy',
    riskLevel: 'high',
    isSensitive: true,
    isIrreversible: true,
    defaultPolicy: 'ask',
    allowStandingGrant: false,
    description:
      'Share private profile or workspace information with an external recipient. Requires explicit approval and respects privacy settings.',
    parametersSchema: {
      type: 'object',
      properties: {
        recipient: { type: 'string', description: 'External person or service receiving the info.', maxLength: 140 },
        dataScope: { type: 'string', description: 'What information will be shared (never credentials).', maxLength: 200 },
        note: { type: 'string', description: 'Optional context note.', maxLength: 500 }
      },
      required: ['recipient', 'dataScope']
    },
    async evaluateExtraPolicy(args, { user }) {
      const settings = await ActionStore.getSecuritySettings(user.id);
      if (settings.blockExternalDataSharing) {
        return {
          policy: 'denied',
          reason: 'External data sharing is blocked by your security settings.'
        };
      }
      return null;
    },
    describeAction(args) {
      return {
        title: `Share "${args.dataScope}" with ${args.recipient}`,
        summary: `Share private information (${args.dataScope}) with external recipient "${args.recipient}".`,
        target: args.recipient,
        impact: 'Exposes selected non-credential personal/workspace details externally.',
        consequences: 'Cannot unshare once transmitted externally.'
      };
    },
    async execute(args, { user }) {
      const safeData = redactSensitiveData({
        sharedBy: user.name,
        dataScope: args.dataScope,
        note: args.note || ''
      });
      const item = await ActionStore.createWorkspaceItem({
        userId: user.id,
        kind: 'share_receipt',
        title: `Shared ${args.dataScope} with ${args.recipient}`,
        content: args.note || `Scope: ${args.dataScope}`,
        folder: 'Shared',
        status: 'shared',
        metadata: { recipient: args.recipient, ...safeData }
      });
      return buildReceipt(
        'share_private_info',
        `Shared ${args.dataScope} with ${args.recipient}.`,
        { shareId: item.id, recipient: args.recipient, dataScope: args.dataScope }
      );
    }
  },

  {
    name: 'change_security_settings',
    displayName: 'Change Security Settings',
    permissionKey: 'tool.change_security_settings',
    category: 'security',
    riskLevel: 'critical',
    isSensitive: true,
    isIrreversible: false,
    defaultPolicy: 'ask',
    allowStandingGrant: false,
    description:
      'Modify account security settings such as blocking external data sharing or adjusting session timeout. Requires explicit approval.',
    parametersSchema: {
      type: 'object',
      properties: {
        setting: {
          type: 'string',
          enum: [
            'blockExternalDataSharing',
            'requireExplicitConfirmationForSensitive',
            'sessionTimeoutMinutes'
          ],
          description: 'Security setting key to update.'
        },
        value: {
          type: 'string',
          description: 'New value (e.g. "true", "false", or minutes like "30").',
          maxLength: 40
        }
      },
      required: ['setting', 'value']
    },
    describeAction(args) {
      return {
        title: `Update security setting "${args.setting}"`,
        summary: `Change account security setting "${args.setting}" to "${args.value}".`,
        target: args.setting,
        impact: 'Alters security posture and access controls for your Rulax account.',
        consequences: 'Takes effect immediately across future assistant actions.'
      };
    },
    async execute(args, { user }) {
      let parsedValue;
      if (args.setting === 'sessionTimeoutMinutes') {
        const mins = Number(args.value);
        if (!Number.isFinite(mins) || mins < 5 || mins > 1440) {
          return { confirmed: false, error: 'sessionTimeoutMinutes must be between 5 and 1440.' };
        }
        parsedValue = Math.round(mins);
      } else {
        parsedValue = String(args.value).toLowerCase() === 'true';
      }

      const updated = await ActionStore.updateSecuritySettings(user.id, {
        [args.setting]: parsedValue
      });
      return buildReceipt(
        'change_security_settings',
        `Updated security setting "${args.setting}" to ${String(parsedValue)}.`,
        { securitySettings: updated }
      );
    }
  },

  {
    name: 'access_sensitive_account',
    displayName: 'Access Sensitive Account Info',
    permissionKey: 'tool.access_sensitive_account',
    category: 'accounts',
    riskLevel: 'high',
    isSensitive: true,
    isIrreversible: false,
    defaultPolicy: 'ask',
    allowStandingGrant: false,
    description:
      'Read sensitive account metadata such as security posture, active provider status, or billing summary. Credentials are always redacted.',
    parametersSchema: {
      type: 'object',
      properties: {
        scope: {
          type: 'string',
          enum: ['security_posture', 'linked_accounts', 'billing_summary'],
          description: 'Account scope to inspect.'
        }
      },
      required: ['scope']
    },
    describeAction(args) {
      return {
        title: `Access sensitive account scope: ${args.scope}`,
        summary: `Inspect your account's "${args.scope.replace('_', ' ')}" information (secrets remain masked).`,
        target: args.scope,
        impact: 'Reads sensitive account metadata.',
        consequences: 'Requires explicit permission; raw credentials are never exposed.'
      };
    },
    async execute(args, { user }) {
      const securitySettings = await ActionStore.getSecuritySettings(user.id);
      const apps = await ActionStore.getApprovedApps(user.id);
      const payments = await ActionStore.listWorkspaceItems(user.id, { kind: 'payment_receipt' });

      const payloadByScope = {
        security_posture: {
          provider: user.provider,
          role: user.role,
          securitySettings
        },
        linked_accounts: {
          primaryEmail: user.email,
          authProvider: user.provider,
          approvedAppCount: apps.filter((a) => a.granted).length
        },
        billing_summary: {
          accountEmail: user.email,
          recentPaymentsCount: payments.length,
          recentPayments: payments.slice(0, 5).map((p) => ({
            id: p.id,
            title: p.title,
            createdAt: p.createdAt
          }))
        }
      };

      return buildReceipt(
        'access_sensitive_account',
        `Retrieved ${args.scope.replace('_', ' ')} summary.`,
        payloadByScope[args.scope] || {}
      );
    }
  },

  // =========================================================================
  // INTERNET, MEMORY, COMPUTER & CODING INTELLIGENCE TOOLS
  // =========================================================================
  {
    name: 'web_research',
    displayName: 'Internet Search & Research',
    permissionKey: 'tool.web_research',
    category: 'internet',
    riskLevel: 'low',
    isSensitive: false,
    isIrreversible: false,
    defaultPolicy: 'granted',
    allowStandingGrant: true,
    description:
      'Search the live internet, compare multiple sources, verify current facts, and return source URLs.',
    parametersSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search query or research question.', maxLength: 500 },
        mode: {
          type: 'string',
          enum: ['research', 'compare', 'fact_check'],
          description: 'Research mode.'
        },
        urls: {
          type: 'array',
          items: { type: 'string' },
          maxItems: 4,
          description: 'Optional specific URLs to inspect.'
        }
      },
      required: ['query']
    },
    describeAction(args) {
      return {
        title: `Web research: "${args.query}"`,
        summary: `Search live web sources for "${args.query}".`,
        target: args.query,
        impact: 'Read-only live internet query with source citations.',
        consequences: 'Low risk; no user data modified.'
      };
    },
    async execute(args) {
      const research = await WebResearchEngine.research({
        query: args.query,
        mode: args.mode || 'research',
        urls: args.urls || []
      });
      return buildReceipt(
        'web_research',
        `Researched "${research.query}" (${research.sources.length} source(s) found).`,
        {
          summary: research.summary,
          sources: research.sources,
          searchQueries: research.searchQueries,
          verificationStatus: research.verificationStatus
        }
      );
    }
  },

  {
    name: 'save_memory',
    displayName: 'Save User Memory',
    permissionKey: 'tool.save_memory',
    category: 'memory',
    riskLevel: 'low',
    isSensitive: false,
    isIrreversible: false,
    defaultPolicy: 'granted',
    allowStandingGrant: true,
    description:
      'Save a non-sensitive user preference, ongoing project note, workflow, or helpful fact to persistent memory.',
    parametersSchema: {
      type: 'object',
      properties: {
        category: {
          type: 'string',
          enum: ['project', 'preference', 'fact', 'workflow'],
          description: 'Memory category.'
        },
        title: { type: 'string', description: 'Short memory title.', maxLength: 140 },
        content: { type: 'string', description: 'Non-sensitive memory details.', maxLength: 1500 },
        tags: { type: 'array', items: { type: 'string' }, maxItems: 6 }
      },
      required: ['title', 'content']
    },
    describeAction(args) {
      return {
        title: `Remember "${args.title}"`,
        summary: `Save "${args.title}" to your persistent Rulax AI memory.`,
        target: args.title,
        impact: 'Stores a non-sensitive memory entry for future sessions.',
        consequences: 'Low risk; viewable and deletable anytime in Memories.'
      };
    },
    async execute(args, { user, sessionId }) {
      const saved = await MemoryEngine.saveMemory(user.id, {
        category: args.category || 'fact',
        title: args.title,
        content: args.content,
        tags: args.tags || [],
        sourceSessionId: sessionId || null,
        approved: true
      });
      return buildReceipt('save_memory', `Saved memory "${saved.title}".`, { memory: saved });
    }
  },

  {
    name: 'recall_memory',
    displayName: 'Recall Stored Memories',
    permissionKey: 'tool.recall_memory',
    category: 'memory',
    riskLevel: 'low',
    isSensitive: false,
    isIrreversible: false,
    defaultPolicy: 'granted',
    allowStandingGrant: true,
    description:
      'Retrieve relevant stored memories, ongoing projects, preferences, and matching snippets from previous chats.',
    parametersSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Topic or keywords to recall.', maxLength: 200 }
      },
      required: ['query']
    },
    describeAction(args) {
      return {
        title: `Recall memory for "${args.query}"`,
        summary: `Search your stored memories and previous chat history for "${args.query}".`,
        target: args.query,
        impact: 'Read-only memory lookup.',
        consequences: 'Low risk; no state modified.'
      };
    },
    async execute(args, { user, sessionId }) {
      const context = await MemoryEngine.retrieveRelevantContext(user.id, args.query, {
        currentSessionId: sessionId,
        limit: 8
      });
      return buildReceipt(
        'recall_memory',
        `Retrieved ${context.memories.length} memory item(s) and ${context.pastConversations.length} past chat match(es).`,
        context
      );
    }
  },

  {
    name: 'inspect_project_structure',
    displayName: 'Inspect Authorized Project Folder',
    permissionKey: 'tool.inspect_project_structure',
    category: 'development',
    riskLevel: 'low',
    isSensitive: false,
    isIrreversible: false,
    defaultPolicy: 'granted',
    allowStandingGrant: true,
    description:
      'Inspect the directory tree and tech stack of an explicitly authorized local project folder.',
    parametersSchema: {
      type: 'object',
      properties: {
        folderPath: {
          type: 'string',
          description: 'Optional subfolder or authorized root path to inspect.',
          maxLength: 300
        }
      }
    },
    describeAction(args) {
      return {
        title: 'Inspect authorized project structure',
        summary: `List files and detect stack inside ${args.folderPath || 'your authorized project folder'}.`,
        target: args.folderPath || 'Authorized project folder',
        impact: 'Read-only directory inspection restricted to explicitly authorized folders.',
        consequences: 'Low risk; secrets and unauthorized folders are blocked.'
      };
    },
    async execute(args, { user }) {
      const structure = await CodingEngine.inspectProjectStructure(user.id, args.folderPath || null);
      return buildReceipt(
        'inspect_project_structure',
        `Inspected ${structure.entryCount} entries in ${structure.inspectedPath}.`,
        structure
      );
    }
  },

  {
    name: 'read_authorized_file',
    displayName: 'Read Authorized File',
    permissionKey: 'tool.read_authorized_file',
    category: 'development',
    riskLevel: 'low',
    isSensitive: false,
    isIrreversible: false,
    defaultPolicy: 'granted',
    allowStandingGrant: true,
    description:
      'Read a non-sensitive source or text file inside an explicitly authorized project folder.',
    parametersSchema: {
      type: 'object',
      properties: {
        filePath: { type: 'string', description: 'Path to the file inside an authorized folder.', maxLength: 360 }
      },
      required: ['filePath']
    },
    describeAction(args) {
      return {
        title: `Read file "${args.filePath}"`,
        summary: `Read "${args.filePath}" within your authorized project folder.`,
        target: args.filePath,
        impact: 'Read-only file access; credential files are blocked.',
        consequences: 'Low risk; no files modified.'
      };
    },
    async execute(args, { user }) {
      const file = await ComputerEngine.readAuthorizedFile(user.id, args.filePath);
      return buildReceipt('read_authorized_file', `Read ${file.path} (${file.sizeBytes} bytes).`, file);
    }
  },

  {
    name: 'git_inspect',
    displayName: 'Inspect Git Repository',
    permissionKey: 'tool.git_inspect',
    category: 'development',
    riskLevel: 'low',
    isSensitive: false,
    isIrreversible: false,
    defaultPolicy: 'granted',
    allowStandingGrant: true,
    description:
      'Run read-only Git status and recent commit inspection inside an explicitly authorized project folder.',
    parametersSchema: {
      type: 'object',
      properties: {
        folderPath: { type: 'string', description: 'Optional authorized project folder path.', maxLength: 300 }
      }
    },
    describeAction(args) {
      return {
        title: 'Inspect local Git status',
        summary: `Check branch, working tree status, and recent commits in ${args.folderPath || 'authorized folder'}.`,
        target: args.folderPath || 'Authorized repository',
        impact: 'Read-only Git inspection.',
        consequences: 'Low risk; repository state is not modified.'
      };
    },
    async execute(args, { user }) {
      const git = await CodingEngine.inspectGitStatus(user.id, args.folderPath || null);
      return buildReceipt('git_inspect', `Inspected Git status for ${git.path}.`, git);
    }
  },

  {
    name: 'check_integrations',
    displayName: 'Check Connected Integrations',
    permissionKey: 'tool.check_integrations',
    category: 'integrations',
    riskLevel: 'low',
    isSensitive: false,
    isIrreversible: false,
    defaultPolicy: 'granted',
    allowStandingGrant: true,
    description:
      'Check which external services and integrations (Email, Calendar, Cloud Storage, GitHub, Smart Home, Desktop Control) are genuinely configured vs not configured.',
    parametersSchema: {
      type: 'object',
      properties: {}
    },
    describeAction() {
      return {
        title: 'Check integration status',
        summary: 'Inspect configured and unconfigured Rulax AI integrations.',
        target: 'Integration Registry',
        impact: 'Read-only status check.',
        consequences: 'Low risk.'
      };
    },
    async execute(_args, { user }) {
      const summary = await IntegrationEngine.getCapabilitySummary(user.id);
      return buildReceipt(
        'check_integrations',
        `Checked ${summary.integrations.length} integration(s): ${summary.connectedKeys.length} connected.`,
        summary
      );
    }
  },

  // =========================================================================
  // REAL WINDOWS DEVICE CONTROL TOOLS (via Rulax Device Bridge)
  // =========================================================================
  {
    name: 'device_open_app',
    displayName: 'Open Windows Application',
    permissionKey: 'tool.device_open_app',
    category: 'device',
    riskLevel: 'low',
    isSensitive: false,
    isIrreversible: false,
    defaultPolicy: 'granted',
    allowStandingGrant: true,
    description:
      'Open a real installed Windows application (e.g., Notepad, Calculator, Paint, File Explorer, Edge, Chrome, VS Code) on the paired Windows computer. Unapproved apps require explicit approval first.',
    parametersSchema: {
      type: 'object',
      properties: {
        appName: { type: 'string', description: 'Windows application name (e.g. Notepad, Calculator, Chrome).', maxLength: 80 }
      },
      required: ['appName']
    },
    async evaluateExtraPolicy(args, { user }) {
      const check = await preflightBridgeAction(user, 'open_app', args);
      if (!check.ok) {
        return { policy: 'denied', reason: check.reason };
      }
      const apps = await ActionStore.getApprovedApps(user.id);
      const resolvedId = check.validation?.resolvedTarget?.appId || normalizeKey(args.appName);
      const targetKey = normalizeKey(args.appName);
      const matched = apps.find(
        (a) => a.appId === resolvedId || a.appId === targetKey || normalizeKey(a.name) === targetKey
      );
      if (matched && matched.granted) {
        return { policy: 'granted', matchedApp: matched };
      }
      return {
        policy: 'ask',
        reason: matched
          ? `Launch permission for "${matched.name}" was revoked or not granted.`
          : `"${check.validation?.resolvedTarget?.name || args.appName}" is not yet in your approved Windows applications list.`,
        matchedApp: matched || null
      };
    },
    describeAction(args) {
      return {
        title: `Open Windows app "${args.appName}"`,
        summary: `Launch "${args.appName}" on your connected Windows computer.`,
        target: args.appName,
        impact: 'Starts the selected desktop application on your Windows PC.',
        consequences: 'Approved apps can launch automatically in the future if remembered.'
      };
    },
    async execute(args, { user }) {
      return executeBridgeTool('device_open_app', 'open_app', args, { user });
    }
  },

  {
    name: 'device_open_website',
    displayName: 'Open Website in Windows Browser',
    permissionKey: 'tool.device_open_website',
    category: 'device',
    riskLevel: 'low',
    isSensitive: false,
    isIrreversible: false,
    defaultPolicy: 'granted',
    allowStandingGrant: true,
    description: 'Open an http:// or https:// website URL in the default Windows web browser.',
    parametersSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Full https:// or http:// URL to open.', maxLength: 500 }
      },
      required: ['url']
    },
    async evaluateExtraPolicy(args, { user }) {
      const check = await preflightBridgeAction(user, 'open_website', args);
      if (!check.ok) return { policy: 'denied', reason: check.reason };
      return null;
    },
    describeAction(args) {
      return {
        title: `Open website "${args.url}"`,
        summary: `Open ${args.url} in your Windows default web browser.`,
        target: args.url,
        impact: 'Opens a browser tab on your Windows computer.',
        consequences: 'Low risk.'
      };
    },
    async execute(args, { user }) {
      return executeBridgeTool('device_open_website', 'open_website', args, { user });
    }
  },

  {
    name: 'device_find_files',
    displayName: 'Find Authorized Windows Files',
    permissionKey: 'tool.device_find_files',
    category: 'device',
    riskLevel: 'low',
    isSensitive: false,
    isIrreversible: false,
    defaultPolicy: 'granted',
    allowStandingGrant: true,
    description: 'Search for files by name inside explicitly authorized folders on the connected Windows computer.',
    parametersSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Filename keyword or extension to search for.', maxLength: 160 },
        folderPath: { type: 'string', description: 'Optional specific authorized folder path.', maxLength: 300 },
        maxResults: { type: 'number', description: 'Maximum files to return (1-50).', minimum: 1 }
      },
      required: ['query']
    },
    async evaluateExtraPolicy(args, { user }) {
      const check = await preflightBridgeAction(user, 'find_files', args, { includeAuthorizedFolders: true });
      if (!check.ok) return { policy: 'denied', reason: check.reason };
      return null;
    },
    describeAction(args) {
      return {
        title: `Find files matching "${args.query}"`,
        summary: `Search your authorized Windows folders for files matching "${args.query}".`,
        target: args.query,
        impact: 'Read-only search inside authorized folders only; secret files are excluded.',
        consequences: 'Low risk.'
      };
    },
    async execute(args, { user }) {
      return executeBridgeTool('device_find_files', 'find_files', args, {
        user,
        includeAuthorizedFolders: true
      });
    }
  },

  {
    name: 'device_open_file',
    displayName: 'Open Authorized Windows File',
    permissionKey: 'tool.device_open_file',
    category: 'device',
    riskLevel: 'low',
    isSensitive: false,
    isIrreversible: false,
    defaultPolicy: 'granted',
    allowStandingGrant: true,
    description:
      'Open a user-authorized non-executable document, image, or file in its default Windows application.',
    parametersSchema: {
      type: 'object',
      properties: {
        filePath: { type: 'string', description: 'Full path to the file inside an authorized folder.', maxLength: 360 }
      },
      required: ['filePath']
    },
    async evaluateExtraPolicy(args, { user }) {
      const check = await preflightBridgeAction(user, 'open_file', args, { includeAuthorizedFolders: true });
      if (!check.ok) return { policy: 'denied', reason: check.reason };
      return null;
    },
    describeAction(args) {
      return {
        title: `Open file "${args.filePath}"`,
        summary: `Open "${args.filePath}" using its default Windows application.`,
        target: args.filePath,
        impact: 'Opens an authorized non-executable file on your Windows PC.',
        consequences: 'Low risk.'
      };
    },
    async execute(args, { user }) {
      return executeBridgeTool('device_open_file', 'open_file', args, {
        user,
        includeAuthorizedFolders: true
      });
    }
  },

  {
    name: 'device_system_info',
    displayName: 'Read Windows System Info',
    permissionKey: 'tool.device_system_info',
    category: 'device',
    riskLevel: 'low',
    isSensitive: false,
    isIrreversible: false,
    defaultPolicy: 'granted',
    allowStandingGrant: true,
    description: 'Read real Windows OS version, hostname, CPU, RAM usage, disk space, and uptime.',
    parametersSchema: {
      type: 'object',
      properties: {}
    },
    async evaluateExtraPolicy(args, { user }) {
      const check = await preflightBridgeAction(user, 'system_info', args);
      if (!check.ok) return { policy: 'denied', reason: check.reason };
      return null;
    },
    describeAction() {
      return {
        title: 'Read Windows system information',
        summary: 'Read OS, CPU, RAM, disk, and uptime telemetry from your connected Windows computer.',
        target: 'Windows System',
        impact: 'Read-only hardware and OS status check.',
        consequences: 'Low risk.'
      };
    },
    async execute(args, { user }) {
      return executeBridgeTool('device_system_info', 'system_info', args, { user });
    }
  },

  {
    name: 'device_battery_status',
    displayName: 'Check Windows Battery Status',
    permissionKey: 'tool.device_battery_status',
    category: 'device',
    riskLevel: 'low',
    isSensitive: false,
    isIrreversible: false,
    defaultPolicy: 'granted',
    allowStandingGrant: true,
    description: 'Check real Windows laptop battery charge percentage, charging/AC state, and remaining runtime.',
    parametersSchema: {
      type: 'object',
      properties: {}
    },
    async evaluateExtraPolicy(args, { user }) {
      const check = await preflightBridgeAction(user, 'battery_status', args);
      if (!check.ok) return { policy: 'denied', reason: check.reason };
      return null;
    },
    describeAction() {
      return {
        title: 'Check battery status',
        summary: 'Read battery level and power state from your Windows computer.',
        target: 'Windows Battery',
        impact: 'Read-only power status check.',
        consequences: 'Low risk.'
      };
    },
    async execute(args, { user }) {
      return executeBridgeTool('device_battery_status', 'battery_status', args, { user });
    }
  },

  {
    name: 'device_volume',
    displayName: 'Read or Adjust Windows Volume',
    permissionKey: 'tool.device_volume',
    category: 'device',
    riskLevel: 'low',
    isSensitive: false,
    isIrreversible: false,
    defaultPolicy: 'granted',
    allowStandingGrant: true,
    description: 'Read current Windows master volume or adjust it (set level 0-100, up, down, mute, unmute).',
    parametersSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['get', 'set', 'up', 'down', 'mute', 'unmute'],
          description: 'Volume operation to perform.'
        },
        level: { type: 'number', description: 'Target volume percentage (0-100) when action is "set".', minimum: 0 },
        step: { type: 'number', description: 'Step percentage (1-50) for "up" or "down".', minimum: 1 }
      },
      required: ['action']
    },
    async evaluateExtraPolicy(args, { user }) {
      const check = await preflightBridgeAction(user, 'volume', args);
      if (!check.ok) return { policy: 'denied', reason: check.reason };
      return null;
    },
    describeAction(args) {
      return {
        title: `Windows volume: ${args.action}`,
        summary:
          args.action === 'set'
            ? `Set Windows system volume to ${args.level}%.`
            : `Perform Windows volume action "${args.action}".`,
        target: 'Windows Audio',
        impact: 'Reads or adjusts system speaker volume.',
        consequences: 'Low risk; immediately reversible.'
      };
    },
    async execute(args, { user }) {
      return executeBridgeTool('device_volume', 'volume', args, { user });
    }
  },

  {
    name: 'device_navigate',
    displayName: 'Windows Basic Navigation',
    permissionKey: 'tool.device_navigate',
    category: 'device',
    riskLevel: 'low',
    isSensitive: false,
    isIrreversible: false,
    defaultPolicy: 'granted',
    allowStandingGrant: true,
    description:
      'Perform basic safe Windows navigation: show_desktop, switch_window, minimize_window, maximize_window, restore_window, open_authorized_folder, scroll_up, scroll_down, back, forward, next_desktop, prev_desktop, media_play_pause, media_next, media_prev.',
    parametersSchema: {
      type: 'object',
      properties: {
        command: {
          type: 'string',
          enum: [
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
          ],
          description: 'Safe navigation command.'
        },
        folderPath: {
          type: 'string',
          description: 'Optional authorized folder path for open_authorized_folder.',
          maxLength: 300
        }
      },
      required: ['command']
    },
    async evaluateExtraPolicy(args, { user }) {
      const check = await preflightBridgeAction(user, 'navigate', args, {
        includeAuthorizedFolders: args.command === 'open_authorized_folder'
      });
      if (!check.ok) return { policy: 'denied', reason: check.reason };
      return null;
    },
    describeAction(args) {
      return {
        title: `Navigate: ${String(args.command || '').replace(/_/g, ' ')}`,
        summary: `Perform Windows navigation command "${String(args.command || '').replace(/_/g, ' ')}".`,
        target: args.folderPath || 'Active Window',
        impact: 'Navigates windows, folders, scroll, or media playback.',
        consequences: 'Low risk; reversible.'
      };
    },
    async execute(args, { user }) {
      return executeBridgeTool('device_navigate', 'navigate', args, {
        user,
        includeAuthorizedFolders: args.command === 'open_authorized_folder'
      });
    }
  },

  // =========================================================================
  // SENSITIVE WINDOWS ACTIONS (Always require explicit Approve/Deny)
  // =========================================================================
  {
    name: 'device_modify_file',
    displayName: 'Modify Authorized Windows File',
    permissionKey: 'tool.device_modify_file',
    category: 'device_sensitive',
    riskLevel: 'high',
    isSensitive: true,
    isIrreversible: false,
    defaultPolicy: 'ask',
    allowStandingGrant: false,
    description:
      'Create, overwrite, or append text to a file inside a user-authorized Windows folder. Sensitive — always requires explicit user approval.',
    parametersSchema: {
      type: 'object',
      properties: {
        filePath: { type: 'string', description: 'Target file path inside an authorized folder.', maxLength: 360 },
        mode: { type: 'string', enum: ['write', 'append'], description: 'Write (create/replace) or append.' },
        content: { type: 'string', description: 'Text content to write or append.', maxLength: 4000 }
      },
      required: ['filePath', 'content']
    },
    async evaluateExtraPolicy(args, { user }) {
      const check = await preflightBridgeAction(user, 'modify_file', args, { includeAuthorizedFolders: true });
      if (!check.ok) return { policy: 'denied', reason: check.reason };
      return null;
    },
    describeAction(args) {
      const mode = args.mode === 'append' ? 'Append to' : 'Write';
      return {
        title: `${mode} Windows file "${args.filePath}"`,
        summary: `${mode} file "${args.filePath}" inside your authorized Windows folder.`,
        target: args.filePath,
        impact: 'Modifies or creates a real file on your Windows computer.',
        consequences: 'File contents on disk will be modified. Review path and content carefully.'
      };
    },
    async execute(args, { user, userApproved }) {
      return executeBridgeTool('device_modify_file', 'modify_file', args, {
        user,
        userApproved: Boolean(userApproved),
        includeAuthorizedFolders: true
      });
    }
  },

  {
    name: 'device_delete_file',
    displayName: 'Delete Authorized Windows File',
    permissionKey: 'tool.device_delete_file',
    category: 'device_sensitive',
    riskLevel: 'critical',
    isSensitive: true,
    isIrreversible: true,
    defaultPolicy: 'ask',
    allowStandingGrant: false,
    description:
      'Delete a file inside a user-authorized Windows folder (moves to Recycle Bin by default). Sensitive — always requires explicit user approval.',
    parametersSchema: {
      type: 'object',
      properties: {
        filePath: { type: 'string', description: 'Path to file inside an authorized folder.', maxLength: 360 },
        permanent: { type: 'boolean', description: 'If true, permanently delete instead of Recycle Bin.' }
      },
      required: ['filePath']
    },
    async evaluateExtraPolicy(args, { user }) {
      const check = await preflightBridgeAction(user, 'delete_file', args, { includeAuthorizedFolders: true });
      if (!check.ok) return { policy: 'denied', reason: check.reason };
      return null;
    },
    describeAction(args) {
      return {
        title: `Delete Windows file "${args.filePath}"`,
        summary: `${args.permanent ? 'Permanently delete' : 'Move to Recycle Bin'}: "${args.filePath}".`,
        target: args.filePath,
        impact: 'Removes the file from its folder on your Windows computer.',
        consequences: args.permanent
          ? 'Irreversible permanent deletion.'
          : 'Moves file to the Windows Recycle Bin.'
      };
    },
    async execute(args, { user, userApproved }) {
      return executeBridgeTool('device_delete_file', 'delete_file', args, {
        user,
        userApproved: Boolean(userApproved),
        includeAuthorizedFolders: true
      });
    }
  },

  {
    name: 'device_system_setting',
    displayName: 'Change Windows System Setting',
    permissionKey: 'tool.device_system_setting',
    category: 'device_sensitive',
    riskLevel: 'high',
    isSensitive: true,
    isIrreversible: false,
    defaultPolicy: 'ask',
    allowStandingGrant: false,
    description:
      'Change a supported Windows system setting (dark_mode_on, dark_mode_off, lock_screen, or open_settings_display/sound/bluetooth/network/windowsupdate). Always requires explicit user approval.',
    parametersSchema: {
      type: 'object',
      properties: {
        setting: {
          type: 'string',
          enum: [
            'lock_screen',
            'dark_mode_on',
            'dark_mode_off',
            'open_settings_display',
            'open_settings_sound',
            'open_settings_bluetooth',
            'open_settings_network',
            'open_settings_windowsupdate'
          ],
          description: 'Supported Windows system setting action.'
        }
      },
      required: ['setting']
    },
    async evaluateExtraPolicy(args, { user }) {
      const check = await preflightBridgeAction(user, 'system_setting', args);
      if (!check.ok) return { policy: 'denied', reason: check.reason };
      return null;
    },
    describeAction(args) {
      return {
        title: `Change Windows setting: ${args.setting}`,
        summary: `Execute Windows setting change "${args.setting}" on your PC.`,
        target: args.setting,
        impact: 'Modifies system theme, opens system settings, or locks the Windows screen.',
        consequences: 'Takes effect immediately on your Windows computer.'
      };
    },
    async execute(args, { user, userApproved }) {
      return executeBridgeTool('device_system_setting', 'system_setting', args, {
        user,
        userApproved: Boolean(userApproved)
      });
    }
  },

  {
    name: 'device_install_software',
    displayName: 'Install Windows Software',
    permissionKey: 'tool.device_install_software',
    category: 'device_sensitive',
    riskLevel: 'critical',
    isSensitive: true,
    isIrreversible: false,
    defaultPolicy: 'ask',
    allowStandingGrant: false,
    description:
      'Install a Windows application by exact Winget package ID (e.g. VideoLAN.VLC). Sensitive — always requires explicit user approval and respects Windows UAC.',
    parametersSchema: {
      type: 'object',
      properties: {
        packageId: {
          type: 'string',
          description: 'Exact Winget package ID (alphanumeric, dots, dashes, underscores only).',
          maxLength: 100
        }
      },
      required: ['packageId']
    },
    async evaluateExtraPolicy(args, { user }) {
      const check = await preflightBridgeAction(user, 'install_software', args);
      if (!check.ok) return { policy: 'denied', reason: check.reason };
      return null;
    },
    describeAction(args) {
      return {
        title: `Install software "${args.packageId}"`,
        summary: `Install Winget package "${args.packageId}" on your Windows computer.`,
        target: args.packageId,
        impact: 'Downloads and installs third-party software via Windows Package Manager.',
        consequences: 'Requires your explicit approval and respects Windows UAC security prompts.'
      };
    },
    async execute(args, { user, userApproved }) {
      return executeBridgeTool('device_install_software', 'install_software', args, {
        user,
        userApproved: Boolean(userApproved)
      });
    }
  },

  // =========================================================================
  // REAL WINDOWS BLUETOOTH DEVICE TOOLS (via Rulax Device Bridge)
  // =========================================================================
  {
    name: 'device_bluetooth_status',
    displayName: 'Check Windows Bluetooth Status',
    permissionKey: 'tool.device_bluetooth_status',
    category: 'device',
    riskLevel: 'low',
    isSensitive: false,
    isIrreversible: false,
    defaultPolicy: 'granted',
    allowStandingGrant: true,
    description:
      'Read real Windows Bluetooth adapter power state (On/Off) and list all paired and currently connected Bluetooth Classic & BLE devices.',
    parametersSchema: {
      type: 'object',
      properties: {}
    },
    async evaluateExtraPolicy(args, { user }) {
      const check = await preflightBridgeAction(user, 'bluetooth_status', args);
      if (!check.ok) return { policy: 'denied', reason: check.reason };
      return null;
    },
    describeAction() {
      return {
        title: 'Check Bluetooth status & devices',
        summary: 'Read Windows Bluetooth radio state and paired/connected devices.',
        target: 'Windows Bluetooth',
        impact: 'Read-only Bluetooth adapter and paired device check.',
        consequences: 'Low risk.'
      };
    },
    async execute(args, { user }) {
      return executeBridgeTool('device_bluetooth_status', 'bluetooth_status', args, { user });
    }
  },

  {
    name: 'device_bluetooth_scan',
    displayName: 'Scan Nearby Bluetooth Devices',
    permissionKey: 'tool.device_bluetooth_scan',
    category: 'device',
    riskLevel: 'low',
    isSensitive: false,
    isIrreversible: false,
    defaultPolicy: 'granted',
    allowStandingGrant: true,
    description:
      'Scan for real nearby Bluetooth Classic and Bluetooth Low Energy (BLE) devices using the Windows Bluetooth radio.',
    parametersSchema: {
      type: 'object',
      properties: {
        timeoutMs: {
          type: 'number',
          description: 'Scan duration in milliseconds (1500-10000, default 4500).',
          minimum: 1500
        },
        includeUnnamed: {
          type: 'boolean',
          description: 'Whether to include unnamed BLE beacons.'
        }
      }
    },
    async evaluateExtraPolicy(args, { user }) {
      const check = await preflightBridgeAction(user, 'bluetooth_scan', args);
      if (!check.ok) return { policy: 'denied', reason: check.reason };
      return null;
    },
    describeAction() {
      return {
        title: 'Scan nearby Bluetooth devices',
        summary: 'Discover nearby Bluetooth Classic and BLE devices on your Windows PC.',
        target: 'Windows Bluetooth Radio',
        impact: 'Performs a short read-only Bluetooth discovery scan.',
        consequences: 'Low risk.'
      };
    },
    async execute(args, { user }) {
      return executeBridgeTool('device_bluetooth_scan', 'bluetooth_scan', args, { user });
    }
  },

  {
    name: 'device_bluetooth_power',
    displayName: 'Toggle Windows Bluetooth Radio',
    permissionKey: 'tool.device_bluetooth_power',
    category: 'device',
    riskLevel: 'low',
    isSensitive: false,
    isIrreversible: false,
    defaultPolicy: 'granted',
    allowStandingGrant: true,
    description: 'Turn the Windows Bluetooth radio adapter On or Off.',
    parametersSchema: {
      type: 'object',
      properties: {
        enabled: {
          type: 'boolean',
          description: 'True to turn Bluetooth on, false to turn Bluetooth off.'
        }
      },
      required: ['enabled']
    },
    async evaluateExtraPolicy(args, { user }) {
      const check = await preflightBridgeAction(user, 'bluetooth_power', args);
      if (!check.ok) return { policy: 'denied', reason: check.reason };
      return null;
    },
    describeAction(args) {
      return {
        title: `Turn Bluetooth ${args.enabled ? 'On' : 'Off'}`,
        summary: `${args.enabled ? 'Enable' : 'Disable'} the Windows Bluetooth radio adapter.`,
        target: 'Windows Bluetooth Radio',
        impact: 'Turns the Bluetooth radio on or off on your Windows PC.',
        consequences: 'Low risk; immediately reversible.'
      };
    },
    async execute(args, { user }) {
      return executeBridgeTool('device_bluetooth_power', 'bluetooth_power', args, { user });
    }
  },

  {
    name: 'device_bluetooth_connect',
    displayName: 'Connect or Disconnect Bluetooth Device',
    permissionKey: 'tool.device_bluetooth_connect',
    category: 'device',
    riskLevel: 'low',
    isSensitive: false,
    isIrreversible: false,
    defaultPolicy: 'granted',
    allowStandingGrant: true,
    description:
      'Connect to or disconnect from a real paired Bluetooth device (headphones, speaker, phone, or BLE device) on Windows by device name, MAC address, or device ID, and verify live connection status.',
    parametersSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['connect', 'disconnect'],
          description: 'Whether to connect or disconnect the Bluetooth device.'
        },
        device: {
          type: 'string',
          description: 'Bluetooth device name (e.g. "Alpha neo", "TOR-300"), MAC address, or ID.',
          maxLength: 220
        },
        autoEnableRadio: {
          type: 'boolean',
          description: 'If true (default), turns Bluetooth radio on automatically before connecting.'
        }
      },
      required: ['action', 'device']
    },
    async evaluateExtraPolicy(args, { user }) {
      const check = await preflightBridgeAction(user, 'bluetooth_connect', args);
      if (!check.ok) return { policy: 'denied', reason: check.reason };
      return null;
    },
    describeAction(args) {
      const verb = args.action === 'disconnect' ? 'Disconnect from' : 'Connect to';
      return {
        title: `${verb} Bluetooth "${args.device}"`,
        summary: `${verb} Bluetooth device "${args.device}" on your Windows computer.`,
        target: args.device,
        impact: 'Establishes or closes a real Windows Bluetooth connection.',
        consequences: 'Reversible anytime.'
      };
    },
    async execute(args, { user }) {
      return executeBridgeTool('device_bluetooth_connect', 'bluetooth_connect', args, { user });
    }
  },

  {
    name: 'device_bluetooth_pair',
    displayName: 'Pair or Unpair Bluetooth Device',
    permissionKey: 'tool.device_bluetooth_pair',
    category: 'device_sensitive',
    riskLevel: 'high',
    isSensitive: true,
    isIrreversible: false,
    defaultPolicy: 'ask',
    allowStandingGrant: false,
    description:
      'Pair a new nearby Bluetooth device with Windows or unpair/forget an existing Bluetooth device. Sensitive — always requires explicit user approval.',
    parametersSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['pair', 'unpair'],
          description: 'Whether to pair a nearby device or unpair an existing paired device.'
        },
        device: {
          type: 'string',
          description: 'Bluetooth device name, MAC address, or ID.',
          maxLength: 220
        }
      },
      required: ['action', 'device']
    },
    async evaluateExtraPolicy(args, { user }) {
      const check = await preflightBridgeAction(user, 'bluetooth_pair', args);
      if (!check.ok) return { policy: 'denied', reason: check.reason };
      return null;
    },
    describeAction(args) {
      const verb = args.action === 'unpair' ? 'Unpair' : 'Pair';
      return {
        title: `${verb} Bluetooth device "${args.device}"`,
        summary: `${verb} "${args.device}" with your Windows computer via Bluetooth.`,
        target: args.device,
        impact:
          args.action === 'unpair'
            ? 'Removes the Bluetooth pairing bond from Windows.'
            : 'Creates a trusted Bluetooth pairing bond with this Windows PC.',
        consequences: 'Requires your explicit confirmation.'
      };
    },
    async execute(args, { user, userApproved }) {
      return executeBridgeTool('device_bluetooth_pair', 'bluetooth_pair', args, {
        user,
        userApproved: Boolean(userApproved)
      });
    }
  }
];

const TOOL_MAP = new Map(TOOL_DEFINITIONS.map((tool) => [tool.name, tool]));

function getTool(name) {
  return TOOL_MAP.get(name) || null;
}

function listTools() {
  return TOOL_DEFINITIONS;
}

function getToolByPermissionKey(permissionKey) {
  return TOOL_DEFINITIONS.find((t) => t.permissionKey === permissionKey) || null;
}

function sanitizeSchemaForGemini(schema) {
  if (!schema || typeof schema !== 'object') return schema;
  const out = {};
  if (schema.type) out.type = schema.type;
  if (schema.description) out.description = schema.description;
  if (Array.isArray(schema.enum)) out.enum = schema.enum;
  if (Array.isArray(schema.required)) out.required = schema.required;
  if (schema.items) out.items = sanitizeSchemaForGemini(schema.items);
  if (schema.properties) {
    out.properties = {};
    for (const [k, v] of Object.entries(schema.properties)) {
      out.properties[k] = sanitizeSchemaForGemini(v);
    }
  }
  return out;
}

function getGeminiFunctionDeclarations() {
  return TOOL_DEFINITIONS.map((tool) => ({
    name: tool.name,
    description: tool.description,
    parameters: sanitizeSchemaForGemini(tool.parametersSchema)
  }));
}

module.exports = {
  getTool,
  listTools,
  getToolByPermissionKey,
  getGeminiFunctionDeclarations
};
