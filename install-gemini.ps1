<#
.SYNOPSIS
    Tech Persistence Gemini installer (Google Antigravity + Gemini CLI).
.EXAMPLE
    .\install-gemini.ps1 -All
#>
param(
    [switch]$User,
    [switch]$Project,
    [switch]$All,
    [ValidateSet('all', 'antigravity', 'gemini-cli')]
    [string]$Surface = 'all',
    [string]$GeminiHome,
    [switch]$ImportClaude,
    [switch]$Obsidian,
    [string]$VaultPath,
    [string]$SharedHomunculus,
    [switch]$AllowOutsideHome,
    [switch]$Force,
    [switch]$Help
)

$ErrorActionPreference = "Stop"
$ScriptDir = if ($PSScriptRoot) { $PSScriptRoot } else { Split-Path -Parent $MyInvocation.MyCommand.Path }
$HomeDir = if ($env:USERPROFILE) { $env:USERPROFILE } else { $env:HOME }
$ResolvedGeminiHome = if ($GeminiHome) { [System.IO.Path]::GetFullPath($GeminiHome) } elseif ($env:GEMINI_HOME) { [System.IO.Path]::GetFullPath($env:GEMINI_HOME) } else { Join-Path $HomeDir ".gemini" }
$HomunculusDir = Join-Path $ResolvedGeminiHome "homunculus"
$ProjectionScript = Join-Path $ScriptDir "scripts\gemini-plugin-projection.js"
$ProjectStandardsScript = Join-Path $ScriptDir "scripts\project-standards.js"
$TextAssetInstallScript = Join-Path $ScriptDir "scripts\install-codex-text-asset.js"
$SharedHomunculusScript = Join-Path $ScriptDir "scripts\configure-shared-homunculus.js"

function Write-OK($msg) { Write-Host "  [OK] $msg" -ForegroundColor Green }
function Write-Warn($msg) { Write-Host "  [!!] $msg" -ForegroundColor Yellow }
function Write-Section($msg) { Write-Host "`n=== $msg ===`n" -ForegroundColor Cyan }
function Ensure-Dir($path) { if (-not (Test-Path -LiteralPath $path)) { New-Item -ItemType Directory -Path $path -Force | Out-Null } }

function Show-Help {
    Write-Host @"
Tech Persistence for Gemini (Google Antigravity + Gemini CLI)

Usage:
  powershell -ExecutionPolicy Bypass -File .\install-gemini.ps1 -User
  powershell -ExecutionPolicy Bypass -File .\install-gemini.ps1 -Project
  powershell -ExecutionPolicy Bypass -File .\install-gemini.ps1 -All
  powershell -ExecutionPolicy Bypass -File .\install-gemini.ps1 -All -Surface antigravity
  powershell -ExecutionPolicy Bypass -File .\install-gemini.ps1 -All -Surface gemini-cli
  powershell -ExecutionPolicy Bypass -File .\install-gemini.ps1 -All -SharedHomunculus "C:\Users\you\Documents\TechPersistence"
  powershell -ExecutionPolicy Bypass -File .\install-gemini.ps1 -Obsidian [-VaultPath <path>]

Options:
  -User                  Install Antigravity plugin and/or Gemini CLI extension + ~/.gemini/GEMINI.md.
  -Project               Install GEMINI.md, architecture-aware .gemini/project-standards.json, rules, and plans.
  -All                   Run -User and -Project.
  -Surface <surface>     Target surface: all (default), antigravity, or gemini-cli.
  -GeminiHome <path>     Override ~/.gemini root (for isolated testing or custom profiles).
  -ImportClaude          Copy ~/.claude/homunculus to ~/.gemini/homunculus when target does not exist.
  -Obsidian              Initialize the Gemini homunculus vault for Obsidian.
  -VaultPath <path>      Override the vault path initialized by -Obsidian.
  -SharedHomunculus <p>  Configure Claude Code, Codex, and Gemini to share one homunculus vault.
  -AllowOutsideHome      Allow -SharedHomunculus outside the user home directory.
  -Force                 Replace an unowned existing plugin/extension directory after retaining a backup.
  -Help                  Show this help.
"@
}

function Test-Node {
    try {
        $version = (& node --version 2>&1).ToString() -replace 'v',''
        if ([int]($version.Split('.')[0]) -lt 18) { throw "Node.js >= 18 required" }
    } catch {
        Write-Host "[FAIL] Node.js >= 18 required" -ForegroundColor Red
        exit 1
    }
}

function Resolve-UserPath([string]$value) {
    if (-not $value) { return $value }
    if ($value -eq '~') { return $HomeDir }
    if ($value.StartsWith('~/') -or $value.StartsWith('~\')) {
        return Join-Path $HomeDir $value.Substring(2)
    }
    return [System.IO.Path]::GetFullPath($value)
}

function Configure-SharedHomunculus {
    if (-not $SharedHomunculus) { return }
    Test-Node
    $sharedArgs = @($SharedHomunculusScript, '--path', $SharedHomunculus)
    if ($AllowOutsideHome) { $sharedArgs += '--allow-outside-home' }
    & node @sharedArgs
    if ($LASTEXITCODE -ne 0) { throw "Shared homunculus configuration failed" }
}

function Import-ClaudeHomunculus {
    $source = Join-Path $HomeDir ".claude\homunculus"
    if (-not (Test-Path -LiteralPath $source)) {
        Write-Warn "~/.claude/homunculus not found; skipping import"
        return
    }
    if (Test-Path -LiteralPath $HomunculusDir) {
        Write-Warn "$HomunculusDir already exists; skipping import"
        return
    }
    Ensure-Dir (Split-Path -Parent $HomunculusDir)
    Copy-Item -LiteralPath $source -Destination $HomunculusDir -Recurse -Force
    Write-OK "imported Claude homunculus into $HomunculusDir"
}

function Ensure-HomunculusLayout {
    Ensure-Dir $HomunculusDir
    foreach ($sub in @(
        "instincts\personal",
        "instincts\inherited",
        "evolved\skills",
        "evolved\commands",
        "evolved\agents",
        "memory",
        "solutions",
        "projects"
    )) {
        Ensure-Dir (Join-Path $HomunculusDir $sub)
    }
    $configFile = Join-Path $HomunculusDir "config.json"
    $templateConfig = Join-Path $ScriptDir "plugins\tech-persistence\codex-homunculus-template\config.json"
    if ((-not (Test-Path -LiteralPath $configFile)) -and (Test-Path -LiteralPath $templateConfig)) {
        Copy-Item -LiteralPath $templateConfig -Destination $configFile
    }
}

function Update-ObsidianIfExists {
    $targetVaultPath = if ($SharedHomunculus) { Resolve-UserPath $SharedHomunculus } else { $HomunculusDir }
    $obsidianDir = Join-Path $targetVaultPath ".obsidian"
    $initScript = Join-Path $ScriptDir "scripts\init-obsidian-vault.js"
    if ((Test-Path -LiteralPath $obsidianDir) -and (Test-Path -LiteralPath $initScript)) {
        & node $initScript --vault-path $targetVaultPath | Out-Null
        if ($LASTEXITCODE -eq 0) { Write-OK "Obsidian vault config refreshed" }
    }
}

function Install-User {
    Write-Section "User-level Gemini install ($Surface)"
    Test-Node
    Ensure-Dir $ResolvedGeminiHome
    Ensure-HomunculusLayout

    $projArgs = @(
        $ProjectionScript,
        'install',
        '--repo-root', $ScriptDir,
        '--gemini-home', $ResolvedGeminiHome,
        '--surface', $Surface
    )
    if ($Force) { $projArgs += '--force' }
    $projOut = & node @projArgs
    if ($LASTEXITCODE -ne 0) { throw "Gemini plugin/extension projection failed" }
    Write-OK "installed Gemini bundle(s) for surface '$Surface' under $ResolvedGeminiHome"

    $userGeminiMd = Join-Path $ResolvedGeminiHome "GEMINI.md"
    $ctxOut = & node $ProjectionScript install-context --repo-root $ScriptDir --scope user --allowed-root $ResolvedGeminiHome --target $userGeminiMd
    if ($LASTEXITCODE -ne 0) { throw "Gemini user context install failed" }
    Write-OK "user context ready: $userGeminiMd"

    Update-ObsidianIfExists
}

function Install-Project {
    Write-Section "Project-level Gemini install"
    Test-Node
    $projectRoot = (Get-Location).Path
    $geminiDir = Join-Path $projectRoot ".gemini"
    Ensure-Dir $geminiDir
    Ensure-Dir (Join-Path $geminiDir "rules")
    Ensure-Dir (Join-Path $geminiDir "commands")
    Ensure-Dir (Join-Path $geminiDir "skills")
    Ensure-Dir (Join-Path $geminiDir "plans")
    $gitkeep = Join-Path $geminiDir "plans\.gitkeep"
    if (-not (Test-Path -LiteralPath $gitkeep)) {
        [System.IO.File]::WriteAllText($gitkeep, "")
    }

    $projectGeminiMd = Join-Path $projectRoot "GEMINI.md"
    & node $ProjectionScript install-context --repo-root $ScriptDir --scope project --allowed-root $projectRoot --target $projectGeminiMd | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "Project GEMINI.md install failed" }

    $sourceLevelRoot = Join-Path $ScriptDir "project-level"
    & node $ProjectStandardsScript --project-root $projectRoot --source-root $sourceLevelRoot --runtime gemini --profiles auto | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "Project standards installation for Gemini failed" }
    Write-OK "installed architecture-aware .gemini/project-standards.json and profile rules"

    $projectRulesSource = Join-Path $ScriptDir "project-level\.claude\rules"
    if (Test-Path -LiteralPath $projectRulesSource) {
        $ruleFiles = Get-ChildItem -LiteralPath $projectRulesSource -Filter "*.md" -File
        foreach ($rule in $ruleFiles) {
            if ($rule.Name -like "architecture-*.md") { continue }
            $targetRule = Join-Path $geminiDir ("rules\" + $rule.Name)
            $args = @(
                $TextAssetInstallScript,
                '--allowed-root', $geminiDir,
                '--source', $rule.FullName,
                '--target', $targetRule,
                '--mode', 'no-overwrite',
                '--runtime', 'gemini'
            )
            & node @args | Out-Null
            if ($LASTEXITCODE -ne 0) { throw "Gemini text asset compare-and-swap failed for $($rule.Name)" }
        }
    }
    Write-OK "project Gemini rules, commands, skills, and plans initialized"
}

function Install-Obsidian {
    Write-Section "Obsidian Vault integration (Gemini)"
    Test-Node
    $initScript = Join-Path $ScriptDir "scripts\init-obsidian-vault.js"
    $targetVaultPath = if ($VaultPath) { $VaultPath } elseif ($SharedHomunculus) { Resolve-UserPath $SharedHomunculus } else { $HomunculusDir }
    if (-not (Test-Path -LiteralPath $initScript)) { Write-Warn "scripts/init-obsidian-vault.js not found"; return }
    & node $initScript --vault-path $targetVaultPath
    if ($LASTEXITCODE -ne 0) { throw "Obsidian vault initialization failed" }
    Write-OK "Obsidian integration complete: $targetVaultPath"
}

if ($Help) {
    Show-Help
} else {
    Configure-SharedHomunculus
    if ($ImportClaude) { Import-ClaudeHomunculus }
    if ($All) {
        Install-User
        Install-Project
    } elseif ($User) {
        Install-User
    } elseif ($Project) {
        Install-Project
    } elseif ($Obsidian) {
        Install-Obsidian
    } else {
        Show-Help
    }
}
