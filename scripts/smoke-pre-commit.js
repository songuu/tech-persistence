#!/usr/bin/env node

/**
 * Smoke tests for scripts/pre-commit-check.js.
 *
 * Strategy: spin up a real temp git repo per scenario, copy the relevant
 * transform modules from the real repo, set up source + derived files,
 * `git add` them, then invoke pre-commit-check.js with cwd=tmp and assert
 * exit code + stderr content.
 *
 * Run: node scripts/smoke-pre-commit.js
 *      node scripts/smoke-pre-commit.js --keep   (keep tmp dirs for inspection)
 */

'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync, execSync, spawnSync } = require('child_process');

const REAL_REPO = path.resolve(__dirname, '..');
const KEEP = process.argv.includes('--keep');

// ─────────────────────────────────────────────────────────────
// Test harness
// ─────────────────────────────────────────────────────────────

const tmpDirs = [];
let passed = 0;
let failed = 0;
const failures = [];

function makeRepo(label) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `tp-precommit-${label}-`));
  tmpDirs.push(dir);
  execSync('git init -q', { cwd: dir });
  execSync('git config user.email "smoke@test"', { cwd: dir });
  execSync('git config user.name "smoke"', { cwd: dir });
  // Seed initial commit so HEAD exists (some git versions need it before `git diff --cached`)
  fs.writeFileSync(path.join(dir, '.gitkeep'), '');
  execSync('git add .gitkeep', { cwd: dir });
  execSync('git commit -q -m "init"', { cwd: dir });

  for (const rel of [
    'scripts/propagate-command-changes.js',
    'scripts/codex-active-sprint-state.js',
    'plugins/tech-persistence/scripts/build-codex-plugin.js',
    'scripts/pre-commit-check.js',
    'scripts/sync-solution-index.js',
  ]) {
    const src = path.join(REAL_REPO, rel);
    const dst = path.join(dir, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
  }
  const libSource = path.join(REAL_REPO, 'scripts', 'lib');
  for (const name of fs.readdirSync(libSource).filter((entry) => entry.endsWith('.js'))) {
    const dst = path.join(dir, 'scripts', 'lib', name);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(path.join(libSource, name), dst);
  }
  return dir;
}

function writeFile(dir, rel, content) {
  const full = path.join(dir, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
}

function gitAdd(dir, ...files) {
  // -A is fine since we control the dir contents; use explicit paths anyway for safety.
  for (const f of files) {
    execSync(`git add -- "${f}"`, { cwd: dir });
  }
}

function stageIndexSymlink(dir, rel, target) {
  const oid = execFileSync('git', ['hash-object', '-w', '--stdin'], {
    cwd: dir,
    encoding: 'utf8',
    input: target,
  }).trim();
  execFileSync('git', ['update-index', '--add', '--cacheinfo', `120000,${oid},${rel}`], {
    cwd: dir,
  });
}

function stageIndexFile(dir, rel, content) {
  const oid = execFileSync('git', ['hash-object', '-w', '--stdin'], {
    cwd: dir,
    encoding: 'utf8',
    input: content,
  }).trim();
  execFileSync('git', ['update-index', '--add', '-z', '--index-info'], {
    cwd: dir,
    input: Buffer.from(`100644 ${oid} 0\t${rel}\0`, 'utf8'),
  });
}

function stageIndexConflict(dir, rel) {
  const blobs = ['base\n', 'ours\n', 'theirs\n'].map((content) => (
    execFileSync('git', ['hash-object', '-w', '--stdin'], {
      cwd: dir,
      encoding: 'utf8',
      input: content,
    }).trim()
  ));
  execFileSync('git', ['update-index', '--force-remove', '--', rel], { cwd: dir });
  execFileSync('git', ['update-index', '--index-info'], {
    cwd: dir,
    input: blobs.map((oid, index) => `100644 ${oid} ${index + 1}\t${rel}\n`).join(''),
  });
}

function stageIndexTreeSymlink(dir, rel, target) {
  const tracked = execFileSync('git', ['ls-files', '-z', '--', rel], {
    cwd: dir,
    encoding: 'utf8',
  }).split('\0').filter(Boolean);
  for (const entry of tracked) {
    execFileSync('git', ['update-index', '--force-remove', '--', entry], { cwd: dir });
  }
  stageIndexSymlink(dir, rel, target);
}

function runCheck(dir) {
  const res = spawnSync(process.execPath, [path.join(dir, 'scripts/pre-commit-check.js')], {
    cwd: dir,
    encoding: 'utf-8',
  });
  return { code: res.status, stdout: res.stdout || '', stderr: res.stderr || '' };
}

function assert(condition, message) {
  if (condition) return;
  throw new Error(`assertion failed: ${message}`);
}

function runScenario(name, fn) {
  try {
    fn();
    passed += 1;
    process.stdout.write(`  ✓ ${name}\n`);
  } catch (err) {
    failed += 1;
    failures.push({ name, error: err.message });
    process.stdout.write(`  ✗ ${name}\n    ${err.message}\n`);
  }
}

// ─────────────────────────────────────────────────────────────
// Test fixtures
// ─────────────────────────────────────────────────────────────

const SPRINT_V1 = `---
description: test command v1
---

# Sprint v1

This is Claude Code talking about ~/.claude/commands.
`;

const SPRINT_V2 = `---
description: test command v2 (modified)
---

# Sprint v2

This is Claude Code talking about ~/.claude/commands.
A new paragraph was added here.
`;

const NATIVE_SPRINT_COMMAND = `---
description: native sprint entry
---

# /sprint

Load exactly one native sprint skill.
`;

const NATIVE_SPRINT_SKILL = `---
name: sprint
description: native sprint skill
---

# Sprint

Only load the current phase.
`;

function syncedDerivedSet(dir, name, sourceContent) {
  if (name === 'sprint') {
    writeFile(dir, 'codex-native/commands/sprint.md', NATIVE_SPRINT_COMMAND);
    writeFile(dir, 'codex-native/skills/sprint/SKILL.md', NATIVE_SPRINT_SKILL);
  }
  const propagate = require(path.join(dir, 'scripts/propagate-command-changes.js'));
  const build = require(path.join(dir, 'plugins/tech-persistence/scripts/build-codex-plugin.js'));

  writeFile(dir, `.codex/commands/${name}.md`, propagate.codexCommandContent(name, sourceContent));
  // Claude plugin commands are native skills. Flat commands/<name>.md is
  // intentionally absent to avoid Windows SKILL.md case-collision discovery.
  writeFile(
    dir,
    `plugins/tech-persistence/skills/${name}/SKILL.md`,
    build.normalizeLf(sourceContent)
  );
  if (build.expectedCommands.includes(`${name}.md`)) {
    const nativeSkill = path.join(dir, 'codex-native', 'skills', name, 'SKILL.md');
    writeFile(
      dir,
      `plugins/tech-persistence/codex-skills/${name}/SKILL.md`,
      fs.existsSync(nativeSkill) ? fs.readFileSync(nativeSkill, 'utf8') : build.commandToSkill(`${name}.md`, sourceContent)
    );
  }
}

function clearRequireCache(dir) {
  // Each scenario re-requires from its own tmp dir; require.cache is keyed by
  // realpath, so clear entries pointing inside this dir.
  for (const key of Object.keys(require.cache)) {
    if (key.startsWith(dir)) delete require.cache[key];
  }
}

// ─────────────────────────────────────────────────────────────
// Scenarios
// ─────────────────────────────────────────────────────────────

function scenarioUserLevelChangedNotSynced() {
  const dir = makeRepo('s1');
  clearRequireCache(dir);

  writeFile(dir, 'user-level/commands/sprint.md', SPRINT_V1);
  syncedDerivedSet(dir, 'sprint', SPRINT_V1);
  gitAdd(dir, 'user-level/commands/sprint.md',
    '.codex/commands/sprint.md',
    'plugins/tech-persistence/skills/sprint/SKILL.md',
    'plugins/tech-persistence/codex-skills/sprint/SKILL.md');
  execSync('git commit -q -m "v1 synced"', { cwd: dir });

  // Now modify source, do NOT update derived
  writeFile(dir, 'user-level/commands/sprint.md', SPRINT_V2);
  gitAdd(dir, 'user-level/commands/sprint.md');

  const res = runCheck(dir);
  assert(res.code === 1, `expected exit 1, got ${res.code}. stderr=${res.stderr}`);
  assert(/Propagate sync/.test(res.stderr), `stderr missing propagate error: ${res.stderr}`);
  assert(/修复（按顺序执行）/.test(res.stderr), `stderr missing fix command: ${res.stderr}`);
}

function scenarioUserLevelChangedAndSynced() {
  const dir = makeRepo('s2');
  clearRequireCache(dir);

  writeFile(dir, 'user-level/commands/sprint.md', SPRINT_V1);
  syncedDerivedSet(dir, 'sprint', SPRINT_V1);
  gitAdd(dir, 'user-level/commands/sprint.md',
    '.codex/commands/sprint.md',
    'plugins/tech-persistence/skills/sprint/SKILL.md',
    'plugins/tech-persistence/codex-skills/sprint/SKILL.md');
  execSync('git commit -q -m "v1 synced"', { cwd: dir });

  // Modify source AND derived together
  writeFile(dir, 'user-level/commands/sprint.md', SPRINT_V2);
  syncedDerivedSet(dir, 'sprint', SPRINT_V2);
  gitAdd(dir, 'user-level/commands/sprint.md',
    '.codex/commands/sprint.md',
    'plugins/tech-persistence/skills/sprint/SKILL.md',
    'plugins/tech-persistence/codex-skills/sprint/SKILL.md');

  const res = runCheck(dir);
  assert(res.code === 0, `expected exit 0, got ${res.code}. stderr=${res.stderr}`);
  // Critical: distinguish real pass from silent fail-open path.
  assert(
    !/hook 内部异常已忽略|fail-open 放行/.test(res.stderr),
    `expected real pass, got fail-open: stderr=${res.stderr}`
  );
}

function scenarioPropagatePreservesClaudeCommandSkillProjection() {
  const dir = makeRepo('s2b');
  clearRequireCache(dir);

  const build = require(path.join(dir, 'plugins/tech-persistence/scripts/build-codex-plugin.js'));
  const propagate = require(path.join(dir, 'scripts/propagate-command-changes.js'));

  writeFile(dir, 'codex-native/commands/sprint.md', NATIVE_SPRINT_COMMAND);
  writeFile(dir, 'codex-native/skills/sprint/SKILL.md', NATIVE_SPRINT_SKILL);
  writeFile(dir, 'user-level/commands/sprint.md', SPRINT_V2);
  writeFile(dir, '.codex/commands/sprint.md', NATIVE_SPRINT_COMMAND);
  writeFile(dir, 'plugins/tech-persistence/commands/sprint.md', build.normalizeLf(SPRINT_V1));
  writeFile(dir, 'plugins/tech-persistence/commands/skill.md', build.normalizeLf(SPRINT_V1));
  writeFile(dir, 'plugins/tech-persistence/skills/sprint/SKILL.md', build.normalizeLf(SPRINT_V1));
  writeFile(dir, 'plugins/tech-persistence/codex-skills/sprint/SKILL.md', NATIVE_SPRINT_SKILL);

  propagate.propagateCommand('sprint');

  const codexSkill = fs.readFileSync(path.join(dir, 'plugins/tech-persistence/codex-skills/sprint/SKILL.md'), 'utf8');
  assert(
    fs.readFileSync(path.join(dir, 'plugins/tech-persistence/skills/sprint/SKILL.md'), 'utf8')
      === build.normalizeLf(SPRINT_V2),
    'Claude command skill projection was not refreshed'
  );
  assert(codexSkill.includes('native sprint skill'), 'codex skill did not retain native override');
  assert(!codexSkill.includes('test command v2'), 'native codex skill was overwritten by legacy command');
  assert(
    !fs.existsSync(path.join(dir, 'plugins/tech-persistence/commands/sprint.md')),
    'stale flat Claude command was not retired'
  );
  assert(
    !fs.existsSync(path.join(dir, 'plugins/tech-persistence/commands')),
    'legacy command directory was not fully retired'
  );
  assert(
    fs.readFileSync(path.join(dir, '.codex/commands/sprint.md'), 'utf8') === NATIVE_SPRINT_COMMAND,
    'thin sprint command was overwritten by legacy projection'
  );
}

function scenarioRulesPathOutOfSync() {
  const dir = makeRepo('s6');
  clearRequireCache(dir);

  const ruleV1 = `# Auto Mode Rule v1\n\nThis rule mentions Claude Code and ~/.claude/rules.\n`;
  const ruleV2 = `# Auto Mode Rule v2\n\nThis rule mentions Claude Code and ~/.claude/rules.\nAnd has a new line.\n`;

  const propagate = require(path.join(dir, 'scripts/propagate-command-changes.js'));

  writeFile(dir, 'user-level/rules/auto-mode.md', ruleV1);
  writeFile(dir, '.codex/rules/auto-mode.md', propagate.applyCodexRegex(ruleV1));
  gitAdd(dir, 'user-level/rules/auto-mode.md', '.codex/rules/auto-mode.md');
  execSync('git commit -q -m "v1 rule synced"', { cwd: dir });

  // Modify source, do NOT update derived
  writeFile(dir, 'user-level/rules/auto-mode.md', ruleV2);
  gitAdd(dir, 'user-level/rules/auto-mode.md');

  const res = runCheck(dir);
  assert(res.code === 1, `expected exit 1, got ${res.code}. stderr=${res.stderr}`);
  assert(/propagate rule output mismatch/.test(res.stderr), `expected rule mismatch reason in stderr: ${res.stderr}`);
  assert(/--rules auto-mode/.test(res.stderr), `expected derived repair command with --rules, got: ${res.stderr}`);
}

function scenarioTopLevelHandoffBlocked() {
  const dir = makeRepo('handoff');
  writeFile(dir, 'docs/plans/demo-handoff-1.md', '---\ntype: sprint-handoff\n---\n# Handoff\n');
  gitAdd(dir, 'docs/plans/demo-handoff-1.md');

  const res = runCheck(dir);
  assert(res.code === 1, `expected exit 1, got ${res.code}. stderr=${res.stderr}`);
  assert(/Top-level handoff/.test(res.stderr), `stderr missing top-level handoff error: ${res.stderr}`);
  assert(/docs\/plans\/\.handoff/.test(res.stderr), `stderr missing .handoff repair path: ${res.stderr}`);
}

function scenarioFailOpenOnMissingTransformer() {
  // This is the hook's keystone promise: if a hook-internal dependency disappears,
  // the commit must still pass. Tests that the MISSING_TRANSFORMERS path produces
  // exit 0 with a diagnostic message.
  const dir = makeRepo('s7');
  clearRequireCache(dir);

  writeFile(dir, 'user-level/commands/sprint.md', SPRINT_V2);
  gitAdd(dir, 'user-level/commands/sprint.md');

  // Delete the transformer dependency
  fs.rmSync(path.join(dir, 'plugins/tech-persistence/scripts/build-codex-plugin.js'));

  const res = runCheck(dir);
  assert(res.code === 0, `expected exit 0 (fail-open), got ${res.code}. stderr=${res.stderr}`);
  assert(
    /MISSING_TRANSFORMERS|派生脚本缺失|fail-open 放行/.test(res.stderr),
    `expected fail-open diagnostic in stderr: ${res.stderr}`
  );
}

function scenarioPreCommitModuleImports() {
  const dir = makeRepo('module-import');
  clearRequireCache(dir);

  const preCommit = require(path.join(dir, 'scripts/pre-commit-check.js'));
  assert(
    typeof preCommit.isManagedOrchestratorPath === 'function',
    'expected isManagedOrchestratorPath export'
  );
  assert(
    preCommit.isManagedOrchestratorPath(
      'plugins/tech-persistence/codex-hooks/agent-orchestrator/orphan\n.js'
    ),
    'managed-path predicate must preserve control characters in descendants'
  );
}

function scenarioPlanMissingAssumptionSection() {
  const dir = makeRepo('s3');
  clearRequireCache(dir);

  const planContent = `---
title: "Foo"
status: draft
created: "2026-05-12"
tags: [sprint]
---

# Foo

## 需求分析

### 要做
- A thing

### 风险和假设
- a risk
`;
  writeFile(dir, 'docs/plans/2026-05-12-foo.md', planContent);
  gitAdd(dir, 'docs/plans/2026-05-12-foo.md');

  const res = runCheck(dir);
  assert(res.code === 1, `expected exit 1, got ${res.code}. stderr=${res.stderr}`);
  assert(/Plan scope lint/.test(res.stderr), `stderr missing plan error: ${res.stderr}`);
  assert(/关键假设验证/.test(res.stderr), `stderr missing anchor reference: ${res.stderr}`);
}

function scenarioPlanWithAssumptionSection() {
  const dir = makeRepo('s4');
  clearRequireCache(dir);

  const planContent = `---
title: "Foo"
status: draft
created: "2026-05-12"
tags: [sprint]
---

# Foo

## 需求分析

### 风险和假设

**关键假设验证**（兑现 ADR-012）：

| 假设 | 验证方式 | 实际 |
|------|---------|------|
| 假设一些事情 | Read 一些文件 | 已验证通过 |
| 假设另外的事情 | Read 另外的文件 | 已验证通过 |
| 第三个假设 | 跑命令 | 实际符合 |
`;
  writeFile(dir, 'docs/plans/2026-05-12-foo.md', planContent);
  gitAdd(dir, 'docs/plans/2026-05-12-foo.md');

  const res = runCheck(dir);
  assert(res.code === 0, `expected exit 0, got ${res.code}. stderr=${res.stderr}`);
}

// ─────────────────────────────────────────────────────────────
// Orchestrator sync scenarios (S8-S12) — enforce sha256 between
// scripts/agent-orchestrator.js (+ /*.js) and plugin copies.
// ─────────────────────────────────────────────────────────────

const ORCH_MAIN_SRC = 'scripts/agent-orchestrator.js';
const ORCH_MAIN_DST = 'plugins/tech-persistence/scripts/agent-orchestrator.js';
const ORCH_SUB_SRC_DIR = 'scripts/agent-orchestrator';
const ORCH_SUB_DST_DIR = 'plugins/tech-persistence/scripts/agent-orchestrator';
const ORCH_CODEX_HOOK_DST_DIR = 'plugins/tech-persistence/codex-hooks/agent-orchestrator';

function setupOrchestratorFixture(dir, mainContent, submodules = {}) {
  writeFile(dir, ORCH_MAIN_SRC, mainContent);
  writeFile(dir, ORCH_MAIN_DST, mainContent);
  for (const [name, content] of Object.entries(submodules)) {
    writeFile(dir, `${ORCH_SUB_SRC_DIR}/${name}`, content);
    writeFile(dir, `${ORCH_SUB_DST_DIR}/${name}`, content);
    writeFile(dir, `${ORCH_CODEX_HOOK_DST_DIR}/${name}`, content);
  }
}

function scenarioOrchestratorSynced() {
  const dir = makeRepo('s8');
  clearRequireCache(dir);

  setupOrchestratorFixture(dir, '// orchestrator v1\nmodule.exports = {};\n', {
    'queue.js': '// queue\n',
  });
  gitAdd(dir, ORCH_MAIN_SRC, ORCH_MAIN_DST,
    `${ORCH_SUB_SRC_DIR}/queue.js`, `${ORCH_SUB_DST_DIR}/queue.js`,
    `${ORCH_CODEX_HOOK_DST_DIR}/queue.js`);

  const res = runCheck(dir);
  assert(res.code === 0, `expected exit 0, got ${res.code}. stderr=${res.stderr}`);
  assert(
    !/hook 内部异常已忽略|fail-open 放行|MISSING_TRANSFORMERS/.test(res.stderr),
    `expected real pass, got fail-open: stderr=${res.stderr}`
  );
}

function scenarioCodexHookWorktreeOnlySync() {
  const dir = makeRepo('s8-index');
  clearRequireCache(dir);

  setupOrchestratorFixture(dir, '// orchestrator v1\n', { 'queue.js': '// queue v1\n' });
  gitAdd(dir, ORCH_MAIN_SRC, ORCH_MAIN_DST,
    `${ORCH_SUB_SRC_DIR}/queue.js`, `${ORCH_SUB_DST_DIR}/queue.js`,
    `${ORCH_CODEX_HOOK_DST_DIR}/queue.js`);
  execSync('git commit -q -m "synced v1"', { cwd: dir });

  writeFile(dir, `${ORCH_SUB_SRC_DIR}/queue.js`, '// queue v2\n');
  writeFile(dir, `${ORCH_SUB_DST_DIR}/queue.js`, '// queue v2\n');
  writeFile(dir, `${ORCH_CODEX_HOOK_DST_DIR}/queue.js`, '// queue v2\n');
  gitAdd(dir, `${ORCH_SUB_SRC_DIR}/queue.js`, `${ORCH_SUB_DST_DIR}/queue.js`);

  const res = runCheck(dir);
  assert(res.code === 1, `expected exit 1, got ${res.code}. stderr=${res.stderr}`);
  assert(/codex-hooks\/agent-orchestrator\/queue\.js/.test(res.stderr), `stderr missing unstaged Codex hook path: ${res.stderr}`);
  assert(/sha256 mismatch|not staged|index/.test(res.stderr), `stderr missing index mismatch reason: ${res.stderr}`);
}

function scenarioCodexHookIndexSymlinkRejected() {
  const dir = makeRepo('s8-index-symlink');
  clearRequireCache(dir);

  setupOrchestratorFixture(dir, '// orchestrator v1\n', { 'queue.js': '// queue v1\n' });
  gitAdd(dir, ORCH_MAIN_SRC, ORCH_MAIN_DST,
    `${ORCH_SUB_SRC_DIR}/queue.js`, `${ORCH_SUB_DST_DIR}/queue.js`,
    `${ORCH_CODEX_HOOK_DST_DIR}/queue.js`);
  execSync('git commit -q -m "synced"', { cwd: dir });
  stageIndexSymlink(dir, `${ORCH_CODEX_HOOK_DST_DIR}/queue.js`, '../../../scripts/agent-orchestrator/queue.js');

  const res = runCheck(dir);
  assert(res.code === 1, `expected exit 1, got ${res.code}. stderr=${res.stderr}`);
  assert(/codex-hooks\/agent-orchestrator\/queue\.js/.test(res.stderr), `stderr missing symlink path: ${res.stderr}`);
  assert(/regular|mode|symlink|entry/.test(res.stderr), `stderr missing non-regular entry reason: ${res.stderr}`);
}

function scenarioCodexHookIndexConflictRejected() {
  const dir = makeRepo('s8-index-conflict');
  clearRequireCache(dir);

  setupOrchestratorFixture(dir, '// orchestrator v1\n', { 'queue.js': '// queue v1\n' });
  gitAdd(dir, ORCH_MAIN_SRC, ORCH_MAIN_DST,
    `${ORCH_SUB_SRC_DIR}/queue.js`, `${ORCH_SUB_DST_DIR}/queue.js`,
    `${ORCH_CODEX_HOOK_DST_DIR}/queue.js`);
  execSync('git commit -q -m "synced"', { cwd: dir });
  stageIndexConflict(dir, `${ORCH_CODEX_HOOK_DST_DIR}/queue.js`);

  const res = runCheck(dir);
  assert(res.code === 1, `expected exit 1, got ${res.code}. stderr=${res.stderr}`);
  assert(/codex-hooks\/agent-orchestrator\/queue\.js/.test(res.stderr), `stderr missing conflicted path: ${res.stderr}`);
  assert(/conflict|non-zero stage/.test(res.stderr), `stderr missing conflict reason: ${res.stderr}`);
}

function scenarioCodexHookRootSymlinkRejected() {
  const dir = makeRepo('s8-root-symlink');
  clearRequireCache(dir);

  setupOrchestratorFixture(dir, '// orchestrator v1\n', { 'queue.js': '// queue v1\n' });
  gitAdd(dir, ORCH_MAIN_SRC, ORCH_MAIN_DST,
    `${ORCH_SUB_SRC_DIR}/queue.js`, `${ORCH_SUB_DST_DIR}/queue.js`,
    `${ORCH_CODEX_HOOK_DST_DIR}/queue.js`);
  execSync('git commit -q -m "synced"', { cwd: dir });
  stageIndexTreeSymlink(dir, ORCH_CODEX_HOOK_DST_DIR, '../../../scripts/agent-orchestrator');

  const res = runCheck(dir);
  assert(res.code === 1, `expected exit 1, got ${res.code}. stderr=${res.stderr}`);
  assert(/codex-hooks\/agent-orchestrator(?:\s|$)/m.test(res.stderr), `stderr missing bare managed root: ${res.stderr}`);
  assert(/mode 120000|bare.*root|implicit directory/.test(res.stderr), `stderr missing root entry type reason: ${res.stderr}`);
}

function scenarioUnrelatedIndexConflictIgnored() {
  const dir = makeRepo('s8-unrelated-conflict');
  clearRequireCache(dir);

  writeFile(dir, 'notes.txt', 'clean\n');
  gitAdd(dir, 'notes.txt');
  execSync('git commit -q -m "notes"', { cwd: dir });
  stageIndexConflict(dir, 'notes.txt');

  const res = runCheck(dir);
  assert(res.code === 0, `unrelated conflict should not trigger orchestrator guard. stderr=${res.stderr}`);
}

function scenarioCodexHookControlCharacterOrphanRejected() {
  const dir = makeRepo('s8-control-char');
  clearRequireCache(dir);

  setupOrchestratorFixture(dir, '// orchestrator v1\n', { 'queue.js': '// queue v1\n' });
  gitAdd(dir, ORCH_MAIN_SRC, ORCH_MAIN_DST,
    `${ORCH_SUB_SRC_DIR}/queue.js`, `${ORCH_SUB_DST_DIR}/queue.js`,
    `${ORCH_CODEX_HOOK_DST_DIR}/queue.js`);
  execSync('git commit -q -m "synced"', { cwd: dir });
  // DEL is a control character that Git C-quotes in newline-delimited output,
  // but unlike LF it can still be represented in a Windows Git index fixture.
  stageIndexFile(dir, `${ORCH_CODEX_HOOK_DST_DIR}/orphan\x7f.js`, '// orphan\n');

  const res = runCheck(dir);
  assert(res.code === 1, `expected exit 1, got ${res.code}. stderr=${res.stderr}`);
  assert(/orphan plugin submodule in index/.test(res.stderr), `stderr missing control-character orphan reason: ${res.stderr}`);
}

function scenarioOrchestratorTampered() {
  const dir = makeRepo('s9');
  clearRequireCache(dir);

  setupOrchestratorFixture(dir, '// orchestrator v1\n', { 'queue.js': '// queue v1\n' });
  gitAdd(dir, ORCH_MAIN_SRC, ORCH_MAIN_DST,
    `${ORCH_SUB_SRC_DIR}/queue.js`, `${ORCH_SUB_DST_DIR}/queue.js`,
    `${ORCH_CODEX_HOOK_DST_DIR}/queue.js`);
  execSync('git commit -q -m "synced"', { cwd: dir });

  // Tamper plugin copy of a submodule
  writeFile(dir, `${ORCH_SUB_DST_DIR}/queue.js`, '// queue v1\n// TAMPERED\n');
  gitAdd(dir, `${ORCH_SUB_DST_DIR}/queue.js`);

  const res = runCheck(dir);
  assert(res.code === 1, `expected exit 1, got ${res.code}. stderr=${res.stderr}`);
  assert(/agent-orchestrator\/queue\.js/.test(res.stderr), `stderr missing file name: ${res.stderr}`);
  assert(/sha256 mismatch/.test(res.stderr), `stderr missing reason: ${res.stderr}`);
  assert(/build-codex-plugin/.test(res.stderr), `stderr missing repair command: ${res.stderr}`);
}

function scenarioCodexHookOrchestratorTampered() {
  const dir = makeRepo('s9-codex-hook');
  clearRequireCache(dir);

  setupOrchestratorFixture(dir, '// orchestrator v1\n', { 'queue.js': '// queue v1\n' });
  gitAdd(dir, ORCH_MAIN_SRC, ORCH_MAIN_DST,
    `${ORCH_SUB_SRC_DIR}/queue.js`, `${ORCH_SUB_DST_DIR}/queue.js`,
    `${ORCH_CODEX_HOOK_DST_DIR}/queue.js`);
  execSync('git commit -q -m "synced"', { cwd: dir });

  writeFile(dir, `${ORCH_CODEX_HOOK_DST_DIR}/queue.js`, '// queue v1\n// TAMPERED\n');
  gitAdd(dir, `${ORCH_CODEX_HOOK_DST_DIR}/queue.js`);

  const res = runCheck(dir);
  assert(res.code === 1, `expected exit 1, got ${res.code}. stderr=${res.stderr}`);
  assert(/codex-hooks\/agent-orchestrator\/queue\.js/.test(res.stderr), `stderr missing Codex hook file name: ${res.stderr}`);
  assert(/sha256 mismatch/.test(res.stderr), `stderr missing reason: ${res.stderr}`);
}

function scenarioOrchestratorCRLFSource() {
  // Windows editors may save source with CRLF. Plugin build always writes LF.
  // Raw-byte sha would mismatch forever; LF-normalization makes them equal.
  const dir = makeRepo('s10');
  clearRequireCache(dir);

  const content = '// orchestrator\nmodule.exports = {};\n';
  writeFile(dir, ORCH_MAIN_SRC, content.replace(/\n/g, '\r\n'));  // CRLF source
  writeFile(dir, ORCH_MAIN_DST, content);                          // LF plugin copy
  gitAdd(dir, ORCH_MAIN_SRC, ORCH_MAIN_DST);

  const res = runCheck(dir);
  assert(res.code === 0, `expected exit 0 (LF-normalized hash should match), got ${res.code}. stderr=${res.stderr}`);
  assert(
    !/hook 内部异常已忽略|fail-open 放行|sha256 mismatch/.test(res.stderr),
    `expected clean pass without sha mismatch, stderr=${res.stderr}`
  );
}

function scenarioOrchestratorSourceDeletedOrphan() {
  const dir = makeRepo('s11');
  clearRequireCache(dir);

  setupOrchestratorFixture(dir, '// orchestrator\n', { 'queue.js': '// queue\n', 'locks.js': '// locks\n' });
  gitAdd(dir, ORCH_MAIN_SRC, ORCH_MAIN_DST,
    `${ORCH_SUB_SRC_DIR}/queue.js`, `${ORCH_SUB_DST_DIR}/queue.js`,
    `${ORCH_CODEX_HOOK_DST_DIR}/queue.js`,
    `${ORCH_SUB_SRC_DIR}/locks.js`, `${ORCH_SUB_DST_DIR}/locks.js`,
    `${ORCH_CODEX_HOOK_DST_DIR}/locks.js`);
  execSync('git commit -q -m "synced with submodules"', { cwd: dir });

  // Delete source submodule but leave plugin copy → orphan
  execSync(`git rm -- "${ORCH_SUB_SRC_DIR}/locks.js"`, { cwd: dir });

  const res = runCheck(dir);
  assert(res.code === 1, `expected exit 1, got ${res.code}. stderr=${res.stderr}`);
  assert(/orphan plugin submodule|source file missing/.test(res.stderr), `stderr missing orphan/missing msg: ${res.stderr}`);
}

function scenarioCodexHookOrchestratorOrphan() {
  const dir = makeRepo('s11-codex-hook');
  clearRequireCache(dir);

  setupOrchestratorFixture(dir, '// orchestrator\n', { 'queue.js': '// queue\n' });
  writeFile(dir, `${ORCH_CODEX_HOOK_DST_DIR}/orphan.js`, '// orphan\n');
  gitAdd(dir, ORCH_MAIN_SRC, ORCH_MAIN_DST,
    `${ORCH_SUB_SRC_DIR}/queue.js`, `${ORCH_SUB_DST_DIR}/queue.js`,
    `${ORCH_CODEX_HOOK_DST_DIR}/queue.js`, `${ORCH_CODEX_HOOK_DST_DIR}/orphan.js`);

  const res = runCheck(dir);
  assert(res.code === 1, `expected exit 1, got ${res.code}. stderr=${res.stderr}`);
  assert(/codex-hooks\/agent-orchestrator\/orphan\.js/.test(res.stderr), `stderr missing Codex hook orphan: ${res.stderr}`);
  assert(/orphan plugin submodule|source file does not exist/.test(res.stderr), `stderr missing orphan reason: ${res.stderr}`);
}

function scenarioOrchestratorNestedSubdir() {
  // build-codex-plugin.copyAgentOrchestratorSubmodules is non-recursive.
  // pre-commit-check must surface that contract by reporting nested dirs.
  const dir = makeRepo('s12');
  clearRequireCache(dir);

  setupOrchestratorFixture(dir, '// orchestrator\n', { 'queue.js': '// queue\n' });
  writeFile(dir, `${ORCH_SUB_SRC_DIR}/providers/claude.js`, '// nested provider\n');
  gitAdd(dir, ORCH_MAIN_SRC, ORCH_MAIN_DST,
    `${ORCH_SUB_SRC_DIR}/queue.js`, `${ORCH_SUB_DST_DIR}/queue.js`,
    `${ORCH_CODEX_HOOK_DST_DIR}/queue.js`,
    `${ORCH_SUB_SRC_DIR}/providers/claude.js`);

  const res = runCheck(dir);
  assert(res.code === 1, `expected exit 1, got ${res.code}. stderr=${res.stderr}`);
  assert(/nested directory|non-recursive/.test(res.stderr), `stderr missing nested-dir reason: ${res.stderr}`);
}

function scenarioGrandfatheredPlan() {
  const dir = makeRepo('s5');
  clearRequireCache(dir);

  const planContent = `---
title: "Old plan"
status: completed
created: "2026-04-09"
tags: [sprint]
---

# Old

## 需求分析

This plan predates ADR-012 and has no 「关键假设验证」 section.
`;
  writeFile(dir, 'docs/plans/2026-04-09-old.md', planContent);
  gitAdd(dir, 'docs/plans/2026-04-09-old.md');

  const res = runCheck(dir);
  assert(res.code === 0, `expected exit 0 (grandfathered), got ${res.code}. stderr=${res.stderr}`);
}

// ─────────────────────────────────────────────────────────────
// Plan completion verify scenarios (S13a-f) — C7 / ADR-013.
// Validate that sprints marked status:completed have actually
// touched the inline-code paths claimed by checked tasks.
// ─────────────────────────────────────────────────────────────

function planWithFrontmatter({ type, status, body }) {
  return `---
title: "Smoke plan"
type: ${type}
status: ${status}
created: "2026-05-13"
tags: [sprint]
---

# Smoke plan

## 需求分析

### 风险和假设

**关键假设验证**:

| 假设 | 验证方式 | 实际 |
|------|---------|------|
| 一项假设是这样的需要确认 | Read 一些文件并跑命令验证 | 已确认通过且无问题 |
| 第二项假设也是这样需要看 | Read 别的文件并跑 grep 命令 | 已确认通过且无问题 |
| 第三项假设这样验证 | 跑一些命令做验证 | 实际符合预期目标 |

${body}
`;
}

function scenarioPlanCompletionPathInDiff() {
  // S13a: type=sprint + status=completed + checked task with path that DOES appear in diff → pass
  const dir = makeRepo('s13a');
  clearRequireCache(dir);

  // Pre-create a target file and commit, so it appears in `git log` since the plan date.
  writeFile(dir, 'scripts/foo.js', '// foo\n');
  gitAdd(dir, 'scripts/foo.js');
  execSync('git commit -q -m "add foo"', { cwd: dir });

  const body = `## 技术方案

### 任务拆解

- [x] **Task 1**: implement foo — 文件: \`scripts/foo.js\`
`;
  writeFile(dir, 'docs/plans/2026-05-13-smoke.md', planWithFrontmatter({
    type: 'sprint', status: 'completed', body,
  }));
  gitAdd(dir, 'docs/plans/2026-05-13-smoke.md');

  const res = runCheck(dir);
  assert(res.code === 0, `expected exit 0, got ${res.code}. stderr=${res.stderr}`);
  assert(
    !/hook 内部异常已忽略|fail-open 放行|MISSING_TRANSFORMERS/.test(res.stderr),
    `expected real pass, got fail-open: stderr=${res.stderr}`
  );
}

function scenarioPlanCompletionPathMissing() {
  // S13b: type=sprint + status=completed + checked task with path NOT in diff → fail
  const dir = makeRepo('s13b');
  clearRequireCache(dir);

  // No prior commit touching scripts/missing.js, and not staged either.
  const body = `## 技术方案

### 任务拆解

- [x] **Task 1**: implement missing — 文件: \`scripts/missing.js\`
`;
  writeFile(dir, 'docs/plans/2026-05-13-smoke.md', planWithFrontmatter({
    type: 'sprint', status: 'completed', body,
  }));
  gitAdd(dir, 'docs/plans/2026-05-13-smoke.md');

  const res = runCheck(dir);
  assert(res.code === 1, `expected exit 1, got ${res.code}. stderr=${res.stderr}`);
  assert(/Plan completion verify/.test(res.stderr), `stderr missing C7 marker: ${res.stderr}`);
  assert(/scripts\/missing\.js/.test(res.stderr), `stderr missing path: ${res.stderr}`);
  assert(/Task 1/.test(res.stderr), `stderr missing task ref: ${res.stderr}`);
}

function scenarioPlanCompletionNoCodeTask() {
  // S13c: type=sprint + status=completed + checked task but NO inline-code path → skip (research sprint)
  const dir = makeRepo('s13c');
  clearRequireCache(dir);

  const body = `## 技术方案

### 任务拆解

- [x] **Task 1**: write research findings (no code)
- [x] **Task 2**: interview stakeholders
`;
  writeFile(dir, 'docs/plans/2026-05-13-smoke.md', planWithFrontmatter({
    type: 'sprint', status: 'completed', body,
  }));
  gitAdd(dir, 'docs/plans/2026-05-13-smoke.md');

  const res = runCheck(dir);
  assert(res.code === 0, `expected exit 0 (research skip), got ${res.code}. stderr=${res.stderr}`);
}

function scenarioPlanCompletionNotSprintType() {
  // S13d: type=plan + status=completed + path missing → skip (only `type:sprint` triggers)
  const dir = makeRepo('s13d');
  clearRequireCache(dir);

  const body = `## 任务拆解

- [x] **Task 1**: implement — 文件: \`scripts/missing.js\`
`;
  writeFile(dir, 'docs/plans/2026-05-13-smoke.md', planWithFrontmatter({
    type: 'plan', status: 'completed', body,
  }));
  gitAdd(dir, 'docs/plans/2026-05-13-smoke.md');

  const res = runCheck(dir);
  assert(res.code === 0, `expected exit 0 (non-sprint skip), got ${res.code}. stderr=${res.stderr}`);
}

function scenarioPlanCompletionStatusNotCompleted() {
  // S13e: type=sprint + status=in-progress + path missing → skip (only completed triggers)
  const dir = makeRepo('s13e');
  clearRequireCache(dir);

  const body = `## 任务拆解

- [x] **Task 1**: implement — 文件: \`scripts/missing.js\`
`;
  writeFile(dir, 'docs/plans/2026-05-13-smoke.md', planWithFrontmatter({
    type: 'sprint', status: 'in-progress', body,
  }));
  gitAdd(dir, 'docs/plans/2026-05-13-smoke.md');

  const res = runCheck(dir);
  assert(res.code === 0, `expected exit 0 (status skip), got ${res.code}. stderr=${res.stderr}`);
}

function scenarioPlanCompletionGrandfathered() {
  // S13f: filename date < 2026-05-12 + status=completed + path missing → skip (grandfather)
  const dir = makeRepo('s13f');
  clearRequireCache(dir);

  const body = `## 任务拆解

- [x] **Task 1**: implement — 文件: \`scripts/missing.js\`
`;
  // Use a filename date strictly before the grandfather threshold.
  const planContent = `---
title: "Old"
type: sprint
status: completed
created: "2026-04-15"
---

${body}
`;
  writeFile(dir, 'docs/plans/2026-04-15-old.md', planContent);
  gitAdd(dir, 'docs/plans/2026-04-15-old.md');

  const res = runCheck(dir);
  assert(res.code === 0, `expected exit 0 (grandfather), got ${res.code}. stderr=${res.stderr}`);
}

// ─────────────────────────────────────────────────────────────
// Solution index sync scenarios (S14a-b) — docs/solutions is the
// source of truth; index.jsonl + the Claude runtime projection must be regenerated by
// scripts/sync-solution-index.js before commit.
// ─────────────────────────────────────────────────────────────

function writeSolutionDoc(dir, title, summary) {
  writeFile(dir, 'docs/solutions/2026-05-18-sync-smoke.md', `---
title: "${title}"
date: 2026-05-18
tags: [solution, smoke]
---

# ${title}

## Problem

${summary}
`);
}

function syncSolutions(dir) {
  clearRequireCache(dir);
  const sync = require(path.join(dir, 'scripts/sync-solution-index.js'));
  sync.syncSolutionIndex(dir, { targets: ['claude', 'codex'] });
}

function stageSolutionSet(dir) {
  gitAdd(
    dir,
    'docs/solutions/2026-05-18-sync-smoke.md',
    'docs/solutions/index.jsonl',
    'CLAUDE.md'
  );
}

function scenarioSolutionIndexChangedNotSynced() {
  const dir = makeRepo('s14a');
  clearRequireCache(dir);

  writeSolutionDoc(dir, 'Smoke Solution v1', 'Original summary.');
  syncSolutions(dir);
  stageSolutionSet(dir);
  execSync('git commit -q -m "solution synced"', { cwd: dir });

  writeSolutionDoc(dir, 'Smoke Solution v2', 'Updated summary that should force regenerated projections.');
  gitAdd(dir, 'docs/solutions/2026-05-18-sync-smoke.md');

  const res = runCheck(dir);
  assert(res.code === 1, `expected exit 1, got ${res.code}. stderr=${res.stderr}`);
  assert(/Solution index sync/.test(res.stderr), `stderr missing solution index marker: ${res.stderr}`);
  assert(/docs\/solutions\/index\.jsonl/.test(res.stderr), `stderr missing index path: ${res.stderr}`);
  assert(/CLAUDE\.md/.test(res.stderr), `stderr missing CLAUDE.md projection path: ${res.stderr}`);
  assert(!/AGENTS\.md/.test(res.stderr), `stderr must not require an AGENTS.md projection: ${res.stderr}`);
  assert(/sync-solution-index\.js --all/.test(res.stderr), `stderr missing repair command: ${res.stderr}`);
}

function scenarioSolutionIndexChangedAndSynced() {
  const dir = makeRepo('s14b');
  clearRequireCache(dir);

  writeSolutionDoc(dir, 'Smoke Solution v1', 'Original summary.');
  syncSolutions(dir);
  stageSolutionSet(dir);
  execSync('git commit -q -m "solution synced"', { cwd: dir });

  writeSolutionDoc(dir, 'Smoke Solution v2', 'Updated summary with regenerated projections.');
  syncSolutions(dir);
  stageSolutionSet(dir);

  const res = runCheck(dir);
  assert(res.code === 0, `expected exit 0, got ${res.code}. stderr=${res.stderr}`);
  assert(
    !/hook 内部异常已忽略|fail-open 放行|Solution index sync/.test(res.stderr),
    `expected real pass without solution drift: stderr=${res.stderr}`
  );
}

function scenarioAgentsChangedDoesNotRequireSolutionProjection() {
  const dir = makeRepo('s15c');
  clearRequireCache(dir);

  writeFile(dir, 'AGENTS.md', '# Agents\n\nCodex reads solution history on demand.\n');
  gitAdd(dir, 'AGENTS.md');

  const res = runCheck(dir);
  assert(res.code === 0, `expected exit 0, got ${res.code}. stderr=${res.stderr}`);
  assert(
    !/Solution index sync|AGENTS\.md.*projection/.test(res.stderr),
    `AGENTS.md must not be treated as a generated solution projection: ${res.stderr}`
  );
}

// ─────────────────────────────────────────────────────────────
// Knowledge drift scenarios (S16a-e) — 缺陷 E. 用 .claude/rules/*.md 隔离其他 checker。
// ─────────────────────────────────────────────────────────────

function scenarioDriftKnowledgePass() {
  // 源码前缀 + 行号 + 文件存在(tracked) → ok, exit 0 (not fail-open)
  const dir = makeRepo('s16a');
  clearRequireCache(dir);

  writeFile(dir, 'scripts/real-target.js', '// real\n');
  writeFile(dir, '.claude/rules/drift-test.md',
    '# Drift\n\n引用 `scripts/real-target.js:3` 指向真实文件。\n');
  gitAdd(dir, 'scripts/real-target.js', '.claude/rules/drift-test.md');

  const res = runCheck(dir);
  assert(res.code === 0, `expected exit 0, got ${res.code}. stderr=${res.stderr}`);
  assert(
    !/hook 内部异常已忽略|fail-open 放行|Knowledge drift 检测失败/.test(res.stderr),
    `expected real pass, got: ${res.stderr}`
  );
}

function scenarioDriftKnowledgeBlock() {
  // 源码前缀 + 行号 + 文件不存在 → block exit 1 (break-test 负样本)
  const dir = makeRepo('s16b');
  clearRequireCache(dir);

  writeFile(dir, '.claude/rules/drift-test.md',
    '# Drift\n\n引用 `scripts/ghost-file.js:10` 指向不存在的源码文件。\n');
  gitAdd(dir, '.claude/rules/drift-test.md');

  const res = runCheck(dir);
  assert(res.code === 1, `expected exit 1, got ${res.code}. stderr=${res.stderr}`);
  assert(/Knowledge drift 检测失败/.test(res.stderr), `stderr missing drift block marker: ${res.stderr}`);
  assert(/scripts\/ghost-file\.js/.test(res.stderr), `stderr missing path: ${res.stderr}`);
}

function scenarioDriftKnowledgeWarn() {
  // 裸文件名 glob 0 匹配 → warn, 不阻塞 (exit 0) + stderr 含 warn
  const dir = makeRepo('s16c');
  clearRequireCache(dir);

  writeFile(dir, '.claude/rules/drift-test.md',
    '# Drift\n\n引用裸名 `ghost-bare-xyz.js:5`（仓库无此 basename）。\n');
  gitAdd(dir, '.claude/rules/drift-test.md');

  const res = runCheck(dir);
  assert(res.code === 0, `expected exit 0 (warn not block), got ${res.code}. stderr=${res.stderr}`);
  assert(/Knowledge drift 提示/.test(res.stderr), `stderr missing drift warn: ${res.stderr}`);
  assert(/ghost-bare-xyz\.js/.test(res.stderr), `stderr missing bare name: ${res.stderr}`);
}

function scenarioDriftKnowledgeSkip() {
  // ... 简写 + 运行时前缀 → skip, exit 0 无 drift 输出
  const dir = makeRepo('s16d');
  clearRequireCache(dir);

  writeFile(dir, '.claude/rules/drift-test.md',
    '# Drift\n\n简写 `plugins/.../foo.js:10` 与运行时 `.codex/settings.json:3` 都应 skip。\n');
  gitAdd(dir, '.claude/rules/drift-test.md');

  const res = runCheck(dir);
  assert(res.code === 0, `expected exit 0 (skip), got ${res.code}. stderr=${res.stderr}`);
  assert(!/Knowledge drift/.test(res.stderr), `expected no drift output for skipped refs: ${res.stderr}`);
}

function scenarioDriftKnowledgeFailOpen() {
  // lib 缺失 → fail-open exit 0 + marker (break-impl 负样本)
  const dir = makeRepo('s16e');
  clearRequireCache(dir);

  writeFile(dir, '.claude/rules/drift-test.md', '# Drift\n\n引用 `scripts/ghost.js:1`。\n');
  gitAdd(dir, '.claude/rules/drift-test.md');

  fs.rmSync(path.join(dir, 'scripts/lib/knowledge-drift.js'));

  const res = runCheck(dir);
  assert(res.code === 0, `expected exit 0 (fail-open), got ${res.code}. stderr=${res.stderr}`);
  assert(
    /hook 内部异常已忽略|fail-open 放行/.test(res.stderr),
    `expected fail-open diagnostic: ${res.stderr}`
  );
}

function scenarioPs1NonAsciiWithoutBomBlocked() {
  const dir = makeRepo('s17a');
  clearRequireCache(dir);

  writeFile(dir, 'scripts/example.ps1', '<#\n.SYNOPSIS\n自进化工程系统\n#>\nWrite-Host "ok"\n');
  gitAdd(dir, 'scripts/example.ps1');

  const res = runCheck(dir);
  assert(res.code === 1, `expected exit 1, got ${res.code}. stderr=${res.stderr}`);
  assert(/PowerShell UTF-8 BOM 检查失败/.test(res.stderr), `stderr missing BOM header: ${res.stderr}`);
  assert(/scripts\/example\.ps1:3/.test(res.stderr), `stderr missing file:line: ${res.stderr}`);
}

function scenarioPs1NonAsciiWithBomAllowed() {
  const dir = makeRepo('s17b');
  clearRequireCache(dir);

  const content = Buffer.concat([
    Buffer.from([0xef, 0xbb, 0xbf]),
    Buffer.from('<#\n自进化工程系统\n#>\nWrite-Host "ok"\n', 'utf8'),
  ]);
  writeFile(dir, 'scripts/example.ps1', content);
  gitAdd(dir, 'scripts/example.ps1');

  const res = runCheck(dir);
  assert(res.code === 0, `expected exit 0, got ${res.code}. stderr=${res.stderr}`);
  assert(!/hook 内部异常已忽略|fail-open 放行/.test(res.stderr), `unexpected fail-open: ${res.stderr}`);
}

function scenarioPs1AsciiOnlyWithoutBomAllowed() {
  const dir = makeRepo('s17c');
  clearRequireCache(dir);

  writeFile(dir, 'scripts/example.ps1', 'Write-Host "ASCII only"\n');
  gitAdd(dir, 'scripts/example.ps1');

  const res = runCheck(dir);
  assert(res.code === 0, `expected exit 0, got ${res.code}. stderr=${res.stderr}`);
  assert(!/hook 内部异常已忽略|fail-open 放行/.test(res.stderr), `unexpected fail-open: ${res.stderr}`);
}

function scenarioPs1WorktreeOnlyBomFixStillBlocked() {
  const dir = makeRepo('s17d');
  clearRequireCache(dir);

  const body = Buffer.from('<#\n中文说明\n#>\nWrite-Host "ok"\n', 'utf8');
  writeFile(dir, 'scripts/example.ps1', body);
  gitAdd(dir, 'scripts/example.ps1');

  // Fix only in working tree without re-staging; staged blob is still BOM-less.
  writeFile(dir, 'scripts/example.ps1', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), body]));

  const res = runCheck(dir);
  assert(res.code === 1, `expected exit 1 for stale BOM-less index blob, got ${res.code}. stderr=${res.stderr}`);
  assert(/scripts\/example\.ps1:2/.test(res.stderr), `stderr missing file:line: ${res.stderr}`);
}

// ─────────────────────────────────────────────────────────────
// Main
// ─────────────────────────────────────────────────────────────

function main() {
  process.stdout.write('\nsmoke: pre-commit-check.js\n');
  runScenario('S1: user-level changed but derived not synced → exit 1', scenarioUserLevelChangedNotSynced);
  runScenario('S2: user-level changed and derived synced → exit 0 (not fail-open)', scenarioUserLevelChangedAndSynced);
  runScenario('S2b: propagate refreshes Claude command skills', scenarioPropagatePreservesClaudeCommandSkillProjection);
  runScenario('S3: new plan doc missing 关键假设验证 → exit 1', scenarioPlanMissingAssumptionSection);
  runScenario('S4: new plan doc with 关键假设验证 → exit 0', scenarioPlanWithAssumptionSection);
  runScenario('S5: grandfathered old plan (filename date < 2026-05-12) → exit 0', scenarioGrandfatheredPlan);
  runScenario('S6: user-level/rules/ source out of sync → exit 1 with --rules in repair cmd', scenarioRulesPathOutOfSync);
  runScenario('S7: top-level docs/plans/*-handoff-*.md staged → exit 1', scenarioTopLevelHandoffBlocked);
  runScenario('S8: missing transformer module → exit 0 with fail-open diagnostic', scenarioFailOpenOnMissingTransformer);
  runScenario('S8b: pre-commit module imports with managed-path predicate export', scenarioPreCommitModuleImports);
  runScenario('S9: orchestrator src+plugin synced → exit 0 (not fail-open)', scenarioOrchestratorSynced);
  runScenario('S9b: Codex hook only synced in worktree, stale in index → exit 1', scenarioCodexHookWorktreeOnlySync);
  runScenario('S9c: Codex hook symlink entry in index → exit 1', scenarioCodexHookIndexSymlinkRejected);
  runScenario('S9d: Codex hook conflicted index stages → exit 1', scenarioCodexHookIndexConflictRejected);
  runScenario('S9e: bare Codex hook root symlink in index → exit 1 with root mode', scenarioCodexHookRootSymlinkRejected);
  runScenario('S9f: unrelated conflicted index path does not trigger orchestrator guard', scenarioUnrelatedIndexConflictIgnored);
  runScenario('S9g: control-character Codex hook orphan in index → exit 1', scenarioCodexHookControlCharacterOrphanRejected);
  runScenario('S10: orchestrator plugin tampered → exit 1 with file name + sha mismatch', scenarioOrchestratorTampered);
  runScenario('S10b: Codex hook orchestrator tampered → exit 1 with file name + sha mismatch', scenarioCodexHookOrchestratorTampered);
  runScenario('S11: orchestrator source CRLF + plugin LF → exit 0 (LF-normalized)', scenarioOrchestratorCRLFSource);
  runScenario('S12: orchestrator source submodule deleted, plugin remains → exit 1 (orphan)', scenarioOrchestratorSourceDeletedOrphan);
  runScenario('S12b: Codex hook orchestrator orphan → exit 1 (orphan)', scenarioCodexHookOrchestratorOrphan);
  runScenario('S13: nested subdir under scripts/agent-orchestrator/ → exit 1 (non-recursive build)', scenarioOrchestratorNestedSubdir);
  runScenario('S14a: sprint completed + checked task path in diff → exit 0 (not fail-open)', scenarioPlanCompletionPathInDiff);
  runScenario('S14b: sprint completed + checked task path missing → exit 1 with C7 marker + path', scenarioPlanCompletionPathMissing);
  runScenario('S14c: sprint completed + checked task without inline-code path → exit 0 (research skip)', scenarioPlanCompletionNoCodeTask);
  runScenario('S14d: type=plan (not sprint) + status=completed → exit 0 (non-sprint skip)', scenarioPlanCompletionNotSprintType);
  runScenario('S14e: sprint type but status=in-progress → exit 0 (status skip)', scenarioPlanCompletionStatusNotCompleted);
  runScenario('S14f: grandfathered date + completed + path missing → exit 0', scenarioPlanCompletionGrandfathered);
  runScenario('S15a: docs/solutions changed but index/projections stale → exit 1', scenarioSolutionIndexChangedNotSynced);
  runScenario('S15b: docs/solutions changed and index/projections synced → exit 0', scenarioSolutionIndexChangedAndSynced);
  runScenario('S15c: AGENTS.md changed without solution projection → exit 0', scenarioAgentsChangedDoesNotRequireSolutionProjection);
  runScenario('S16a: knowledge drift — 源码前缀引用存在文件 → exit 0 (not fail-open)', scenarioDriftKnowledgePass);
  runScenario('S16b: knowledge drift — 源码前缀引用缺失文件 → exit 1 block', scenarioDriftKnowledgeBlock);
  runScenario('S16c: knowledge drift — 裸名无匹配 → exit 0 warn (不阻塞)', scenarioDriftKnowledgeWarn);
  runScenario('S16d: knowledge drift — ... 简写 + 运行时前缀 → exit 0 skip', scenarioDriftKnowledgeSkip);
  runScenario('S16e: knowledge drift — lib 缺失 → exit 0 fail-open', scenarioDriftKnowledgeFailOpen);
  runScenario('S17a: .ps1 with non-ASCII without UTF-8 BOM → exit 1', scenarioPs1NonAsciiWithoutBomBlocked);
  runScenario('S17b: .ps1 with non-ASCII and UTF-8 BOM → exit 0', scenarioPs1NonAsciiWithBomAllowed);
  runScenario('S17c: .ps1 pure ASCII without BOM → exit 0', scenarioPs1AsciiOnlyWithoutBomAllowed);
  runScenario('S17d: .ps1 BOM added only in worktree (index still BOM-less) → exit 1', scenarioPs1WorktreeOnlyBomFixStillBlocked);

  process.stdout.write(`\nresult: ${passed} passed, ${failed} failed\n`);

  if (!KEEP) {
    for (const dir of tmpDirs) {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
    }
  } else {
    process.stdout.write(`tmp dirs kept:\n${tmpDirs.map((d) => `  ${d}`).join('\n')}\n`);
  }

  process.exit(failed === 0 ? 0 : 1);
}

main();
