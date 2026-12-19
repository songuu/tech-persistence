#!/usr/bin/env node

/**
 * Pre-commit guard for tech-persistence.
 *
 * Verifies on staged changes:
 *   1. Propagate sync — when user-level/commands or user-level/rules sources change,
 *      derived copies (plugin / .codex) must already be regenerated.
 *   2. Plan scope lint — new sprint plan docs must contain a「关键假设验证」section
 *      with substantive content (ADR-012). Older docs (filename date < GRANDFATHER_BEFORE)
 *      are grandfathered.
 *
 * On hook-internal failure (missing transform modules, git unavailable, parse errors,
 * etc.) — log to stderr and exit 0. The commit is never blocked by hook bugs;
 * `--no-verify` is always an escape hatch.
 *
 * Exit codes:
 *   0 — all clean OR hook-internal failure (fail-open by design)
 *   1 — real validation failure that the user must resolve
 */

'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync, execSync } = require('child_process');

const ORCHESTRATOR_MAIN_PATHS = new Set([
  'scripts/agent-orchestrator.js',
  'plugins/tech-persistence/scripts/agent-orchestrator.js',
]);
const ORCHESTRATOR_MANAGED_ROOTS = [
  'scripts/agent-orchestrator',
  'plugins/tech-persistence/scripts/agent-orchestrator',
  'plugins/tech-persistence/codex-hooks/agent-orchestrator',
];

function isManagedOrchestratorPath(file) {
  return ORCHESTRATOR_MAIN_PATHS.has(file) || ORCHESTRATOR_MANAGED_ROOTS.some(
    (root) => file === root || file.startsWith(`${root}/`)
  );
}

const SHARED_LIB_PROJECTION_DIRS = [
  { dir: 'plugins/tech-persistence/codex-hooks/lib', includeCodexOnly: true },
  { dir: 'plugins/tech-persistence/scripts/lib', includeCodexOnly: true },
  { dir: 'plugins/tech-persistence/hooks/lib', includeCodexOnly: false },
  { dir: 'plugins/tech-persistence/mcp/lib', includeCodexOnly: false },
];

function isManagedSharedLibOrSchemaPath(file) {
  return (
    /^scripts\/lib\/[^/]+\.js$/.test(file)
    || /^schemas\/.+\.json$/.test(file)
    || /^plugins\/tech-persistence\/(?:codex-hooks|scripts|hooks|mcp)\/lib\/[^/]+\.js$/.test(file)
    || /^plugins\/tech-persistence\/schemas\/.+\.json$/.test(file)
  );
}

// Plans whose filename date is strictly < this string skip lint.
// Adopted 2026-05-11 in ADR-012; 1-day buffer so the commit landing the rule
// itself stays clean. Filename date (YYYY-MM-DD prefix) is authoritative here
// — independent of frontmatter, which may be missing or have CRLF issues.
const GRANDFATHER_BEFORE = '2026-05-12';
const PLAN_PATH_RE = /^docs\/plans\/(\d{4}-\d{2}-\d{2})-.+\.md$/;
const TOP_LEVEL_HANDOFF_PATH_RE = /^docs\/plans\/(?:session-[^/]+-handoff|[^/]+-handoff-\d+(?:-compact)?)\.md$/;
const PS1_PATH_RE = /\.ps1$/i;

function resolveRepoRoot(cwd = process.cwd()) {
  try {
    return execSync('git rev-parse --show-toplevel', {
      cwd,
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return cwd;
  }
}

function readIfExists(filePath) {
  try {
    return fs.readFileSync(filePath, 'utf-8');
  } catch {
    return null;
  }
}

function getStagedFiles(repoRoot) {
  // NUL-delimited output preserves every valid Git path byte except NUL itself.
  // Newline-delimited output can C-quote control characters even with
  // core.quotePath=false, causing guards to inspect a representation rather than
  // the staged path and silently miss a managed entry.
  // Include deletions (D), type changes (T), and unmerged paths (U): source
  // deletion must trigger orphan detection, while symlink/gitlink changes and
  // conflict stages must be inspected from the index instead of bypassing it.
  const output = execFileSync('git', [
    '-c', 'core.quotePath=false',
    'diff', '--cached', '--name-only', '-z', '--diff-filter=ACMRTDU',
  ], {
    cwd: repoRoot,
    encoding: 'buffer',
  });
  return output.toString('utf8').split('\0').filter(Boolean).map((file) => file.replace(/\\/g, '/'));
}

function loadTransformers(repoRoot) {
  const propagatePath = path.join(repoRoot, 'scripts', 'propagate-command-changes.js');
  const buildPath = path.join(repoRoot, 'plugins', 'tech-persistence', 'scripts', 'build-codex-plugin.js');
  if (!fs.existsSync(propagatePath) || !fs.existsSync(buildPath)) {
    const err = new Error(
      'pre-commit-check 依赖的派生脚本缺失\n' +
      `  缺失: ${!fs.existsSync(propagatePath) ? propagatePath : ''}${!fs.existsSync(buildPath) ? ' ' + buildPath : ''}\n` +
      '  如果文件被重命名，同步更新 scripts/pre-commit-check.js::loadTransformers'
    );
    err.code = 'MISSING_TRANSFORMERS';
    throw err;
  }
  const propagate = require(propagatePath);
  const build = require(buildPath);
  return {
    applyCodexRegex: propagate.applyCodexRegex,
    codexCommandContent: propagate.codexCommandContent,
    pluginTransform: build.transform,
    normalizeLf: build.normalizeLf,
    commandToSkill: build.commandToSkill,
    expectedCommands: build.expectedCommands,
  };
}

function checkPropagateSync(stagedFiles, repoRoot) {
  const userLevelChanged = stagedFiles.filter((f) =>
    f.startsWith('user-level/commands/') || f.startsWith('user-level/rules/')
  );
  const nativeChanged = stagedFiles.filter((f) => f.startsWith('codex-native/'));
  if (userLevelChanged.length === 0 && nativeChanged.length === 0) return [];

  const t = loadTransformers(repoRoot);
  const mismatches = [];
  const commandSourcesChanged = userLevelChanged.some((file) => file.startsWith('user-level/commands/'));
  const legacyCommandsDir = path.join(repoRoot, 'plugins', 'tech-persistence', 'commands');
  if (commandSourcesChanged && fs.existsSync(legacyCommandsDir)) {
    mismatches.push({
      source: 'user-level/commands',
      derived: 'plugins/tech-persistence/commands',
      kind: 'command',
      reason: 'legacy flat plugin commands directory must be absent',
    });
  }

  for (const sourceRel of userLevelChanged) {
    const sourceContent = readIfExists(path.join(repoRoot, sourceRel));
    if (sourceContent == null) continue;

    if (sourceRel.startsWith('user-level/commands/')) {
      const name = path.basename(sourceRel, '.md');

      const codexCmdRel = `.codex/commands/${name}.md`;
      const codexCmdActual = readIfExists(path.join(repoRoot, codexCmdRel));
      const codexCmdExpected = t.codexCommandContent(name, sourceContent);
      if (codexCmdActual !== codexCmdExpected) {
        mismatches.push({ source: sourceRel, derived: codexCmdRel, kind: 'command', reason: 'propagate output mismatch' });
      }

      const pluginCmdRel = `plugins/tech-persistence/commands/${name}.md`;
      const pluginCmdActual = readIfExists(path.join(repoRoot, pluginCmdRel));
      if (pluginCmdActual !== null) {
        mismatches.push({ source: sourceRel, derived: pluginCmdRel, kind: 'command', reason: 'legacy flat plugin command must be absent' });
      }

      if (Array.isArray(t.expectedCommands) && t.expectedCommands.includes(`${name}.md`)) {
        const skillRel = `plugins/tech-persistence/skills/${name}/SKILL.md`;
        const skillActual = readIfExists(path.join(repoRoot, skillRel));
        const skillExpected = t.normalizeLf(sourceContent);
        if (skillActual !== skillExpected) {
          mismatches.push({ source: sourceRel, derived: skillRel, kind: 'command', reason: 'Claude command skill out of sync (LF-normalized plain copy expected)' });
        }
        const codexSkillRel = `plugins/tech-persistence/codex-skills/${name}/SKILL.md`;
        const codexSkillActual = readIfExists(path.join(repoRoot, codexSkillRel));
        const nativeSkill = readIfExists(path.join(repoRoot, 'codex-native', 'skills', name, 'SKILL.md'));
        const codexSkillExpected = nativeSkill == null
          ? t.commandToSkill(`${name}.md`, sourceContent)
          : nativeSkill;
        if (codexSkillActual !== codexSkillExpected) {
          mismatches.push({ source: sourceRel, derived: codexSkillRel, kind: 'command', reason: 'codex skill projection mismatch' });
        }
      }
    }

    if (sourceRel.startsWith('user-level/rules/')) {
      const name = path.basename(sourceRel, '.md');
      const codexRuleRel = `.codex/rules/${name}.md`;
      const codexRuleActual = readIfExists(path.join(repoRoot, codexRuleRel));
      const codexRuleExpected = t.applyCodexRegex(sourceContent);
      if (codexRuleActual !== codexRuleExpected) {
        mismatches.push({ source: sourceRel, derived: codexRuleRel, kind: 'rule', reason: 'propagate rule output mismatch' });
      }
    }
  }

  for (const sourceRel of nativeChanged) {
    const sourceContent = readIfExists(path.join(repoRoot, sourceRel));
    if (sourceRel.startsWith('codex-native/commands/') && sourceRel.endsWith('.md')) {
      const derived = `.codex/commands/${path.basename(sourceRel)}`;
      const actual = readIfExists(path.join(repoRoot, derived));
      if (sourceContent !== actual) {
        mismatches.push({ source: sourceRel, derived, kind: 'native-command', reason: 'thin command projection mismatch' });
      }
    }
    if (sourceRel.startsWith('codex-native/skills/')) {
      const relative = sourceRel.slice('codex-native/skills/'.length);
      const derived = `plugins/tech-persistence/codex-skills/${relative}`;
      const actual = readIfExists(path.join(repoRoot, derived));
      if (sourceContent !== actual) {
        mismatches.push({ source: sourceRel, derived, kind: 'native-skill', reason: 'native skill projection mismatch' });
      }
    }
  }

  return mismatches;
}

const REGULAR_INDEX_MODES = new Set(['100644', '100755']);

function readIndexEntries(repoRoot, pathspecs) {
  const args = ['ls-files', '--stage', '-z', '--', ...pathspecs];
  const raw = execFileSync('git', args, { cwd: repoRoot, encoding: 'buffer' });
  const seen = new Set();
  const entries = [];
  for (const record of raw.toString('utf8').split('\0').filter(Boolean)) {
    const separator = record.indexOf('\t');
    if (separator < 0) throw new Error(`invalid git index record: ${record}`);
    const metadata = record.slice(0, separator).match(/^(\d{6}) ([0-9a-f]{40,64}) (\d+)$/);
    if (!metadata) throw new Error(`invalid git index metadata: ${record.slice(0, separator)}`);
    const entry = {
      mode: metadata[1],
      oid: metadata[2],
      stage: Number(metadata[3]),
      path: record.slice(separator + 1).replace(/\\/g, '/'),
    };
    const identity = `${entry.mode}\0${entry.oid}\0${entry.stage}\0${entry.path}`;
    if (!seen.has(identity)) {
      seen.add(identity);
      entries.push(entry);
    }
  }
  return entries;
}

function groupIndexEntries(entries) {
  const grouped = new Map();
  for (const entry of entries) {
    const existing = grouped.get(entry.path) || [];
    existing.push(entry);
    grouped.set(entry.path, existing);
  }
  return grouped;
}

function validateIndexEntry(grouped, relative, source, derived, mismatches) {
  const entries = grouped.get(relative) || [];
  if (entries.length === 0) return null;
  if (entries.length !== 1 || entries[0].stage !== 0) {
    mismatches.push({
      source,
      derived,
      kind: 'orchestrator',
      reason: 'projection index entry is conflicted or has a non-zero stage',
    });
    return false;
  }
  if (!REGULAR_INDEX_MODES.has(entries[0].mode)) {
    mismatches.push({
      source,
      derived,
      kind: 'orchestrator',
      reason: `projection index entry must be a regular file (mode ${entries[0].mode})`,
    });
    return false;
  }
  return entries[0];
}

function readIndexBlob(repoRoot, entry, cache) {
  if (!cache.has(entry.oid)) {
    cache.set(entry.oid, execFileSync('git', ['cat-file', 'blob', entry.oid], {
      cwd: repoRoot,
      encoding: 'buffer',
    }));
  }
  return cache.get(entry.oid);
}

function sha256(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function expectedProjectionHash(bytes) {
  return sha256(Buffer.from(bytes.toString('utf8').replace(/\r\n/g, '\n'), 'utf8'));
}

function compareIndexProjection(repoRoot, sourceEntry, targetEntry, source, derived, blobCache, mismatches) {
  const expected = expectedProjectionHash(readIndexBlob(repoRoot, sourceEntry, blobCache));
  const actual = sha256(readIndexBlob(repoRoot, targetEntry, blobCache));
  if (expected !== actual) {
    mismatches.push({
      source,
      derived,
      kind: 'orchestrator',
      reason: 'sha256 mismatch — staged projection copy out of sync',
    });
  }
}

function checkOrchestratorSync(stagedFiles, repoRoot) {
  // Triggered when the source or either generated projection is staged.
  // The builder LF-normalizes JavaScript text while projecting it, so the hashes
  // below use the same canonical bytes rather than raw checkout line endings.
  const trigger = stagedFiles.some(isManagedOrchestratorPath);
  if (!trigger) return [];

  const mismatches = [];
  const blobCache = new Map();
  const mainPair = ['scripts/agent-orchestrator.js', 'plugins/tech-persistence/scripts/agent-orchestrator.js'];
  const sourceDir = 'scripts/agent-orchestrator';
  const projectionDirs = [
    'plugins/tech-persistence/scripts/agent-orchestrator',
    'plugins/tech-persistence/codex-hooks/agent-orchestrator',
  ];
  const indexEntries = readIndexEntries(repoRoot, [mainPair[0], mainPair[1], sourceDir, ...projectionDirs]);
  const grouped = groupIndexEntries(indexEntries);

  for (const managedRoot of [sourceDir, ...projectionDirs]) {
    const rootEntries = grouped.get(managedRoot) || [];
    if (rootEntries.length === 0) continue;
    mismatches.push({
      source: sourceDir,
      derived: managedRoot === sourceDir ? '(unsupported by build-codex-plugin)' : managedRoot,
      kind: 'orchestrator',
      reason: `managed orchestrator root must remain an implicit directory; bare index entry mode(s): ${rootEntries.map((entry) => entry.mode).join(', ')}`,
    });
  }

  const mainSource = validateIndexEntry(grouped, mainPair[0], mainPair[0], mainPair[1], mismatches);
  const mainTarget = validateIndexEntry(grouped, mainPair[1], mainPair[0], mainPair[1], mismatches);
  if (mainSource === null) {
    mismatches.push({ source: mainPair[0], derived: mainPair[1], kind: 'orchestrator', reason: 'source file missing from index' });
  }
  if (mainTarget === null) {
    mismatches.push({ source: mainPair[0], derived: mainPair[1], kind: 'orchestrator', reason: 'projection copy missing from index — run build-codex-plugin and git add it' });
  }
  if (mainSource && mainTarget) {
    compareIndexProjection(repoRoot, mainSource, mainTarget, mainPair[0], mainPair[1], blobCache, mismatches);
  }

  const sourcePrefix = `${sourceDir}/`;
  const sourceInventory = new Map();
  for (const relativePath of [...grouped.keys()].filter((name) => name.startsWith(sourcePrefix)).sort()) {
    const name = relativePath.slice(sourcePrefix.length);
    const derived = '(unsupported by build-codex-plugin)';
    const entry = validateIndexEntry(grouped, relativePath, relativePath, derived, mismatches);
    sourceInventory.set(name, entry || false);
    if (name.includes('/')) {
      mismatches.push({
        source: relativePath,
        derived,
        kind: 'orchestrator',
        reason: 'nested path under scripts/agent-orchestrator/ — build is non-recursive; flatten or update build-codex-plugin.copyAgentOrchestratorSubmodules',
      });
    } else if (!name.endsWith('.js')) {
      mismatches.push({
        source: relativePath,
        derived,
        kind: 'orchestrator',
        reason: 'unsupported non-JavaScript index entry under scripts/agent-orchestrator/ — the builder only projects flat .js files',
      });
    }
  }

  for (const projectionDir of projectionDirs) {
    const targetPrefix = `${projectionDir}/`;
    const targetInventory = new Map();
    for (const relativePath of [...grouped.keys()].filter((name) => name.startsWith(targetPrefix)).sort()) {
      const name = relativePath.slice(targetPrefix.length);
      const source = `${sourceDir}/${name}`;
      const entry = validateIndexEntry(grouped, relativePath, source, relativePath, mismatches);
      targetInventory.set(name, entry || false);
      if (name.includes('/')) {
        mismatches.push({
          source,
          derived: relativePath,
          kind: 'orchestrator',
          reason: 'unsupported nested projection index entry — expected a flat source-backed file',
        });
      }
    }

    for (const [name, sourceEntry] of sourceInventory) {
      if (!sourceEntry || name.includes('/') || !name.endsWith('.js')) continue;
      const source = `${sourceDir}/${name}`;
      const derived = `${projectionDir}/${name}`;
      if (!targetInventory.has(name)) {
        mismatches.push({
          source,
          derived,
          kind: 'orchestrator',
          reason: 'projection copy missing from index — run build-codex-plugin and git add it',
        });
        continue;
      }
      const targetEntry = targetInventory.get(name);
      if (targetEntry) {
        compareIndexProjection(repoRoot, sourceEntry, targetEntry, source, derived, blobCache, mismatches);
      }
    }

    for (const name of targetInventory.keys()) {
      if (!sourceInventory.has(name)) {
        mismatches.push({
          source: `${sourceDir}/${name}`,
          derived: `${projectionDir}/${name}`,
          kind: 'orchestrator',
          reason: 'orphan plugin submodule in index — source file does not exist',
        });
      }
    }
  }

  return mismatches;
}

function checkSharedPluginCopiesSync(stagedFiles, repoRoot) {
  if (!stagedFiles.some(isManagedSharedLibOrSchemaPath)) return [];
  const pluginMarker = readIndexEntries(repoRoot, ['plugins/tech-persistence/.codex-plugin/plugin.json']);
  if (pluginMarker.length === 0) return [];

  const mismatches = [];
  const blobCache = new Map();
  const pathspecs = [
    'scripts/lib',
    'schemas',
    ...SHARED_LIB_PROJECTION_DIRS.map((item) => item.dir),
    'plugins/tech-persistence/schemas',
  ];
  const grouped = groupIndexEntries(readIndexEntries(repoRoot, pathspecs));

  const libPrefix = 'scripts/lib/';
  for (const rel of [...grouped.keys()].filter((p) => p.startsWith(libPrefix)).sort()) {
    const rest = rel.slice(libPrefix.length);
    if (rest.includes('/') || !rest.endsWith('.js')) continue;
    const sourceEntry = validateIndexEntry(grouped, rel, rel, 'plugins/tech-persistence/*/lib', mismatches);
    if (!sourceEntry) continue;
    for (const targetSpec of SHARED_LIB_PROJECTION_DIRS) {
      if (!targetSpec.includeCodexOnly && rest.startsWith('codex-')) continue;
      const derived = `${targetSpec.dir}/${rest}`;
      const targetEntry = validateIndexEntry(grouped, derived, rel, derived, mismatches);
      if (targetEntry === null) {
        mismatches.push({
          source: rel,
          derived,
          kind: 'orchestrator',
          reason: 'projection copy missing from index — run build-codex-plugin and git add it',
        });
      } else if (targetEntry) {
        compareIndexProjection(repoRoot, sourceEntry, targetEntry, rel, derived, blobCache, mismatches);
      }
    }
  }

  const schemaPrefix = 'schemas/';
  for (const rel of [...grouped.keys()].filter((p) => p.startsWith(schemaPrefix)).sort()) {
    const rest = rel.slice(schemaPrefix.length);
    if (!rest.endsWith('.json')) continue;
    const derived = `plugins/tech-persistence/schemas/${rest}`;
    const sourceEntry = validateIndexEntry(grouped, rel, rel, derived, mismatches);
    if (!sourceEntry) continue;
    const targetEntry = validateIndexEntry(grouped, derived, rel, derived, mismatches);
    if (targetEntry === null) {
      mismatches.push({
        source: rel,
        derived,
        kind: 'orchestrator',
        reason: 'projection copy missing from index — run build-codex-plugin and git add it',
      });
    } else if (targetEntry) {
      compareIndexProjection(repoRoot, sourceEntry, targetEntry, rel, derived, blobCache, mismatches);
    }
  }

  return mismatches;
}

function parseFrontmatter(content) {
  // Accept both LF and CRLF line endings. Windows editors often write CRLF.
  const startsLF = content.startsWith('---\n');
  const startsCRLF = content.startsWith('---\r\n');
  if (!startsLF && !startsCRLF) return null;
  const startOffset = startsCRLF ? 5 : 4;
  // End marker must be at line start; accept LF or CRLF newline preceding it.
  const endMatch = content.slice(startOffset).search(/(?:\r?\n)---(?:\r?\n|$)/);
  if (endMatch === -1) return null;
  const raw = content.slice(startOffset, startOffset + endMatch).replace(/\r\n/g, '\n');
  const data = {};
  for (const line of raw.split('\n')) {
    const m = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!m) continue;
    data[m[1]] = m[2].replace(/^"(.*)"$/, '$1').trim();
  }
  return data;
}

function checkPlanScope(stagedFiles, repoRoot) {
  const planEntries = [];
  for (const f of stagedFiles) {
    if (f.includes('-handoff-')) continue;
    if (f.endsWith('/TEMPLATE.md')) continue;
    const m = f.match(PLAN_PATH_RE);
    if (!m) continue;
    planEntries.push({ rel: f, filenameDate: m[1] });
  }
  if (planEntries.length === 0) return [];

  const failures = [];

  for (const { rel: planRel, filenameDate } of planEntries) {
    // Filename date is authoritative for grandfather decisions — independent of
    // frontmatter format issues (CRLF, missing FM, malformed `created` field).
    if (filenameDate < GRANDFATHER_BEFORE) continue;

    const content = readIfExists(path.join(repoRoot, planRel));
    if (content == null) continue;

    const anchorRe = /(?:^#{1,6}\s+\*{0,2}关键假设验证|^\*\*关键假设验证\*\*)/m;
    const match = anchorRe.exec(content);
    if (!match) {
      failures.push({ plan: planRel, reason: 'missing「关键假设验证」section' });
      continue;
    }

    const rest = content.slice(match.index + match[0].length);
    const nextHeadingIdx = rest.search(/\n#{1,6}\s/);
    const sectionBody = nextHeadingIdx === -1 ? rest : rest.slice(0, nextHeadingIdx);
    const meaningfulChars = sectionBody.replace(/\s/g, '').length;
    if (meaningfulChars < 100) {
      failures.push({
        plan: planRel,
        reason: `「关键假设验证」section too thin (${meaningfulChars} non-whitespace chars; need ≥100)`,
      });
    }
  }

  return failures;
}

function checkTopLevelHandoffs(stagedFiles, repoRoot) {
  return stagedFiles
    .filter((f) => TOP_LEVEL_HANDOFF_PATH_RE.test(f))
    .filter((f) => fs.existsSync(path.join(repoRoot, f)))
    .sort();
}

function checkPlanCompletion(stagedFiles, repoRoot) {
  // C7 / ADR-013: a sprint marked status:completed must actually have touched
  // at least one of the inline-code paths mentioned in each checked task line.
  // Research-style sprints (no inline-code paths) are skipped naturally.
  // Inspired by gstack /ship "verifies each actionable item is addressed in the diff".

  // Match `path/to/file.ext` — restrict to known extensions so command tokens
  // like `node` or `rm` inside inline code don't match.
  // [^`\s]+ disallows whitespace inside the path: rejects `node scripts/foo.js`
  // (command form) while still matching real repo paths (we don't use spaces in
  // filenames). Absolute paths and `~/` are filtered post-match below.
  const PATH_EXT_RE = /`([^`\s]+\.(?:js|ts|tsx|jsx|md|sh|ps1|json|jsonl|yml|yaml|toml|py|rb|css|html))`/g;
  const CHECKED_LINE_RE = /^\s*[-*]\s+\[[xX]\]\s+(.+)$/gm;

  const planEntries = [];
  for (const f of stagedFiles) {
    if (f.includes('-handoff-')) continue;
    if (f.endsWith('/TEMPLATE.md')) continue;
    const m = f.match(PLAN_PATH_RE);
    if (!m) continue;
    planEntries.push({ rel: f, filenameDate: m[1] });
  }
  if (planEntries.length === 0) return [];

  const failures = [];

  for (const { rel: planRel, filenameDate } of planEntries) {
    // Filename date authoritative for grandfather decisions — same threshold as plan-scope lint.
    if (filenameDate < GRANDFATHER_BEFORE) continue;

    const content = readIfExists(path.join(repoRoot, planRel));
    if (content == null) continue;
    const fm = parseFrontmatter(content);
    if (!fm) continue;
    if (fm.type !== 'sprint') continue;
    if (fm.status !== 'completed') continue;

    // Collect checked tasks that mention at least one inline-code path
    const tasksWithPaths = [];
    let lineMatch;
    CHECKED_LINE_RE.lastIndex = 0;
    while ((lineMatch = CHECKED_LINE_RE.exec(content)) !== null) {
      const taskText = lineMatch[1];
      const paths = [];
      let pathMatch;
      PATH_EXT_RE.lastIndex = 0;
      while ((pathMatch = PATH_EXT_RE.exec(taskText)) !== null) {
        const p = pathMatch[1];
        // Skip paths outside the repo: ~/ home, /absolute, or C:\ Windows absolute.
        if (p.startsWith('~/') || p.startsWith('/') || /^[A-Za-z]:[\\/]/.test(p)) continue;
        paths.push(p);
      }
      if (paths.length > 0) tasksWithPaths.push({ text: taskText, paths });
    }
    if (tasksWithPaths.length === 0) continue; // research-style sprint, skip

    // Build changed-file set: git log since filename date ∪ staged diff.
    // staged is essential — when plan flip-to-completed and code changes
    // land in the same commit, log alone misses them.
    const changedFiles = new Set();
    try {
      const logOut = execSync(
        `git -c core.quotePath=false log --since="${filenameDate} 00:00:00" --name-only --pretty=format: -- .`,
        { cwd: repoRoot, encoding: 'utf-8' }
      );
      for (const line of logOut.split('\n')) {
        const t = line.trim();
        if (t) changedFiles.add(t);
      }
      const stagedOut = execSync('git -c core.quotePath=false diff --cached --name-only', {
        cwd: repoRoot,
        encoding: 'utf-8',
      });
      for (const line of stagedOut.split('\n')) {
        const t = line.trim();
        if (t) changedFiles.add(t);
      }
    } catch {
      continue; // git failure — don't crash other checkers
    }
    const changedArr = [...changedFiles];

    for (const { text, paths } of tasksWithPaths) {
      // bidirectional endsWith for path normalization differences
      const anyHit = paths.some((p) =>
        changedArr.some((cf) => cf === p || cf.endsWith('/' + p) || p.endsWith('/' + cf))
      );
      if (!anyHit) {
        failures.push({
          plan: planRel,
          task: text.length > 100 ? text.slice(0, 97) + '...' : text,
          paths,
          since: filenameDate,
        });
      }
    }
  }

  return failures;
}

function checkSolutionIndexSync(stagedFiles, repoRoot) {
  const relevant = stagedFiles.some((f) =>
    f === 'CLAUDE.md'
    || f === 'docs/solutions/index.jsonl'
    || f === 'scripts/sync-solution-index.js'
    || f === 'user-level/commands/compound.md'
    || f.startsWith('docs/solutions/') && f.endsWith('.md')
  );
  if (!relevant) return [];

  const syncPath = path.join(repoRoot, 'scripts', 'sync-solution-index.js');
  if (!fs.existsSync(syncPath)) {
    return [{
      path: 'scripts/sync-solution-index.js',
      reason: 'missing canonical solution index renderer',
    }];
  }

  const sync = require(syncPath);
  const state = sync.buildExpectedState(repoRoot, { targets: ['claude'] });
  const failures = [];

  const currentIndex = readIfExists(state.indexPath) || '';
  if (sync.normalizeLf(currentIndex) !== sync.normalizeLf(state.indexContent)) {
    failures.push({
      path: path.relative(repoRoot, state.indexPath).replace(/\\/g, '/'),
      reason: 'canonical index cache is out of sync with docs/solutions/*.md',
    });
  }

  for (const doc of state.docs) {
    if (sync.normalizeLf(doc.currentContent) !== sync.normalizeLf(doc.expectedContent)) {
      failures.push({
        path: path.relative(repoRoot, doc.path).replace(/\\/g, '/'),
        reason: `${doc.target} projection is out of sync with canonical solution index`,
      });
    }
  }

  return failures;
}

// 缺陷 E: 知识抗腐化 drift checker。校验 staged rules/solutions/ADR 里「带行号代码引用」
// 所指文件是否还存在。block 仅限源码前缀(dogfood 验证 0 FP)；裸名 glob 0 匹配仅 warn。
// 详见 docs/plans/2026-06-01-knowledge-drift-checker.md。
function checkKnowledgeDrift(stagedFiles, repoRoot) {
  const relevant = stagedFiles.filter((f) =>
    (f.startsWith('.claude/rules/') || f.startsWith('docs/solutions/')) && f.endsWith('.md')
  );
  if (relevant.length === 0) return { blocks: [], warns: [] };

  const drift = require('./lib/knowledge-drift');
  const known = drift.buildKnownIndex(
    execSync('git ls-files', { cwd: repoRoot, encoding: 'utf-8' })
  );

  const blocks = [];
  const warns = [];
  for (const rel of relevant) {
    const text = readIfExists(path.join(repoRoot, rel));
    if (text == null) continue; // staged 删除（D）的 md 无内容可查
    const res = drift.analyzeKnowledgeDrift(text, known);
    res.blocks.forEach((b) => blocks.push({ file: rel, ref: b.ref, lineNum: b.lineNum }));
    res.warns.forEach((w) => warns.push({ file: rel, ref: w.ref, lineNum: w.lineNum }));
  }
  return { blocks, warns };
}

function inspectPs1Bom(bytes) {
  const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes, 'utf8');
  const hasUtf8Bom = buffer.length >= 3
    && buffer[0] === 0xef
    && buffer[1] === 0xbb
    && buffer[2] === 0xbf;
  if (hasUtf8Bom) {
    return { ok: true, hasUtf8Bom: true, firstLine: null, nonAsciiLineCount: 0, preview: '' };
  }

  let hasNonAsciiByte = false;
  for (let i = 0; i < buffer.length; i += 1) {
    if (buffer[i] >= 0x80) {
      hasNonAsciiByte = true;
      break;
    }
  }
  if (!hasNonAsciiByte) {
    return { ok: true, hasUtf8Bom: false, firstLine: null, nonAsciiLineCount: 0, preview: '' };
  }

  const lines = buffer.toString('utf8').split(/\r?\n/);
  let firstLine = 1;
  let preview = '';
  let nonAsciiLineCount = 0;
  for (let i = 0; i < lines.length; i += 1) {
    if (/[^\x00-\x7f]/.test(lines[i])) {
      if (nonAsciiLineCount === 0) {
        firstLine = i + 1;
        const trimmed = lines[i].trim();
        preview = trimmed.length > 80 ? `${trimmed.slice(0, 77)}...` : trimmed;
      }
      nonAsciiLineCount += 1;
    }
  }
  return { ok: false, hasUtf8Bom: false, firstLine, nonAsciiLineCount, preview };
}

function checkPs1Bom(stagedFiles, repoRoot) {
  // Windows PowerShell 5.1 decodes BOM-less .ps1 files using the system ANSI
  // code page (e.g. CP936/GBK on Chinese Windows), causing UTF-8 non-ASCII
  // bytes to trigger tokenizer cascade failures. Inspect the staged index blob
  // so worktree-only fixes cannot slip a BOM-less blob into a commit.
  const ps1Files = stagedFiles.filter((file) => PS1_PATH_RE.test(file)).sort();
  if (ps1Files.length === 0) return [];

  const indexEntries = readIndexEntries(repoRoot, ps1Files);
  const grouped = groupIndexEntries(indexEntries);
  const blobCache = new Map();
  const failures = [];

  for (const file of ps1Files) {
    const entries = grouped.get(file) || [];
    if (entries.length !== 1 || entries[0].stage !== 0) continue;
    if (!REGULAR_INDEX_MODES.has(entries[0].mode)) continue;
    const blob = readIndexBlob(repoRoot, entries[0], blobCache);
    const result = inspectPs1Bom(blob);
    if (!result.ok) {
      failures.push({ file, ...result });
    }
  }

  return failures;
}

function formatPs1BomError(failures) {
  const lines = [
    '',
    '✗ PowerShell UTF-8 BOM 检查失败: 含非 ASCII 字符的 .ps1 文件缺少 UTF-8 BOM (EF BB BF)',
    '  Windows PowerShell 5.1 在非 UTF-8 区域（如中文 Windows CP936/GBK）下会按 ANSI 解码无 BOM 的 .ps1，导致语法解析失败。',
    '',
  ];
  for (const f of failures) {
    lines.push(`  ${f.file}:${f.firstLine} (${f.nonAsciiLineCount} line(s) with non-ASCII chars)`);
    if (f.preview) {
      lines.push(`    × ${f.preview}`);
    }
  }
  const exampleFile = failures[0] ? failures[0].file : '<file.ps1>';
  lines.push('');
  lines.push('  修复（任选其一）:');
  lines.push(`    A. 为文件添加 UTF-8 BOM: node -e "const fs=require('fs'),f='${exampleFile}';const b=fs.readFileSync(f);if(!(b[0]===0xef&&b[1]===0xbb&&b[2]===0xbf))fs.writeFileSync(f,Buffer.concat([Buffer.from([0xef,0xbb,0xbf]),b]))"`);
  lines.push('    B. 或移除非 ASCII 字符，使该 .ps1 保持纯 ASCII');
  lines.push('    然后 git add 受影响的 .ps1 文件后重新 commit');
  lines.push('');
  return lines.join('\n');
}

function formatPlanCompletionError(failures) {
  const lines = [
    '',
    '✗ Plan completion verify 失败: 任务声称完成但 diff 中找不到对应文件改动（C7 / ADR-013）',
    '',
  ];
  for (const f of failures) {
    lines.push(`  ${f.plan}`);
    lines.push(`    Task: ${f.task}`);
    lines.push(`    × 提到的文件均未在 ${f.since} 之后的 commit 或当前 staged changes 中出现:`);
    for (const p of f.paths) {
      lines.push(`        ${p}`);
    }
  }
  lines.push('');
  lines.push('  修复（任选其一）:');
  lines.push('    A. 取消勾选该 task（恢复 `- [ ]`）并把 status 回退到 reviewing/in-progress');
  lines.push('    B. 真完成 task 工作 → commit 改动 → 重新 stage plan');
  lines.push('    C. 修正 plan 中的 inline-code 路径以指向真实改动的文件');
  lines.push('  绕过: git commit --no-verify (不推荐, 失去 drift 检测)');
  lines.push('');
  return lines.join('\n');
}

function formatSolutionIndexError(failures) {
  const lines = [
    '',
    '✗ Solution index sync 失败: docs/solutions 是唯一总结源，runtime projection 需要由同一 renderer 生成',
    '',
  ];
  for (const f of failures) {
    lines.push(`  ${f.path}`);
    lines.push(`    × ${f.reason}`);
  }
  lines.push('');
  lines.push('  修复（按顺序执行）:');
  lines.push('    node scripts/sync-solution-index.js --all');
  lines.push('    git add docs/solutions/index.jsonl CLAUDE.md');
  lines.push('  绕过: git commit --no-verify (不推荐, 会让 Claude/Codex 总结漂移)');
  lines.push('');
  return lines.join('\n');
}

function formatKnowledgeDriftBlockError(blocks) {
  const lines = [
    '',
    '✗ Knowledge drift 检测失败: 文档引用的源码文件已不存在（缺陷 E / 知识抗腐化）',
    '',
  ];
  for (const b of blocks) {
    lines.push(`  ${b.file}`);
    lines.push(`    × 引用 ${b.ref}:${b.lineNum} — 源码文件不存在（已删除或路径改变）`);
  }
  lines.push('');
  lines.push('  修复（任选其一）:');
  lines.push('    A. 更新文档引用指向新路径');
  lines.push('    B. 若文件确已删除，移除/修订该文档条目');
  lines.push('    C. 若是文档简写示例，改用省略形式（如 plugins/.../foo.js）');
  lines.push('  绕过: git commit --no-verify (不推荐, 失去 drift 检测)');
  lines.push('');
  return lines.join('\n');
}

function formatKnowledgeDriftWarn(warns) {
  const lines = [
    '',
    '⚠ Knowledge drift 提示（不阻塞）: 裸文件名引用在仓库中找不到同名文件',
    '',
  ];
  for (const w of warns) {
    lines.push(`  ${w.file}: ${w.ref}:${w.lineNum} — 仓库无此 basename（可能已删除/改名，或属外部文件）`);
  }
  lines.push('  （warn 仅提示不阻塞；只有「源码前缀 + 带行号」的引用文件缺失才会 block）');
  lines.push('');
  return lines.join('\n');
}

function deriveRepairCommand(mismatches) {
  const cmdNames = [...new Set(mismatches
    .filter((m) => m.kind === 'command')
    .map((m) => path.basename(m.source, '.md')))];
  const ruleNames = [...new Set(mismatches
    .filter((m) => m.kind === 'rule')
    .map((m) => path.basename(m.source, '.md')))];
  const hasOrchestrator = mismatches.some((m) => m.kind === 'orchestrator');

  const parts = [];
  if (cmdNames.length > 0 || ruleNames.length > 0) {
    let propagateArgs = cmdNames.join(' ');
    if (ruleNames.length > 0) {
      propagateArgs += `${cmdNames.length > 0 ? ' ' : ''}--rules ${ruleNames.join(' ')}`;
    }
    parts.push(`node scripts/propagate-command-changes.js ${propagateArgs}`);
  }
  if (cmdNames.length > 0 || hasOrchestrator) {
    parts.push('node plugins/tech-persistence/scripts/build-codex-plugin.js');
  }
  parts.push('node scripts/validate-codex-plugin.js');
  return parts;
}

function formatPropagateError(mismatches) {
  const hasCmd = mismatches.some((m) => m.kind === 'command' || m.kind === 'rule');
  const hasOrch = mismatches.some((m) => m.kind === 'orchestrator');
  let title;
  if (hasCmd && hasOrch) title = '✗ 多副本同步失败: user-level/ 派生 + agent-orchestrator plugin 副本均不一致';
  else if (hasOrch) title = '✗ 多副本同步失败: agent-orchestrator 源与 plugin 副本不一致';
  else title = '✗ Propagate sync 失败: user-level/ 源已改但派生未同步';

  const lines = ['', title, ''];
  for (const m of mismatches) {
    lines.push(`  ${m.source}`);
    lines.push(`    → ${m.derived}`);
    lines.push(`    × ${m.reason}`);
  }
  lines.push('');
  lines.push('  修复（按顺序执行）:');
  for (const cmd of deriveRepairCommand(mismatches)) {
    lines.push(`    ${cmd}`);
  }
  lines.push('  然后 git add 受影响文件后重新 commit');
  lines.push('');
  return lines.join('\n');
}

function formatPlanError(failures) {
  const lines = [
    '',
    '✗ Plan scope lint 失败: 缺少「关键假设验证」段（ADR-012）',
    '',
  ];
  for (const f of failures) {
    lines.push(`  ${f.plan}`);
    lines.push(`    × ${f.reason}`);
  }
  lines.push('');
  lines.push('  修复: 在 plan 的「### 风险和假设」节下添加');
  lines.push('');
  lines.push('    **关键假设验证**（兑现 ADR-012）：');
  lines.push('');
  lines.push('    | 假设 | 验证方式 | 实际 |');
  lines.push('    |------|---------|------|');
  lines.push('    | <你的假设> | Read <文件> 验证 | <实际发现> |');
  lines.push('');
  lines.push('  绕过: git commit --no-verify (不推荐, 失去自动校验)');
  lines.push('');
  return lines.join('\n');
}

function formatTopLevelHandoffError(files) {
  const lines = [
    '',
    '✗ Top-level handoff guard 失败: handoff 是临时恢复上下文，不能写入 docs/plans/ 顶层',
    '',
  ];
  for (const file of files) {
    lines.push(`  ${file}`);
    lines.push('    × 请移动到 docs/plans/.handoff/（该目录已 gitignore）或不要提交临时 handoff');
  }
  lines.push('');
  lines.push('  修复:');
  lines.push('    先创建 docs/plans/.handoff/（若不存在）');
  lines.push('    git restore --staged <handoff-file>');
  lines.push('    move <handoff-file> docs/plans/.handoff/');
  lines.push('  若是清理历史 handoff，请只 stage 删除，不要提交顶层新增/修改内容。');
  lines.push('');
  return lines.join('\n');
}

function main() {
  const repoRoot = resolveRepoRoot();
  const stagedFiles = getStagedFiles(repoRoot);

  if (stagedFiles.length === 0) {
    process.exit(0);
  }

  const mismatches = [
    ...checkPropagateSync(stagedFiles, repoRoot),
    ...checkOrchestratorSync(stagedFiles, repoRoot),
    ...checkSharedPluginCopiesSync(stagedFiles, repoRoot),
  ];
  const failures = checkPlanScope(stagedFiles, repoRoot);
  const topLevelHandoffFailures = checkTopLevelHandoffs(stagedFiles, repoRoot);
  const completionFailures = checkPlanCompletion(stagedFiles, repoRoot);
  const solutionIndexFailures = checkSolutionIndexSync(stagedFiles, repoRoot);
  const driftResult = checkKnowledgeDrift(stagedFiles, repoRoot);
  const ps1BomFailures = checkPs1Bom(stagedFiles, repoRoot);

  // warn 不阻塞 commit，但总是显示（即使其余检查全 pass）
  if (driftResult.warns.length > 0) {
    process.stderr.write(formatKnowledgeDriftWarn(driftResult.warns));
  }

  if (
    mismatches.length === 0
    && failures.length === 0
    && topLevelHandoffFailures.length === 0
    && completionFailures.length === 0
    && solutionIndexFailures.length === 0
    && driftResult.blocks.length === 0
    && ps1BomFailures.length === 0
  ) {
    process.exit(0);
  }

  if (mismatches.length > 0) process.stderr.write(formatPropagateError(mismatches));
  if (failures.length > 0) process.stderr.write(formatPlanError(failures));
  if (topLevelHandoffFailures.length > 0) process.stderr.write(formatTopLevelHandoffError(topLevelHandoffFailures));
  if (completionFailures.length > 0) process.stderr.write(formatPlanCompletionError(completionFailures));
  if (solutionIndexFailures.length > 0) process.stderr.write(formatSolutionIndexError(solutionIndexFailures));
  if (driftResult.blocks.length > 0) process.stderr.write(formatKnowledgeDriftBlockError(driftResult.blocks));
  if (ps1BomFailures.length > 0) process.stderr.write(formatPs1BomError(ps1BomFailures));

  process.exit(1);
}

// Hook-level safety net: never lock the user out. Distinguish MISSING_TRANSFORMERS
// from generic errors so structural drift surfaces a real diagnosis, not just a
// generic "ignored" line.
if (require.main === module) {
  try {
    main();
  } catch (err) {
    if (err && err.code === 'MISSING_TRANSFORMERS') {
      process.stderr.write(`[pre-commit] ${err.message}\n[pre-commit] hook 已 fail-open 放行（commit 通过）\n`);
    } else {
      process.stderr.write(`[pre-commit] hook 内部异常已忽略（commit 放行）: ${err && err.message}\n`);
    }
    process.exit(0);
  }
}

module.exports = {
  resolveRepoRoot,
  getStagedFiles,
  loadTransformers,
  checkPropagateSync,
  checkOrchestratorSync,
  checkSharedPluginCopiesSync,
  checkPlanScope,
  checkTopLevelHandoffs,
  checkPlanCompletion,
  checkSolutionIndexSync,
  checkKnowledgeDrift,
  inspectPs1Bom,
  checkPs1Bom,
  formatKnowledgeDriftBlockError,
  formatKnowledgeDriftWarn,
  formatPs1BomError,
  parseFrontmatter,
  deriveRepairCommand,
  formatPropagateError,
  formatPlanError,
  formatTopLevelHandoffError,
  formatPlanCompletionError,
  formatSolutionIndexError,
  GRANDFATHER_BEFORE,
  PLAN_PATH_RE,
  TOP_LEVEL_HANDOFF_PATH_RE,
  PS1_PATH_RE,
  isManagedOrchestratorPath,
};
