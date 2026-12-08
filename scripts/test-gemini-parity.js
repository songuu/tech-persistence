#!/usr/bin/env node
'use strict';

/**
 * test-gemini-parity.js — End-to-end offline regression and parity suite for
 * Gemini (Google Antigravity + Gemini CLI) 6-layer full-stack support and P0 fixes.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const repoRoot = path.resolve(__dirname, '..');
const runtimePaths = require('./lib/runtime-paths');
const textProjection = require('./lib/runtime-text-projection');
const geminiProjection = require('./gemini-plugin-projection');
const geminiHookRegistry = require('./lib/gemini-hook-registry');
const runtimeAdapters = require('./agent-orchestrator/runtime-adapters');
const providerProfiles = require('./agent-orchestrator/provider-profiles');
const goalLease = require('./agent-orchestrator/goal-lease');
const capabilityRouter = require('./agent-orchestrator/capability-router');
const transcriptAdapters = require('./lib/transcript-source-adapters');
const sprintEvidence = require('./sprint-evidence');

let passed = 0;
let failed = 0;

async function runTest(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`[OK] ${name}`);
  } catch (error) {
    failed += 1;
    console.error(`[FAIL] ${name}: ${error && error.stack ? error.stack : error}`);
  }
}

function mkTempDir(prefix) {
  const raw = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  return fs.realpathSync.native(raw);
}

async function main() {
  const tempDirs = [];
  const tempDir = (prefix) => {
    const dir = mkTempDir(prefix);
    tempDirs.push(dir);
    return dir;
  };

  try {
    await runTest('1. runtime-paths resolves Gemini home, 3-way compatReadDirs, .gemini, GEMINI.md, and session IDs', () => {
      const home = tempDir('tp-gemini-rt-home-');
      const geminiHome = path.join(home, '.gemini');
      const savedEnv = { ...process.env };
      try {
        for (const k of [
          'TECH_PERSISTENCE_RUNTIME', 'TECH_PERSISTENCE_HOME', 'TECH_PERSISTENCE_CONFIG',
          'CODEX_HOME', 'CODEX_SESSION_ID', 'CODEX_PROJECT_DIR',
          'CLAUDE_CONFIG_DIR', 'CLAUDE_SESSION_ID', 'CLAUDE_PLUGIN_ROOT', 'CLAUDE_PROJECT_DIR',
        ]) {
          delete process.env[k];
        }
        process.env.HOME = home;
        process.env.USERPROFILE = home;
        process.env.GEMINI_HOME = geminiHome;
        process.env.GEMINI_SESSION_ID = 'gem-sess-12345';

        assert.equal(runtimePaths.runtimeFromEnvironment(), 'gemini');
        assert.equal(runtimePaths.resolveRuntimeHomeDir('gemini'), geminiHome);
        assert.equal(runtimePaths.resolveBaseDir(), path.join(geminiHome, 'homunculus'));
        assert.equal(runtimePaths.resolveProjectRulesDir(home), path.join(home, '.gemini', 'rules'));
        assert.equal(runtimePaths.resolveProjectInstructionFile(home), path.join(home, 'GEMINI.md'));
        assert.equal(runtimePaths.resolveSessionId(), 'gem-sess-12345');

        delete process.env.GEMINI_SESSION_ID;
        process.env.ANTIGRAVITY_CONVERSATION_ID = 'agy-conv-99';
        assert.equal(runtimePaths.resolveSessionId(), 'agy-conv-99');

        const compat = runtimePaths.resolveCompatReadDirs();
        assert.equal(compat.length, 3);
        assert.equal(compat[0], path.join(geminiHome, 'homunculus'));
        assert.ok(compat.includes(path.join(home, '.claude', 'homunculus')));
        assert.ok(compat.includes(path.join(home, '.codex', 'homunculus')));

        const workdir = path.join(home, 'workspace');
        const planPaths = runtimePaths.resolvePlanDirectories(workdir).map((entry) => entry.path);
        assert.equal(planPaths[0], path.join(workdir, 'docs', 'plans'));
        assert.equal(planPaths[1], path.join(workdir, '.gemini', 'plans'));
        assert.ok(planPaths.includes(path.join(workdir, '.codex', 'plans')));
        assert.ok(planPaths.includes(path.join(workdir, '.claude', 'plans')));
      } finally {
        for (const key of Object.keys(process.env)) {
          if (!Object.hasOwn(savedEnv, key)) delete process.env[key];
        }
        Object.assign(process.env, savedEnv);
      }
    });

    await runTest('2. runtime-text-projection preserves word boundaries (.claude-plugin) and agent-loop provider provenance', () => {
      const sample = 'Read CLAUDE.md, `.claude/rules/foo.md`, `~/.claude/homunculus`, and `plugins/tech-persistence/.claude-plugin/plugin.json` in Claude Code.';
      const codexOut = textProjection.convertCodexText(sample);
      assert.ok(codexOut.includes('plugins/tech-persistence/.claude-plugin/plugin.json'), 'must not corrupt .claude-plugin');
      assert.ok(codexOut.includes('AGENTS.md'));
      assert.ok(codexOut.includes('.codex/rules/foo.md'));
      assert.ok(!codexOut.includes('.Codex'));

      const geminiOut = textProjection.convertGeminiText(sample);
      assert.ok(geminiOut.includes('plugins/tech-persistence/.claude-plugin/plugin.json'), 'must not corrupt .claude-plugin');
      assert.ok(geminiOut.includes('GEMINI.md'));
      assert.ok(geminiOut.includes('.gemini/rules/foo.md'));
      assert.ok(geminiOut.includes('~/.gemini/homunculus'));
      assert.ok(!geminiOut.includes('.Gemini'));

      const agentLoopSource = 'External loop: Claude × Codex cross-validation (`claude -p` + `codex exec`).';
      const projectedLoop = textProjection.convertCodexText(agentLoopSource, { commandName: 'agent-loop' });
      assert.ok(projectedLoop.includes('Claude × Codex'), 'agent-loop provider provenance must stay intact');
      assert.ok(!projectedLoop.includes('Codex × Codex'));
    });

    await runTest('3. gemini-plugin-projection inspects, installs, verifies Antigravity & Gemini CLI bundles, and tolerates __pycache__', () => {
      const geminiHome = tempDir('tp-gemini-proj-');
      const pre = geminiProjection.inspectGeminiProjection({ repoRoot, geminiHome, surface: 'all' });
      assert.equal(pre.results.length, 2);
      assert.ok(pre.results.every((r) => r.status === 'install-required'));

      const installed = geminiProjection.installGeminiProjection({ repoRoot, geminiHome, surface: 'all' });
      assert.equal(installed.results.length, 2);
      assert.ok(installed.results.every((r) => r.status === 'installed'));

      const agyRoot = path.join(geminiHome, 'config', 'plugins', 'tech-persistence');
      const cliRoot = path.join(geminiHome, 'extensions', 'tech-persistence');

      // Antigravity surface invariants
      const agyManifest = JSON.parse(fs.readFileSync(path.join(agyRoot, 'plugin.json'), 'utf8'));
      assert.equal(agyManifest.name, 'tech-persistence');
      const agyMcp = JSON.parse(fs.readFileSync(path.join(agyRoot, 'mcp_config.json'), 'utf8'));
      const mcpServerPath = agyMcp.mcpServers['tech-persistence-memory'].args[0];
      assert.ok(path.isAbsolute(mcpServerPath), 'Antigravity mcp_config.json must use resolved absolute server path');
      assert.ok(fs.existsSync(mcpServerPath), 'MCP server script must exist in installed bundle');
      const agyRulesStat = fs.statSync(path.join(agyRoot, 'rules', 'AGENTS.md'));
      assert.ok(agyRulesStat.size > 0 && agyRulesStat.size <= geminiProjection.MAX_ANTIGRAVITY_RULE_BYTES);
      const agyHooks = JSON.parse(fs.readFileSync(path.join(agyRoot, 'hooks.json'), 'utf8'));
      assert.deepEqual(agyHooks, geminiHookRegistry.buildAntigravityPluginHookConfig());

      // Every Antigravity SKILL.md must have non-empty name + description frontmatter
      const agySkillNames = fs.readdirSync(path.join(agyRoot, 'skills')).sort();
      assert.equal(agySkillNames.length, 33);
      for (const skillName of agySkillNames) {
        const skillText = fs.readFileSync(path.join(agyRoot, 'skills', skillName, 'SKILL.md'), 'utf8');
        assert.match(skillText, /^---\n[\s\S]*?^name:\s*\S+/m, `${skillName} missing name frontmatter`);
        assert.match(skillText, /^---\n[\s\S]*?^description:\s*\S+/m, `${skillName} missing description frontmatter`);
      }

      // Gemini CLI surface invariants
      const cliManifest = JSON.parse(fs.readFileSync(path.join(cliRoot, 'gemini-extension.json'), 'utf8'));
      assert.equal(cliManifest.name, 'tech-persistence');
      assert.equal(cliManifest.contextFileName, 'GEMINI.md');
      assert.equal(
        cliManifest.mcpServers['tech-persistence-memory'].args[0],
        '${extensionPath}/mcp/memory-mcp-server.js'
      );
      const cliCommands = fs.readdirSync(path.join(cliRoot, 'commands')).filter((f) => f.endsWith('.toml'));
      assert.equal(cliCommands.length, 23);
      const sprintToml = fs.readFileSync(path.join(cliRoot, 'commands', 'sprint.toml'), 'utf8');
      assert.ok(sprintToml.includes('description = '));
      assert.ok(sprintToml.includes('{{args}}'));

      // Simulate Python bytecode generation inside caveman-compress and verify zero false-positive drift
      const pycacheDir = path.join(agyRoot, 'skills', 'caveman-compress', 'scripts', '__pycache__');
      fs.mkdirSync(pycacheDir, { recursive: true });
      fs.writeFileSync(path.join(pycacheDir, 'compress.cpython-312.pyc'), Buffer.from([0x42, 0x0d, 0x0d, 0x0a]));

      const verified = geminiProjection.verifyGeminiProjection({ repoRoot, geminiHome, surface: 'all' });
      assert.ok(verified.results.every((r) => r.status === 'verified'));

      // Unowned target collision must fail closed without --force
      const collisionHome = tempDir('tp-gemini-collision-');
      const unownedTarget = path.join(collisionHome, 'extensions', 'tech-persistence');
      fs.mkdirSync(unownedTarget, { recursive: true });
      fs.writeFileSync(path.join(unownedTarget, 'user-custom.txt'), 'keep me');
      assert.throws(
        () => geminiProjection.installGeminiProjection({ repoRoot, geminiHome: collisionHome, surface: 'gemini-cli' }),
        /unmanaged|GEMINI_PROJECTION_COLLISION/i
      );
      assert.equal(fs.readFileSync(path.join(unownedTarget, 'user-custom.txt'), 'utf8'), 'keep me');

      // installGeminiContext preserves custom GEMINI.md and migrates managed marker files
      const customMd = path.join(collisionHome, 'GEMINI.md');
      fs.writeFileSync(customMd, '# My Custom User Instructions\n');
      const preserved = geminiProjection.installGeminiContext({
        repoRoot,
        scope: 'user',
        allowedRoot: collisionHome,
        target: customMd,
      });
      assert.equal(preserved.status, 'preserved-custom');
      assert.equal(fs.readFileSync(customMd, 'utf8'), '# My Custom User Instructions\n');
    });

    await runTest('4. gemini-hook-adapter handles both Antigravity camelCase and Gemini CLI snake_case lifecycle protocols', () => {
      const sandbox = tempDir('tp-gemini-hooks-');
      const geminiHome = path.join(sandbox, '.gemini');
      const homunculusHome = path.join(geminiHome, 'homunculus');
      const projectDir = path.join(sandbox, 'project');
      fs.mkdirSync(path.join(projectDir, '.git'), { recursive: true });
      fs.mkdirSync(path.join(projectDir, 'docs', 'plans', '.handoff'), { recursive: true });
      fs.writeFileSync(
        path.join(projectDir, 'docs', 'plans', '2026-12-08-demo.md'),
        '---\ntype: sprint\nstatus: in-progress\n---\n# Demo Sprint\n'
      );
      const { initActiveSprint } = require('./lib/codex-active-sprint');
      initActiveSprint({
        cwd: projectDir,
        plan: 'docs/plans/2026-12-08-demo.md',
        phase: 'work',
        next: 'finish task 1',
      });

      const adapterPath = path.join(repoRoot, 'scripts', 'gemini-hook-adapter.js');
      const invokeHook = (args, payload) => spawnSync(
        process.execPath,
        [adapterPath, ...args],
        {
          cwd: projectDir,
          input: JSON.stringify(payload),
          encoding: 'utf8',
          windowsHide: true,
          env: {
            ...process.env,
            HOME: sandbox,
            USERPROFILE: sandbox,
            GEMINI_HOME: geminiHome,
            TECH_PERSISTENCE_HOME: homunculusHome,
            TECH_PERSISTENCE_RUNTIME: 'gemini',
          },
        }
      );

      // Antigravity SessionStart -> camelCase + injectSteps
      const agyStart = invokeHook(['--surface', 'antigravity', '--event', 'SessionStart'], {
        conversationId: 'agy-sess-1',
        hookEventName: 'SessionStart',
        workspacePaths: [projectDir],
      });
      assert.equal(agyStart.status, 0, agyStart.stderr);
      const agyStartJson = JSON.parse(agyStart.stdout);
      assert.ok(Array.isArray(agyStartJson.injectSteps) && agyStartJson.injectSteps.length >= 1);
      assert.ok(agyStartJson.injectSteps[0].systemMessage.systemMessage.includes('<active-sprint'));

      // Antigravity PreInvocation with TP_SELF_LEARNING_CONTROL_V1 -> records trusted user_control remember
      const controlText = 'TP_SELF_LEARNING_CONTROL_V1:{"action":"remember","body":"Antigravity hook verified control envelope"}';
      const agyPrompt = invokeHook(['--surface', 'antigravity', '--event', 'PreInvocation'], {
        conversationId: 'agy-sess-1',
        invocationNum: 1,
        hookEventName: 'PreInvocation',
        workspacePaths: [projectDir],
        prompt: controlText,
      });
      assert.equal(agyPrompt.status, 0, agyPrompt.stderr);
      assert.deepEqual(JSON.parse(agyPrompt.stdout), {});

      // Malformed TP_SELF_LEARNING_CONTROL_V1 terminates in Antigravity and exits 2 in Gemini CLI
      const agyBadControl = invokeHook(['--surface', 'antigravity', '--event', 'PreInvocation'], {
        conversationId: 'agy-sess-1',
        invocationNum: 2,
        hookEventName: 'PreInvocation',
        workspacePaths: [projectDir],
        prompt: 'TP_SELF_LEARNING_CONTROL_V1:{bad json',
      });
      assert.equal(agyBadControl.status, 0);
      assert.equal(JSON.parse(agyBadControl.stdout).terminationBehavior, 'terminate');

      // Antigravity PreToolUse blocks top-level docs/plans/*-handoff-*.md with decision: deny
      const agyBlocked = invokeHook(['--surface', 'antigravity', '--event', 'PreToolUse'], {
        conversationId: 'agy-sess-1',
        hookEventName: 'PreToolUse',
        workspacePaths: [projectDir],
        toolCall: {
          name: 'write_file',
          arguments: { Path: path.join(projectDir, 'docs', 'plans', 'sprint-handoff-1.md') },
        },
      });
      assert.equal(agyBlocked.status, 0);
      const agyBlockedJson = JSON.parse(agyBlocked.stdout);
      assert.equal(agyBlockedJson.decision, 'deny');

      // Allowed .handoff path passes cleanly
      const agyAllowed = invokeHook(['--surface', 'antigravity', '--event', 'PreToolUse'], {
        conversationId: 'agy-sess-1',
        hookEventName: 'PreToolUse',
        workspacePaths: [projectDir],
        toolCall: {
          name: 'write_file',
          arguments: { Path: path.join(projectDir, 'docs', 'plans', '.handoff', 'sprint-handoff-1.md') },
        },
      });
      assert.equal(agyAllowed.status, 0);
      assert.equal(JSON.parse(agyAllowed.stdout).decision, 'allow');

      // Gemini CLI BeforeTool blocks top-level handoff with exit code 2
      const cliBlocked = invokeHook(['--surface', 'gemini-cli', '--event', 'BeforeTool'], {
        session_id: 'cli-sess-1',
        hook_event_name: 'BeforeTool',
        cwd: projectDir,
        tool_name: 'write_file',
        tool_input: { file_path: 'docs/plans/session-foo-handoff.md' },
      });
      assert.equal(cliBlocked.status, 2);

      // Gemini CLI AfterTool + SessionEnd -> records tool event & queues transcript outbox v3 job
      const transcriptDir = path.join(geminiHome, 'sessions');
      fs.mkdirSync(transcriptDir, { recursive: true });
      const transcriptFile = path.join(transcriptDir, 'cli-sess-1.jsonl');
      fs.writeFileSync(transcriptFile, '{"type":"message","role":"user","session_id":"cli-sess-1","content":"hello"}\n');

      const cliAfterTool = invokeHook(['--surface', 'gemini-cli', '--event', 'AfterTool'], {
        session_id: 'cli-sess-1',
        turn_id: 'turn-cli-1',
        cwd: projectDir,
        tool_name: 'run_shell_command',
        tool_input: { command: 'npm test' },
        tool_response: { exit_code: 0, output: 'ok' },
      });
      assert.equal(cliAfterTool.status, 0, cliAfterTool.stderr);

      const cliEnd = invokeHook(['--surface', 'gemini-cli', '--event', 'SessionEnd'], {
        session_id: 'cli-sess-1',
        cwd: projectDir,
        transcript_path: transcriptFile,
      });
      assert.equal(cliEnd.status, 0, cliEnd.stderr);
      const outboxDir = path.join(homunculusHome, 'transcript-outbox', 'gemini');
      assert.ok(fs.existsSync(outboxDir), 'Gemini transcript outbox directory must be created');
      const jobs = fs.readdirSync(outboxDir).filter((f) => f.endsWith('.json'));
      assert.equal(jobs.length, 1);
    });

    await runTest('5. validate-gemini-install verifies an isolated full user + project Gemini installation', () => {
      const sandbox = tempDir('tp-gemini-e2e-install-');
      const geminiHome = path.join(sandbox, '.gemini');
      const projectDir = path.join(sandbox, 'sample-project');
      fs.mkdirSync(projectDir, { recursive: true });
      fs.writeFileSync(
        path.join(projectDir, 'package.json'),
        JSON.stringify({ name: 'sample', dependencies: { express: '^5.0.0' } }, null, 2)
      );

      if (process.platform === 'win32') {
        const psResult = spawnSync(
          'powershell',
          [
            '-NoProfile',
            '-ExecutionPolicy', 'Bypass',
            '-File', path.join(repoRoot, 'install-gemini.ps1'),
            '-All',
            '-GeminiHome', geminiHome,
          ],
          { cwd: projectDir, encoding: 'utf8', windowsHide: true }
        );
        assert.equal(psResult.status, 0, psResult.stderr || psResult.stdout);
      } else {
        const shResult = spawnSync(
          'bash',
          [path.join(repoRoot, 'install-gemini.sh'), '--all', '--gemini-home', geminiHome],
          { cwd: projectDir, encoding: 'utf8' }
        );
        assert.equal(shResult.status, 0, shResult.stderr || shResult.stdout);
      }

      const validateResult = spawnSync(
        process.execPath,
        [
          path.join(repoRoot, 'scripts', 'validate-gemini-install.js'),
          '--all',
          '--gemini-home', geminiHome,
          '--project-root', projectDir,
        ],
        { cwd: projectDir, encoding: 'utf8', windowsHide: true }
      );
      assert.equal(validateResult.status, 0, validateResult.stderr || validateResult.stdout);
    });

    await runTest('6. agent-orchestrator builds Gemini print/exec invocations, normalizes JSON & stream-json, and binds Gemini Goal Leases', () => {
      const printInv = runtimeAdapters.buildGeminiInvocation({
        launch: { command: 'gemini' },
        mode: 'print',
        cwd: repoRoot,
        prompt: 'Write spec JSON',
        sessionId: 'gem-resume-1',
      });
      assert.equal(printInv.runtime, 'gemini');
      assert.equal(printInv.adapter, 'gemini-print');
      assert.deepEqual(printInv.args, [
        '-p', '',
        '--output-format', 'json',
        '--approval-mode', 'plan',
        '--resume', 'gem-resume-1',
      ]);
      assert.equal(printInv.env.TECH_PERSISTENCE_RUNTIME, 'gemini');

      const execInv = runtimeAdapters.buildGeminiInvocation({
        launch: { command: 'gemini' },
        mode: 'exec',
        cwd: repoRoot,
        prompt: 'Implement changes',
      });
      assert.equal(execInv.adapter, 'gemini-exec');
      assert.deepEqual(execInv.args, [
        '-p', '',
        '--output-format', 'stream-json',
        '--approval-mode', 'yolo',
      ]);

      const singleNorm = runtimeAdapters.normalizeGeminiOutput({
        adapter: 'gemini-print',
        stdout: JSON.stringify({
          session_id: 'gem-single-1',
          response: '{"decision":"approved","compliant":true}',
          stats: { models: {} },
        }),
      });
      assert.equal(singleNorm.nativeAccepted, true);
      assert.equal(singleNorm.runtimeRefs.sessionId, 'gem-single-1');
      assert.equal(singleNorm.runtimeRefs.geminiSession, 'gem-single-1');
      assert.deepEqual(singleNorm.payload, { decision: 'approved', compliant: true });

      const streamNorm = runtimeAdapters.normalizeGeminiOutput({
        adapter: 'gemini-exec',
        stdout: [
          JSON.stringify({ type: 'init', session_id: 'gem-stream-2', model: 'gemini-2.5-pro' }),
          JSON.stringify({ type: 'message', role: 'assistant', content: '{"summary":"done",' }),
          JSON.stringify({ type: 'message', role: 'assistant', content: '"changedFiles":["a.js"]}', delta: true }),
          JSON.stringify({ type: 'result', status: 'success', stats: { total_tokens: 42 } }),
        ].join('\n'),
      });
      assert.equal(streamNorm.nativeAccepted, true);
      assert.equal(streamNorm.runtimeRefs.sessionId, 'gem-stream-2');
      assert.deepEqual(streamNorm.payload, { summary: 'done', changedFiles: ['a.js'] });

      assert.throws(
        () => runtimeAdapters.normalizeGeminiOutput({
          adapter: 'gemini-print',
          stdout: JSON.stringify({ session_id: 'gem-err-1', error: { message: 'Quota exceeded' } }),
        }),
        /Quota exceeded/
      );

      assert.equal(
        providerProfiles.profile({ 'spec-provider': 'gemini' }, 'spec').id,
        'gemini-spec-reasoning-v1'
      );
      assert.equal(
        providerProfiles.profile({ 'implementation-provider': 'gemini' }, 'implementation').id,
        'gemini-implementation-coding-v1'
      );
      assert.equal(
        providerProfiles.profile({ 'review-provider': 'gemini' }, 'review').id,
        'gemini-review-independent-v1'
      );

      const lease = goalLease.acquireGoalLease(null, {
        runId: 'run-gemini-1',
        ownerRuntime: 'gemini',
        objective: 'Ship Gemini parity',
        hostRef: 'antigravity:conv-1',
        now: '2026-12-08T09:00:00.000Z',
      });
      assert.equal(lease.ownerRuntime, 'gemini');
      const validatedLease = goalLease.validateGoalLeaseForDispatch(lease, {
        runId: 'run-gemini-1',
        providerRuntime: 'gemini',
        providerIntent: 'write',
        orchestrationOwner: 'gemini-host',
        objective: 'Ship Gemini parity',
      });
      assert.equal(validatedLease.status, 'active');
      assert.ok(capabilityRouter.ORCHESTRATION_OWNERS.includes('gemini-host'));
    });

    await runTest('7. gemini-jsonl-v1 transcript adapter redacts secrets/thoughts and sprint-evidence discovers Antigravity sessions', async () => {
      const sandbox = tempDir('tp-gemini-transcript-');
      const geminiHome = path.join(sandbox, '.gemini');
      const convId = '64790120-demo-conv';
      const logDir = path.join(geminiHome, 'antigravity', 'brain', convId, '.system_generated', 'logs');
      fs.mkdirSync(logDir, { recursive: true });
      const transcriptFile = path.join(logDir, 'transcript.jsonl');
      const secretToken = 'sk-ant-api03-' + 'A'.repeat(48);
      fs.writeFileSync(
        transcriptFile,
        [
          JSON.stringify({ type: 'system', role: 'system', content: 'INTERNAL SYSTEM PROMPT MUST NOT APPEAR' }),
          JSON.stringify({
            type: 'message',
            role: 'assistant',
            conversationId: convId,
            timestamp: '2026-12-08T09:01:00.000Z',
            parts: [
              { thought: true, text: 'PRIVATE CHAIN OF THOUGHT MUST BE STRIPPED' },
              { text: `Public answer with key ${secretToken}` },
            ],
          }),
        ].join('\n') + '\n',
        'utf8'
      );

      const adapter = transcriptAdapters.sourceAdapter('gemini-jsonl-v1');
      const collected = [];
      const snapshot = await adapter.stream(transcriptFile, {
        onEvents: (batch) => collected.push(...batch),
      });
      assert.equal(snapshot.eventCount, 2);
      assert.match(snapshot.eventChainSha256, /^[a-f0-9]{64}$/);
      assert.match(snapshot.projectionChainSha256, /^[a-f0-9]{64}$/);
      const serialized = JSON.stringify(collected);
      assert.ok(!serialized.includes('INTERNAL SYSTEM PROMPT MUST NOT APPEAR'));
      assert.ok(!serialized.includes('PRIVATE CHAIN OF THOUGHT MUST BE STRIPPED'));
      assert.ok(!serialized.includes(secretToken));

      const projectDir = path.join(sandbox, 'repo');
      fs.mkdirSync(path.join(projectDir, 'docs', 'plans'), { recursive: true });
      const planFile = path.join(projectDir, 'docs', 'plans', '2026-12-08-test.md');
      fs.writeFileSync(planFile, '---\ntype: sprint\nstatus: in-progress\n---\n# Test\n');
      const evidenceReport = await sprintEvidence.collectSprintEvidence(
        { cwd: projectDir, plan: 'docs/plans/2026-12-08-test.md' },
        {
          home: sandbox,
          env: {
            GEMINI_HOME: geminiHome,
            ANTIGRAVITY_CONVERSATION_ID: convId,
          },
          readActiveSprint: () => ({
            active: true,
            plan: 'docs/plans/2026-12-08-test.md',
            phase: 'work',
          }),
        }
      );
      assert.equal(evidenceReport.transcript.host.runtime, 'gemini');
      assert.equal(evidenceReport.transcript.host.status, 'local-only');
      assert.equal(evidenceReport.transcript.host.eventCount, 2);
    });
  } finally {
    for (const dir of tempDirs) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  console.log(`\nResults: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
