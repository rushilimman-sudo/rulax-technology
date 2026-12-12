const ActionStore = require('./actionStore');
const PermissionEngine = require('./permissionEngine');
const { getTool, listTools } = require('./toolRegistry');
const {
  redactSensitiveData,
  sanitizeUserForTool,
  validateAgainstSchema
} = require('./securityUtils');

const PENDING_TTL_MS = 15 * 60 * 1000;

function toPublicPendingAction(action) {
  if (!action) return null;
  return {
    id: action.id,
    toolName: action.toolName,
    displayName: action.displayName,
    permissionKey: action.permissionKey,
    category: action.category,
    riskLevel: action.riskLevel,
    isSensitive: action.isSensitive,
    isIrreversible: action.isIrreversible,
    explanation: action.explanation,
    parameters: action.sanitizedArgs,
    reason: action.reason,
    status: action.status,
    createdAt: action.createdAt,
    expiresAt: action.expiresAt,
    resolvedAt: action.resolvedAt || null,
    silenceNeverApproves: true
  };
}

/**
 * Centralized ActionManager: the single gateway through which all Rulax AI
 * autonomous and sensitive tool invocations must pass.
 */
const ActionManager = {
  toPublicPendingAction,

  async requestAction({ user, sessionId = null, toolName, args = {}, source = 'assistant' }) {
    const tool = getTool(toolName);
    if (!tool) {
      return {
        status: 'invalid_tool',
        executed: false,
        confirmed: false,
        message: `Unknown tool "${toolName}".`
      };
    }

    const validation = validateAgainstSchema(args, tool.parametersSchema);
    if (!validation.valid) {
      return {
        status: 'invalid_arguments',
        executed: false,
        confirmed: false,
        toolName: tool.name,
        message: validation.message
      };
    }

    const cleanArgs = validation.args;
    const sanitizedArgs = redactSensitiveData(cleanArgs);

    // Security rule: never bypass authentication.
    if (!user || !user.id) {
      return {
        status: 'auth_required',
        executed: false,
        confirmed: false,
        toolName: tool.name,
        displayName: tool.displayName,
        message: 'Authentication required. Please sign in before Rulax AI can perform actions.'
      };
    }

    const safeUser = sanitizeUserForTool(user);
    const evaluation = await PermissionEngine.evaluate(safeUser, tool, cleanArgs);

    if (evaluation.decision === 'deny') {
      await ActionStore.appendActivity({
        userId: safeUser.id,
        sessionId,
        eventType: 'action_blocked',
        toolName: tool.name,
        permissionKey: tool.permissionKey,
        category: tool.category,
        riskLevel: tool.riskLevel,
        autonomous: false,
        status: 'denied_by_policy',
        confirmed: false,
        summary: `Blocked "${tool.displayName}": ${evaluation.reason}`,
        sanitizedArgs,
        source
      });

      return {
        status: 'denied_by_policy',
        executed: false,
        confirmed: false,
        toolName: tool.name,
        displayName: tool.displayName,
        message: evaluation.reason
      };
    }

    if (evaluation.decision === 'ask') {
      const explanation = tool.describeAction(sanitizedArgs);
      const expiresAt = new Date(Date.now() + PENDING_TTL_MS).toISOString();

      const pending = await ActionStore.createPendingAction({
        userId: safeUser.id,
        sessionId,
        toolName: tool.name,
        displayName: tool.displayName,
        permissionKey: tool.permissionKey,
        category: tool.category,
        riskLevel: tool.riskLevel,
        isSensitive: tool.isSensitive,
        isIrreversible: tool.isIrreversible,
        args: cleanArgs,
        sanitizedArgs,
        explanation,
        reason: evaluation.reason,
        expiresAt,
        source
      });

      await ActionStore.appendActivity({
        userId: safeUser.id,
        sessionId,
        actionId: pending.id,
        eventType: 'approval_requested',
        toolName: tool.name,
        permissionKey: tool.permissionKey,
        category: tool.category,
        riskLevel: tool.riskLevel,
        autonomous: false,
        status: 'pending_approval',
        confirmed: false,
        summary: `Paused "${explanation.title}" — awaiting explicit user approval.`,
        sanitizedArgs,
        source
      });

      return {
        status: 'pending_approval',
        executed: false,
        confirmed: false,
        toolName: tool.name,
        displayName: tool.displayName,
        message: `${explanation.summary} Action is paused until you explicitly click Approve or Deny.`,
        pendingAction: toPublicPendingAction(pending)
      };
    }

    // Permitted autonomous low-risk execution.
    return this._executeAndRecord({
      user: safeUser,
      sessionId,
      tool,
      args: cleanArgs,
      sanitizedArgs,
      autonomous: true,
      source
    });
  },

  async resolvePendingAction({ user, actionId, decision, approveAppForFuture = false }) {
    if (!user || !user.id) {
      const err = new Error('Authentication required to approve or deny actions.');
      err.statusCode = 401;
      throw err;
    }

    if (decision !== 'approve' && decision !== 'deny') {
      const err = new Error('Decision must be "approve" or "deny".');
      err.statusCode = 400;
      throw err;
    }

    const pending = await ActionStore.getPendingAction(actionId);
    if (!pending) {
      const err = new Error('Pending action not found.');
      err.statusCode = 404;
      throw err;
    }

    if (pending.userId !== user.id) {
      const err = new Error('You do not have permission to resolve this action.');
      err.statusCode = 403;
      throw err;
    }

    if (pending.status !== 'pending_approval') {
      const err = new Error(`Action has already been resolved (${pending.status}).`);
      err.statusCode = 409;
      throw err;
    }

    if (pending.expiresAt && new Date(pending.expiresAt).getTime() <= Date.now()) {
      const expired = await ActionStore.updatePendingAction(actionId, {
        status: 'expired',
        resolvedAt: new Date().toISOString()
      });
      await ActionStore.appendActivity({
        userId: user.id,
        sessionId: pending.sessionId,
        actionId,
        eventType: 'action_expired',
        toolName: pending.toolName,
        permissionKey: pending.permissionKey,
        category: pending.category,
        riskLevel: pending.riskLevel,
        autonomous: false,
        status: 'expired',
        confirmed: false,
        summary: `Approval window expired for "${pending.explanation?.title || pending.toolName}". Not executed.`,
        sanitizedArgs: pending.sanitizedArgs
      });
      const err = new Error('Approval request expired. Silence never grants permission; request the action again.');
      err.statusCode = 410;
      err.action = toPublicPendingAction(expired);
      throw err;
    }

    if (decision === 'deny') {
      const denied = await ActionStore.updatePendingAction(actionId, {
        status: 'denied',
        resolvedAt: new Date().toISOString()
      });
      await ActionStore.appendActivity({
        userId: user.id,
        sessionId: pending.sessionId,
        actionId,
        eventType: 'action_denied',
        toolName: pending.toolName,
        permissionKey: pending.permissionKey,
        category: pending.category,
        riskLevel: pending.riskLevel,
        autonomous: false,
        status: 'denied',
        confirmed: false,
        summary: `User denied "${pending.explanation?.title || pending.toolName}". Action cancelled.`,
        sanitizedArgs: pending.sanitizedArgs
      });

      return {
        status: 'denied',
        executed: false,
        confirmed: false,
        action: toPublicPendingAction(denied),
        message: `Action "${pending.explanation?.title || pending.toolName}" was denied and not executed.`
      };
    }

    // Re-check policy in case user blocked the permission while it was pending.
    const tool = getTool(pending.toolName);
    if (!tool) {
      const err = new Error('Associated tool is no longer available.');
      err.statusCode = 404;
      throw err;
    }

    const safeUser = sanitizeUserForTool(user);
    const recheck = await PermissionEngine.evaluate(safeUser, tool, pending.args);
    if (recheck.decision === 'deny') {
      await ActionStore.updatePendingAction(actionId, {
        status: 'denied',
        resolvedAt: new Date().toISOString()
      });
      const err = new Error(recheck.reason || 'Action is currently blocked by your security policy.');
      err.statusCode = 403;
      throw err;
    }

    // Mark executing before running tool to guard against duplicate execution.
    await ActionStore.updatePendingAction(actionId, { status: 'executing' });

    const execResult = await this._executeAndRecord({
      user: safeUser,
      sessionId: pending.sessionId,
      tool,
      args: pending.args,
      sanitizedArgs: pending.sanitizedArgs,
      autonomous: false,
      actionId,
      source: 'explicit_approval'
    });

    if (execResult.confirmed && (tool.name === 'open_application' || tool.name === 'device_open_app') && approveAppForFuture) {
      await ActionStore.setApprovedAppGrant(
        safeUser.id,
        {
          appId: execResult.receipt?.data?.app?.appId || pending.args.appName,
          name: execResult.receipt?.data?.app?.name || pending.args.appName,
          url: pending.args.url || ''
        },
        true
      );
    }

    const finalAction = await ActionStore.updatePendingAction(actionId, {
      status: execResult.confirmed ? 'executed' : 'failed',
      resolvedAt: new Date().toISOString(),
      receipt: execResult.receipt || null
    });

    return {
      ...execResult,
      action: toPublicPendingAction(finalAction)
    };
  },

  async _executeAndRecord({
    user,
    sessionId,
    tool,
    args,
    sanitizedArgs,
    autonomous,
    actionId = null,
    source = 'assistant'
  }) {
    let rawResult;
    try {
      rawResult = await tool.execute(args, {
        user,
        sessionId,
        userApproved: !autonomous || source === 'explicit_approval'
      });
    } catch (err) {
      await ActionStore.appendActivity({
        userId: user.id,
        sessionId,
        actionId,
        eventType: 'action_failed',
        toolName: tool.name,
        permissionKey: tool.permissionKey,
        category: tool.category,
        riskLevel: tool.riskLevel,
        autonomous,
        status: 'failed',
        confirmed: false,
        summary: `Execution failed for "${tool.displayName}": ${err.message}`,
        sanitizedArgs,
        source
      });

      return {
        status: 'failed',
        executed: false,
        confirmed: false,
        toolName: tool.name,
        displayName: tool.displayName,
        message: err.message || 'Tool execution failed.'
      };
    }

    const confirmed = Boolean(rawResult && rawResult.confirmed === true);
    const safeReceipt = redactSensitiveData(rawResult || {});

    if (!confirmed) {
      await ActionStore.appendActivity({
        userId: user.id,
        sessionId,
        actionId,
        eventType: 'action_failed',
        toolName: tool.name,
        permissionKey: tool.permissionKey,
        category: tool.category,
        riskLevel: tool.riskLevel,
        autonomous,
        status: 'failed',
        confirmed: false,
        summary: safeReceipt.error || `Connected tool "${tool.displayName}" did not confirm completion.`,
        sanitizedArgs,
        source
      });

      return {
        status: 'failed',
        executed: false,
        confirmed: false,
        toolName: tool.name,
        displayName: tool.displayName,
        message: safeReceipt.error || 'The connected tool could not confirm completion.'
      };
    }

    await ActionStore.appendActivity({
      userId: user.id,
      sessionId,
      actionId,
      eventType: autonomous ? 'autonomous_executed' : 'approved_and_executed',
      toolName: tool.name,
      permissionKey: tool.permissionKey,
      category: tool.category,
      riskLevel: tool.riskLevel,
      autonomous,
      status: 'executed',
      confirmed: true,
      summary: safeReceipt.summary || `Executed ${tool.displayName}.`,
      sanitizedArgs,
      receipt: safeReceipt,
      source
    });

    return {
      status: 'executed',
      executed: true,
      confirmed: true,
      autonomous,
      toolName: tool.name,
      displayName: tool.displayName,
      category: tool.category,
      riskLevel: tool.riskLevel,
      summary: safeReceipt.summary,
      receipt: safeReceipt
    };
  },

  async listToolsWithPermissions(userId) {
    const effective = await PermissionEngine.listEffectivePermissions(userId);
    const registryTools = listTools();
    return {
      tools: effective.tools.map((t) => {
        const def = registryTools.find((r) => r.name === t.toolName);
        return {
          ...t,
          description: def?.description || ''
        };
      }),
      approvedApps: effective.approvedApps,
      securitySettings: effective.securitySettings
    };
  }
};

module.exports = ActionManager;
