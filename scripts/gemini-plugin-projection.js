#!/usr/bin/env node
'use strict';

/**
 * gemini-plugin-projection.js — Transactional dual-surface builder, inspector,
 * installer, and verifier for the Gemini ecosystem:
 *  - Surface 1 (`antigravity`): `~/.gemini/config/plugins/tech-persistence/`
 *      `plugin.json`, `mcp_config.json`, root `hooks.json`, `rules/AGENTS.md`,
 *      `assets/tech-persistence.svg`, 33 `skills/<name>/SKILL.md`, self-contained runtime.
 *  - Surface 2 (`gemini-cli`): `~/.gemini/extensions/tech-persistence/`
 *      `gemini-extension.json`, `GEMINI.md`, `hooks/hooks.json`, 23 `commands/<name>.toml`,
 *      33 `skills/<name>/SKILL.md`, self-contained runtime.
 *
 * Keeps zero extra `lib/*.js` duplicates in Git by assembling self-contained
 * bundles from canonical repository sources with SHA-256 receipts & CAS rollback.
 */

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  BASE_SKILL_NAMES,
  CODEX_SKILL_NAMES,
  COMMAND_NAMES,
  INVENTORY_SHA256,
} = require('./lib/managed-plugin-inventory');
const {
  convertGeminiText,
  isGeneratedBroken,
  normalizeLf,
} = require('./lib/runtime-text-projection');
const {
  marketplaceExpectationFromRaw,
  publishTextCompareAndSwap,
} = require('./update-codex-marketplace');
const {
  readTargetExpectation,
  resolveAllowedTarget,
} = require('./install-codex-text-asset');
const {
  buildAntigravityPluginHookConfig,
  buildGeminiCliHookConfig,
} = require('./lib/gemini-hook-registry');

const OWNER = 'tech-persistence';
const RECEIPT_FILE = '.tech-persistence-gemini-projection.json';
const LOCK_FILE = '.tech-persistence-gemini-projection.lock';
const MAX_ANTIGRAVITY_RULE_BYTES = 24000;
const SKILL_NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SURFACES = Object.freeze(['antigravity', 'gemini-cli']);

const UTILITY_SCRIPTS = Object.freeze([
  'configure-shared-homunculus.js',
  'agent-orchestrator.js',
  'codex-active-sprint-state.js',
  'sprint-evidence.js',
  'sync-solution-index.js',
  'skill-eval-results.js',
  'skill-traces.js',
  'skill-eval-cases.js',
  'self-learning.js',
  'sync-runtime-transcripts.js',
]);

class GeminiProjectionError extends Error {
  constructor(code, message, options) {
    super(message, options);
    this.name = 'GeminiProjectionError';
    this.code = code;
  }
}

function projectionError(code, message, options) {
  return new GeminiProjectionError(code, message, options);
}

function isTransientRuntimeCacheEntry(name) {
  return name === '__pycache__' || /\.py[co]$/i.test(name);
}

function lstatIfPresent(target) {
  try {
    return fs.lstatSync(target);
  } catch (error) {
    if (error && error.code === 'ENOENT') return undefined;
    throw error;
  }
}

function pathKind(target) {
  const info = lstatIfPresent(target);
  if (!info) return 'missing';
  if (info.isSymbolicLink()) return 'symlink';
  if (info.isDirectory()) return 'directory';
  if (info.isFile()) return 'file';
  return 'unsupported';
}

function assertPlainDirectory(target, label, code = 'GEMINI_PROJECTION_INVALID_DIR') {
  const info = lstatIfPresent(target);
  if (!info || !info.isDirectory() || info.isSymbolicLink()) {
    throw projectionError(code, `${label} must be a plain directory: ${target}`);
  }
  return info;
}

function defaultGeminiHome(options = {}) {
  if (options.geminiHome) return path.resolve(options.geminiHome);
  if (process.env.GEMINI_HOME && process.env.GEMINI_HOME.trim()) {
    return path.resolve(process.env.GEMINI_HOME);
  }
  return path.join(os.homedir(), '.gemini');
}

function resolveTargets(options = {}) {
  const repoRoot = path.resolve(options.repoRoot || path.join(__dirname, '..'));
  const geminiHome = defaultGeminiHome(options);
  const surface = options.surface || 'all';
  if (!['all', ...SURFACES].includes(surface)) {
    throw projectionError('GEMINI_PROJECTION_USAGE', `unsupported surface: ${surface}`);
  }
  return {
    repoRoot,
    geminiHome,
    surface,
    antigravityTarget: path.resolve(
      options.antigravityTarget || path.join(geminiHome, 'config', 'plugins', OWNER)
    ),
    geminiCliTarget: path.resolve(
      options.geminiCliTarget || path.join(geminiHome, 'extensions', OWNER)
    ),
    now: options.now || new Date().toISOString(),
    force: options.force === true,
  };
}

function readSourceVersion(repoRoot) {
  const manifestPath = path.join(repoRoot, 'plugins', OWNER, '.codex-plugin', 'plugin.json');
  if (fs.existsSync(manifestPath)) {
    const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    if (typeof parsed.version === 'string' && parsed.version.trim()) return parsed.version.trim();
  }
  const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
  return pkg.version || '1.0.0';
}

function parseFrontmatter(raw) {
  const normalized = normalizeLf(raw);
  if (!normalized.startsWith('---\n')) return { meta: {}, body: normalized };
  const end = normalized.indexOf('\n---\n', 4);
  if (end < 0) return { meta: {}, body: normalized };
  const header = normalized.slice(4, end);
  const meta = {};
  for (const line of header.split('\n')) {
    const match = line.match(/^([A-Za-z][A-Za-z0-9_-]*)\s*:\s*(.*)$/);
    if (!match) continue;
    let val = match[2].trim();
    if (
      val.length >= 2
      && ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'")))
    ) {
      val = val.slice(1, -1);
    }
    meta[match[1]] = val;
  }
  return { meta, body: normalized.slice(end + 5) };
}

function yamlQuote(value) {
  return `"${String(value || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n]+/g, ' ').trim()}"`;
}

function ensureSkillFrontmatter(skillName, rawContent, fallbackDescription) {
  const { meta, body } = parseFrontmatter(rawContent);
  const description = (meta.description || fallbackDescription || `Tech Persistence ${skillName} workflow skill.`).trim();
  if (!SKILL_NAME_RE.test(skillName) || !description) {
    throw projectionError('GEMINI_SKILL_INVALID', `invalid skill metadata for ${skillName}`);
  }
  const frontmatter = [
    '---',
    `name: ${skillName}`,
    `description: ${yamlQuote(description)}`,
    '---',
    '',
  ].join('\n');
  return `${frontmatter}${body.trimStart().replace(/\s*$/, '\n')}`;
}

function adaptCodexOverlayToGemini(text) {
  return normalizeLf(text)
    .replace(/Codex-native/g, 'Gemini-native')
    .replace(/~\/\.codex\/homunculus/g, '~/.gemini/homunculus')
    .replace(/~\/\.codex\/rules/g, '~/.gemini/rules')
    .replace(/~\/\.codex\/AGENTS\.md/g, '~/.gemini/GEMINI.md')
    .replace(/\.codex\/rules/g, '.gemini/rules')
    .replace(/\.codex\/plans/g, '.gemini/plans')
    .replace(/\.codex\/commands/g, '.gemini/commands')
    .replace(/\.codex\/skills/g, '.gemini/skills');
}

function buildGeminiSkillTree(repoRoot, skillName, destinationSkillDir) {
  fs.mkdirSync(destinationSkillDir, { recursive: true });
  const geminiOverlayDir = path.join(repoRoot, 'gemini-native', 'skills', skillName);
  const codexOverlayDir = path.join(repoRoot, 'codex-native', 'skills', skillName);
  const baseSkillDir = path.join(repoRoot, 'user-level', 'skills', skillName);
  const commandSourcePath = path.join(repoRoot, 'user-level', 'commands', `${skillName}.md`);

  if (fs.existsSync(path.join(geminiOverlayDir, 'SKILL.md'))) {
    copyPlainDirectoryContents(geminiOverlayDir, destinationSkillDir);
    const raw = fs.readFileSync(path.join(destinationSkillDir, 'SKILL.md'), 'utf8');
    fs.writeFileSync(path.join(destinationSkillDir, 'SKILL.md'), ensureSkillFrontmatter(skillName, raw));
  } else if (fs.existsSync(path.join(codexOverlayDir, 'SKILL.md'))) {
    copyPlainDirectoryContents(codexOverlayDir, destinationSkillDir, (fileRel, bytes) => {
      if (fileRel.endsWith('.md')) {
        return Buffer.from(adaptCodexOverlayToGemini(bytes.toString('utf8')), 'utf8');
      }
      return bytes;
    });
    const raw = fs.readFileSync(path.join(destinationSkillDir, 'SKILL.md'), 'utf8');
    fs.writeFileSync(path.join(destinationSkillDir, 'SKILL.md'), ensureSkillFrontmatter(skillName, raw));
    if (skillName === 'sprint') {
      const runtimeDir = path.join(destinationSkillDir, 'runtime');
      const runtimeLibDir = path.join(runtimeDir, 'lib');
      fs.mkdirSync(runtimeLibDir, { recursive: true });
      writeLfCopy(
        path.join(repoRoot, 'scripts', 'codex-active-sprint-state.js'),
        path.join(runtimeDir, 'codex-active-sprint-state.js')
      );
      writeLfCopy(
        path.join(repoRoot, 'scripts', 'lib', 'codex-active-sprint.js'),
        path.join(runtimeLibDir, 'codex-active-sprint.js')
      );
    }
  } else if (BASE_SKILL_NAMES.includes(skillName) && fs.existsSync(path.join(baseSkillDir, 'SKILL.md'))) {
    copyPlainDirectoryContents(baseSkillDir, destinationSkillDir, (fileRel, bytes) => {
      if (fileRel.endsWith('.md')) {
        const projected = convertGeminiText(bytes.toString('utf8'), { commandName: skillName });
        return Buffer.from(projected, 'utf8');
      }
      return bytes;
    });
    const raw = fs.readFileSync(path.join(destinationSkillDir, 'SKILL.md'), 'utf8');
    fs.writeFileSync(path.join(destinationSkillDir, 'SKILL.md'), ensureSkillFrontmatter(skillName, raw));
  } else if (COMMAND_NAMES.includes(skillName) && fs.existsSync(commandSourcePath)) {
    const rawCommand = fs.readFileSync(commandSourcePath, 'utf8');
    const projected = convertGeminiText(rawCommand, { commandName: skillName });
    const { meta, body } = parseFrontmatter(projected);
    const wrapped = ensureSkillFrontmatter(
      skillName,
      `---\ndescription: ${yamlQuote(meta.description || `Run Tech Persistence /${skillName} workflow.`)}\n---\n\n${body}`,
      meta.description
    );
    fs.writeFileSync(path.join(destinationSkillDir, 'SKILL.md'), wrapped, 'utf8');
  } else {
    throw projectionError('GEMINI_SKILL_SOURCE_MISSING', `missing canonical source for skill: ${skillName}`);
  }

  const finalText = fs.readFileSync(path.join(destinationSkillDir, 'SKILL.md'), 'utf8');
  if (isGeneratedBroken(finalText)) {
    throw projectionError('GEMINI_SKILL_CORRUPTED', `corrupted projection detected in ${skillName}/SKILL.md`);
  }
}

function buildGeminiCommandToml(repoRoot, commandName) {
  const sourcePath = path.join(repoRoot, 'user-level', 'commands', `${commandName}.md`);
  const raw = fs.readFileSync(sourcePath, 'utf8');
  const { meta } = parseFrontmatter(raw);
  const description = (meta.description || `Tech Persistence /${commandName} workflow`).replace(/"/g, '\\"');
  const prompt = [
    `Activate and follow the Tech Persistence \`${commandName}\` skill (\`skills/${commandName}/SKILL.md\`).`,
    'Apply its workflow instructions to the user request and arguments below.',
    'If no extra arguments are supplied, execute the default behavior defined by the skill.',
    '',
    'User arguments: {{args}}',
  ].join('\n');
  return [
    `description = "${description}"`,
    `prompt = '''`,
    prompt,
    `'''`,
    '',
  ].join('\n');
}

function writeLfCopy(sourceFile, targetFile) {
  fs.mkdirSync(path.dirname(targetFile), { recursive: true });
  const text = normalizeLf(fs.readFileSync(sourceFile, 'utf8'));
  fs.writeFileSync(targetFile, text, 'utf8');
}

function copyPlainDirectoryContents(sourceDir, targetDir, transformFile = null) {
  assertPlainDirectory(sourceDir, 'source directory', 'GEMINI_SOURCE_INVALID');
  fs.mkdirSync(targetDir, { recursive: true });
  const entries = fs.readdirSync(sourceDir, { withFileTypes: true })
    .filter((entry) => !isTransientRuntimeCacheEntry(entry.name))
    .sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const src = path.join(sourceDir, entry.name);
    const dst = path.join(targetDir, entry.name);
    const info = fs.lstatSync(src);
    if (info.isSymbolicLink()) {
      throw projectionError('GEMINI_SOURCE_INVALID', `symbolic link forbidden in projection source: ${src}`);
    }
    if (info.isDirectory()) {
      copyPlainDirectoryContents(src, dst, transformFile);
    } else if (info.isFile()) {
      const raw = fs.readFileSync(src);
      const out = transformFile ? transformFile(entry.name, raw) : raw;
      fs.writeFileSync(dst, out);
    }
  }
}

function populateRuntimeClosure(repoRoot, bundleRoot) {
  const libSource = path.join(repoRoot, 'scripts', 'lib');
  const libFiles = fs.readdirSync(libSource).filter((name) => name.endsWith('.js')).sort();

  for (const consumer of ['hooks', 'mcp', 'scripts']) {
    const dstLib = path.join(bundleRoot, consumer, 'lib');
    fs.mkdirSync(dstLib, { recursive: true });
    for (const file of libFiles) {
      writeLfCopy(path.join(libSource, file), path.join(dstLib, file));
    }
  }

  for (const hookScript of ['gemini-hook-adapter.js', 'inject-context-codex.js', 'guard-handoff-path-codex.js']) {
    writeLfCopy(path.join(repoRoot, 'scripts', hookScript), path.join(bundleRoot, 'hooks', hookScript));
  }

  writeLfCopy(
    path.join(repoRoot, 'scripts', 'memory-mcp-server.js'),
    path.join(bundleRoot, 'mcp', 'memory-mcp-server.js')
  );

  for (const util of UTILITY_SCRIPTS) {
    const src = path.join(repoRoot, 'scripts', util);
    if (fs.existsSync(src)) {
      writeLfCopy(src, path.join(bundleRoot, 'scripts', util));
    }
  }

  const orchSource = path.join(repoRoot, 'scripts', 'agent-orchestrator');
  const orchDst = path.join(bundleRoot, 'scripts', 'agent-orchestrator');
  fs.mkdirSync(orchDst, { recursive: true });
  for (const file of fs.readdirSync(orchSource).filter((name) => name.endsWith('.js')).sort()) {
    writeLfCopy(path.join(orchSource, file), path.join(orchDst, file));
  }

  copyPlainDirectoryContents(
    path.join(repoRoot, 'schemas'),
    path.join(bundleRoot, 'schemas'),
    (name, bytes) => (name.endsWith('.json') ? Buffer.from(normalizeLf(bytes.toString('utf8')), 'utf8') : bytes)
  );
}

function buildSurfaceTree(surface, stageDir, context) {
  const { repoRoot, antigravityTarget } = context;
  const version = readSourceVersion(repoRoot);
  fs.mkdirSync(stageDir, { recursive: true });

  const skillsRoot = path.join(stageDir, 'skills');
  fs.mkdirSync(skillsRoot, { recursive: true });
  for (const skillName of CODEX_SKILL_NAMES) {
    buildGeminiSkillTree(repoRoot, skillName, path.join(skillsRoot, skillName));
  }

  populateRuntimeClosure(repoRoot, stageDir);

  if (surface === 'antigravity') {
    const logoSrc = path.join(repoRoot, 'plugins', OWNER, 'assets', 'tech-persistence.svg');
    if (fs.existsSync(logoSrc)) {
      writeLfCopy(logoSrc, path.join(stageDir, 'assets', 'tech-persistence.svg'));
    }

    const rulesPath = path.join(repoRoot, 'gemini-native', 'rules', 'AGENTS.md');
    const rulesText = normalizeLf(fs.readFileSync(rulesPath, 'utf8'));
    if (Buffer.byteLength(rulesText, 'utf8') > MAX_ANTIGRAVITY_RULE_BYTES) {
      throw projectionError('GEMINI_RULE_OVERSIZED', 'Antigravity rules/AGENTS.md exceeds 24,000-byte budget');
    }
    fs.mkdirSync(path.join(stageDir, 'rules'), { recursive: true });
    fs.writeFileSync(path.join(stageDir, 'rules', 'AGENTS.md'), rulesText, 'utf8');

    const pluginManifest = {
      name: OWNER,
      displayName: 'Tech Persistence',
      version,
      description: 'Persistent engineering memory, /sprint 6-phase workflows, governed self-learning, and risk-adaptive testing for Google Antigravity.',
      ...(fs.existsSync(logoSrc) ? { logo: 'assets/tech-persistence.svg' } : {}),
      author: {
        name: 'Tech Persistence',
        url: 'https://github.com/songuu/tech-persistence',
      },
      homepage: 'https://github.com/songuu/tech-persistence',
      repository: 'https://github.com/songuu/tech-persistence',
      suggestedPrompts: [
        'Run /sprint to plan, implement, test, review, and compound this feature',
        'Search project engineering memory for recent architecture decisions and pitfalls',
        'Review current changes across security, performance, architecture, quality, and test coverage',
      ],
    };
    fs.writeFileSync(path.join(stageDir, 'plugin.json'), `${JSON.stringify(pluginManifest, null, 2)}\n`, 'utf8');

    const mcpServerScript = path.join(antigravityTarget, 'mcp', 'memory-mcp-server.js');
    const mcpConfig = {
      mcpServers: {
        'tech-persistence-memory': {
          command: 'node',
          args: [mcpServerScript],
          env: {
            TECH_PERSISTENCE_RUNTIME: 'gemini',
          },
        },
      },
    };
    fs.writeFileSync(path.join(stageDir, 'mcp_config.json'), `${JSON.stringify(mcpConfig, null, 2)}\n`, 'utf8');

    const hooksConfig = buildAntigravityPluginHookConfig();
    fs.writeFileSync(path.join(stageDir, 'hooks.json'), `${JSON.stringify(hooksConfig, null, 2)}\n`, 'utf8');
  } else if (surface === 'gemini-cli') {
    const geminiMd = normalizeLf(
      fs.readFileSync(path.join(repoRoot, 'gemini-native', 'GEMINI.user.md'), 'utf8')
    );
    fs.writeFileSync(path.join(stageDir, 'GEMINI.md'), geminiMd, 'utf8');

    const commandsDir = path.join(stageDir, 'commands');
    fs.mkdirSync(commandsDir, { recursive: true });
    for (const cmd of COMMAND_NAMES) {
      fs.writeFileSync(path.join(commandsDir, `${cmd}.toml`), buildGeminiCommandToml(repoRoot, cmd), 'utf8');
    }

    const extensionManifest = {
      name: OWNER,
      version,
      description: 'Persistent engineering memory, /sprint workflow commands, governed self-learning, and MCP tools for Gemini CLI.',
      contextFileName: 'GEMINI.md',
      mcpServers: {
        'tech-persistence-memory': {
          command: 'node',
          args: ['${extensionPath}/mcp/memory-mcp-server.js'],
          env: {
            TECH_PERSISTENCE_RUNTIME: 'gemini',
          },
        },
      },
    };
    fs.writeFileSync(
      path.join(stageDir, 'gemini-extension.json'),
      `${JSON.stringify(extensionManifest, null, 2)}\n`,
      'utf8'
    );

    const cliHooks = buildGeminiCliHookConfig();
    fs.writeFileSync(
      path.join(stageDir, 'hooks', 'hooks.json'),
      `${JSON.stringify(cliHooks, null, 2)}\n`,
      'utf8'
    );
  } else {
    throw projectionError('GEMINI_PROJECTION_USAGE', `unknown surface: ${surface}`);
  }
}

function treeEntries(root, excludeReceipt = true) {
  assertPlainDirectory(root, 'Gemini bundle directory', 'GEMINI_BUNDLE_INVALID');
  const entries = [];
  function visit(dir, relPrefix) {
    const children = fs.readdirSync(dir, { withFileTypes: true })
      .filter((entry) => !isTransientRuntimeCacheEntry(entry.name))
      .filter((entry) => !(excludeReceipt && relPrefix === '' && (entry.name === RECEIPT_FILE || entry.name === LOCK_FILE)))
      .sort((a, b) => a.name.localeCompare(b.name));
    for (const child of children) {
      const abs = path.join(dir, child.name);
      const rel = relPrefix ? `${relPrefix}/${child.name}` : child.name;
      const info = fs.lstatSync(abs);
      if (info.isSymbolicLink()) {
        throw projectionError('GEMINI_BUNDLE_SYMLINK', `bundle contains symbolic link: ${abs}`);
      }
      if (info.isDirectory()) {
        entries.push({ kind: 'directory', relative: rel, absolute: abs });
        visit(abs, rel);
      } else if (info.isFile()) {
        entries.push({ kind: 'file', relative: rel, absolute: abs, size: info.size });
      }
    }
  }
  visit(root, '');
  return entries;
}

function hashBundleTree(root) {
  const hash = crypto.createHash('sha256');
  for (const entry of treeEntries(root, true)) {
    hash.update(`${entry.kind}\0${entry.relative}\0`);
    if (entry.kind === 'file') {
      hash.update(`${entry.size}\0`);
      hash.update(fs.readFileSync(entry.absolute));
      hash.update('\0');
    }
  }
  return hash.digest('hex');
}

function readReceipt(targetDir) {
  const file = path.join(targetDir, RECEIPT_FILE);
  if (!lstatIfPresent(file)) return null;
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (
    parsed.schemaVersion !== 1
    || parsed.owner !== OWNER
    || !SURFACES.includes(parsed.surface)
    || typeof parsed.treeSha256 !== 'string'
    || !/^[a-f0-9]{64}$/.test(parsed.treeSha256)
  ) {
    throw projectionError('GEMINI_RECEIPT_INVALID', `invalid Gemini projection receipt: ${file}`);
  }
  return parsed;
}

function inspectSingleSurface(surface, targetDir, context) {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), `tp-gemini-inspect-${surface}-`));
  try {
    const stageDir = path.join(tempRoot, OWNER);
    buildSurfaceTree(surface, stageDir, {
      ...context,
      antigravityTarget: surface === 'antigravity' ? targetDir : context.antigravityTarget,
    });
    const expectedSha256 = hashBundleTree(stageDir);
    const sourceVersion = readSourceVersion(context.repoRoot);
    const kind = pathKind(targetDir);
    if (kind === 'missing') {
      return {
        surface,
        status: 'install-required',
        targetDir,
        sourceVersion,
        inventorySha256: INVENTORY_SHA256,
        skillCount: CODEX_SKILL_NAMES.length,
        commandCount: surface === 'gemini-cli' ? COMMAND_NAMES.length : 0,
        expectedSha256,
        actualSha256: null,
        receipt: null,
      };
    }
    if (kind !== 'directory') {
      throw projectionError('GEMINI_TARGET_INVALID', `target path is not a plain directory: ${targetDir}`);
    }
    const receipt = readReceipt(targetDir);
    if (!receipt) {
      return {
        surface,
        status: 'collision',
        targetDir,
        sourceVersion,
        inventorySha256: INVENTORY_SHA256,
        skillCount: CODEX_SKILL_NAMES.length,
        commandCount: surface === 'gemini-cli' ? COMMAND_NAMES.length : 0,
        expectedSha256,
        actualSha256: null,
        receipt: null,
      };
    }
    const actualSha256 = hashBundleTree(targetDir);
    let status = 'update-required';
    if (actualSha256 !== receipt.treeSha256) status = 'drift';
    else if (
      actualSha256 === expectedSha256
      && receipt.sourceVersion === sourceVersion
      && receipt.inventorySha256 === INVENTORY_SHA256
    ) {
      status = 'unchanged';
    }
    return {
      surface,
      status,
      targetDir,
      sourceVersion,
      inventorySha256: INVENTORY_SHA256,
      skillCount: CODEX_SKILL_NAMES.length,
      commandCount: surface === 'gemini-cli' ? COMMAND_NAMES.length : 0,
      expectedSha256,
      actualSha256,
      receipt,
    };
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}

function installSingleSurface(surface, targetDir, context) {
  const parentDir = path.dirname(targetDir);
  fs.mkdirSync(parentDir, { recursive: true });
  assertPlainDirectory(parentDir, 'Gemini target parent directory', 'GEMINI_TARGET_INVALID');

  const lockPath = path.join(parentDir, `${path.basename(targetDir)}${LOCK_FILE}`);
  let lockFd;
  try {
    lockFd = fs.openSync(lockPath, 'wx', 0o600);
  } catch (error) {
    throw projectionError('GEMINI_PROJECTION_LOCKED', `another Gemini projection is active: ${lockPath}`, { cause: error });
  }

  const token = crypto.randomUUID();
  const stageDir = path.join(parentDir, `.tp-gemini-stage-${surface}-${token}`);
  const backupDir = path.join(parentDir, `.tp-gemini-backup-${surface}-${token}`);
  let committed = false;
  let backedUp = false;

  try {
    const inspection = inspectSingleSurface(surface, targetDir, context);
    if (inspection.status === 'collision') {
      throw projectionError('GEMINI_PROJECTION_COLLISION', `refusing to overwrite unmanaged directory: ${targetDir}`);
    }
    if (inspection.status === 'drift' && !context.force) {
      throw projectionError('GEMINI_PROJECTION_DRIFT', `managed Gemini directory modified externally: ${targetDir}`);
    }
    if (inspection.status === 'unchanged') {
      return {
        surface,
        status: 'unchanged',
        targetDir,
        sourceVersion: inspection.sourceVersion,
        inventorySha256: inspection.inventorySha256,
        skillCount: inspection.skillCount,
        treeSha256: inspection.expectedSha256,
      };
    }

    buildSurfaceTree(surface, stageDir, {
      ...context,
      antigravityTarget: surface === 'antigravity' ? targetDir : context.antigravityTarget,
    });
    const treeSha256 = hashBundleTree(stageDir);
    const receipt = {
      schemaVersion: 1,
      owner: OWNER,
      surface,
      sourceVersion: inspection.sourceVersion,
      inventorySha256: INVENTORY_SHA256,
      skillCount: CODEX_SKILL_NAMES.length,
      commandCount: surface === 'gemini-cli' ? COMMAND_NAMES.length : 0,
      treeSha256,
      updatedAt: context.now,
    };
    fs.writeFileSync(path.join(stageDir, RECEIPT_FILE), `${JSON.stringify(receipt, null, 2)}\n`, {
      encoding: 'utf8',
      flag: 'wx',
      mode: 0o600,
    });

    if (pathKind(targetDir) !== 'missing') {
      fs.renameSync(targetDir, backupDir);
      backedUp = true;
    }
    fs.renameSync(stageDir, targetDir);
    committed = true;

    const verified = verifySingleSurface(surface, targetDir, context);
    return {
      ...verified,
      status: backedUp ? 'updated' : 'installed',
    };
  } catch (error) {
    if (!committed && backedUp && pathKind(targetDir) === 'missing' && pathKind(backupDir) === 'directory') {
      try {
        fs.renameSync(backupDir, targetDir);
      } catch (restoreError) {
        throw projectionError(
          'GEMINI_PROJECTION_RECOVERY_REQUIRED',
          `rollback incomplete; backup preserved at ${backupDir}`,
          { cause: new AggregateError([error, restoreError]) }
        );
      }
    }
    throw error;
  } finally {
    if (committed && pathKind(backupDir) !== 'missing') {
      fs.rmSync(backupDir, { recursive: true, force: true });
    }
    if (pathKind(stageDir) !== 'missing') {
      fs.rmSync(stageDir, { recursive: true, force: true });
    }
    if (lockFd !== undefined) fs.closeSync(lockFd);
    try { fs.unlinkSync(lockPath); } catch {}
  }
}

function verifySingleSurface(surface, targetDir, context) {
  const inspection = inspectSingleSurface(surface, targetDir, context);
  if (inspection.status === 'collision') {
    throw projectionError('GEMINI_PROJECTION_COLLISION', `unmanaged directory at ${targetDir}`);
  }
  if (inspection.status === 'drift') {
    throw projectionError('GEMINI_PROJECTION_DRIFT', `bundle drifted from receipt at ${targetDir}`);
  }
  if (!inspection.receipt) {
    throw projectionError('GEMINI_PROJECTION_NOT_INSTALLED', `Gemini surface ${surface} is not installed at ${targetDir}`);
  }
  if (inspection.status !== 'unchanged') {
    throw projectionError('GEMINI_PROJECTION_OUTDATED', `Gemini surface ${surface} does not match current source`);
  }
  return {
    surface,
    status: 'verified',
    targetDir,
    sourceVersion: inspection.sourceVersion,
    inventorySha256: inspection.inventorySha256,
    skillCount: inspection.skillCount,
    commandCount: inspection.commandCount,
    treeSha256: inspection.expectedSha256,
  };
}

function selectedSurfacePairs(context) {
  const pairs = [];
  if (context.surface === 'all' || context.surface === 'antigravity') {
    pairs.push(['antigravity', context.antigravityTarget]);
  }
  if (context.surface === 'all' || context.surface === 'gemini-cli') {
    pairs.push(['gemini-cli', context.geminiCliTarget]);
  }
  return pairs;
}

function inspectGeminiProjection(options = {}) {
  const context = resolveTargets(options);
  const results = selectedSurfacePairs(context).map(([surface, dir]) => inspectSingleSurface(surface, dir, context));
  return { surface: context.surface, results };
}

function installGeminiProjection(options = {}) {
  const context = resolveTargets(options);
  const results = selectedSurfacePairs(context).map(([surface, dir]) => installSingleSurface(surface, dir, context));
  return { surface: context.surface, results };
}

function verifyGeminiProjection(options = {}) {
  const context = resolveTargets(options);
  const results = selectedSurfacePairs(context).map(([surface, dir]) => verifySingleSurface(surface, dir, context));
  return { surface: context.surface, results };
}

function geminiContextSpec(scope, repoRoot = path.resolve(__dirname, '..')) {
  if (scope === 'user') {
    return {
      templatePath: path.join(repoRoot, 'gemini-native', 'GEMINI.user.md'),
      markerPrefix: '<!-- tech-persistence:gemini-context:user:',
    };
  }
  if (scope === 'project') {
    return {
      templatePath: path.join(repoRoot, 'gemini-native', 'GEMINI.project.md'),
      markerPrefix: '<!-- tech-persistence:gemini-context:project:',
    };
  }
  throw projectionError('GEMINI_PROJECTION_USAGE', `invalid context scope: ${scope}`);
}

function describeGeminiContext(file, scope, repoRoot = path.resolve(__dirname, '..')) {
  const { templatePath, markerPrefix } = geminiContextSpec(scope, repoRoot);
  if (!fs.existsSync(templatePath)) {
    return { state: 'invalid', message: `missing Gemini template: ${templatePath}` };
  }
  if (!fs.existsSync(file)) return { state: 'absent' };
  const raw = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  const template = fs.readFileSync(templatePath, 'utf8').replace(/\r\n/g, '\n');
  if (raw === template) return { state: 'optimized' };
  const standardsMatch = scope === 'project'
    ? raw.match(/(\n*<!-- tech-persistence:project-standards:start -->[\s\S]*?<!-- tech-persistence:project-standards:end -->\n*)$/)
    : null;
  if (standardsMatch) {
    const prefix = `${raw.slice(0, raw.length - standardsMatch[1].length).trimEnd()}\n`;
    if (prefix === template) return { state: 'optimized' };
  }
  if (raw.startsWith(markerPrefix)) return { state: 'migratable', classification: 'managed-marker' };
  return { state: 'custom' };
}

function installGeminiContext(options = {}) {
  const scope = options.scope;
  const repoRoot = options.repoRoot ? path.resolve(options.repoRoot) : path.resolve(__dirname, '..');
  if (!options.target) throw projectionError('GEMINI_PROJECTION_USAGE', '--target is required for install-context');
  const allowedRoot = options.allowedRoot ? path.resolve(options.allowedRoot) : path.dirname(path.resolve(options.target));
  fs.mkdirSync(allowedRoot, { recursive: true });
  const target = resolveAllowedTarget(allowedRoot, options.target);
  const { templatePath, markerPrefix } = geminiContextSpec(scope, repoRoot);
  const template = fs.readFileSync(templatePath, 'utf8').replace(/\r\n/g, '\n');
  const expectation = readTargetExpectation(target);

  if (!expectation.existed) {
    publishTextCompareAndSwap(target, Buffer.from(template, 'utf8'), expectation, {
      previousLabel: 'gemini-context-install',
    });
    return { status: 'created', scope, target, backupPath: null };
  }

  const currentText = expectation.raw.toString('utf8').replace(/\r\n/g, '\n');
  if (!currentText.startsWith(markerPrefix)) {
    return { status: 'preserved-custom', scope, target, backupPath: null };
  }

  let desiredText = template;
  if (scope === 'project') {
    const standardsMatch = currentText.match(
      /<!-- tech-persistence:project-standards:start -->[\s\S]*?<!-- tech-persistence:project-standards:end -->/
    );
    if (standardsMatch) {
      desiredText = `${template.trimEnd()}\n\n${standardsMatch[0]}\n`;
    }
  }
  const desiredBytes = Buffer.from(desiredText, 'utf8');
  if (expectation.raw.equals(desiredBytes)) {
    return { status: 'unchanged', scope, target, backupPath: null };
  }

  const timestamp = new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14);
  const backupPath = `${target}.bak.${timestamp}.${process.pid}.${crypto.randomBytes(6).toString('hex')}`;
  publishTextCompareAndSwap(backupPath, expectation.raw, marketplaceExpectationFromRaw(null), {
    previousLabel: 'gemini-context-backup',
  });
  publishTextCompareAndSwap(target, desiredBytes, expectation, {
    previousLabel: 'gemini-context-migrate',
  });
  return { status: 'migrated', scope, target, backupPath };
}

function parseCli(argv) {
  const action = argv[0];
  if (!['inspect', 'install', 'verify', 'install-context'].includes(action)) {
    throw projectionError(
      'GEMINI_PROJECTION_USAGE',
      'usage: gemini-plugin-projection.js <inspect|install|verify|install-context> [--surface all|antigravity|gemini-cli] [--gemini-home <path>] [--antigravity-target <path>] [--gemini-cli-target <path>] [--scope user|project] [--target <path>] [--allowed-root <path>] [--force]'
    );
  }
  const options = {};
  const mapping = {
    '--surface': 'surface',
    '--gemini-home': 'geminiHome',
    '--antigravity-target': 'antigravityTarget',
    '--gemini-cli-target': 'geminiCliTarget',
    '--repo-root': 'repoRoot',
    '--scope': 'scope',
    '--target': 'target',
    '--allowed-root': 'allowedRoot',
  };
  for (let i = 1; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === '--force') {
      options.force = true;
      continue;
    }
    const key = mapping[flag];
    const value = argv[i + 1];
    if (!key || !value || value.startsWith('--')) {
      throw projectionError('GEMINI_PROJECTION_USAGE', `invalid option: ${flag}`);
    }
    options[key] = value;
    i += 1;
  }
  return { action, options };
}

function main(argv = process.argv.slice(2)) {
  const { action, options } = parseCli(argv);
  if (action === 'inspect') return inspectGeminiProjection(options);
  if (action === 'install') return installGeminiProjection(options);
  if (action === 'install-context') return installGeminiContext(options);
  return verifyGeminiProjection(options);
}

if (require.main === module) {
  try {
    process.stdout.write(`${JSON.stringify(main())}\n`);
  } catch (error) {
    const code = error && error.code ? error.code : 'GEMINI_PROJECTION_FAILED';
    process.stderr.write(`[${code}] ${error && error.message ? error.message : String(error)}\n`);
    process.exit(1);
  }
}

module.exports = {
  GeminiProjectionError,
  MAX_ANTIGRAVITY_RULE_BYTES,
  SURFACES,
  buildGeminiCommandToml,
  buildSurfaceTree,
  describeGeminiContext,
  ensureSkillFrontmatter,
  hashBundleTree,
  inspectGeminiProjection,
  installGeminiContext,
  installGeminiProjection,
  main,
  parseCli,
  resolveTargets,
  verifyGeminiProjection,
};
