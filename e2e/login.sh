#!/bin/bash
# The login templates of the packed core, in a fresh project. CI runs it in Git Bash on Windows, where
# node gives the template a Windows path. Usage: bash e2e/login.sh.
# Env: E2E_TMP, E2E_KEEP=1, E2E_CRLF_JQ=1, E2E_LOGIN_SHELLS (default "bash sh dash", each one found on PATH).
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib.sh
source "$HERE/lib.sh"

BASE="${E2E_TMP:-$(mktemp -d)}"
mkdir -p "$BASE"
WORK="$(mktemp -d "$BASE/e2e-login-XXXXXX")"
STEP="setup"
cleanup() {
  local code=$?
  [ "$code" -eq 0 ] || echo "e2e login FAILED during: $STEP" >&2
  if [ "${E2E_KEEP:-}" = 1 ]; then echo "kept $WORK"; else rm -rf "$WORK"; [ -n "${E2E_TMP:-}" ] || rmdir "$BASE" 2>/dev/null || true; fi
  exit "$code"
}
trap cleanup EXIT
step() { STEP="$1"; echo "== login: $1"; }

CONSUMER="$WORK/consumer"
e2e_offline_env "$WORK"

step "pack the core"
CORE_TGZ="$(e2e_pack "$E2E_REPO/packages/core" "$WORK/tarballs")"
echo "  $(basename "$CORE_TGZ")"

step "install it in a fresh consumer, then guard the lockfile"
mkdir -p "$CONSUMER"
node -e '
  const [dir, tgz] = process.argv.slice(1)
  const pkg = { name: "e2e-login", version: "0.0.0", private: true, dependencies: { "aws-secrets-manager-core": `file:${tgz}` } }
  require("fs").writeFileSync(require("path").join(dir, "package.json"), JSON.stringify(pkg, null, 2))
' "$CONSUMER" "$CORE_TGZ"
e2e_install "$CONSUMER" aws-secrets-manager-core

# The 2.3.4 README started the template with sh: dash on Debian and Ubuntu, bash in POSIX mode on macOS.
for shell in ${E2E_LOGIN_SHELLS:-bash sh dash}; do
  command -v "$shell" >/dev/null || continue
  step "run the login templates from the installed core with $shell"
  E2E_LOGIN_SHELL="$shell" e2e_login_template "$CONSUMER" "$WORK/$shell"
  E2E_LOGIN_SHELL="$shell" e2e_login_template_assume_role "$CONSUMER" "$WORK/$shell"
done
echo "e2e login: PASS"
