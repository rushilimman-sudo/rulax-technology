/**
 * Builds fresh, per-request date/time context so Rulax AI always knows the real current
 * date and never treats its March 2026 training cutoff as the present.
 */
function getCurrentTemporalContext(now = new Date()) {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');

  let timeZone = 'UTC';
  try {
    timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    timeZone = 'UTC';
  }

  return {
    isoTimestamp: now.toISOString(),
    dateIso: `${year}-${month}-${day}`,
    utcDateIso: now.toISOString().slice(0, 10),
    humanDate: now.toLocaleDateString('en-US', {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    }),
    humanTime: now.toLocaleTimeString('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true
    }),
    monthYear: now.toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'long'
    }),
    year,
    timeZone
  };
}

const TIME_SENSITIVE_QUERY_REGEX =
  /\b(search\s*(?:the\s*)?(?:web|internet|online)|look\s*up|latest|newest|current|currently|today|today's|right\s+now|this\s+(?:week|month|year)|recent|recently|up[- ]to[- ]date|real[- ]?time|live\s+(?:data|news|price|score|status|updates?)|news|headlines?|trending|updates?|what\s+happened|what(?:'s| is)\s+new|prices?|stock\s*prices?|stocks?|crypto|bitcoin|btc|eth|gold\s*rate|silver\s*rate|exchange\s*rate|weather|forecast|temperature|scores?|standings|who\s+won|winner|election|release\s*date|who\s+is\s+the\s+(?:current\s+)?(?:president|pm|prime\s+minister|ceo|leader)|fact[- ]check|202[6-9]|203\d)\b|https?:\/\/[^\s"'<>]+/i;

const LOCAL_DATE_TIME_ONLY_REGEX =
  /^\s*(?:what(?:'s|\s+is)?\s+(?:the\s+)?(?:current\s+)?(?:date|day|time|year|month)(?:\s+today)?|what\s+day\s+is\s+(?:it|today)|tell\s+me\s+(?:the\s+)?(?:date|time))\s*\??\s*$/i;

function isTimeSensitiveQuery(prompt) {
  return TIME_SENSITIVE_QUERY_REGEX.test(String(prompt || ''));
}

function isLocalDateTimeOnlyQuery(prompt) {
  return LOCAL_DATE_TIME_ONLY_REGEX.test(String(prompt || ''));
}

module.exports = {
  getCurrentTemporalContext,
  isTimeSensitiveQuery,
  isLocalDateTimeOnlyQuery
};
