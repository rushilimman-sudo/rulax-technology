const ActionStore = require('./actionStore');
const { getToolByPermissionKey, listTools } = require('./toolRegistry');

const VALID_POLICIES = new Set(['granted', 'ask', 'denied']);

/**
 * Centralized PermissionEngine governing autonomous vs approval-gated vs denied actions.
 */
const PermissionEngine = {
  async evaluate(user, tool, args) {
    if (!user || !user.id) {
      return {
        decision: 'auth_required',
        reason: 'Authentication is required before executing any assistant action.'
      };
    }

    const userPermissions = await ActionStore.getUserPermissions(user.id);
    const override = userPermissions[tool.permissionKey];

    // Explicit deny always wins across all tools.
    if (override?.policy === 'denied') {
      return {
        decision: 'deny',
        reason: override.reason || `Permission "${tool.displayName}" is currently blocked.`
      };
    }

    // Extra per-tool policy evaluation (e.g., external sharing block or approved apps check).
    if (typeof tool.evaluateExtraPolicy === 'function') {
      const extra = await tool.evaluateExtraPolicy(args, { user });
      if (extra?.policy === 'denied') {
        return {
          decision: 'deny',
          reason: extra.reason || `Action "${tool.displayName}" is blocked by security policy.`
        };
      }
      if (extra?.policy === 'ask') {
        return {
          decision: 'ask',
          reason: extra.reason || `Explicit permission is required for "${tool.displayName}".`,
          extra
        };
      }
    }

    // Sensitive or non-standing-grant tools ALWAYS require explicit per-action approval.
    if (tool.isSensitive || !tool.allowStandingGrant) {
      return {
        decision: 'ask',
        reason: tool.isIrreversible
          ? `"${tool.displayName}" is a sensitive and irreversible action requiring your explicit approval.`
          : `"${tool.displayName}" is a sensitive action requiring your explicit approval.`
      };
    }

    // Respect user revocation / custom policy for low-risk tools.
    const effectivePolicy = override?.policy || tool.defaultPolicy;
    if (effectivePolicy === 'ask') {
      return {
        decision: 'ask',
        reason: override?.reason || `Autonomous permission for "${tool.displayName}" was revoked; explicit approval required.`
      };
    }
    if (effectivePolicy === 'denied') {
      return {
        decision: 'deny',
        reason: override?.reason || `Permission for "${tool.displayName}" is denied.`
      };
    }

    return {
      decision: 'allow',
      reason: 'Permitted low-risk autonomous capability.'
    };
  },

  async listEffectivePermissions(userId) {
    const [overrides, approvedApps, securitySettings] = await Promise.all([
      ActionStore.getUserPermissions(userId),
      ActionStore.getApprovedApps(userId),
      ActionStore.getSecuritySettings(userId)
    ]);

    const tools = listTools().map((tool) => {
      const override = overrides[tool.permissionKey];
      const effectivePolicy =
        override?.policy === 'denied'
          ? 'denied'
          : tool.isSensitive || !tool.allowStandingGrant
          ? 'ask'
          : override?.policy || tool.defaultPolicy;

      return {
        permissionKey: tool.permissionKey,
        toolName: tool.name,
        displayName: tool.displayName,
        category: tool.category,
        riskLevel: tool.riskLevel,
        isSensitive: tool.isSensitive,
        isIrreversible: tool.isIrreversible,
        allowStandingGrant: tool.allowStandingGrant,
        policy: effectivePolicy,
        revokedAt: override?.revokedAt || null,
        updatedAt: override?.updatedAt || null
      };
    });

    return {
      tools,
      approvedApps,
      securitySettings
    };
  },

  async updatePermission(userId, permissionKey, policy, reason = '') {
    if (!VALID_POLICIES.has(policy)) {
      const err = new Error('Permission policy must be "granted", "ask", or "denied".');
      err.statusCode = 400;
      throw err;
    }

    if (permissionKey.startsWith('app.')) {
      const appId = permissionKey.slice(4);
      const granted = policy === 'granted';
      const apps = await ActionStore.setApprovedAppGrant(userId, { appId, name: appId }, granted);
      await ActionStore.appendActivity({
        userId,
        eventType: granted ? 'permission_granted' : 'permission_revoked',
        toolName: 'open_application',
        permissionKey,
        category: 'applications',
        riskLevel: 'low',
        autonomous: false,
        status: granted ? 'granted' : 'revoked',
        confirmed: true,
        summary: granted
          ? `Granted autonomous launch permission for app "${appId}".`
          : `Revoked autonomous launch permission for app "${appId}".`
      });
      return { permissionKey, policy: granted ? 'granted' : 'ask', approvedApps: apps };
    }

    const tool = getToolByPermissionKey(permissionKey);
    if (!tool) {
      const err = new Error(`Unknown permission key "${permissionKey}".`);
      err.statusCode = 404;
      throw err;
    }

    if (policy === 'granted' && (tool.isSensitive || !tool.allowStandingGrant)) {
      const err = new Error(
        `Cannot grant standing autonomous permission for sensitive action "${tool.displayName}". Explicit per-action approval is always required.`
      );
      err.statusCode = 403;
      err.code = 'SENSITIVE_PERMISSION_LOCKED';
      throw err;
    }

    const saved = await ActionStore.setUserPermission(userId, permissionKey, { policy, reason });

    await ActionStore.appendActivity({
      userId,
      eventType: policy === 'granted' ? 'permission_granted' : 'permission_revoked',
      toolName: tool.name,
      permissionKey,
      category: tool.category,
      riskLevel: tool.riskLevel,
      autonomous: false,
      status: policy,
      confirmed: true,
      summary:
        policy === 'granted'
          ? `Granted autonomous permission for "${tool.displayName}".`
          : policy === 'denied'
          ? `Blocked "${tool.displayName}" completely.`
          : `Revoked autonomous permission for "${tool.displayName}" (now requires explicit approval).`
    });

    return { permissionKey, policy, record: saved };
  },

  async revokePermission(userId, permissionKey, { blockCompletely = false, reason = 'Revoked by user' } = {}) {
    const nextPolicy = blockCompletely ? 'denied' : 'ask';
    return this.updatePermission(userId, permissionKey, nextPolicy, reason);
  }
};

module.exports = PermissionEngine;
