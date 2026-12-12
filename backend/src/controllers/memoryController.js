const MemoryEngine = require('../engines/memoryEngine');

exports.listMemories = async (req, res, next) => {
  try {
    const memories = await MemoryEngine.listMemories(req.user.id, {
      category: req.query.category || null,
      query: req.query.q || null,
      limit: req.query.limit ? Number(req.query.limit) : 50
    });
    return res.status(200).json({
      success: true,
      memories
    });
  } catch (err) {
    return next(err);
  }
};

exports.createMemory = async (req, res, next) => {
  try {
    const { category, title, content, tags, sourceSessionId } = req.body || {};
    const memory = await MemoryEngine.saveMemory(req.user.id, {
      category,
      title,
      content,
      tags,
      sourceSessionId,
      approved: true
    });
    return res.status(201).json({
      success: true,
      memory
    });
  } catch (err) {
    return next(err);
  }
};

exports.deleteMemory = async (req, res, next) => {
  try {
    const deleted = await MemoryEngine.deleteMemory(req.user.id, req.params.id);
    if (!deleted) {
      return res.status(404).json({
        success: false,
        message: 'Memory entry not found.'
      });
    }
    return res.status(200).json({
      success: true,
      message: 'Memory deleted.'
    });
  } catch (err) {
    return next(err);
  }
};

exports.clearMemories = async (req, res, next) => {
  try {
    const deletedCount = await MemoryEngine.clearAllMemories(req.user.id);
    return res.status(200).json({
      success: true,
      deletedCount,
      message: 'All stored memories cleared.'
    });
  } catch (err) {
    return next(err);
  }
};

exports.getPreferences = async (req, res, next) => {
  try {
    const preferences = await MemoryEngine.getPreferences(req.user.id);
    return res.status(200).json({
      success: true,
      preferences
    });
  } catch (err) {
    return next(err);
  }
};

exports.updatePreferences = async (req, res, next) => {
  try {
    const patch = req.body || {};
    // Do not allow direct overwrite of allowedProjectFolders here; use /api/capabilities/folders
    const { allowedProjectFolders, userId, ...safePatch } = patch;
    const preferences = await MemoryEngine.updatePreferences(req.user.id, safePatch);
    return res.status(200).json({
      success: true,
      preferences
    });
  } catch (err) {
    return next(err);
  }
};
