const SENSITIVE_KEY_PATTERN =
  /(password|passcode|secret|token|apikey|api_key|authorization|cookie|credential|private_?key|cvv|card_?number|pin|ssn|reset_?token)/i;

const SECRET_VALUE_PATTERNS = [
  { regex: /Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, replacement: 'Bearer [REDACTED]' },
  { regex: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}\b/g, replacement: '[REDACTED_JWT]' },
  { regex: /\bAIza[0-9A-Za-z\-_]{20,}\b/g, replacement: '[REDACTED_API_KEY]' },
  { regex: /\bsk-[A-Za-z0-9\-_]{16,}\b/g, replacement: '[REDACTED_SECRET_KEY]' },
  { regex: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g, replacement: '[REDACTED_GITHUB_TOKEN]' },
  { regex: /\b\d{3}-\d{2}-\d{4}\b/g, replacement: '[REDACTED_SSN]' },
  { regex: /\b(?:\d[ -]*?){13,16}\b/g, replacement: '[REDACTED_CARD]' }
];

const EXPLICIT_SECRET_INTENT_PATTERN =
  /\b(my\s+password\s+is|password\s*[:=]|passcode\s*[:=]|pin\s*[:=]|api[_\s-]?key\s*[:=]|secret[_\s-]?key\s*[:=]|private[_\s-]?key|cvv\s*[:=]|credit\s*card\s*(?:number)?\s*[:=]|ssn\s*[:=]|social\s*security)\b/i;

function containsSensitiveSecret(input) {
  const text = String(input || '');
  if (!text.trim()) return false;
  if (EXPLICIT_SECRET_INTENT_PATTERN.test(text)) return true;
  return SECRET_VALUE_PATTERNS.some(({ regex }) => {
    regex.lastIndex = 0;
    return regex.test(text);
  });
}

function redactString(input) {
  let out = String(input);
  for (const { regex, replacement } of SECRET_VALUE_PATTERNS) {
    out = out.replace(regex, replacement);
  }
  return out;
}

/**
 * Recursively redacts credential-like keys and secret-like string values
 * so private credentials are never exposed in logs, tool outputs, or responses.
 */
function redactSensitiveData(value, depth = 0) {
  if (depth > 8) return '[TRUNCATED]';
  if (value === null || value === undefined) return value;

  if (typeof value === 'string') {
    return redactString(value);
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactSensitiveData(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out = {};
    for (const [key, val] of Object.entries(value)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        out[key] = '[REDACTED]';
      } else {
        out[key] = redactSensitiveData(val, depth + 1);
      }
    }
    return out;
  }
  return String(value);
}

/**
 * Returns only non-secret user identity metadata for tool execution contexts.
 */
function sanitizeUserForTool(user) {
  if (!user || !user.id) return null;
  return {
    id: user.id,
    name: user.name || 'User',
    email: user.email || '',
    role: user.role || 'Member',
    provider: user.provider || 'local'
  };
}

/**
 * Centralized JSON-schema-style validator for registered tool arguments.
 */
function validateAgainstSchema(args, schema = {}) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) {
    return { valid: false, message: 'Tool arguments must be an object.' };
  }

  const properties = schema.properties || {};
  const required = Array.isArray(schema.required) ? schema.required : [];

  for (const reqKey of required) {
    const val = args[reqKey];
    if (val === undefined || val === null || (typeof val === 'string' && !val.trim())) {
      return { valid: false, message: `Missing required parameter "${reqKey}".` };
    }
  }

  const cleaned = {};
  for (const [key, propSchema] of Object.entries(properties)) {
    if (args[key] === undefined) continue;
    const val = args[key];

    if (propSchema.type === 'string') {
      if (typeof val !== 'string') {
        return { valid: false, message: `Parameter "${key}" must be a string.` };
      }
      const trimmed = val.trim();
      if (propSchema.maxLength && trimmed.length > propSchema.maxLength) {
        return {
          valid: false,
          message: `Parameter "${key}" exceeds maximum length of ${propSchema.maxLength}.`
        };
      }
      if (Array.isArray(propSchema.enum) && !propSchema.enum.includes(trimmed)) {
        return {
          valid: false,
          message: `Parameter "${key}" must be one of: ${propSchema.enum.join(', ')}.`
        };
      }
      cleaned[key] = trimmed;
    } else if (propSchema.type === 'number') {
      const num = Number(val);
      if (!Number.isFinite(num)) {
        return { valid: false, message: `Parameter "${key}" must be a valid number.` };
      }
      if (typeof propSchema.minimum === 'number' && num < propSchema.minimum) {
        return {
          valid: false,
          message: `Parameter "${key}" must be at least ${propSchema.minimum}.`
        };
      }
      cleaned[key] = num;
    } else if (propSchema.type === 'boolean') {
      if (typeof val !== 'boolean') {
        return { valid: false, message: `Parameter "${key}" must be a boolean.` };
      }
      cleaned[key] = val;
    } else if (propSchema.type === 'array') {
      if (!Array.isArray(val)) {
        return { valid: false, message: `Parameter "${key}" must be an array.` };
      }
      cleaned[key] = val.slice(0, propSchema.maxItems || 25);
    } else {
      cleaned[key] = val;
    }
  }

  return { valid: true, args: cleaned };
}

module.exports = {
  redactSensitiveData,
  containsSensitiveSecret,
  sanitizeUserForTool,
  validateAgainstSchema
};
