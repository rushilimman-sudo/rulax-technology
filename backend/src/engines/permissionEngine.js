const PermissionEngineService = require('../services/actionSystem/permissionEngine');
const ComputerEngine = require('./computerEngine');

/**
 * Permission Management Engine wrapper unifying tool policies, app grants,
 * security settings, and authorized project folders.
 */
const PermissionManagementEngine = {
  evaluate: PermissionEngineService.evaluate.bind(PermissionEngineService),
  listEffectivePermissions: PermissionEngineService.listEffectivePermissions.bind(PermissionEngineService),
  updatePermission: PermissionEngineService.updatePermission.bind(PermissionEngineService),
  revokePermission: PermissionEngineService.revokePermission.bind(PermissionEngineService),
  listAuthorizedFolders: ComputerEngine.listAuthorizedFolders.bind(ComputerEngine),
  authorizeFolder: ComputerEngine.authorizeFolder.bind(ComputerEngine),
  revokeFolder: ComputerEngine.revokeFolder.bind(ComputerEngine)
};

module.exports = PermissionManagementEngine;
