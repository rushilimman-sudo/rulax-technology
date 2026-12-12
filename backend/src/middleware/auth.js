const jwt = require('jsonwebtoken');
const env = require('../config/env');
const UserStore = require('../services/userStore');

function signAuthToken(userId, rememberMe = false) {
  return jwt.sign({ sub: userId, rememberMe: Boolean(rememberMe) }, env.jwtSecret, {
    expiresIn: rememberMe ? env.jwtRememberExpiresIn : env.jwtExpiresIn
  });
}

function extractToken(req) {
  if (req.cookies && req.cookies.rulax_token) {
    return req.cookies.rulax_token;
  }
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  return null;
}

async function resolveAuthFromRequest(req) {
  const token = extractToken(req);
  if (!token) return null;
  const payload = jwt.verify(token, env.jwtSecret);
  const user = await UserStore.findById(payload.sub);
  if (!user) return null;
  return {
    user: UserStore.sanitizeUser(user),
    session: { rememberMe: Boolean(payload.rememberMe), exp: payload.exp }
  };
}

async function requireAuth(req, res, next) {
  const token = extractToken(req);
  if (!token) {
    return res.status(401).json({
      success: false,
      message: 'Authentication required. Please sign in.'
    });
  }

  try {
    const authData = await resolveAuthFromRequest(req);
    if (!authData) {
      return res.status(401).json({
        success: false,
        message: 'Session invalid. Account not found.'
      });
    }

    req.user = authData.user;
    req.authSession = authData.session;
    next();
  } catch (err) {
    return res.status(401).json({
      success: false,
      message: 'Your session has expired. Please sign in again.'
    });
  }
}

async function optionalAuth(req, res, next) {
  try {
    const authData = await resolveAuthFromRequest(req);
    if (authData) {
      req.user = authData.user;
      req.authSession = authData.session;
    } else {
      req.user = null;
      req.authSession = null;
    }
  } catch {
    req.user = null;
    req.authSession = null;
  }
  next();
}

module.exports = {
  signAuthToken,
  requireAuth,
  optionalAuth
};
