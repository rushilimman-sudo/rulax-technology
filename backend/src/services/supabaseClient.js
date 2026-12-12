const { createClient } = require('@supabase/supabase-js');
const env = require('../config/env');

let cachedClient = null;
let cachedKey = '';
let testClientOverride;

/**
 * Returns true when Supabase URL and server-side secret key are configured
 * and local-store fallback is not explicitly forced.
 */
function isSupabaseConfigured() {
  if (testClientOverride !== undefined) {
    return Boolean(testClientOverride);
  }
  if (process.env.USE_LOCAL_STORE === 'true') {
    return false;
  }
  return Boolean(env.supabaseUrl && env.supabaseSecretKey);
}

/**
 * Returns a server-side Supabase client authenticated with the secret/service_role key.
 */
function getSupabaseAdmin() {
  if (testClientOverride !== undefined) {
    return testClientOverride;
  }
  if (!isSupabaseConfigured()) {
    return null;
  }

  const cacheSignature = `${env.supabaseUrl}::${env.supabaseSecretKey}`;
  if (cachedClient && cachedKey === cacheSignature) {
    return cachedClient;
  }

  cachedClient = createClient(env.supabaseUrl, env.supabaseSecretKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false
    }
  });
  cachedKey = cacheSignature;
  return cachedClient;
}

/**
 * Test hook to inject or clear a mock Supabase client.
 */
function _setSupabaseClientForTests(client) {
  testClientOverride = client;
}

module.exports = {
  isSupabaseConfigured,
  getSupabaseAdmin,
  _setSupabaseClientForTests
};
