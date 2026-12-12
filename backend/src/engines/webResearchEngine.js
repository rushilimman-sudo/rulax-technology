const { generateTurnFromContents } = require('../services/geminiService');
const { getCurrentTemporalContext } = require('../utils/temporalContext');

const MAX_QUERY_LENGTH = 500;
const URL_PATTERN = /https?:\/\/[^\s"'<>]+/gi;

const RESEARCH_SYSTEM_INSTRUCTION = [
  'You are the Rulax AI Web Research Engine.',
  'Use live web search grounding to answer the query accurately with the latest available information.',
  'Always distinguish verified facts supported by retrieved web sources from uncertain, unverified, or conflicting claims.',
  'Format your response cleanly with:',
  '1. Concise Summary',
  '2. Verified Findings (backed by sources, noting dates where relevant)',
  '3. Uncertain or Unverified Notes (if any gaps or conflicting reports exist; state "None identified" if fully verified).'
].join('\n');

function extractSourcesFromGrounding(groundingMetadata) {
  if (!groundingMetadata || typeof groundingMetadata !== 'object') {
    return { sources: [], searchQueries: [] };
  }

  const seen = new Set();
  const sources = [];
  const chunks = Array.isArray(groundingMetadata.groundingChunks)
    ? groundingMetadata.groundingChunks
    : [];

  for (const chunk of chunks) {
    const web = chunk?.web;
    const url = typeof web?.uri === 'string' ? web.uri.trim() : '';
    if (!url || seen.has(url)) continue;
    seen.add(url);
    sources.push({
      title: (typeof web?.title === 'string' && web.title.trim()) || url,
      url
    });
  }

  const searchQueries = Array.isArray(groundingMetadata.webSearchQueries)
    ? groundingMetadata.webSearchQueries.filter((q) => typeof q === 'string' && q.trim())
    : [];

  return { sources: sources.slice(0, 10), searchQueries: searchQueries.slice(0, 6) };
}

/**
 * Live Internet Research Engine powered by Google Search grounding and URL context.
 */
const WebResearchEngine = {
  extractSourcesFromGrounding,

  async research({ query, mode = 'research', urls = [] } = {}) {
    const cleanQuery = String(query || '').trim();
    if (!cleanQuery) {
      const err = new Error('A research query is required.');
      err.statusCode = 400;
      throw err;
    }
    if (cleanQuery.length > MAX_QUERY_LENGTH) {
      const err = new Error(`Research query must be ${MAX_QUERY_LENGTH} characters or fewer.`);
      err.statusCode = 400;
      throw err;
    }

    const detectedUrls = cleanQuery.match(URL_PATTERN) || [];
    const explicitUrls = Array.isArray(urls)
      ? urls.filter((u) => typeof u === 'string' && /^https?:\/\//i.test(u.trim()))
      : [];
    const allUrls = [...new Set([...explicitUrls, ...detectedUrls])].slice(0, 4);

    const tools = [{ googleSearch: {} }];
    if (allUrls.length > 0) {
      tools.push({ urlContext: {} });
    }

    const temporal = getCurrentTemporalContext();
    const systemInstruction = [
      RESEARCH_SYSTEM_INSTRUCTION,
      `Current Date: ${temporal.humanDate} (${temporal.dateIso}, ${temporal.timeZone}).`,
      `Prioritize the most current, up-to-date sources as of ${temporal.dateIso} and never treat outdated March 2026 or pre-cutoff figures as current when newer data exists.`
    ].join('\n');

    const promptText =
      mode === 'compare'
        ? `As of ${temporal.humanDate} (${temporal.dateIso}), compare multiple reputable current sources on: ${cleanQuery}\nHighlight consensus, differences, dates, and any unverified claims.`
        : mode === 'fact_check'
        ? `As of ${temporal.humanDate} (${temporal.dateIso}), verify the following claim using current sources: ${cleanQuery}\nClearly separate verified facts from uncertain or unsupported claims.`
        : `As of ${temporal.humanDate} (${temporal.dateIso}), research the following topic using the most current web sources: ${cleanQuery}${
            allUrls.length ? `\nAlso inspect these URLs: ${allUrls.join(', ')}` : ''
          }`;

    const turn = await generateTurnFromContents(
      [{ role: 'user', parts: [{ text: promptText }] }],
      {
        tools,
        systemInstruction,
        maxOutputTokens: 1024,
        temperature: 0.3,
        timeoutMs: 18000
      }
    );

    const { sources, searchQueries } = extractSourcesFromGrounding(turn.groundingMetadata);
    const hasGrounding = sources.length > 0 || searchQueries.length > 0;

    return {
      query: cleanQuery,
      mode,
      summary: turn.reply,
      sources,
      searchQueries,
      verificationStatus: hasGrounding ? 'grounded_with_sources' : 'unverified_no_grounding_sources',
      model: turn.model
    };
  }
};

module.exports = WebResearchEngine;
