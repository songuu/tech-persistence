'use strict';

const path = require('path');
const fs = require('fs');

const RUNTIME_SPECS = Object.freeze({
  claude: Object.freeze({
    id: 'claude',
    projectDir: '.claude',
    instructionFile: 'CLAUDE.md',
    homeSubdir: '.claude',
    homeEnvKey: 'CLAUDE_CONFIG_DIR',
    sessionEnvKeys: Object.freeze(['CLAUDE_SESSION_ID']),
  }),
  codex: Object.freeze({
    id: 'codex',
    projectDir: '.codex',
    instructionFile: 'AGENTS.md',
    homeSubdir: '.codex',
    homeEnvKey: 'CODEX_HOME',
    sessionEnvKeys: Object.freeze(['CODEX_SESSION_ID']),
  }),
  gemini: Object.freeze({
    id: 'gemini',
    projectDir: '.gemini',
    instructionFile: 'GEMINI.md',
    homeSubdir: '.gemini',
    homeEnvKey: 'GEMINI_HOME',
    sessionEnvKeys: Object.freeze(['GEMINI_SESSION_ID', 'ANTIGRAVITY_CONVERSATION_ID']),
  }),
});

const SUPPORTED_RUNTIMES = Object.freeze(Object.keys(RUNTIME_SPECS));

function homeDir() {
  return process.env.HOME || process.env.USERPROFILE;
}

function expandHome(value) {
  if (!value) return value;
  const home = homeDir();
  if (!home) return value;
  if (value === '~') return home;
  if (value.startsWith('~/') || value.startsWith('~\\')) {
    return path.join(home, value.slice(2));
  }
  return value;
}

function resolveUserPath(value) {
  return path.resolve(expandHome(value));
}

function defaultConfigPath() {
  return path.join(homeDir(), '.tech-persistence', 'config.json');
}

function resolveConfigPath() {
  return process.env.TECH_PERSISTENCE_CONFIG
    ? resolveUserPath(process.env.TECH_PERSISTENCE_CONFIG)
    : defaultConfigPath();
}

function defaultObsidianDesktopConfigPath() {
  const home = homeDir();
  if (!home) return null;
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
    return path.join(appData, 'obsidian', 'obsidian.json');
  }
  if (process.platform === 'darwin') {
    return path.join(home, 'Library', 'Application Support', 'obsidian', 'obsidian.json');
  }
  const xdg = process.env.XDG_CONFIG_HOME || path.join(home, '.config');
  return path.join(xdg, 'obsidian', 'obsidian.json');
}

function resolveObsidianDesktopConfigPath() {
  return process.env.TECH_PERSISTENCE_OBSIDIAN_CONFIG
    ? resolveUserPath(process.env.TECH_PERSISTENCE_OBSIDIAN_CONFIG)
    : defaultObsidianDesktopConfigPath();
}

function readObsidianDesktopConfig(configPath = resolveObsidianDesktopConfigPath()) {
  if (!configPath || !fs.existsSync(configPath)) return null;
  try {
    return JSON.parse(fs.readFileSync(configPath, 'utf8'));
  } catch {
    return null;
  }
}

function resolveActiveObsidianVaultPath(options = {}) {
  if (options.desktopVault) return resolveUserPath(options.desktopVault);
  const configPath = options.desktopConfigPath
    ? resolveUserPath(options.desktopConfigPath)
    : resolveObsidianDesktopConfigPath();
  const config = readObsidianDesktopConfig(configPath);
  if (!config || !config.vaults || typeof config.vaults !== 'object') return null;

  const vaults = Object.values(config.vaults)
    .filter((vault) => vault && typeof vault.path === 'string' && vault.path.trim())
    .map((vault) => ({
      path: resolveUserPath(vault.path),
      open: vault.open === true,
      ts: Number(vault.ts) || 0,
    }));
  if (vaults.length === 0) return null;

  const preferred = vaults.find((vault) => vault.open)
    || vaults.sort((a, b) => b.ts - a.ts)[0];
  return preferred ? preferred.path : null;
}

function readSharedConfig() {
  const configPath = resolveConfigPath();
  if (!configPath || !fs.existsSync(configPath)) return null;

  try {
    return JSON.parse(fs.readFileSync(configPath, 'utf8'));
  } catch {
    return null;
  }
}

function resolveConfiguredBaseDir() {
  const config = readSharedConfig();
  if (!config) return null;
  const configuredPath = config.homunculusHome || config.homunculusDir || config.vaultPath;
  return typeof configuredPath === 'string' && configuredPath.trim()
    ? resolveUserPath(configuredPath)
    : null;
}

function normalizeRuntimeName(value) {
  const normalized = String(value || '').trim().toLowerCase();
  if (normalized === 'antigravity' || normalized === 'gemini-cli') return 'gemini';
  if (normalized === 'claude-code') return 'claude';
  return RUNTIME_SPECS[normalized] ? normalized : null;
}

function runtimeSpec(runtime = runtimeFromEnvironment()) {
  const normalized = normalizeRuntimeName(runtime);
  return RUNTIME_SPECS[normalized || 'claude'];
}

function runtimeFromEnvironment() {
  if (process.env.TECH_PERSISTENCE_RUNTIME) {
    const explicit = normalizeRuntimeName(process.env.TECH_PERSISTENCE_RUNTIME);
    if (explicit) return explicit;
    return process.env.TECH_PERSISTENCE_RUNTIME.toLowerCase();
  }
  if (process.env.CODEX_HOME || process.env.CODEX_SESSION_ID || process.env.CODEX_PROJECT_DIR) {
    return 'codex';
  }
  if (
    process.env.CLAUDE_CONFIG_DIR
    || process.env.CLAUDE_SESSION_ID
    || process.env.CLAUDE_PLUGIN_ROOT
    || process.env.CLAUDE_PROJECT_DIR
  ) {
    return 'claude';
  }
  if (
    process.env.GEMINI_HOME
    || process.env.GEMINI_CLI
    || process.env.GEMINI_SESSION_ID
    || process.env.GEMINI_PROJECT_DIR
    || process.env.ANTIGRAVITY_CONVERSATION_ID
  ) {
    return 'gemini';
  }
  return 'claude';
}

function resolveRuntimeHomeDir(runtime = runtimeFromEnvironment()) {
  const spec = runtimeSpec(runtime);
  const envOverride = spec.homeEnvKey ? process.env[spec.homeEnvKey] : '';
  if (envOverride && String(envOverride).trim()) {
    return resolveUserPath(envOverride);
  }
  return path.join(homeDir(), spec.homeSubdir);
}

function resolveBaseDir() {
  if (process.env.TECH_PERSISTENCE_HOME) {
    return resolveUserPath(process.env.TECH_PERSISTENCE_HOME);
  }

  const configuredBaseDir = resolveConfiguredBaseDir();
  if (configuredBaseDir) return configuredBaseDir;

  return path.join(resolveRuntimeHomeDir(runtimeFromEnvironment()), 'homunculus');
}

function uniqueDirs(dirs) {
  const seen = new Set();
  return dirs.filter((dir) => {
    const key = path.resolve(dir).toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function resolveCompatReadDirs() {
  const dirs = [resolveBaseDir()];
  for (const runtime of SUPPORTED_RUNTIMES) {
    dirs.push(path.join(resolveRuntimeHomeDir(runtime), 'homunculus'));
  }
  return uniqueDirs(dirs);
}

function resolveProjectDirName(runtime = runtimeFromEnvironment()) {
  return runtimeSpec(runtime).projectDir;
}

function resolveDocsPlansDir(cwd = process.cwd()) {
  return path.join(cwd, 'docs', 'plans');
}

function resolveProjectRuntimePlansDir(cwd = process.cwd()) {
  return path.join(cwd, resolveProjectDirName(), 'plans');
}

function resolveProjectLegacyPlansDirs(cwd = process.cwd()) {
  const activeDir = resolveProjectDirName();
  return SUPPORTED_RUNTIMES
    .map((runtime) => RUNTIME_SPECS[runtime].projectDir)
    .filter((dirName) => dirName !== activeDir)
    .map((dirName) => path.join(cwd, dirName, 'plans'));
}

function resolveProjectLegacyPlansDir(cwd = process.cwd()) {
  const legacyDirs = resolveProjectLegacyPlansDirs(cwd);
  const existing = legacyDirs.find((dir) => fs.existsSync(dir));
  return existing || legacyDirs[0];
}

function planDisplayPath(cwd, absolutePath) {
  return path.relative(cwd, absolutePath).replace(/\\/g, '/');
}

function resolvePlanDirectories(cwd = process.cwd()) {
  return [
    {
      sourceType: 'sourceOfTruth',
      path: resolveDocsPlansDir(cwd),
      displayPath: 'docs/plans',
    },
    {
      sourceType: 'runtimeCache',
      path: resolveProjectRuntimePlansDir(cwd),
      displayPath: `${resolveProjectDirName()}/plans`,
    },
    ...resolveProjectLegacyPlansDirs(cwd).map((legacyPath) => ({
      sourceType: 'legacyFallback',
      path: legacyPath,
      displayPath: planDisplayPath(cwd, legacyPath),
    })),
  ];
}

function resolveProjectPlansDir(cwd = process.cwd()) {
  return resolveDocsPlansDir(cwd);
}

function resolvePlanWritePath(planFile, cwd = process.cwd()) {
  return path.join(resolveDocsPlansDir(cwd), planFile);
}

function resolvePlanPath(planFile, cwd = process.cwd()) {
  for (const dir of resolvePlanDirectories(cwd)) {
    const candidate = path.join(dir.path, planFile);
    if (fs.existsSync(candidate)) {
      return {
        ...dir,
        file: planFile,
        absolutePath: candidate,
        displayPath: `${dir.displayPath}/${planFile}`,
      };
    }
  }
  return {
    sourceType: 'sourceOfTruth',
    path: resolveDocsPlansDir(cwd),
    file: planFile,
    absolutePath: resolvePlanWritePath(planFile, cwd),
    displayPath: `docs/plans/${planFile}`,
  };
}

function resolveProjectRulesDir(cwd = process.cwd()) {
  return path.join(cwd, resolveProjectDirName(), 'rules');
}

function resolveProjectInstructionFile(cwd = process.cwd()) {
  return path.join(cwd, runtimeSpec().instructionFile);
}

function resolveSessionId(options = {}) {
  const fallback = options.fallback !== false;
  const sessionId = process.env.CODEX_SESSION_ID
    || process.env.CLAUDE_SESSION_ID
    || process.env.GEMINI_SESSION_ID
    || process.env.ANTIGRAVITY_CONVERSATION_ID;
  return sessionId || (fallback ? `s-${Date.now()}` : undefined);
}

module.exports = {
  RUNTIME_SPECS,
  SUPPORTED_RUNTIMES,
  defaultConfigPath,
  expandHome,
  homeDir,
  normalizeRuntimeName,
  readSharedConfig,
  resolveConfiguredBaseDir,
  runtimeFromEnvironment,
  runtimeSpec,
  resolveRuntimeHomeDir,
  resolveBaseDir,
  resolveCompatReadDirs,
  resolveConfigPath,
  resolveObsidianDesktopConfigPath,
  readObsidianDesktopConfig,
  resolveActiveObsidianVaultPath,
  resolveDocsPlansDir,
  resolvePlanDirectories,
  resolvePlanPath,
  resolvePlanWritePath,
  resolveProjectRuntimePlansDir,
  resolveProjectLegacyPlansDir,
  resolveProjectLegacyPlansDirs,
  resolveProjectPlansDir,
  resolveProjectRulesDir,
  resolveProjectInstructionFile,
  resolveSessionId,
};
