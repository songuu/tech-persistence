#!/usr/bin/env node
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = path.resolve(__dirname, '..');
const pluginRoot = path.join(root, 'plugins', 'tech-persistence');
const {
  commandToSkill,
  copyCodexAgents,
  normalizeLf,
  transform: transformForCodex,
  utilityScripts,
} = require(path.join(
  pluginRoot,
  'scripts',
  'build-codex-plugin.js'
));
const {
  HOOK_TARGETS,
  buildPluginHookConfig,
  getHookEventNames,
  getHookScriptNames,
} = require('./lib/hook-registry');
const {
  CODEX_HOOK_MAX_TIMEOUT_SECONDS,
  CODEX_HOOK_TIMEOUT_UNIT,
  buildCodexPluginHookConfig,
  getCodexHookScriptNames,
} = require('./lib/codex-hook-registry');
const {
  checkClaudeManifest,
  extractMcpToolNames,
  buildMcpFqNames,
  findOverlongMcpNames,
  MCP_FQ_NAME_MAX,
} = require('./plugin-manifest-checks');

function listTopLevelMarkdownNames(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
    .map((entry) => entry.name)
    .sort();
}

function listTopLevelJsNames(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.js'))
    .map((entry) => entry.name)
    .sort();
}

function listTopLevelJsonNames(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
    .map((entry) => entry.name)
    .sort();
}

function listSkillNames(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && fs.existsSync(path.join(dir, entry.name, 'SKILL.md')))
    .map((entry) => entry.name)
    .sort();
}

const expectedCommands = listTopLevelMarkdownNames(path.join(root, 'user-level', 'commands'));
const expectedSkills = listSkillNames(path.join(root, 'user-level', 'skills'));
const expectedCommandSkills = expectedCommands.map((name) => path.basename(name, '.md'));
const expectedClaudeSkills = Array.from(new Set([...expectedSkills, ...expectedCommandSkills])).sort();
const expectedCodexSkills = Array.from(new Set([...expectedSkills, ...expectedCommandSkills])).sort();
const expectedClaudeAgents = ['claude-explorer.md', 'claude-implementer.md', 'claude-reviewer.md'];
const expectedCodexAgents = ['explorer.toml', 'implementer.toml', 'reviewer.toml'];
const expectedHookScripts = getHookScriptNames(HOOK_TARGETS.PLUGIN_RUNTIME);
const expectedCodexHookScripts = getCodexHookScriptNames();
const expectedCodexHookLibs = listTopLevelJsNames(path.join(root, 'scripts', 'lib'));
const expectedHookLibs = expectedCodexHookLibs.filter((name) => !name.startsWith('codex-'));
const nativeOverrideSkills = ['caveman', 'caveman-help', 'compound', 'continuous-learning', 'memory', 'plan', 'prototype-workflow', 'review', 'sprint', 'test-strategy', 'think', 'work'];
const codexSprintGeneratedFiles = Object.freeze({
  'runtime/codex-active-sprint-state.js': path.join(root, 'scripts', 'codex-active-sprint-state.js'),
  'runtime/lib/codex-active-sprint.js': path.join(root, 'scripts', 'lib', 'codex-active-sprint.js'),
});
const codexProviderContractSnippets = Object.freeze({
  caveman: Object.freeze(['This mode is opt-in', 'SessionStart never activates it']),
  'caveman-help': Object.freeze(['does not auto-activate caveman']),
  'continuous-learning': Object.freeze([
    'receipt keyed only by native `session_id` + `turn_id` + hook',
    'never treat the assistant message as task success',
    'TP_SELF_LEARNING_CONTROL_V1:',
    'live candidate hash',
    'same locked journal transaction',
    'Exact same-turn replay',
    'Generic Agent, MCP, or',
  ]),
  memory: Object.freeze(['SessionStart does not inject']),
});
const codexForbiddenStartupClaims = Object.freeze([
  'Set `"off"` to disable auto-activation on session start',
  'SessionStart 只注入 `MEMORY.md`',
  'SessionStart 默认只注入 `MEMORY.md`',
  'SessionStart hooks inject caveman mode',
]);

function fail(message) {
  console.error(`[FAIL] ${message}`);
  process.exitCode = 1;
}

function ok(message) {
  console.log(`[OK] ${message}`);
}

function validateRunHookWrapper(file, label, options = {}) {
  if (!isFile(file, label)) return;
  const content = fs.readFileSync(file, 'utf8');
  const sharedAllowlist = Array.from(new Set([
    ...expectedHookScripts,
    ...expectedCodexHookScripts,
  ])).sort();
  const expectedAllowlist = options.codex === true
    ? sharedAllowlist
    : sharedAllowlist.filter((name) => name !== 'codex-transcript-outbox.js');
  const allowlistMatch = content.match(
    /const ALLOWED_SCRIPT_NAMES = new Set\((\[[^\r\n]+\])\);/
  );
  let actualAllowlist = null;
  try {
    actualAllowlist = allowlistMatch ? JSON.parse(allowlistMatch[1]) : null;
  } catch (_) {}
  if (!Array.isArray(actualAllowlist)
      || JSON.stringify([...new Set(actualAllowlist)].sort()) !== JSON.stringify(expectedAllowlist)
      || actualAllowlist.length !== expectedAllowlist.length) {
    fail(`${label} must declare the exact managed hook script allowlist`);
  }
  if (!content.includes('ALLOWED_SCRIPT_NAMES.has(scriptName)')) {
    fail(`${label} must reject scriptName values outside the exact allowlist`);
  }
  const allowlistCheck = content.indexOf('ALLOWED_SCRIPT_NAMES.has(scriptName)');
  const pathResolution = content.indexOf('path.join(__dirname, scriptName)');
  if (allowlistCheck < 0 || pathResolution < 0 || allowlistCheck > pathResolution) {
    fail(`${label} must validate scriptName before resolving the child path`);
  }
  if (!/stdio:\s*\[\s*['"]inherit['"]\s*,\s*['"]pipe['"]\s*,\s*['"]pipe['"]\s*\]/.test(content)) {
    fail(`${label} must capture child stdout/stderr while preserving stdin`);
  }
  if (content.includes('result.stderr')
      || content.includes('result.error.message')
      || /stdio:\s*['"]inherit['"]/.test(content)) {
    fail(`${label} must never forward child raw stderr or raw launch errors`);
  }
  const diagnosticBound = content.match(/const DIAGNOSTIC_MAX_BYTES = (\d+);/);
  if (!diagnosticBound || Number(diagnosticBound[1]) < 1 || Number(diagnosticBound[1]) > 512) {
    fail(`${label} must bound fixed wrapper diagnostics to at most 512 bytes`);
  }
  for (const code of ['SCRIPT_NOT_ALLOWED', 'SPAWN_FAILED', 'CHILD_FAILED', 'WRAPPER_FAILED', 'HANDOFF_PATH_BLOCKED']) {
    if (!content.includes(`'${code}'`)) fail(`${label} missing fixed diagnostic code ${code}`);
  }
  if (!content.includes("scriptName === 'guard-handoff-path.js'")
      || !content.includes('if (!IS_CODEX_PROJECTION) process.exitCode = 2;')) {
    fail(`${label} must propagate Claude handoff-path PreToolUse blocks`);
  }
  if (!content.includes('process.exitCode = 0;') || content.includes('process.exit(')) {
    fail(`${label} must default to fail-open without immediate process exit`);
  }
  const expectedProjection = options.codex === true ? 'true' : 'false';
  if (!content.includes(`const IS_CODEX_PROJECTION = ${expectedProjection};`)
      || !content.includes("if (scriptName === 'prompt-submit.js' && !IS_CODEX_PROJECTION) process.exitCode = 1;")) {
    fail(`${label} must propagate Claude prompt wrapper failures to the host`);
  }
  if (!content.includes('function inferRuntime()')) {
    fail(`${label} must infer Claude/Codex runtime`);
  }
  if (!content.includes('CLAUDE_PLUGIN_ROOT')) {
    fail(`${label} must recognize Claude Code plugin runtime`);
  }
  if (content.includes("process.env.TECH_PERSISTENCE_RUNTIME = 'codex';")) {
    fail(`${label} must not hard-code Codex runtime`);
  }
}

function validateCodexHookTimeoutConfig(config, label) {
  if (CODEX_HOOK_TIMEOUT_UNIT !== 'seconds') {
    fail('Codex hook timeout registry unit must be seconds');
    return;
  }
  if (!config || typeof config !== 'object' || Array.isArray(config)
      || !config.hooks || typeof config.hooks !== 'object' || Array.isArray(config.hooks)) {
    fail(`${label} must contain a hooks object`);
    return;
  }
  let handlerCount = 0;
  for (const [event, groups] of Object.entries(config.hooks)) {
    if (!Array.isArray(groups)) {
      fail(`${label} ${event} groups must be an array`);
      continue;
    }
    for (const group of groups) {
      const handlers = group && group.hooks;
      if (!Array.isArray(handlers)) {
        fail(`${label} ${event} handlers must be an array`);
        continue;
      }
      for (const handler of handlers) {
        handlerCount += 1;
        if (!handler || handler.type !== 'command') {
          fail(`${label} ${event} handler must be a command hook`);
          continue;
        }
        if (!Number.isInteger(handler.timeout)
            || handler.timeout < 1
            || handler.timeout > CODEX_HOOK_MAX_TIMEOUT_SECONDS) {
          fail(
            `${label} ${event} timeout must use seconds within [1,${CODEX_HOOK_MAX_TIMEOUT_SECONDS}]`
          );
        }
      }
    }
  }
  if (handlerCount === 0) fail(`${label} must contain at least one hook handler`);
  if (!process.exitCode) ok(`${label} timeouts use bounded seconds`);
}

if (process.argv[2] === '--validate-run-hook-only') {
  if (process.argv.length !== 4) {
    fail('usage: validate-codex-plugin.js --validate-run-hook-only <file>');
  } else {
    validateRunHookWrapper(path.resolve(process.argv[3]), 'run-hook fixture');
  }
  process.exit(process.exitCode || 0);
}

if (process.argv[2] === '--validate-codex-hooks-only') {
  if (process.argv.length !== 4) {
    fail('usage: validate-codex-plugin.js --validate-codex-hooks-only <file>');
  } else {
    try {
      const fixture = JSON.parse(fs.readFileSync(path.resolve(process.argv[3]), 'utf8'));
      validateCodexHookTimeoutConfig(fixture, 'Codex hook fixture');
      if (JSON.stringify(fixture) !== JSON.stringify(buildCodexPluginHookConfig())) {
        fail('Codex hook fixture must match the generated registry config');
      }
    } catch (error) {
      fail(`Codex hook fixture is invalid: ${error.message}`);
    }
  }
  process.exit(process.exitCode || 0);
}

function validateInventory(label, actual, expected) {
  const actualSorted = [...actual].sort();
  const expectedSorted = [...expected].sort();
  const actualSet = new Set(actualSorted);
  const expectedSet = new Set(expectedSorted);
  const missing = expectedSorted.filter((name) => !actualSet.has(name));
  const extra = actualSorted.filter((name) => !expectedSet.has(name));

  if (missing.length > 0 || extra.length > 0) {
    fail(`${label} inventory mismatch. Missing: ${missing.join(', ') || 'none'}; Extra: ${extra.join(', ') || 'none'}`);
    return;
  }

  ok(`${label} inventory matches source`);
}

function validateGeneratedFileParity(source, target, label) {
  if (!fs.existsSync(source) || !fs.existsSync(target)) return;
  const sourceContent = fs.readFileSync(source, 'utf-8');
  const expected = normalizeLf(sourceContent);
  const actual = normalizeLf(fs.readFileSync(target, 'utf-8'));
  if (actual !== expected) {
    fail(`${label} is not in sync with source`);
    return;
  }
  ok(`${label} matches source`);
}

function listRelativeFiles(dir, prefix = '') {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true })
    .sort((left, right) => left.name.localeCompare(right.name))
    .flatMap((entry) => {
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      const absolute = path.join(dir, entry.name);
      if (entry.isDirectory()) return listRelativeFiles(absolute, relative);
      return entry.isFile() ? [relative] : [];
    });
}

function validateDirectoryParity(source, target, label, generatedFiles = {}, options = {}) {
  const sourceFiles = listRelativeFiles(source);
  const generatedNames = Object.keys(generatedFiles).sort();
  if (generatedNames.some((relative) => sourceFiles.includes(relative))) {
    fail(`${label} generated-file allowlist overlaps source inventory`);
    return;
  }
  const expectedFiles = [...sourceFiles, ...generatedNames].sort((left, right) => left.localeCompare(right));
  const targetFiles = listRelativeFiles(target);
  if (JSON.stringify(expectedFiles) !== JSON.stringify(targetFiles)) {
    fail(`${label} file inventory is not in sync with source and generated allowlist`);
    return;
  }
  for (const relative of sourceFiles) {
    const sourceBytes = fs.readFileSync(path.join(source, relative));
    const expected = options.canonicalizeMarkdownEof && relative.endsWith('.md')
      ? Buffer.from(`${sourceBytes.toString('utf8').replace(/\r\n/g, '\n').replace(/\n+$/, '')}\n`)
      : sourceBytes;
    const actual = fs.readFileSync(path.join(target, relative));
    if (!expected.equals(actual)) {
      fail(`${label} byte mismatch: ${relative}`);
      return;
    }
  }
  for (const relative of generatedNames) {
    const generatedSource = generatedFiles[relative];
    if (!fs.existsSync(generatedSource) || !fs.statSync(generatedSource).isFile()) {
      fail(`${label} generated source is missing: ${relative}`);
      return;
    }
    const expected = fs.readFileSync(generatedSource);
    const actual = fs.readFileSync(path.join(target, relative));
    if (!expected.equals(actual)) {
      fail(`${label} generated byte mismatch: ${relative}`);
      return;
    }
  }
  ok(`${label} matches source and generated bytes`);
}

function listFlatJavaScriptProjection(dir, label) {
  const rootEntry = stat(dir);
  if (!rootEntry) {
    fail(`${label} missing`);
    return null;
  }
  if (!rootEntry.isDirectory()) {
    fail(`${label} must be a real directory, not a symlink or special entry`);
    return null;
  }

  let valid = true;
  const names = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.js')) {
      fail(`${label} contains unsupported entry: ${entry.name}; expected only flat regular .js files`);
      valid = false;
      continue;
    }
    names.push(entry.name);
  }
  return valid ? names.sort((left, right) => left.localeCompare(right)) : null;
}

function validateAgentOrchestratorProjection(source, sourceNames, target, label) {
  const targetNames = listFlatJavaScriptProjection(target, label);
  if (!sourceNames || !targetNames) return;
  if (JSON.stringify(sourceNames) !== JSON.stringify(targetNames)) {
    fail(`${label} file inventory is not in sync with flat source .js inventory`);
    return;
  }
  for (const name of sourceNames) {
    const sourceContent = fs.readFileSync(path.join(source, name), 'utf8');
    const expected = Buffer.from(normalizeLf(sourceContent), 'utf8');
    const actual = fs.readFileSync(path.join(target, name));
    if (!expected.equals(actual)) {
      fail(`${label} byte mismatch: ${name}`);
      return;
    }
  }
  ok(`${label} matches flat source inventory and builder-normalized bytes`);
}

function validateAgentOrchestratorProjections(repoRoot = root) {
  const source = path.join(repoRoot, 'scripts', 'agent-orchestrator');
  const targetRoot = path.join(repoRoot, 'plugins', 'tech-persistence');
  const sourceNames = listFlatJavaScriptProjection(source, 'source agent orchestrator');
  for (const [relative, label] of [
    ['scripts/agent-orchestrator', 'plugin scripts agent orchestrator'],
    ['codex-hooks/agent-orchestrator', 'Codex hooks agent orchestrator'],
  ]) {
    const target = path.join(targetRoot, relative);
    validateAgentOrchestratorProjection(source, sourceNames, target, label);
  }
}

if (process.argv[2] === '--validate-agent-orchestrator-parity-only') {
  if (process.argv.length !== 4) {
    fail('usage: validate-codex-plugin.js --validate-agent-orchestrator-parity-only <repo-root>');
  } else {
    validateAgentOrchestratorProjections(path.resolve(process.argv[3]));
  }
  process.exit(process.exitCode || 0);
}

function validateTransformedDirectoryParity(source, target, label) {
  const sourceFiles = listRelativeFiles(source);
  const targetFiles = listRelativeFiles(target);
  if (JSON.stringify(sourceFiles) !== JSON.stringify(targetFiles)) {
    fail(`${label} file inventory is not in sync with source`);
    return;
  }
  const transformableExtensions = new Set(['.md', '.txt', '.json', '.toml']);
  for (const relative of sourceFiles) {
    const sourceBytes = fs.readFileSync(path.join(source, relative));
    const extension = path.extname(relative).toLowerCase();
    const expected = transformableExtensions.has(extension)
      ? Buffer.from(normalizeLf(transformForCodex(sourceBytes.toString('utf8'))))
      : sourceBytes;
    const actual = fs.readFileSync(path.join(target, relative));
    if (!expected.equals(actual)) {
      fail(`${label} transformed byte mismatch: ${relative}`);
      return;
    }
  }
  ok(`${label} matches Codex transformation`);
}

function validateCodexCommandSkillParity(commandName, target) {
  const source = path.join(root, 'user-level', 'commands', commandName);
  if (!fs.existsSync(source) || !fs.existsSync(target)) return;
  const expected = commandToSkill(commandName, fs.readFileSync(source, 'utf8'));
  const actual = fs.readFileSync(target, 'utf8');
  if (actual !== expected) {
    fail(`Codex command skill ${commandName} is not in sync with source`);
    return;
  }
  ok(`Codex command skill ${commandName} matches source`);
}
function resolveLocalRequire(fromFile, request) {
  const base = path.resolve(path.dirname(fromFile), request);
  const candidates = request.endsWith('.js')
    ? [base]
    : [base, `${base}.js`, path.join(base, 'index.js')];
  return candidates.find((candidate) => {
    const entry = stat(candidate);
    return entry && entry.isFile();
  });
}

function validateLocalRequireClosure(entryFiles, label) {
  const queue = entryFiles.filter((file) => fs.existsSync(file));
  const visited = new Set();

  while (queue.length > 0) {
    const current = queue.shift();
    if (visited.has(current)) continue;
    visited.add(current);

    const content = fs.readFileSync(current, 'utf-8');
    const requirePattern = /require\(\s*['"](\.[^'"]+)['"]\s*\)/g;
    let match;
    while ((match = requirePattern.exec(content)) !== null) {
      const request = match[1];
      const resolved = resolveLocalRequire(current, request);
      if (!resolved) {
        fail(`${label} missing local dependency ${request} from ${path.relative(pluginRoot, current).replace(/\\/g, '/')}`);
        continue;
      }
      queue.push(resolved);
    }
  }

  ok(`${label} local require closure resolved`);
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    fail(`${file} is not valid JSON: ${error.message}`);
    return null;
  }
}

function collectHookCommands(value, commands = []) {
  if (!value) return commands;
  if (Array.isArray(value)) {
    value.forEach((item) => collectHookCommands(item, commands));
    return commands;
  }
  if (typeof value !== 'object') return commands;
  if (typeof value.command === 'string') commands.push(value.command);
  Object.values(value).forEach((item) => collectHookCommands(item, commands));
  return commands;
}

function validateProjectHookPortability() {
  const hooksPath = path.join(root, '.codex', 'hooks.json');
  if (!fs.existsSync(hooksPath)) {
    ok('project .codex/hooks.json missing');
    return;
  }

  const hooksConfig = readJson(hooksPath);
  if (!hooksConfig) return;

  const forbidden = [
    { pattern: /~\/\.claude/, reason: 'home-scoped Claude path' },
    { pattern: /\.claude[\\/]/, reason: 'Claude-only runtime directory' },
    { pattern: /continuous-learning[\\/]hooks/, reason: 'legacy skill hook path' },
  ];
  const badCommands = collectHookCommands(hooksConfig)
    .filter((command) => forbidden.some((rule) => rule.pattern.test(command)));

  if (badCommands.length > 0) {
    fail(`project .codex/hooks.json contains non-portable hook commands: ${badCommands.join(' | ')}`);
    return;
  }

  ok('project .codex/hooks.json uses project-local hook commands');
}

function stat(file) {
  try {
    return fs.lstatSync(file);
  } catch {
    return null;
  }
}

function exists(file, label = file) {
  if (!fs.existsSync(file)) {
    fail(`${label} missing`);
    return false;
  }
  ok(`${label} exists`);
  return true;
}

function isFile(file, label = file) {
  const entry = stat(file);
  if (!entry) {
    fail(`${label} missing`);
    return false;
  }
  if (!entry.isFile()) {
    fail(`${label} must be a file`);
    return false;
  }
  ok(`${label} is a file`);
  return true;
}

function isDirectory(file, label = file) {
  const entry = stat(file);
  if (!entry) {
    fail(`${label} missing`);
    return false;
  }
  if (!entry.isDirectory()) {
    fail(`${label} must be a directory`);
    return false;
  }
  ok(`${label} is a directory`);
  return true;
}

function validateOptionalFile(file, label = file) {
  if (!fs.existsSync(file)) {
    ok(`${label} missing`);
    return false;
  }
  return isFile(file, label);
}

function validateAgentLoopAutoFlagParity() {
  const targets = [
    {
      label: 'plugin Claude skill agent-loop/SKILL.md',
      file: path.join(pluginRoot, 'skills', 'agent-loop', 'SKILL.md'),
    },
    {
      label: 'plugin Codex skill agent-loop/SKILL.md',
      file: path.join(pluginRoot, 'codex-skills', 'agent-loop', 'SKILL.md'),
    },
  ];
  const canonicalInvocation = 'node scripts/agent-orchestrator.js run --requirement "<去掉 --auto 的需求>" --auto';
  const stalePatterns = [
    '追加 `--auto-evaluate`',
    '--auto-evaluate` 让 orchestrator',
    'run --requirement "<去掉 --auto 的需求>" --auto-evaluate',
  ];

  targets.forEach((target) => {
    if (!fs.existsSync(target.file)) {
      fail(`${target.label} missing for auto flag parity`);
      return;
    }
    const content = fs.readFileSync(target.file, 'utf-8');
    if (!content.includes(canonicalInvocation)) {
      fail(`${target.label} must document canonical --auto orchestrator invocation`);
    }
    if (!content.includes('`--auto-evaluate` 与 `--auto-freeze`')) {
      fail(`${target.label} must document auto flag compatibility aliases`);
    }
    stalePatterns.forEach((pattern) => {
      if (content.includes(pattern)) {
        fail(`${target.label} must not instruct new calls to use ${pattern.trim()}`);
      }
    });
  });

  const orchestratorPath = path.join(pluginRoot, 'scripts', 'agent-orchestrator.js');
  if (!fs.existsSync(orchestratorPath)) {
    fail('plugin agent-orchestrator.js missing for auto flag parity');
    return;
  }
  const orchestrator = fs.readFileSync(orchestratorPath, 'utf-8');
  [
    "auto: ['auto', 'auto-evaluate', 'auto-freeze']",
    "'auto-evaluate': ['auto', 'auto-evaluate', 'auto-freeze']",
    "'auto-freeze': ['auto', 'auto-evaluate', 'auto-freeze']",
    '--auto-evaluate               Alias for --auto.',
    '--auto-freeze                 Legacy alias for --auto.',
  ].forEach((snippet) => {
    if (!orchestrator.includes(snippet)) {
      fail(`plugin agent-orchestrator.js missing auto flag parity snippet: ${snippet}`);
    }
  });
}

function validateAgentLoopProviderProvenance() {
  const skillPath = path.join(pluginRoot, 'codex-skills', 'agent-loop', 'SKILL.md');
  if (!fs.existsSync(skillPath)) {
    fail('agent-loop skill missing for provider provenance validation');
    return;
  }
  const content = fs.readFileSync(skillPath, 'utf-8');
  [
    'Claude Code 只负责需求分析、技术设计、任务拆解和只读复审',
    'Codex 默认通过 `exec` adapter 按冻结 spec 实现',
    'pipeline 模式先由 Claude Code 生成全局契约',
    '最后由 Claude Code 做 integration review',
    'Claude Code 的 `/agent-loop` 与 Codex 的 `$agent-loop`',
    '验收后才能推进状态机',
  ].forEach((snippet) => {
    if (!content.includes(snippet)) {
      fail(`agent-loop skill lost provider provenance snippet: ${snippet}`);
    }
  });
  [
    'Codex × Codex 双原生编排',
    'Codex 与 Codex 的原生能力',
    'Codex 只负责需求分析、技术设计、任务拆解和只读复审',
    'pipeline 模式先由 Codex 生成全局契约',
    '最后由 Codex 做 integration review',
    'Codex 的 `/agent-loop` 与 Codex 的 `$agent-loop`',
  ].forEach((snippet) => {
    if (content.includes(snippet)) {
      fail(`agent-loop skill has false Codex provenance: ${snippet}`);
    }
  });
}

function validatePlanSourceOfTruthProjection() {
  [
    path.join(pluginRoot, 'hooks', 'lib', 'runtime-paths.js'),
    path.join(pluginRoot, 'scripts', 'lib', 'runtime-paths.js'),
  ].forEach((runtimePathsPath) => {
    if (!fs.existsSync(runtimePathsPath)) {
      fail(`${path.relative(pluginRoot, runtimePathsPath)} missing for plan source-of-truth validation`);
      return;
    }
    const content = fs.readFileSync(runtimePathsPath, 'utf-8');
    [
      'function resolveDocsPlansDir',
      'function resolvePlanDirectories',
      "sourceType: 'sourceOfTruth'",
      "sourceType: 'runtimeCache'",
      "sourceType: 'legacyFallback'",
      'function resolvePlanWritePath',
      'function resolvePlanPath',
      'return resolveDocsPlansDir(cwd);',
    ].forEach((snippet) => {
      if (!content.includes(snippet)) {
        fail(`${path.relative(pluginRoot, runtimePathsPath)} missing plan source-of-truth snippet: ${snippet}`);
      }
    });
  });

  const injectContextPath = path.join(pluginRoot, 'hooks', 'inject-context.js');
  if (!fs.existsSync(injectContextPath)) {
    fail('hook inject-context.js missing for plan source-of-truth validation');
    return;
  }
  const content = fs.readFileSync(injectContextPath, 'utf-8');
  [
    'resolvePlanDirectories',
    'for (const plansLocation of resolvePlanDirectories())',
    'sourceType: plansLocation.sourceType',
    'sourceType: ${prototype.sourceType}',
  ].forEach((snippet) => {
    if (!content.includes(snippet)) {
      fail(`hook inject-context.js missing plan source-of-truth snippet: ${snippet}`);
    }
  });
}

if (!exists(pluginRoot, 'plugin root')) process.exit(1);
validateProjectHookPortability();

const manifestPath = path.join(pluginRoot, '.codex-plugin', 'plugin.json');
if (isFile(manifestPath, 'plugin manifest')) {
  const manifest = readJson(manifestPath);
  if (manifest) {
    ['name', 'version', 'description', 'skills', 'hooks', 'mcpServers', 'interface'].forEach((key) => {
      if (!manifest[key]) fail(`manifest missing ${key}`);
    });
    if (manifest.name !== 'tech-persistence') fail('manifest name must be tech-persistence');
    if (manifest.version !== '1.0.8') fail('manifest version must be 1.0.8');
    if (manifest.skills !== './codex-skills/') fail('manifest skills must use isolated codex-skills');
    if (manifest.hooks !== './codex-hooks/hooks.json') fail('manifest hooks must use isolated codex-hooks');
  }
}

// Claude manifest 的要求与 Codex manifest **相反**：Claude 自动发现 agents/hooks，
// 显式声明会破坏安装；故按 runtime 分别断言，不可统一（详见 .claude-plugin/PLUGIN_SCHEMA_NOTES.md）。
const claudeManifestPath = path.join(pluginRoot, '.claude-plugin', 'plugin.json');
if (isFile(claudeManifestPath, 'claude plugin manifest .claude-plugin/plugin.json')) {
  const claudeManifest = readJson(claudeManifestPath);
  if (claudeManifest) {
    const manifestErrors = checkClaudeManifest(claudeManifest);
    if (manifestErrors.length > 0) {
      manifestErrors.forEach(fail);
    } else {
      ok('.claude-plugin manifest minimal (no forbidden agents/hooks keys, array shapes valid)');
    }
    if (claudeManifest.name !== 'tech-persistence') {
      fail('.claude-plugin manifest name must be tech-persistence');
    }
  }
}

const mcpManifestPath = path.join(pluginRoot, '.codex-plugin', '.mcp.json');
if (isFile(mcpManifestPath, 'mcp manifest .mcp.json')) {
  const mcpManifest = readJson(mcpManifestPath);
  if (mcpManifest) {
    if (!mcpManifest.mcpServers || typeof mcpManifest.mcpServers !== 'object') {
      fail('.mcp.json missing mcpServers object');
    } else {
      const memorySpec = mcpManifest.mcpServers['tech-persistence-memory'];
      if (!memorySpec) fail('.mcp.json missing tech-persistence-memory server');
      else {
        if (memorySpec.command !== 'node') fail('.mcp.json memory server must use node');
        if (!Array.isArray(memorySpec.args) || memorySpec.args.length < 1) {
          fail('.mcp.json memory server missing args');
        } else {
          const arg = memorySpec.args[0];
          if (!arg.includes('${CLAUDE_PLUGIN_ROOT}')) {
            fail('.mcp.json memory server args must reference ${CLAUDE_PLUGIN_ROOT} for cross-runtime portability');
          }
          if (!arg.endsWith('/memory-mcp-server.js')) {
            fail('.mcp.json memory server args must point to memory-mcp-server.js');
          }
        }
      }
    }
  }
}

// MCP 全限定工具名守卫：Claude gateway 暴露 `mcp__<server>__<tool>`，整体须 <=64 字符。
// 当前最长 mcp__tech-persistence-memory__tp_memory_project_profile = 55（余量 9）；
// 本守卫防未来新增长工具名/重命名 server 静默突破限制（P0a 防回归）。
const memoryToolsSource = path.join(root, 'scripts', 'lib', 'memory-tools.js');
if (isFile(memoryToolsSource, 'mcp tool source scripts/lib/memory-tools.js')) {
  const toolNames = extractMcpToolNames(fs.readFileSync(memoryToolsSource, 'utf-8'));
  if (toolNames.length === 0) {
    fail('could not extract any tp_* tool names from scripts/lib/memory-tools.js (regex drift?)');
  } else {
    // server 名取自已校验的 .mcp.json（随重命名自动跟踪），缺省回退到既有约定名。
    const mcpServersConfig = readJson(mcpManifestPath);
    const serverNames = mcpServersConfig && mcpServersConfig.mcpServers
      ? Object.keys(mcpServersConfig.mcpServers)
      : ['tech-persistence-memory'];
    const fqNames = serverNames.flatMap((server) => buildMcpFqNames(server, toolNames));
    const overlong = findOverlongMcpNames(fqNames);
    if (overlong.length > 0) {
      overlong.forEach(({ name, length }) => {
        fail(`MCP fully-qualified tool name too long (${length} > ${MCP_FQ_NAME_MAX}): ${name}`);
      });
    } else {
      const longest = Math.max(...fqNames.map((name) => name.length));
      ok(`MCP fully-qualified tool names within ${MCP_FQ_NAME_MAX}-char limit (${toolNames.length} tools, longest ${longest})`);
    }
  }
}

const mcpRuntimePath = path.join(pluginRoot, 'mcp', 'memory-mcp-server.js');
isFile(mcpRuntimePath, 'mcp runtime memory-mcp-server.js');
validateGeneratedFileParity(
  path.join(root, 'scripts', 'memory-mcp-server.js'),
  mcpRuntimePath,
  'mcp runtime memory-mcp-server.js'
);

const mcpLibDir = path.join(pluginRoot, 'mcp', 'lib');
if (isDirectory(mcpLibDir, 'mcp lib dir')) {
  validateInventory('mcp lib dir', listTopLevelJsNames(mcpLibDir), expectedHookLibs);
  expectedHookLibs.forEach((dep) => {
    isFile(path.join(mcpLibDir, dep), `mcp lib/${dep}`);
    validateGeneratedFileParity(
      path.join(root, 'scripts', 'lib', dep),
      path.join(mcpLibDir, dep),
      `mcp lib/${dep}`
    );
  });
}
validateLocalRequireClosure(
  [mcpRuntimePath],
  'mcp runtime'
);

const commandsDir = path.join(pluginRoot, 'commands');
if (fs.existsSync(commandsDir)) {
  fail('legacy commands dir must be absent; Claude command wrappers belong in skills/<name>/SKILL.md');
} else {
  ok('legacy commands dir absent');
}

const skillsDir = path.join(pluginRoot, 'skills');
if (isDirectory(skillsDir, 'skills dir')) {
  const skillEntries = listSkillNames(skillsDir);
  validateInventory('skills dir', skillEntries, expectedClaudeSkills);
  const emptySkillDirectories = fs.readdirSync(skillsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .filter((entry) => !fs.existsSync(path.join(skillsDir, entry.name, 'SKILL.md')))
    .map((entry) => entry.name)
    .sort();
  if (emptySkillDirectories.length > 0) {
    fail(`skills dir contains empty skill directories: ${emptySkillDirectories.join(', ')}`);
  } else {
    ok('skills dir contains no empty skill directories');
  }
  expectedClaudeSkills.forEach((name) => {
    const skillDir = path.join(skillsDir, name);
    if (isDirectory(skillDir, `skill ${name}`)) {
      isFile(path.join(skillDir, 'SKILL.md'), `skill ${name} SKILL.md`);
    }
  });
  expectedSkills.forEach((name) => validateDirectoryParity(
    path.join(root, 'user-level', 'skills', name),
    path.join(skillsDir, name),
    `Claude skill ${name}`
  ));
  expectedCommands.forEach((commandName) => {
    const skillName = path.basename(commandName, '.md');
    validateGeneratedFileParity(
      path.join(root, 'user-level', 'commands', commandName),
      path.join(skillsDir, skillName, 'SKILL.md'),
      `Claude command skill ${commandName}`
    );
  });
}

const codexSkillsDir = path.join(pluginRoot, 'codex-skills');
if (isDirectory(codexSkillsDir, 'codex skills dir')) {
  validateInventory('codex skills dir', listSkillNames(codexSkillsDir), expectedCodexSkills);
  validateAgentLoopProviderProvenance();
  nativeOverrideSkills.forEach((name) => {
    validateDirectoryParity(
      path.join(root, 'codex-native', 'skills', name),
      path.join(codexSkillsDir, name),
      `codex native skill ${name}`,
      name === 'sprint' ? codexSprintGeneratedFiles : undefined
    );
  });
  Object.entries(codexProviderContractSnippets).forEach(([name, snippets]) => {
    const skillPath = path.join(codexSkillsDir, name, 'SKILL.md');
    if (!fs.existsSync(skillPath)) return;
    const content = fs.readFileSync(skillPath, 'utf8');
    snippets.forEach((snippet) => {
      if (!content.includes(snippet)) {
        fail(`codex skill ${name} missing provider-boundary snippet: ${snippet}`);
      }
    });
    codexForbiddenStartupClaims.forEach((snippet) => {
      if (content.includes(snippet)) {
        fail(`codex skill ${name} contains stale startup claim: ${snippet}`);
      }
    });
  });
  const commandSkillNames = new Set(expectedCommandSkills);
  expectedSkills
    .filter((name) => !nativeOverrideSkills.includes(name) && !commandSkillNames.has(name))
    .forEach((name) => {
      const source = path.join(root, 'user-level', 'skills', name);
      const target = path.join(codexSkillsDir, name);
      if (name.startsWith('caveman')) {
        validateDirectoryParity(source, target, `Codex passthrough skill ${name}`);
      } else {
        validateTransformedDirectoryParity(source, target, `Codex fallback skill ${name}`);
      }
    });
  expectedCommands.forEach((commandName) => {
    const skillName = path.basename(commandName, '.md');
    if (nativeOverrideSkills.includes(skillName)) return;
    validateCodexCommandSkillParity(
      commandName,
      path.join(codexSkillsDir, skillName, 'SKILL.md')
    );
  });
}

const claudeAgentsDir = path.join(pluginRoot, 'agents');
if (isDirectory(claudeAgentsDir, 'Claude agents dir')) {
  const entries = fs.readdirSync(claudeAgentsDir)
    .filter((name) => name.endsWith('.md'))
    .sort();
  validateInventory('Claude agents dir', entries, expectedClaudeAgents);
  expectedClaudeAgents.forEach((name) => validateGeneratedFileParity(
    path.join(root, 'user-level', 'agents', name),
    path.join(claudeAgentsDir, name),
    `Claude agent ${name}`
  ));
}

const codexAgentsDir = path.join(pluginRoot, 'codex-agents');
if (isDirectory(codexAgentsDir, 'Codex agents dir')) {
  const entries = fs.readdirSync(codexAgentsDir)
    .filter((name) => fs.statSync(path.join(codexAgentsDir, name)).isFile())
    .sort();
  validateInventory(
    'Codex agents dir',
    entries,
    [...expectedCodexAgents, 'config.example.toml', 'README.md']
  );
  expectedCodexAgents.forEach((name) => validateGeneratedFileParity(
    path.join(root, 'codex-native', 'agents', name),
    path.join(codexAgentsDir, name),
    `Codex agent ${name}`
  ));
  isFile(path.join(codexAgentsDir, 'config.example.toml'), 'Codex agents config example');
  isFile(path.join(codexAgentsDir, 'README.md'), 'Codex agents README');
  const generatedRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-validate-codex-agents-'));
  try {
    copyCodexAgents(generatedRoot);
    validateDirectoryParity(
      path.join(generatedRoot, 'codex-agents'),
      codexAgentsDir,
      'Codex agents generated projection'
    );
  } finally {
    fs.rmSync(generatedRoot, { recursive: true, force: true });
  }
}

const readmePath = path.join(pluginRoot, 'README.md');
isFile(readmePath, 'README.md');

const hooksPath = path.join(pluginRoot, 'hooks', 'hooks.json');
if (isFile(hooksPath, 'hooks/hooks.json')) {
  const hooksConfig = readJson(hooksPath);
  const hooks = hooksConfig ? hooksConfig.hooks : null;
  if (!hooks || typeof hooks !== 'object' || Array.isArray(hooks)) {
    fail('hooks/hooks.json missing hooks object');
  } else {
    getHookEventNames(HOOK_TARGETS.PLUGIN_RUNTIME).forEach((hook) => {
      if (!Array.isArray(hooks[hook])) fail(`hooks/hooks.json missing ${hook}`);
    });
    const expected = JSON.stringify(buildPluginHookConfig(), null, 2);
    const actual = JSON.stringify(hooksConfig, null, 2);
    if (actual !== expected) {
      fail('hooks/hooks.json must be generated from scripts/lib/hook-registry.js');
    } else {
      ok('hooks/hooks.json matches hook registry');
    }
  }
}

expectedHookScripts.forEach((script) => {
  isFile(path.join(pluginRoot, 'hooks', script), `hook script ${script}`);
  validateGeneratedFileParity(
    path.join(root, 'scripts', script),
    path.join(pluginRoot, 'hooks', script),
    `hook script ${script}`
  );
});

const hooksLibDir = path.join(pluginRoot, 'hooks', 'lib');
if (isDirectory(hooksLibDir, 'hook script lib dir')) {
  const hookLibEntries = fs
    .readdirSync(hooksLibDir)
    .filter((name) => name.endsWith('.js'))
    .sort();
  validateInventory('hook script lib dir', hookLibEntries, expectedHookLibs);
  expectedHookLibs.forEach((script) => {
    isFile(path.join(hooksLibDir, script), `hook script lib/${script}`);
    validateGeneratedFileParity(
      path.join(root, 'scripts', 'lib', script),
      path.join(hooksLibDir, script),
      `hook script lib/${script}`
    );
  });
}
isFile(path.join(pluginRoot, 'hooks', 'run-hook.cmd'), 'hook script run-hook.cmd');
const runHookPath = path.join(pluginRoot, 'hooks', 'run-hook.js');
validateRunHookWrapper(runHookPath, 'hook script run-hook.js');
validateLocalRequireClosure(
  expectedHookScripts.map((script) => path.join(pluginRoot, 'hooks', script)),
  'hook scripts'
);

const codexHooksDir = path.join(pluginRoot, 'codex-hooks');
const codexHooksPath = path.join(codexHooksDir, 'hooks.json');
if (isFile(codexHooksPath, 'codex-hooks/hooks.json')) {
  const actual = readJson(codexHooksPath);
  if (actual) validateCodexHookTimeoutConfig(actual, 'codex-hooks/hooks.json');
  if (actual && JSON.stringify(actual) !== JSON.stringify(buildCodexPluginHookConfig())) {
    fail('codex-hooks/hooks.json must be generated from codex-hook-registry.js');
  } else if (actual) {
    ok('codex-hooks/hooks.json matches Codex hook registry');
  }
}
expectedCodexHookScripts.forEach((script) => {
  isFile(path.join(codexHooksDir, script), `codex hook script ${script}`);
  validateGeneratedFileParity(
    path.join(root, 'scripts', script),
    path.join(codexHooksDir, script),
    `codex hook script ${script}`
  );
});
const codexHooksLibDir = path.join(codexHooksDir, 'lib');
if (isDirectory(codexHooksLibDir, 'codex hook lib dir')) {
  validateInventory('codex hook lib dir', listTopLevelJsNames(codexHooksLibDir), expectedCodexHookLibs);
  expectedCodexHookLibs.forEach((script) => validateGeneratedFileParity(
    path.join(root, 'scripts', 'lib', script),
    path.join(codexHooksLibDir, script),
    `codex hook lib/${script}`
  ));
}
isFile(path.join(codexHooksDir, 'run-hook.cmd'), 'codex hook run-hook.cmd');
validateRunHookWrapper(
  path.join(codexHooksDir, 'run-hook.js'),
  'codex hook run-hook.js',
  { codex: true }
);
validateLocalRequireClosure(
  expectedCodexHookScripts.map((script) => path.join(codexHooksDir, script)),
  'codex hook scripts'
);
validateOptionalFile(path.join(pluginRoot, 'assets', 'tech-persistence-small.svg'), 'asset tech-persistence-small.svg');
validateOptionalFile(path.join(pluginRoot, 'assets', 'tech-persistence.svg'), 'asset tech-persistence.svg');
validateAgentLoopAutoFlagParity();

isFile(
  path.join(pluginRoot, 'scripts', 'import-claude-homunculus.js'),
  'import utility import-claude-homunculus.js'
);
isFile(
  path.join(pluginRoot, 'scripts', 'configure-shared-homunculus.js'),
  'shared utility configure-shared-homunculus.js'
);
isFile(
  path.join(pluginRoot, 'scripts', 'agent-orchestrator.js'),
  'agent-loop utility agent-orchestrator.js'
);
isFile(
  path.join(pluginRoot, 'scripts', 'native-runtime-canary.js'),
  'native runtime canary utility native-runtime-canary.js'
);
validateGeneratedFileParity(
  path.join(root, 'scripts', 'agent-orchestrator.js'),
  path.join(pluginRoot, 'scripts', 'agent-orchestrator.js'),
  'agent-loop utility agent-orchestrator.js'
);
validateGeneratedFileParity(
  path.join(root, 'scripts', 'native-runtime-canary.js'),
  path.join(pluginRoot, 'scripts', 'native-runtime-canary.js'),
  'native runtime canary utility native-runtime-canary.js'
);
validateAgentOrchestratorProjections();
validateDirectoryParity(
  path.join(root, 'schemas'),
  path.join(pluginRoot, 'schemas'),
  'schemas projection'
);
for (const namespace of ['agent-loop', 'self-learning']) {
  const sourceSchemaDir = path.join(root, 'schemas', namespace);
  const pluginSchemaDir = path.join(pluginRoot, 'schemas', namespace);
  const expectedSchemaNames = listTopLevelJsonNames(sourceSchemaDir);
  validateInventory(
    `${namespace} schemas`,
    listTopLevelJsonNames(pluginSchemaDir),
    expectedSchemaNames
  );
  expectedSchemaNames.forEach((schema) => {
    const source = path.join(sourceSchemaDir, schema);
    const target = path.join(pluginSchemaDir, schema);
    isFile(target, `${namespace} schema ${schema}`);
    readJson(source);
    readJson(target);
    validateGeneratedFileParity(source, target, `${namespace} schema ${schema}`);
  });
}
isFile(
  path.join(pluginRoot, 'scripts', 'sync-solution-index.js'),
  'solution-index utility sync-solution-index.js'
);
validateGeneratedFileParity(
  path.join(root, 'scripts', 'update-codex-marketplace.js'),
  path.join(pluginRoot, 'scripts', 'update-codex-marketplace.js'),
  'shared text CAS utility update-codex-marketplace.js'
);
utilityScripts.forEach((script) => {
  isFile(path.join(pluginRoot, 'scripts', script), `utility ${script}`);
  validateGeneratedFileParity(
    path.join(root, 'scripts', script),
    path.join(pluginRoot, 'scripts', script),
    `utility ${script}`
  );
});
const utilityLibDir = path.join(pluginRoot, 'scripts', 'lib');
if (isDirectory(utilityLibDir, 'utility script lib dir')) {
  validateInventory(
    'utility script lib dir',
    listTopLevelJsNames(utilityLibDir),
    expectedCodexHookLibs
  );
  expectedCodexHookLibs.forEach((script) => validateGeneratedFileParity(
    path.join(root, 'scripts', 'lib', script),
    path.join(utilityLibDir, script),
    `utility script lib/${script}`
  ));
}
// utility 脚本（agent-orchestrator / skill-eval-* / skill-traces）通过 require('./lib/*')
// 解析 plugin scripts/lib，与 hook 脚本同样需要闭包校验；否则新增 ./lib 依赖会静默回归
// （A3 给 agent-orchestrator 引入首个 ./lib 依赖时实证：plugin 副本 Cannot find module）。
validateLocalRequireClosure(
  [...utilityScripts, 'import-claude-homunculus.js']
    .map((script) => path.join(pluginRoot, 'scripts', script)),
  'utility scripts'
);
[
  'requirement-spec.schema.json',
  'task-breakdown.schema.json',
  'agent-handoff.schema.json',
  'review-result.schema.json',
  'task-envelope.schema.json',
  'result-envelope.schema.json',
  'provider-handoff.schema.json',
  'runtime-capability-snapshot.schema.json',
  'route-decision.schema.json',
  'agent-assignment.schema.json',
  'agent-invocation.schema.json',
].forEach((schema) => {
  isFile(
    path.join(pluginRoot, 'schemas', 'agent-loop', schema),
    `agent-loop schema ${schema}`
  );
});
[
  'approval-receipt.schema.json',
  'behavior-episode.schema.json',
  'behavior-event.schema.json',
  'candidate-evaluation.schema.json',
  'evidence-ref.schema.json',
  'journal-record.schema.json',
  'learning-candidate.schema.json',
  'tombstone.schema.json',
].forEach((schema) => {
  isFile(
    path.join(pluginRoot, 'schemas', 'self-learning', schema),
    `self-learning schema ${schema}`
  );
});
isFile(
  path.join(pluginRoot, 'codex-homunculus-template', 'config.json'),
  'codex homunculus template config.json'
);

const runtimePathsPath = path.join(pluginRoot, 'hooks', 'lib', 'runtime-paths.js');
if (fs.existsSync(runtimePathsPath)) {
  const content = fs.readFileSync(runtimePathsPath, 'utf-8');
  if (!content.includes('TECH_PERSISTENCE_CONFIG') || !content.includes('resolveConfiguredBaseDir')) {
    fail('hook runtime-paths.js must support shared homunculus config');
  }
}
validatePlanSourceOfTruthProjection();

const memoryV5Path = path.join(pluginRoot, 'hooks', 'lib', 'memory-v5.js');
if (fs.existsSync(memoryV5Path)) {
  const content = fs.readFileSync(memoryV5Path, 'utf-8');
  if (!content.includes('detectProjectIdentity') || !content.includes('loadUnifiedMemoryIndex')) {
    fail('hook memory-v5.js must include shared project identity and unified memory index helpers');
  }
}

const injectContextPath = path.join(pluginRoot, 'hooks', 'inject-context.js');
if (fs.existsSync(injectContextPath)) {
  const content = fs.readFileSync(injectContextPath, 'utf-8');
  if (!content.includes('loadUnifiedMemoryIndex')) {
    fail('hook inject-context.js must merge compatible Claude/Codex Memory v5 stores');
  }
}

expectedHookScripts.forEach((script) => {
  const scriptPath = path.join(pluginRoot, 'hooks', script);
  if (!fs.existsSync(scriptPath)) return;
  const content = fs.readFileSync(scriptPath, 'utf-8');
  if (
    content.includes("'.claude', 'homunculus'")
    || content.includes('".claude", "homunculus"')
  ) {
    fail(`hook script ${script} hard-codes .claude homunculus`);
  }
});

isFile(
  path.join(pluginRoot, 'skills', 'caveman-compress', 'scripts', '__main__.py'),
  'caveman-compress script __main__.py'
);

if (process.exitCode) process.exit(process.exitCode);
console.log('[OK] Codex plugin validation passed');
