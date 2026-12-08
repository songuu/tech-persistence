#!/usr/bin/env bash
set -euo pipefail

# Unified POSIX installer for Tech Persistence.
# Orchestrates Claude legacy, Codex, Claude plugin, and Gemini installers.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

ALL=false
LEGACY=false
CODEX=false
PLUGIN=false
GEMINI=false
SKIP_LEGACY=false
SKIP_CODEX=false
SKIP_PLUGIN=false
SKIP_GEMINI=false
IMPORT_CLAUDE=false
SHARED_HOMUNCULUS=""
ALLOW_OUTSIDE_HOME=false
DRY_RUN=false
CONTINUE_ON_ERROR=false

show_help() {
  cat <<'EOF'
Usage:
  bash install-all.sh --all

Targets:
  --all                 Run modern Codex, Claude plugin, and Gemini installers.
  --legacy              Run ./install.sh --all only.
  --codex               Run ./install-codex.sh --all only.
  --plugin              Run ./install-plugin.sh --all only.
  --gemini              Run ./install-gemini.sh --all only.

Filters:
  --skip-legacy         Skip the legacy Claude Code installer.
  --skip-codex          Skip the Codex installer.
  --skip-plugin         Skip the Claude Code plugin installer.
  --skip-gemini         Skip the Gemini installer.

Options:
  --import-claude       Forward to install-codex.sh and install-gemini.sh.
  --shared-homunculus <path>
                        Forward to install.sh, install-codex.sh, and install-gemini.sh.
  --allow-outside-home  Forward to shared-homunculus installers.
  --dry-run             Print child commands without executing them.
  --continue-on-error   Run remaining installers after a failure, then exit non-zero.
  --help                Show this help.

Legacy installation is opt-in through --legacy because Claude Code 2.1+ uses plugins.
If no target flag is provided, this script defaults to --all.
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --all) ALL=true; shift ;;
    --legacy) LEGACY=true; shift ;;
    --codex) CODEX=true; shift ;;
    --plugin) PLUGIN=true; shift ;;
    --gemini) GEMINI=true; shift ;;
    --skip-legacy) SKIP_LEGACY=true; shift ;;
    --skip-codex) SKIP_CODEX=true; shift ;;
    --skip-plugin) SKIP_PLUGIN=true; shift ;;
    --skip-gemini) SKIP_GEMINI=true; shift ;;
    --import-claude) IMPORT_CLAUDE=true; shift ;;
    --shared-homunculus) SHARED_HOMUNCULUS="${2:-}"; shift 2 ;;
    --allow-outside-home) ALLOW_OUTSIDE_HOME=true; shift ;;
    --dry-run) DRY_RUN=true; shift ;;
    --continue-on-error) CONTINUE_ON_ERROR=true; shift ;;
    --help|-h) show_help; exit 0 ;;
    *)
      echo "[FAIL] Unknown option: $1" >&2
      exit 1
      ;;
  esac
done

has_explicit=false
if [[ "${LEGACY}" == "true" || "${CODEX}" == "true" || "${PLUGIN}" == "true" || "${GEMINI}" == "true" ]]; then
  has_explicit=true
fi

run_all=false
if [[ "${ALL}" == "true" || "${has_explicit}" == "false" ]]; then
  run_all=true
fi

run_legacy="${LEGACY}"
run_codex=false
run_plugin=false
run_gemini=false
[[ "${run_all}" == "true" || "${CODEX}" == "true" ]] && run_codex=true
[[ "${run_all}" == "true" || "${PLUGIN}" == "true" ]] && run_plugin=true
[[ "${run_all}" == "true" || "${GEMINI}" == "true" ]] && run_gemini=true

[[ "${SKIP_LEGACY}" == "true" ]] && run_legacy=false
[[ "${SKIP_CODEX}" == "true" ]] && run_codex=false
[[ "${SKIP_PLUGIN}" == "true" ]] && run_plugin=false
[[ "${SKIP_GEMINI}" == "true" ]] && run_gemini=false

if [[ "${run_legacy}" != "true" && "${run_codex}" != "true" && "${run_plugin}" != "true" && "${run_gemini}" != "true" ]]; then
  echo "[FAIL] No installers selected. Remove skip flags or select at least one target." >&2
  exit 1
fi

shared_args=("--all")
if [[ -n "${SHARED_HOMUNCULUS}" ]]; then
  shared_args+=("--shared-homunculus" "${SHARED_HOMUNCULUS}")
fi
if [[ "${ALLOW_OUTSIDE_HOME}" == "true" ]]; then
  shared_args+=("--allow-outside-home")
fi

codex_args=("${shared_args[@]}")
gemini_args=("${shared_args[@]}")
if [[ "${IMPORT_CLAUDE}" == "true" ]]; then
  codex_args+=("--import-claude")
  gemini_args+=("--import-claude")
fi

failures=()

invoke_installer() {
  local name="$1"
  local script_name="$2"
  shift 2
  local script_path="${SCRIPT_DIR}/${script_name}"
  if [[ ! -f "${script_path}" ]]; then
    echo "[FAIL] Missing installer: ${script_path}" >&2
    return 1
  fi
  printf '\n>>> %s\n    bash ./%s %s\n' "${name}" "${script_name}" "$*"
  if [[ "${DRY_RUN}" == "true" ]]; then
    return 0
  fi
  if bash "${script_path}" "$@"; then
    printf '>>> %s completed\n' "${name}"
    return 0
  fi
  local code=$?
  printf 'Warning: %s failed with exit code %s.\n' "${name}" "${code}" >&2
  return 1
}

if [[ "${run_legacy}" == "true" ]]; then
  if ! invoke_installer "Claude Code legacy install" "install.sh" "${shared_args[@]}"; then
    failures+=("install.sh")
    [[ "${CONTINUE_ON_ERROR}" == "true" ]] || exit 1
  fi
fi

if [[ "${run_codex}" == "true" ]]; then
  if ! invoke_installer "Codex install" "install-codex.sh" "${codex_args[@]}"; then
    failures+=("install-codex.sh")
    [[ "${CONTINUE_ON_ERROR}" == "true" ]] || exit 1
  fi
fi

if [[ "${run_plugin}" == "true" ]]; then
  if ! invoke_installer "Claude Code plugin install" "install-plugin.sh" "--all"; then
    failures+=("install-plugin.sh")
    [[ "${CONTINUE_ON_ERROR}" == "true" ]] || exit 1
  fi
fi

if [[ "${run_gemini}" == "true" ]]; then
  if ! invoke_installer "Gemini install" "install-gemini.sh" "${gemini_args[@]}"; then
    failures+=("install-gemini.sh")
    [[ "${CONTINUE_ON_ERROR}" == "true" ]] || exit 1
  fi
fi

echo ""
if [[ "${#failures[@]}" -gt 0 ]]; then
  echo "[FAIL] Install finished with failures: ${failures[*]}" >&2
  exit 1
fi

if [[ "${DRY_RUN}" == "true" ]]; then
  echo "Dry run completed. No installers were executed."
else
  echo "All selected installers completed."
fi
