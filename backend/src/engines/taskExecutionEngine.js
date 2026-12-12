const ActionManager = require('../services/actionSystem/actionManager');
const ActionStore = require('../services/actionSystem/actionStore');
const { getTool, listTools, getGeminiFunctionDeclarations } = require('../services/actionSystem/toolRegistry');

/**
 * Centralized Task Execution Engine gateway.
 */
const TaskExecutionEngine = {
  requestAction: ActionManager.requestAction.bind(ActionManager),
  resolvePendingAction: ActionManager.resolvePendingAction.bind(ActionManager),
  listToolsWithPermissions: ActionManager.listToolsWithPermissions.bind(ActionManager),
  toPublicPendingAction: ActionManager.toPublicPendingAction,
  getTool,
  listTools,
  getGeminiFunctionDeclarations,
  listPendingActions: ActionStore.listPendingActionsByUser.bind(ActionStore),
  listActivity: ActionStore.listActivityByUser.bind(ActionStore),
  listWorkspaceItems: ActionStore.listWorkspaceItems.bind(ActionStore)
};

module.exports = TaskExecutionEngine;
