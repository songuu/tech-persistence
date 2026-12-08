#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
GEMINI_HOME_DIR="${GEMINI_HOME:-${HOME}/.gemini}"
SURFACE="all"
MODE=""
IMPORT_CLAUDE=false
OBSIDIAN=false
VAULT_PATH=""
SHARED_HOMUNCULUS=""
ALLOW_OUTSIDE_HOME=false
FORCE=false

PROJECTION_SCRIPT="${SCRIPT_DIR}/scripts/gemini-plugin-projection.js"
PROJECT_STANDARDS_SCRIPT="${SCRIPT_DIR}/scripts/project-standards.js"
TEXT_ASSET_INSTALL_SCRIPT="${SCRIPT_DIR}/scripts/install-codex-text-asset.js"
SHARED_HOMUNCULUS_SCRIPT="${SCRIPT_DIR}/scripts/configure-shared-homunculus.js"

log_ok() { printf '  [OK] %s\n' "$1"; }
log_warn() { printf '  [!!] %s\n' "$1"; }
log_section() { printf '\n=== %s ===\n\n' "$1"; }

show_help() {
  cat <<'EOF'
Tech Persistence for Gemini (Google Antigravity + Gemini CLI)

Usage:
  bash install-gemini.sh --user
  bash install-gemini.sh --project
  bash install-gemini.sh --all
  bash install-gemini.sh --all --surface antigravity
  bash install-gemini.sh --all --surface gemini-cli
  bash install-gemini.sh --all --shared-homunculus ~/Documents/TechPersistence
  bash install-gemini.sh --obsidian [path]

Options:
  --user                     Install Antigravity plugin and/or Gemini CLI extension + ~/.gemini/GEMINI.md.
  --project                  Install GEMINI.md, architecture-aware .gemini/project-standards.json, rules, and plans.
  --all                      Run --user and --project.
  --surface <surface>        Target surface: all (default), antigravity, or gemini-cli.
  --gemini-home <path>       Override ~/.gemini root (for isolated testing or custom profiles).
  --import-claude            Copy ~/.claude/homunculus to ~/.gemini/homunculus when target does not exist.
  --obsidian [path]          Initialize the Gemini homunculus vault for Obsidian.
  --shared-homunculus <path> Configure Claude Code, Codex, and Gemini to share one homunculus vault.
  --allow-outside-home       Allow --shared-homunculus outside the user home directory.
  --force                    Replace an unowned existing plugin/extension directory after retaining a backup.
  --help                     Show this help.
EOF
}

require_node() {
  local major
  major="$(node -p "Number(process.versions.node.split('.')[0])" 2>/dev/null || echo 0)"
  if [[ "$major" -lt 18 ]]; then
    echo "[FAIL] Node.js >= 18 required" >&2
    exit 1
  fi
}

configure_shared_homunculus() {
  [[ -n "${SHARED_HOMUNCULUS:-}" ]] || return 0
  require_node
  local args=("${SHARED_HOMUNCULUS_SCRIPT}" "--path" "${SHARED_HOMUNCULUS}")
  if [[ "${ALLOW_OUTSIDE_HOME}" == "true" ]]; then
    args+=("--allow-outside-home")
  fi
  node "${args[@]}"
}

import_claude_homunculus() {
  local source_dir="${HOME}/.claude/homunculus"
  local homunculus_dir="${GEMINI_HOME_DIR}/homunculus"
  if [[ ! -d "${source_dir}" ]]; then
    log_warn "~/.claude/homunculus not found; skipping import"
    return 0
  fi
  if [[ -e "${homunculus_dir}" ]]; then
    log_warn "${homunculus_dir} already exists; skipping import"
    return 0
  fi
  mkdir -p "$(dirname "${homunculus_dir}")"
  cp -R "${source_dir}" "${homunculus_dir}"
  log_ok "imported Claude homunculus into ${homunculus_dir}"
}

ensure_homunculus_layout() {
  local homunculus_dir="${GEMINI_HOME_DIR}/homunculus"
  mkdir -p \
    "${homunculus_dir}/instincts/personal" \
    "${homunculus_dir}/instincts/inherited" \
    "${homunculus_dir}/evolved/skills" \
    "${homunculus_dir}/evolved/commands" \
    "${homunculus_dir}/evolved/agents" \
    "${homunculus_dir}/memory" \
    "${homunculus_dir}/solutions" \
    "${homunculus_dir}/projects"
  local config_file="${homunculus_dir}/config.json"
  local template_config="${SCRIPT_DIR}/plugins/tech-persistence/codex-homunculus-template/config.json"
  if [[ ! -f "${config_file}" && -f "${template_config}" ]]; then
    cp "${template_config}" "${config_file}"
  fi
}

update_obsidian_if_exists() {
  local target_vault="${SHARED_HOMUNCULUS:-${GEMINI_HOME_DIR}/homunculus}"
  local init_script="${SCRIPT_DIR}/scripts/init-obsidian-vault.js"
  if [[ -d "${target_vault}/.obsidian" && -f "${init_script}" ]]; then
    if node "${init_script}" --vault-path "${target_vault}" >/dev/null; then
      log_ok "Obsidian vault config refreshed"
    fi
  fi
}

install_user() {
  log_section "User-level Gemini install (${SURFACE})"
  require_node
  mkdir -p "${GEMINI_HOME_DIR}"
  ensure_homunculus_layout

  local proj_args=(
    "${PROJECTION_SCRIPT}"
    "install"
    "--repo-root" "${SCRIPT_DIR}"
    "--gemini-home" "${GEMINI_HOME_DIR}"
    "--surface" "${SURFACE}"
  )
  if [[ "${FORCE}" == "true" ]]; then
    proj_args+=("--force")
  fi
  node "${proj_args[@]}" >/dev/null
  log_ok "installed Gemini bundle(s) for surface '${SURFACE}' under ${GEMINI_HOME_DIR}"

  local user_gemini_md="${GEMINI_HOME_DIR}/GEMINI.md"
  node "${PROJECTION_SCRIPT}" install-context \
    --repo-root "${SCRIPT_DIR}" \
    --scope user \
    --allowed-root "${GEMINI_HOME_DIR}" \
    --target "${user_gemini_md}" >/dev/null
  log_ok "user context ready: ${user_gemini_md}"

  update_obsidian_if_exists
}

install_project() {
  log_section "Project-level Gemini install"
  require_node
  local project_root
  project_root="$(pwd)"
  local gemini_dir="${project_root}/.gemini"
  mkdir -p "${gemini_dir}/rules" "${gemini_dir}/commands" "${gemini_dir}/skills" "${gemini_dir}/plans"
  if [[ ! -f "${gemini_dir}/plans/.gitkeep" ]]; then
    : > "${gemini_dir}/plans/.gitkeep"
  fi

  node "${PROJECTION_SCRIPT}" install-context \
    --repo-root "${SCRIPT_DIR}" \
    --scope project \
    --allowed-root "${project_root}" \
    --target "${project_root}/GEMINI.md" >/dev/null

  node "${PROJECT_STANDARDS_SCRIPT}" \
    --project-root "${project_root}" \
    --source-root "${SCRIPT_DIR}/project-level" \
    --runtime gemini \
    --profiles auto >/dev/null
  log_ok "installed architecture-aware .gemini/project-standards.json and profile rules"

  local rules_source="${SCRIPT_DIR}/project-level/.claude/rules"
  if [[ -d "${rules_source}" ]]; then
    local rule_file rule_name
    for rule_file in "${rules_source}"/*.md; do
      [[ -f "${rule_file}" ]] || continue
      rule_name="$(basename "${rule_file}")"
      if [[ "${rule_name}" == architecture-*.md ]]; then
        continue
      fi
      node "${TEXT_ASSET_INSTALL_SCRIPT}" \
        --allowed-root "${gemini_dir}" \
        --source "${rule_file}" \
        --target "${gemini_dir}/rules/${rule_name}" \
        --mode no-overwrite \
        --runtime gemini >/dev/null
    done
  fi
  log_ok "project Gemini rules, commands, skills, and plans initialized"
}

install_obsidian() {
  log_section "Obsidian Vault integration (Gemini)"
  require_node
  local init_script="${SCRIPT_DIR}/scripts/init-obsidian-vault.js"
  local target_vault="${VAULT_PATH:-${SHARED_HOMUNCULUS:-${GEMINI_HOME_DIR}/homunculus}}"
  if [[ ! -f "${init_script}" ]]; then
    log_warn "scripts/init-obsidian-vault.js not found"
    return 0
  fi
  node "${init_script}" --vault-path "${target_vault}"
  log_ok "Obsidian integration complete: ${target_vault}"
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --user) MODE="user"; shift ;;
    --project) MODE="project"; shift ;;
    --all) MODE="all"; shift ;;
    --surface) SURFACE="${2:-}"; shift 2 ;;
    --gemini-home) GEMINI_HOME_DIR="${2:-}"; shift 2 ;;
    --import-claude) IMPORT_CLAUDE=true; shift ;;
    --obsidian)
      OBSIDIAN=true
      if [[ $# -gt 1 && "${2:-}" != --* ]]; then
        VAULT_PATH="$2"
        shift 2
      else
        shift
      fi
      ;;
    --shared-homunculus) SHARED_HOMUNCULUS="${2:-}"; shift 2 ;;
    --allow-outside-home) ALLOW_OUTSIDE_HOME=true; shift ;;
    --force) FORCE=true; shift ;;
    --help|-h) show_help; exit 0 ;;
    *)
      echo "[FAIL] Unknown option: $1" >&2
      show_help >&2
      exit 1
      ;;
  esac
done

case "${SURFACE}" in
  all|antigravity|gemini-cli) ;;
  *)
    echo "[FAIL] Invalid --surface '${SURFACE}'. Expected all, antigravity, or gemini-cli." >&2
    exit 1
    ;;
esac

if [[ -z "${MODE}" && "${OBSIDIAN}" == "false" ]]; then
  show_help
  exit 0
fi

configure_shared_homunculus
if [[ "${IMPORT_CLAUDE}" == "true" ]]; then
  import_claude_homunculus
fi

case "${MODE}" in
  all)
    install_user
    install_project
    ;;
  user)
    install_user
    ;;
  project)
    install_project
    ;;
esac

if [[ "${OBSIDIAN}" == "true" ]]; then
  install_obsidian
fi
