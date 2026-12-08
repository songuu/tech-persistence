'use strict';

/**
 * Dual-surface Gemini hook registry:
 *  1. Google Antigravity (`plugin.json` + root `hooks.json`):
 *     top-level hook namespace object -> SessionStart, PreInvocation, PreToolUse, PostToolUse, Stop
 *     (timeouts in integer seconds, relative `./hooks/gemini-hook-adapter.js` cwd = plugin root).
 *  2. Gemini CLI (`gemini-extension.json` + `hooks/hooks.json` or `.gemini/settings.json`):
 *     `{ "hooks": { SessionStart, BeforeAgent, BeforeTool, AfterTool, AfterAgent, SessionEnd } }`
 *     (timeouts in milliseconds, `${extensionPath}/hooks/gemini-hook-adapter.js`).
 */

const ANTIGRAVITY_HOOK_NAMESPACE = 'tech-persistence';
const DEFAULT_ANTIGRAVITY_ADAPTER_REL = './hooks/gemini-hook-adapter.js';
const DEFAULT_GEMINI_CLI_ROOT_EXPR = '${extensionPath}';

const ANTIGRAVITY_EVENTS = Object.freeze([
  Object.freeze({ event: 'SessionStart', grouped: false, timeoutSeconds: 5 }),
  Object.freeze({ event: 'PreInvocation', grouped: false, timeoutSeconds: 5 }),
  Object.freeze({ event: 'PreToolUse', grouped: true, matcher: '*', timeoutSeconds: 3 }),
  Object.freeze({ event: 'PostToolUse', grouped: true, matcher: '*', timeoutSeconds: 3 }),
  Object.freeze({ event: 'Stop', grouped: false, timeoutSeconds: 5 }),
]);

const GEMINI_CLI_EVENTS = Object.freeze([
  Object.freeze({ event: 'SessionStart', name: 'tp-session-start', timeoutMs: 5000 }),
  Object.freeze({ event: 'BeforeAgent', name: 'tp-before-agent', timeoutMs: 5000 }),
  Object.freeze({ event: 'BeforeTool', name: 'tp-before-tool', matcher: '*', timeoutMs: 3000 }),
  Object.freeze({ event: 'AfterTool', name: 'tp-after-tool', matcher: '*', timeoutMs: 3000 }),
  Object.freeze({ event: 'AfterAgent', name: 'tp-after-agent', timeoutMs: 5000 }),
  Object.freeze({ event: 'SessionEnd', name: 'tp-session-end', timeoutMs: 3000 }),
]);

function buildAntigravityCommand(adapterExpr, event) {
  const normalized = String(adapterExpr || DEFAULT_ANTIGRAVITY_ADAPTER_REL).replace(/\\/g, '/');
  return `node "${normalized}" ${event}`;
}

function buildAntigravityPluginHookConfig(options = {}) {
  const namespace = options.namespace || ANTIGRAVITY_HOOK_NAMESPACE;
  const adapterPath = options.adapterPath || DEFAULT_ANTIGRAVITY_ADAPTER_REL;
  const spec = {};

  for (const item of ANTIGRAVITY_EVENTS) {
    const handler = {
      type: 'command',
      command: buildAntigravityCommand(adapterPath, item.event),
      timeout: item.timeoutSeconds,
    };
    if (item.grouped) {
      spec[item.event] = [
        {
          matcher: item.matcher,
          hooks: [handler],
        },
      ];
    } else {
      spec[item.event] = [handler];
    }
  }

  return { [namespace]: spec };
}

function buildGeminiCliCommand(rootExpr, event) {
  const normalizedRoot = String(rootExpr || DEFAULT_GEMINI_CLI_ROOT_EXPR).replace(/\\/g, '/').replace(/\/+$/, '');
  return `node "${normalizedRoot}/hooks/gemini-hook-adapter.js" ${event}`;
}

function buildGeminiCliHookConfig(options = {}) {
  const rootExpr = options.extensionRootExpr || DEFAULT_GEMINI_CLI_ROOT_EXPR;
  const hooks = {};

  for (const item of GEMINI_CLI_EVENTS) {
    const group = {
      ...(item.matcher ? { matcher: item.matcher } : {}),
      hooks: [
        {
          name: item.name,
          type: 'command',
          command: buildGeminiCliCommand(rootExpr, item.event),
          timeout: item.timeoutMs,
        },
      ],
    };
    hooks[item.event] = [group];
  }

  return { hooks };
}

module.exports = {
  ANTIGRAVITY_EVENTS,
  ANTIGRAVITY_HOOK_NAMESPACE,
  DEFAULT_ANTIGRAVITY_ADAPTER_REL,
  DEFAULT_GEMINI_CLI_ROOT_EXPR,
  GEMINI_CLI_EVENTS,
  buildAntigravityCommand,
  buildAntigravityPluginHookConfig,
  buildGeminiCliCommand,
  buildGeminiCliHookConfig,
};
