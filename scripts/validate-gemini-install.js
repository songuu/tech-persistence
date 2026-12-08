#!/usr/bin/env node

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  MANAGED_END: PROJECT_STANDARDS_END,
  MANAGED_START: PROJECT_STANDARDS_START,
  validateProjectStandards,
} = require('./project-standards');
const {
  describeGeminiContext,
  verifyGeminiProjection,
} = require('./gemini-plugin-projection');

const repoRoot = path.resolve(__dirname, '..');

let hasFailure = false;

function fail(message) {
  console.error(`[FAIL] ${message}`);
  hasFailure = true;
}

function ok(message) {
  console.log(`[OK] ${message}`);
}

function expandHome(value, homeDir) {
  if (!value) return value;
  if (value === '~') return homeDir;
  if (value.startsWith('~/') || value.startsWith('~\\')) return path.join(homeDir, value.slice(2));
  return value;
}

function readJson(file, label, onFailure = fail) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    onFailure(`${label} is not valid JSON: ${error.message}`);
    return null;
  }
}

function isFile(file, label) {
  if (!fs.existsSync(file) || !fs.lstatSync(file).isFile()) {
    fail(`${label} missing or not a file`);
    return false;
  }
  ok(`${label} exists`);
  return true;
}

function isDirectory(dir, label) {
  if (!fs.existsSync(dir) || !fs.lstatSync(dir).isDirectory()) {
    fail(`${label} missing or not a directory`);
    return false;
  }
  ok(`${label} exists`);
  return true;
}

function listMarkdownFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
    .map((entry) => entry.name)
    .sort();
}

function expectedProjectCommands() {
  return listMarkdownFiles(path.join(repoRoot, 'project-level', '.claude', 'commands'));
}

function expectedProjectRules() {
  return listMarkdownFiles(path.join(repoRoot, 'project-level', '.claude', 'rules'));
}

function standardAssetNames(validation, kind) {
  if (!validation || !validation.manifest || !Array.isArray(validation.manifest.assets)) return [];
  return validation.manifest.assets
    .filter((asset) => asset.kind === kind)
    .map((asset) => path.basename(asset.path))
    .sort();
}

function union(left, right) {
  return [...new Set([...left, ...right])].sort();
}

function validateInventory(dir, expected, label) {
  if (!isDirectory(dir, label)) return;
  const actual = listMarkdownFiles(dir);
  const missing = expected.filter((name) => !actual.includes(name));
  const extra = actual.filter((name) => !expected.includes(name));
  if (missing.length > 0 || extra.length > 0) {
    fail(`${label} inventory mismatch. Missing: ${missing.join(', ') || 'none'}; Extra: ${extra.join(', ') || 'none'}`);
  } else {
    ok(`${label} has ${expected.length} files`);
  }
}

function validateSkills(dir, expected, label) {
  if (!isDirectory(dir, label)) return;
  const missing = expected.filter((name) => !fs.existsSync(path.join(dir, name, 'SKILL.md')));
  if (missing.length > 0) {
    fail(`${label} missing skills: ${missing.join(', ')}`);
  } else {
    ok(`${label} has required skills`);
  }
}

function walkMarkdownFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) return walkMarkdownFiles(file);
    return entry.isFile() && entry.name.endsWith('.md') ? [file] : [];
  });
}

function validateGeminiText(dir, label, options = {}) {
  const strictForbidden = /CLAUDE\.md|Claude Code|~\/\.claude|\.claude\/|Gemini\.md|\.Gemini|~\/\.Gemini|锛|銆|鏋|绛|璁|鍐|鐨|涓€/;
  const crossRuntimeForbidden = /Gemini\.md|\.Gemini|~\/\.Gemini|锛|銆|鏋|绛|璁|鍐|鐨|涓€/;
  const allowedFiles = new Set(
    (options.allowCrossRuntimeFiles || []).map((file) => String(file).replace(/\\/g, '/'))
  );
  const onFailure = options.onFailure || fail;
  for (const file of walkMarkdownFiles(dir)) {
    const relative = path.relative(dir, file).replace(/\\/g, '/');
    const forbidden = options.allowCrossRuntimeReferences || allowedFiles.has(relative)
      ? crossRuntimeForbidden
      : strictForbidden;
    if (forbidden.test(fs.readFileSync(file, 'utf8'))) {
      onFailure(`${label} contains unconverted or mojibake text: ${file}`);
    }
  }
}

function stripManagedSolutionIndex(content) {
  return content.replace(
    /<!-- BEGIN TECH_PERSISTENCE_SOLUTIONS_INDEX -->[\s\S]*?<!-- END TECH_PERSISTENCE_SOLUTIONS_INDEX -->/g,
    ''
  );
}

function validateGeminiFile(file, label) {
  if (!fs.existsSync(file)) return;
  const content = stripManagedSolutionIndex(fs.readFileSync(file, 'utf8'));
  const forbidden = /CLAUDE\.md|Claude Code|~\/\.claude|\.claude\/|Gemini\.md|\.Gemini|~\/\.Gemini|锛|銆|鏋|绛|璁|鍐|鐨|涓€/;
  if (forbidden.test(content)) {
    fail(`${label} contains unconverted or mojibake text`);
  }
}

function validateSharedHomunculusConfig(homeDir, userGeminiRoot) {
  console.log('\nShared homunculus config:');
  const configPath = process.env.TECH_PERSISTENCE_CONFIG
    ? path.resolve(expandHome(process.env.TECH_PERSISTENCE_CONFIG, homeDir))
    : path.join(homeDir, '.tech-persistence', 'config.json');
  if (process.env.TECH_PERSISTENCE_HOME) {
    const target = path.resolve(expandHome(process.env.TECH_PERSISTENCE_HOME, homeDir));
    ok(`TECH_PERSISTENCE_HOME set: ${target}`);
    if (!fs.existsSync(target)) fail(`TECH_PERSISTENCE_HOME target missing: ${target}`);
    return target;
  }
  if (!fs.existsSync(configPath)) {
    const defaultDir = path.join(userGeminiRoot, 'homunculus');
    ok(`not configured; Gemini will use ${defaultDir}`);
    return null;
  }
  const config = readJson(configPath, configPath);
  const configured = config && (config.homunculusHome || config.homunculusDir || config.vaultPath);
  if (!configured) {
    fail('shared config missing homunculusHome');
    return null;
  }
  const target = path.resolve(expandHome(configured, homeDir));
  ok(`shared homunculus configured: ${target}`);
  if (!fs.existsSync(target)) fail(`shared homunculus directory missing: ${target}`);
  return target;
}

function validateUserInstall(context) {
  const { userGeminiRoot, surface } = context;
  console.log('\nUser-level Gemini install:');
  const userGeminiMd = path.join(userGeminiRoot, 'GEMINI.md');
  if (isFile(userGeminiMd, '~/.gemini/GEMINI.md')) {
    const status = describeGeminiContext(userGeminiMd, 'user', repoRoot);
    if (status.state === 'invalid') fail(status.message);
    else if (status.state === 'optimized') {
      ok('~/.gemini/GEMINI.md matches lean Gemini-native user template');
      validateGeminiFile(userGeminiMd, '~/.gemini/GEMINI.md');
    } else if (status.state === 'custom') {
      ok('~/.gemini/GEMINI.md preserves custom user instructions');
    } else {
      fail(`~/.gemini/GEMINI.md is out of date (${status.state}); re-run install-gemini --user`);
    }
  }
  isDirectory(path.join(userGeminiRoot, 'homunculus'), '~/.gemini/homunculus');

  try {
    const verification = verifyGeminiProjection({
      repoRoot,
      geminiHome: userGeminiRoot,
      surface,
    });
    for (const entry of verification.results) {
      ok(`Gemini ${entry.surface} bundle verified at ${entry.targetDir} (${entry.treeSha256.slice(0, 12)})`);
    }
  } catch (error) {
    fail(`Gemini plugin/extension bundle verification failed: ${error.message}`);
  }
}

function validateProjectInstall(context) {
  const { projectRoot, projectGeminiRoot } = context;
  console.log('\nProject-level Gemini install:');
  const geminiMd = path.join(projectRoot, 'GEMINI.md');
  if (isFile(geminiMd, 'GEMINI.md')) {
    const raw = fs.readFileSync(geminiMd, 'utf8');
    if (!raw.includes(PROJECT_STANDARDS_START) || !raw.includes(PROJECT_STANDARDS_END)) {
      fail('GEMINI.md is missing managed project-standards routing block');
    } else {
      ok('GEMINI.md includes managed project-standards routing block');
    }
    const status = describeGeminiContext(geminiMd, 'project', repoRoot);
    if (status.state === 'optimized') {
      validateGeminiFile(geminiMd, 'GEMINI.md');
    }
  }

  const standards = validateProjectStandards({
    projectRoot,
    sourceRoot: path.join(repoRoot, 'project-level'),
    runtime: 'gemini',
  });
  if (standards.valid) ok('architecture-aware project standards are complete and hash-verified');
  else standards.issues.forEach((issue) => fail(`project standards ${issue.path}: ${issue.reason}`));

  validateInventory(
    path.join(projectGeminiRoot, 'commands'),
    union(expectedProjectCommands(), standardAssetNames(standards, 'command')),
    '.gemini/commands'
  );
  validateInventory(
    path.join(projectGeminiRoot, 'rules'),
    union(expectedProjectRules(), standardAssetNames(standards, 'rule')),
    '.gemini/rules'
  );
  validateSkills(path.join(projectGeminiRoot, 'skills'), ['project-standards'], '.gemini/skills');
  isDirectory(path.join(projectGeminiRoot, 'plans'), '.gemini/plans');

  validateGeminiText(path.join(projectGeminiRoot, 'commands'), '.gemini/commands', {
    allowCrossRuntimeFiles: [
      ...standardAssetNames(standards, 'command').filter((name) => name === 'project-audit.md'),
      'agent-loop.md',
    ],
  });
  validateGeminiText(path.join(projectGeminiRoot, 'rules'), '.gemini/rules', {
    allowCrossRuntimeReferences: true,
  });
}

function parseCliArgs(argv) {
  const parsed = {
    help: false,
    user: false,
    project: false,
    surface: 'all',
    geminiHome: null,
    projectRoot: null,
    unknown: [],
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') parsed.help = true;
    else if (arg === '--user') parsed.user = true;
    else if (arg === '--project') parsed.project = true;
    else if (arg === '--all') {
      parsed.user = true;
      parsed.project = true;
    } else if (arg === '--surface' && argv[i + 1]) {
      parsed.surface = argv[i + 1];
      i += 1;
    } else if (arg === '--gemini-home' && argv[i + 1]) {
      parsed.geminiHome = argv[i + 1];
      i += 1;
    } else if (arg === '--project-root' && argv[i + 1]) {
      parsed.projectRoot = argv[i + 1];
      i += 1;
    } else {
      parsed.unknown.push(arg);
    }
  }
  return parsed;
}

function main(argv = process.argv.slice(2)) {
  hasFailure = false;
  const parsed = parseCliArgs(argv);
  if (parsed.unknown.length > 0) fail(`unknown arguments: ${parsed.unknown.join(', ')}`);
  if (parsed.help) {
    console.log('Usage: node scripts/validate-gemini-install.js [--user] [--project] [--surface all|antigravity|gemini-cli] [--gemini-home <path>] [--project-root <path>]');
    return hasFailure ? 1 : 0;
  }

  const homeDir = process.env.HOME || process.env.USERPROFILE || os.homedir();
  const projectRoot = parsed.projectRoot ? path.resolve(parsed.projectRoot) : process.cwd();
  const userGeminiRoot = parsed.geminiHome
    ? path.resolve(parsed.geminiHome)
    : (process.env.GEMINI_HOME ? path.resolve(process.env.GEMINI_HOME) : path.join(homeDir, '.gemini'));

  const validateUser = (!parsed.user && !parsed.project) || parsed.user;
  const validateProject = (!parsed.user && !parsed.project) || parsed.project;

  const context = {
    homeDir,
    projectRoot,
    userGeminiRoot,
    projectGeminiRoot: path.join(projectRoot, '.gemini'),
    surface: parsed.surface,
  };

  if (validateUser) validateUserInstall(context);
  if (validateProject) validateProjectInstall(context);
  validateSharedHomunculusConfig(homeDir, userGeminiRoot);

  if (hasFailure) return 1;
  console.log('\n[OK] Gemini install validation passed');
  return 0;
}

if (require.main === module) process.exit(main());

module.exports = {
  main,
  parseCliArgs,
  stripManagedSolutionIndex,
  validateGeminiFile,
  validateGeminiText,
};
