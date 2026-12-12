const ActionManager = require('../services/actionSystem/actionManager');
const ActionStore = require('../services/actionSystem/actionStore');
const PermissionEngine = require('../services/actionSystem/permissionEngine');
const { redactSensitiveData } = require('../services/actionSystem/securityUtils');

exports.listTools = async (req, res, next) => {
  try {
    const data = await ActionManager.listToolsWithPermissions(req.user.id);
    return res.status(200).json({
      success: true,
      ...data
    });
  } catch (err) {
    return next(err);
  }
};

exports.executeAction = async (req, res, next) => {
  try {
    const { toolName, args, sessionId } = req.body || {};
    if (!toolName || typeof toolName !== 'string') {
      return res.status(400).json({
        success: false,
        message: 'toolName is required.'
      });
    }

    const result = await ActionManager.requestAction({
      user: req.user,
      sessionId: sessionId || null,
      toolName: toolName.trim(),
      args: args || {},
      source: 'api'
    });

    if (result.status === 'invalid_tool' || result.status === 'invalid_arguments') {
      return res.status(400).json({ success: false, ...result });
    }
    if (result.status === 'denied_by_policy') {
      return res.status(403).json({ success: false, ...result });
    }
    if (result.status === 'pending_approval') {
      return res.status(202).json({ success: true, ...result });
    }
    if (result.status === 'failed') {
      return res.status(422).json({ success: false, ...result });
    }

    return res.status(200).json({
      success: true,
      ...result
    });
  } catch (err) {
    return next(err);
  }
};

exports.listPending = async (req, res, next) => {
  try {
    const pending = await ActionStore.listPendingActionsByUser(req.user.id);
    return res.status(200).json({
      success: true,
      pendingActions: pending.map(ActionManager.toPublicPendingAction)
    });
  } catch (err) {
    return next(err);
  }
};

exports.approvePending = async (req, res, next) => {
  try {
    const { actionId } = req.params;
    const { approveAppForFuture = false } = req.body || {};
    const result = await ActionManager.resolvePendingAction({
      user: req.user,
      actionId,
      decision: 'approve',
      approveAppForFuture: Boolean(approveAppForFuture)
    });

    return res.status(result.confirmed ? 200 : 422).json({
      success: Boolean(result.confirmed),
      ...result,
      clientEffect: result.receipt?.data?.clientEffect || null
    });
  } catch (err) {
    return next(err);
  }
};

exports.denyPending = async (req, res, next) => {
  try {
    const { actionId } = req.params;
    const result = await ActionManager.resolvePendingAction({
      user: req.user,
      actionId,
      decision: 'deny'
    });

    return res.status(200).json({
      success: true,
      ...result
    });
  } catch (err) {
    return next(err);
  }
};

exports.listPermissions = async (req, res, next) => {
  try {
    const permissions = await PermissionEngine.listEffectivePermissions(req.user.id);
    return res.status(200).json({
      success: true,
      ...permissions
    });
  } catch (err) {
    return next(err);
  }
};

exports.updatePermission = async (req, res, next) => {
  try {
    const { permissionKey } = req.params;
    const { policy, reason = '' } = req.body || {};
    const updated = await PermissionEngine.updatePermission(
      req.user.id,
      decodeURIComponent(permissionKey),
      policy,
      reason
    );
    return res.status(200).json({
      success: true,
      ...updated
    });
  } catch (err) {
    return next(err);
  }
};

exports.revokePermission = async (req, res, next) => {
  try {
    const { permissionKey } = req.params;
    const { blockCompletely = false, reason = 'Revoked by user' } = req.body || {};
    const revoked = await PermissionEngine.revokePermission(
      req.user.id,
      decodeURIComponent(permissionKey),
      { blockCompletely: Boolean(blockCompletely), reason }
    );
    return res.status(200).json({
      success: true,
      ...revoked
    });
  } catch (err) {
    return next(err);
  }
};

exports.listHistory = async (req, res, next) => {
  try {
    const limit = req.query.limit ? Number(req.query.limit) : 50;
    const history = await ActionStore.listActivityByUser(req.user.id, limit);
    return res.status(200).json({
      success: true,
      history: redactSensitiveData(history)
    });
  } catch (err) {
    return next(err);
  }
};

exports.listWorkspace = async (req, res, next) => {
  try {
    const items = await ActionStore.listWorkspaceItems(req.user.id, {
      kind: req.query.kind || null,
      query: req.query.q || null
    });
    return res.status(200).json({
      success: true,
      items: redactSensitiveData(items)
    });
  } catch (err) {
    return next(err);
  }
};
