const IntegrationEngine = require('../engines/integrationEngine');
const ComputerEngine = require('../engines/computerEngine');
const VoiceEngine = require('../engines/voiceEngine');
const WebResearchEngine = require('../engines/webResearchEngine');
const VisionEngine = require('../engines/visionEngine');
const CodingEngine = require('../engines/codingEngine');

exports.getStatus = async (req, res, next) => {
  try {
    const userId = req.user?.id || null;
    const [integrationSummary, computerStatus] = await Promise.all([
      IntegrationEngine.getCapabilitySummary(userId),
      ComputerEngine.getCapabilityStatus(userId)
    ]);

    return res.status(200).json({
      success: true,
      engines: [
        { id: 'reasoning', name: 'AI Reasoning Engine', status: 'implemented' },
        { id: 'voice', name: 'Voice Engine', status: 'implemented' },
        { id: 'memory', name: 'Memory Engine', status: 'implemented' },
        { id: 'web_research', name: 'Web Research Engine', status: 'implemented' },
        { id: 'computer', name: 'Computer Interaction Engine', status: 'implemented_sandboxed' },
        { id: 'vision', name: 'Vision & Document Engine', status: 'implemented' },
        { id: 'coding', name: 'Coding Assistance Engine', status: 'implemented' },
        { id: 'task_execution', name: 'Task Execution Engine', status: 'implemented' },
        { id: 'permission', name: 'Permission Management Engine', status: 'implemented' },
        { id: 'integration', name: 'Integration Management Engine', status: 'implemented' }
      ],
      voice: VoiceEngine.getCapabilities(),
      computer: computerStatus,
      ...integrationSummary
    });
  } catch (err) {
    return next(err);
  }
};

exports.runResearch = async (req, res, next) => {
  try {
    const { query, mode, urls } = req.body || {};
    const result = await WebResearchEngine.research({ query, mode, urls });
    return res.status(200).json({
      success: true,
      query: result.query,
      mode: result.mode,
      summary: result.summary,
      sources: result.sources,
      searchQueries: result.searchQueries,
      verificationStatus: result.verificationStatus
    });
  } catch (err) {
    return next(err);
  }
};

exports.analyzeVision = async (req, res, next) => {
  try {
    const { prompt, attachments, task } = req.body || {};
    const result = await VisionEngine.analyze({ prompt, attachments, task });
    return res.status(200).json({
      success: true,
      analysis: result.analysis,
      attachmentsAnalyzed: result.attachmentsAnalyzed
    });
  } catch (err) {
    return next(err);
  }
};

exports.listIntegrations = async (req, res, next) => {
  try {
    const summary = await IntegrationEngine.getCapabilitySummary(req.user.id);
    return res.status(200).json({
      success: true,
      ...summary
    });
  } catch (err) {
    return next(err);
  }
};

exports.configureIntegration = async (req, res, next) => {
  try {
    const { key } = req.params;
    const integration = await IntegrationEngine.configureIntegration(req.user.id, key, req.body || {});
    return res.status(200).json({
      success: true,
      integration
    });
  } catch (err) {
    return next(err);
  }
};

exports.listFolders = async (req, res, next) => {
  try {
    const folders = await ComputerEngine.listAuthorizedFolders(req.user.id);
    return res.status(200).json({
      success: true,
      folders
    });
  } catch (err) {
    return next(err);
  }
};

exports.authorizeFolder = async (req, res, next) => {
  try {
    const { folderPath } = req.body || {};
    const folders = await ComputerEngine.authorizeFolder(req.user.id, folderPath);
    return res.status(200).json({
      success: true,
      folders
    });
  } catch (err) {
    return next(err);
  }
};

exports.revokeFolder = async (req, res, next) => {
  try {
    const { folderPath } = req.body || {};
    const folders = await ComputerEngine.revokeFolder(req.user.id, folderPath);
    return res.status(200).json({
      success: true,
      folders
    });
  } catch (err) {
    return next(err);
  }
};

exports.inspectProject = async (req, res, next) => {
  try {
    const { folderPath } = req.body || {};
    const structure = await CodingEngine.inspectProjectStructure(req.user.id, folderPath || null);
    return res.status(200).json({
      success: true,
      structure
    });
  } catch (err) {
    return next(err);
  }
};
