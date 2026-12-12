const { buildContents, generateTurnFromContents } = require('../geminiService');
const { getGeminiFunctionDeclarations } = require('./toolRegistry');
const ActionManager = require('./actionManager');
const { redactSensitiveData } = require('./securityUtils');
const ReasoningEngine = require('../../engines/reasoningEngine');
const VisionEngine = require('../../engines/visionEngine');
const WebResearchEngine = require('../../engines/webResearchEngine');
const { isLocalDateTimeOnlyQuery } = require('../../utils/temporalContext');

const MAX_TOOL_ROUNDS = 4;

const MARCH_2026_CUTOFF_REGEX =
  /\b(?:march\s+2026|knowledge\s+cutoff|cutoff\s+(?:is|in)\s+march|as\s+of\s+march\s+2026)\b/i;

const UNCONFIRMED_EXECUTION_CLAIM_REGEX =
  /\b(i(?:'ve| have) (?:sent|emailed|messaged|deleted|removed|erased|paid|purchased|transferred|shared|changed your security|updated your security|created (?:the )?document|saved (?:the )?draft|organized|opened|launched|installed|adjusted|muted|unmuted|set the volume|locked|modified|paired|unpaired|connected(?: to)?|disconnected(?: from)?|turned (?:on|off) bluetooth)|(?:email|message|payment|purchase|transfer|deletion|bluetooth(?: device)?) (?:has been |was )?(?:sent|completed|processed|confirmed|deleted|executed|paired|unpaired|connected|disconnected)|successfully (?:sent|deleted|paid|purchased|shared|changed security|updated security|opened|launched|installed|adjusted|muted|unmuted|locked|modified|paired|unpaired|connected|disconnected))\b/i;

function buildGroundedFallbackReply({ actions, pendingActions, blockedActions }) {
  if (pendingActions.length > 0) {
    const first = pendingActions[0];
    return `I've paused "${first.explanation?.title || first.displayName}" because it requires your explicit permission. Please review the details and choose Approve or Deny.`;
  }
  if (blockedActions.length > 0) {
    return blockedActions[0].message || 'That action could not be completed due to permission or authentication requirements.';
  }
  if (actions.length > 0) {
    return actions.map((a) => a.summary).filter(Boolean).join(' ');
  }
  return 'I am ready to help. Please let me know what you would like me to do.';
}

/**
 * Prevents Rulax AI from falsely claiming an action succeeded unless a connected tool
 * explicitly confirmed completion.
 */
function verifyActionTruthfulness(replyText, { actions, pendingActions, blockedActions }) {
  const safeReply = redactSensitiveData(String(replyText || '').trim());
  const hasConfirmedExecution = actions.some((a) => a.confirmed === true);

  if (pendingActions.length > 0) {
    const mentionsPauseOrApproval = /(approv|confirm|permission|paus|allow|deny|review)/i.test(safeReply);
    if (!mentionsPauseOrApproval || UNCONFIRMED_EXECUTION_CLAIM_REGEX.test(safeReply)) {
      const first = pendingActions[0];
      return `I've paused "${first.explanation?.title || first.displayName}". ${first.explanation?.summary || ''} Please click Approve or Deny to proceed.`;
    }
    return safeReply;
  }

  if (!hasConfirmedExecution && blockedActions.length > 0) {
    const firstBlocked = blockedActions[0];
    if (!safeReply || UNCONFIRMED_EXECUTION_CLAIM_REGEX.test(safeReply)) {
      return firstBlocked.message || 'That action was not executed because permission or authentication is required.';
    }
    return safeReply;
  }

  if (!hasConfirmedExecution && UNCONFIRMED_EXECUTION_CLAIM_REGEX.test(safeReply)) {
    return 'I did not perform that action because no connected tool confirmed execution. Please sign in and provide the action details if you want me to proceed.';
  }

  return safeReply;
}

/**
 * Orchestrates a conversational + multimodal + autonomous tool-calling turn through
 * the ReasoningEngine and centralized ActionManager.
 */
async function handleAssistantTurn({
  prompt,
  history = [],
  user = null,
  sessionId = null,
  attachments = [],
  domainHint = null
}) {
  const normalizedAttachments = VisionEngine.normalizeAttachments(attachments);
  const reasoningContext = await ReasoningEngine.prepareTurnContext({
    prompt,
    user,
    sessionId,
    attachments: normalizedAttachments,
    domainHint
  });

  const allDeclarations = getGeminiFunctionDeclarations();
  const declarations = user?.id
    ? allDeclarations
    : allDeclarations.filter((decl) => decl.name !== 'web_research');
  const useGoogleSearch = Boolean(reasoningContext.needsLiveResearch && !isLocalDateTimeOnlyQuery(prompt));
  let tools = [
    { functionDeclarations: declarations },
    ...(useGoogleSearch ? [{ googleSearch: {} }] : [])
  ];
  let googleSearchFailed = false;
  const workingContents = buildContents(prompt, history, normalizedAttachments);

  const actions = [];
  const pendingActions = [];
  const blockedActions = [];
  const clientEffects = [];
  const sources = [];
  const seenSourceUrls = new Set();

  const appendSources = (list) => {
    if (!Array.isArray(list)) return;
    for (const src of list) {
      if (src?.url && !seenSourceUrls.has(src.url)) {
        seenSourceUrls.add(src.url);
        sources.push(src);
      }
    }
  };

  let finalReply = '';
  let usedModel = null;

  for (let round = 0; round < MAX_TOOL_ROUNDS; round += 1) {
    const turnOptions = {
      tools,
      systemInstruction: reasoningContext.systemInstruction,
      maxOutputTokens: reasoningContext.maxOutputTokens,
      timeoutMs: normalizedAttachments.length > 0
        ? 20000
        : reasoningContext.needsLiveResearch
        ? 18000
        : 12000
    };
    let turn;
    try {
      turn = await generateTurnFromContents(workingContents, turnOptions);
    } catch (err) {
      const hasGoogleSearch = Array.isArray(tools) && tools.some((t) => Boolean(t?.googleSearch));
      if (hasGoogleSearch && (err?.upstreamStatus === 429 || err?.upstreamStatus === 400 || err?.upstreamStatus === 403)) {
        // Fall back to functionDeclarations-only when Search grounding quota or access fails
        googleSearchFailed = true;
        tools = [{ functionDeclarations: declarations }];
        turn = await generateTurnFromContents(workingContents, {
          ...turnOptions,
          tools
        });
      } else {
        throw err;
      }
    }
    usedModel = turn.model;

    let turnHasGrounding = false;
    if (turn.groundingMetadata) {
      const grounded = WebResearchEngine.extractSourcesFromGrounding(turn.groundingMetadata);
      appendSources(grounded.sources);
      turnHasGrounding = grounded.sources.length > 0 || grounded.searchQueries.length > 0;
    }

    if (!turn.functionCalls || turn.functionCalls.length === 0) {
      finalReply = turn.reply;

      const shouldForceLiveResearch =
        round === 0 &&
        !googleSearchFailed &&
        !turnHasGrounding &&
        sources.length === 0 &&
        normalizedAttachments.length === 0 &&
        (MARCH_2026_CUTOFF_REGEX.test(finalReply) ||
          (reasoningContext.needsLiveResearch && !isLocalDateTimeOnlyQuery(prompt)));

      if (shouldForceLiveResearch) {
        try {
          const research = await WebResearchEngine.research({
            query: String(prompt || '').slice(0, 500),
            mode: 'research'
          });
          if (research && (research.sources.length > 0 || research.searchQueries.length > 0) && research.summary) {
            finalReply = research.summary;
            appendSources(research.sources);
            usedModel = research.model || usedModel;
          }
        } catch {
          // Keep primary turn reply if fallback research call fails.
        }
      }
      break;
    }

    workingContents.push({
      role: 'model',
      parts: turn.rawParts
    });

    const responseParts = [];
    for (const fc of turn.functionCalls) {
      const result = await ActionManager.requestAction({
        user,
        sessionId,
        toolName: fc.name,
        args: fc.args || {},
        source: 'ai_assistant'
      });

      if (result.status === 'executed' && result.confirmed) {
        actions.push({
          toolName: result.toolName,
          displayName: result.displayName,
          category: result.category,
          riskLevel: result.riskLevel,
          autonomous: result.autonomous,
          confirmed: true,
          summary: result.summary,
          receipt: result.receipt
        });
        if (result.receipt?.data?.clientEffect) {
          clientEffects.push(result.receipt.data.clientEffect);
        }
        if (Array.isArray(result.receipt?.data?.sources)) {
          appendSources(result.receipt.data.sources);
        }
      } else if (result.status === 'pending_approval' && result.pendingAction) {
        pendingActions.push(result.pendingAction);
      } else {
        blockedActions.push({
          toolName: fc.name,
          status: result.status,
          message: result.message
        });
      }

      responseParts.push({
        functionResponse: {
          name: fc.name,
          response: redactSensitiveData(result)
        }
      });
    }

    workingContents.push({
      role: 'user',
      parts: responseParts
    });
  }

  if (!finalReply) {
    finalReply = buildGroundedFallbackReply({ actions, pendingActions, blockedActions });
  }

  const verifiedReply = verifyActionTruthfulness(finalReply, {
    actions,
    pendingActions,
    blockedActions
  });

  return {
    reply: verifiedReply,
    model: usedModel,
    domain: reasoningContext.domain,
    actions,
    pendingActions,
    blockedActions,
    clientEffects,
    sources,
    attachmentsAnalyzed: normalizedAttachments.map(({ name, mimeType, kind, sizeBytes }) => ({
      name,
      mimeType,
      kind,
      sizeBytes
    }))
  };
}

module.exports = {
  handleAssistantTurn,
  verifyActionTruthfulness
};
