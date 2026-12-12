const crypto = require('crypto');
const env = require('../config/env');
const UserStore = require('../services/userStore');
const { signAuthToken } = require('../middleware/auth');
const { isValidVoiceId } = require('../services/fishAudioService');

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function validatePasswordStrength(password) {
  if (!password || typeof password !== 'string') {
    return 'Password is required.';
  }
  if (password.length < 8) {
    return 'Password must be at least 8 characters long.';
  }
  if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
    return 'Password must include at least one letter and one number.';
  }
  return null;
}

function setAuthCookie(res, token, rememberMe) {
  const cookieOptions = {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.nodeEnv === 'production',
    path: '/'
  };
  if (rememberMe) {
    cookieOptions.maxAge = 30 * 24 * 60 * 60 * 1000;
  }
  res.cookie('rulax_token', token, cookieOptions);
}

exports.register = async (req, res, next) => {
  try {
    const { name, email, password, rememberMe = true } = req.body || {};

    if (!name || !String(name).trim()) {
      return res.status(400).json({ success: false, message: 'Full name is required.' });
    }
    if (!email || !EMAIL_REGEX.test(String(email).trim())) {
      return res.status(400).json({ success: false, message: 'Please provide a valid email address.' });
    }

    const passwordErr = validatePasswordStrength(password);
    if (passwordErr) {
      return res.status(400).json({ success: false, message: passwordErr });
    }

    const existing = await UserStore.findByEmail(email);
    if (existing) {
      return res.status(409).json({
        success: false,
        message: 'An account with this email already exists.'
      });
    }

    const user = await UserStore.createUser({
      name: String(name).trim(),
      email,
      password,
      provider: 'local'
    });

    const token = signAuthToken(user.id, Boolean(rememberMe));
    setAuthCookie(res, token, Boolean(rememberMe));

    res.status(201).json({
      success: true,
      message: 'Your Rulax Technology account has been created.',
      token,
      rememberMe: Boolean(rememberMe),
      user
    });
  } catch (err) {
    next(err);
  }
};

exports.login = async (req, res, next) => {
  try {
    const { email, password, rememberMe = false } = req.body || {};

    if (!email || !EMAIL_REGEX.test(String(email).trim())) {
      return res.status(400).json({
        success: false,
        message: 'Please enter a valid email address.'
      });
    }
    if (!password) {
      return res.status(400).json({
        success: false,
        message: 'Please enter your password.'
      });
    }

    const user = await UserStore.findByEmail(email);
    const isValid = await UserStore.verifyPassword(user, password);

    if (!user || !isValid) {
      return res.status(401).json({
        success: false,
        message: 'Invalid email or password. Please verify your credentials and try again.'
      });
    }

    const updatedUser = await UserStore.updateUser(user.id, {
      lastLoginAt: new Date().toISOString()
    });

    const token = signAuthToken(user.id, Boolean(rememberMe));
    setAuthCookie(res, token, Boolean(rememberMe));

    res.status(200).json({
      success: true,
      message: `Welcome back, ${updatedUser.name}.`,
      token,
      rememberMe: Boolean(rememberMe),
      user: updatedUser
    });
  } catch (err) {
    next(err);
  }
};

exports.googleAuth = async (req, res, next) => {
  try {
    const { idToken, email, name, googleId, avatar, rememberMe = true } = req.body || {};
    let verifiedEmail = email;
    let verifiedName = name;
    let verifiedGoogleId = googleId;
    let verifiedAvatar = avatar || '';

    // Verify Google ID token when GOOGLE_CLIENT_ID is configured and an idToken is provided
    if (env.googleClientId && idToken) {
      const verifyResp = await fetch(
        `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`
      );
      if (!verifyResp.ok) {
        return res.status(401).json({
          success: false,
          message: 'Unable to verify Google identity token.'
        });
      }
      const payload = await verifyResp.json();
      if (payload.aud !== env.googleClientId) {
        return res.status(401).json({
          success: false,
          message: 'Google client ID mismatch.'
        });
      }
      verifiedEmail = payload.email;
      verifiedName = payload.name;
      verifiedGoogleId = payload.sub;
      verifiedAvatar = payload.picture || '';
    } else if (env.nodeEnv === 'production' && env.googleClientId && !idToken) {
      return res.status(400).json({
        success: false,
        message: 'Google ID token is required.'
      });
    }

    if (!verifiedEmail || !EMAIL_REGEX.test(String(verifiedEmail).trim())) {
      return res.status(400).json({
        success: false,
        message: 'A valid Google account email is required.'
      });
    }

    let user = await UserStore.findByEmail(verifiedEmail);
    if (!user) {
      user = await UserStore.createUser({
        name: verifiedName || String(verifiedEmail).split('@')[0],
        email: verifiedEmail,
        provider: 'google',
        googleId: verifiedGoogleId || `google_${crypto.randomUUID()}`,
        avatar: verifiedAvatar
      });
    } else {
      user = await UserStore.updateUser(user.id, {
        lastLoginAt: new Date().toISOString(),
        ...(verifiedGoogleId && !user.googleId ? { googleId: verifiedGoogleId } : {}),
        ...(verifiedAvatar && !user.avatar ? { avatar: verifiedAvatar } : {})
      });
    }

    const token = signAuthToken(user.id, Boolean(rememberMe));
    setAuthCookie(res, token, Boolean(rememberMe));

    res.status(200).json({
      success: true,
      message: 'Signed in with Google successfully.',
      token,
      rememberMe: Boolean(rememberMe),
      user: UserStore.sanitizeUser(user)
    });
  } catch (err) {
    next(err);
  }
};

exports.forgotPassword = async (req, res, next) => {
  try {
    const { email } = req.body || {};
    if (!email || !EMAIL_REGEX.test(String(email).trim())) {
      return res.status(400).json({
        success: false,
        message: 'Please enter a valid email address.'
      });
    }

    const user = await UserStore.findByEmail(email);
    const genericMessage =
      'If an account exists for that email, a secure password reset token has been generated.';

    if (!user) {
      return res.status(200).json({
        success: true,
        message: genericMessage
      });
    }

    const rawResetToken = crypto.randomBytes(24).toString('hex');
    const resetTokenHash = UserStore.hashToken(rawResetToken);
    const resetTokenExpiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();

    await UserStore.updateUser(user.id, {
      resetTokenHash,
      resetTokenExpiresAt
    });

    res.status(200).json({
      success: true,
      message: genericMessage,
      ...(env.nodeEnv !== 'production' ? { devResetToken: rawResetToken } : {})
    });
  } catch (err) {
    next(err);
  }
};

exports.resetPassword = async (req, res, next) => {
  try {
    const { token, newPassword } = req.body || {};
    if (!token || !String(token).trim()) {
      return res.status(400).json({
        success: false,
        message: 'Reset token is required.'
      });
    }

    const passwordErr = validatePasswordStrength(newPassword);
    if (passwordErr) {
      return res.status(400).json({
        success: false,
        message: passwordErr
      });
    }

    const user = await UserStore.findByResetToken(String(token).trim());
    if (!user) {
      return res.status(400).json({
        success: false,
        message: 'Invalid or expired reset token. Please request a new password reset.'
      });
    }

    await UserStore.setPassword(user.id, newPassword);

    res.status(200).json({
      success: true,
      message: 'Password updated securely. You can now sign in with your new password.'
    });
  } catch (err) {
    next(err);
  }
};

exports.getMe = async (req, res) => {
  res.status(200).json({
    success: true,
    user: req.user,
    session: req.authSession
  });
};

exports.updateVoice = async (req, res, next) => {
  try {
    const { voiceId } = req.body || {};
    const trimmed = typeof voiceId === 'string' ? voiceId.trim() : '';

    if (!isValidVoiceId(trimmed)) {
      return res.status(400).json({
        success: false,
        message: 'Please select a valid Rulax AI voice.'
      });
    }

    const updatedUser = await UserStore.updateUser(req.user.id, {
      voiceId: trimmed
    });

    if (!updatedUser) {
      return res.status(404).json({
        success: false,
        message: 'User account not found.'
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Voice preference saved.',
      user: updatedUser
    });
  } catch (err) {
    return next(err);
  }
};

exports.logout = async (req, res) => {
  res.clearCookie('rulax_token', {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.nodeEnv === 'production',
    path: '/'
  });
  res.status(200).json({
    success: true,
    message: 'Signed out securely.'
  });
};
