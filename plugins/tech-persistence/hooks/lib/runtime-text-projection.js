'use strict';

/**
 * runtime-text-projection.js — Single word-boundary-safe text transformer
 * for projecting canonical Claude-authored Markdown assets to Codex and Gemini
 * (Gemini CLI + Google Antigravity) without corrupting `.claude-plugin`,
 * mixed-case `.Codex` / `.Gemini`, or cross-provider `agent-loop` provenance.
 */

function normalizeLf(value) {
  return String(value).replace(/\r\n/g, '\n');
}

const CODEX_REPLACEMENTS = Object.freeze([
  [/在 Claude Code runtime 下/g, '在支持 Agent spawn 的 runtime 下'],
  [/Claude Code runtime 下/g, '支持 Agent spawn 的 runtime 下'],
  [/仅对 Claude Code runtime 生效/g, '仅对支持 Agent spawn 的 runtime 生效'],
  [/Claude Code SlashCommand/g, 'non-Codex slash command'],
  [/CLAUDE\.md \/ AGENTS\.md/g, 'runtime instruction docs'],
  [/CLAUDE\.md \+ AGENTS\.md/g, 'runtime instruction docs'],
  [/CLAUDE-solutions-index/g, 'AGENTS-solutions-index'],
  [/node scripts\/archive-claude-solutions-index\.js/g, 'node scripts/archive-claude-solutions-index.js --claude-md AGENTS.md'],
  [/~\/\.claude\/homunculus/g, '~/.codex/homunculus'],
  [/~\/\.claude\/CLAUDE\.md/g, '~/.codex/AGENTS.md'],
  [/~\/\.claude\/rules/g, '~/.codex/rules'],
  [/~\/\.claude\/commands/g, '~/.codex/commands'],
  [/~\/\.claude\/skills/g, '~/.codex/skills'],
  [/CLAUDE_PROJECT_DIR/g, 'CODEX_PROJECT_DIR'],
  [/CLAUDE\.md/g, 'AGENTS.md'],
  [/\.claude\/commands/g, '.codex/commands'],
  [/\.claude\/skills/g, '.codex/skills'],
  [/\.claude\/rules/g, '.codex/rules'],
  [/\.claude\/plans/g, '.codex/plans'],
  [/\.claude\/agents/g, '.codex/agents'],
  [/\.claude\//g, '.codex/'],
  [/(?<![A-Za-z0-9_-])\.claude(?![A-Za-z0-9_-])/g, '.codex'],
  [/Claude Code/g, 'Codex'],
  [/Claude/g, 'Codex'],
]);

const GEMINI_REPLACEMENTS = Object.freeze([
  [/在 Claude Code runtime 下/g, '在支持 Subagent spawn 的 runtime 下'],
  [/Claude Code runtime 下/g, '支持 Subagent spawn 的 runtime 下'],
  [/仅对 Claude Code runtime 生效/g, '仅对支持 Subagent spawn 的 runtime 生效'],
  [/Claude Code SlashCommand/g, 'Gemini slash command / skill'],
  [/CLAUDE\.md \/ AGENTS\.md/g, 'GEMINI.md / AGENTS.md'],
  [/CLAUDE\.md \+ AGENTS\.md/g, 'GEMINI.md + AGENTS.md'],
  [/CLAUDE-solutions-index/g, 'GEMINI-solutions-index'],
  [/node scripts\/archive-claude-solutions-index\.js/g, 'node scripts/archive-claude-solutions-index.js --claude-md GEMINI.md'],
  [/~\/\.claude\/homunculus/g, '~/.gemini/homunculus'],
  [/~\/\.claude\/CLAUDE\.md/g, '~/.gemini/GEMINI.md'],
  [/~\/\.claude\/rules/g, '~/.gemini/rules'],
  [/~\/\.claude\/commands/g, '~/.gemini/commands'],
  [/~\/\.claude\/skills/g, '~/.gemini/skills'],
  [/CLAUDE_PROJECT_DIR/g, 'GEMINI_PROJECT_DIR'],
  [/CLAUDE\.md/g, 'GEMINI.md'],
  [/\.claude\/commands/g, '.gemini/commands'],
  [/\.claude\/skills/g, '.gemini/skills'],
  [/\.claude\/rules/g, '.gemini/rules'],
  [/\.claude\/plans/g, '.gemini/plans'],
  [/\.claude\/agents/g, '.gemini/agents'],
  [/\.claude\//g, '.gemini/'],
  [/(?<![A-Za-z0-9_-])\.claude(?![A-Za-z0-9_-])/g, '.gemini'],
  [/Claude Code/g, 'Gemini'],
  [/Claude/g, 'Gemini'],
]);

function applyReplacements(text, table) {
  return table.reduce((acc, [pattern, replacement]) => acc.replace(pattern, replacement), String(text));
}

function isProvenanceProtectedCommand(name) {
  const normalized = String(name || '').trim().replace(/\.md$/i, '');
  return normalized === 'agent-loop';
}

function convertCodexText(text, options = {}) {
  if (options.preserveProviderProvenance || isProvenanceProtectedCommand(options.commandName)) {
    return normalizeLf(text);
  }
  return applyReplacements(text, CODEX_REPLACEMENTS);
}

function convertGeminiText(text, options = {}) {
  if (options.preserveProviderProvenance || isProvenanceProtectedCommand(options.commandName)) {
    return normalizeLf(text);
  }
  return applyReplacements(text, GEMINI_REPLACEMENTS);
}

function convertRuntimeText(text, runtime, options = {}) {
  const target = String(runtime || 'claude').trim().toLowerCase();
  if (target === 'codex') return convertCodexText(text, options);
  if (target === 'gemini') return convertGeminiText(text, options);
  return normalizeLf(text);
}

function isGeneratedBroken(raw) {
  if (!raw) return false;
  const text = Buffer.isBuffer(raw) ? raw.toString('utf8') : String(raw);
  return /Codex\.md|\.Codex|~\/\.Codex|Gemini\.md|\.Gemini|~\/\.Gemini|锛|銆|鏋|绛|璁|鍐|鐨|涓€/.test(text);
}

module.exports = {
  CODEX_REPLACEMENTS,
  GEMINI_REPLACEMENTS,
  convertCodexText,
  convertGeminiText,
  convertRuntimeText,
  isGeneratedBroken,
  isProvenanceProtectedCommand,
  normalizeLf,
};
