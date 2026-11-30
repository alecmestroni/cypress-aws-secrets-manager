#!/bin/bash
# Offline e2e of the packed tarballs: a fresh consumer project installs them as a user does and runs
# against a Secrets Manager stub. Usage: bash e2e/run.sh <cypress|mocha|playwright|all>
# Env: E2E_TMP (work folder), E2E_KEEP=1 (keep it), E2E_CYPRESS_VERSION, E2E_MOCHA_VERSION, E2E_PLAYWRIGHT_VERSION.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib.sh
source "$HERE/lib.sh"

RUNNER="${1:-}"
case "$RUNNER" in
  cypress | mocha | playwright | all) ;;
  *) echo "Usage: bash e2e/run.sh <cypress|mocha|playwright|all>" >&2; exit 2 ;;
esac

# One child process per runner, so a failure never hides behind set -e rules of an `if`.
if [ "$RUNNER" = all ]; then
  declare -a RESULTS=()
  FAILED=0
  for one in cypress mocha playwright; do
    START=$SECONDS
    if bash "${BASH_SOURCE[0]}" "$one"; then STATUS=PASS; else STATUS=FAIL; FAILED=1; fi
    RESULTS+=("$(printf '%-11s %s  %ss' "$one" "$STATUS" "$((SECONDS - START))")")
  done
  echo
  echo "== e2e summary"
  printf '  %s\n' "${RESULTS[@]}"
  exit "$FAILED"
fi

BASE="${E2E_TMP:-$(mktemp -d)}"
mkdir -p "$BASE"
WORK="$(mktemp -d "$BASE/e2e-$RUNNER-XXXXXX")"
STEP="setup"
cleanup() {
  local code=$?
  e2e_stub_stop
  [ "$code" -eq 0 ] || echo "e2e $RUNNER FAILED during: $STEP" >&2
  if [ "${E2E_KEEP:-}" = 1 ]; then echo "kept $WORK"; else rm -rf "$WORK"; [ -n "${E2E_TMP:-}" ] || rmdir "$BASE" 2>/dev/null || true; fi
  exit "$code"
}
trap cleanup EXIT
step() { STEP="$1"; echo "== $RUNNER: $1"; }

CONSUMER="$WORK/consumer"
e2e_offline_env "$WORK"

step "pack the core and the wrapper"
CORE_TGZ="$(e2e_pack "$E2E_REPO/packages/core" "$WORK/tarballs")"
WRAPPER_TGZ="$(e2e_pack "$E2E_REPO/packages/$RUNNER" "$WORK/tarballs")"
echo "  $(basename "$CORE_TGZ") and $(basename "$WRAPPER_TGZ")"

step "install in a fresh consumer, then guard the lockfile"
case "$RUNNER" in
  cypress) RUNNER_DEP="cypress@$(e2e_cypress_version)" ;;
  mocha) RUNNER_DEP="mocha@${E2E_MOCHA_VERSION:-^12.0.3}"; EXTRA_DEP="dotenv@^16.4.7" ;;
  playwright) RUNNER_DEP="@playwright/test@${E2E_PLAYWRIGHT_VERSION:-^1.65.1}" ;;
esac
case "$RUNNER" in
  cypress) mkdir -p "$CONSUMER"; cp -R "$E2E_REPO/packages/cypress/test/integration/e2e-consumer/cypress" "$E2E_REPO/packages/cypress/test/integration/e2e-consumer/cypress.config.js" "$CONSUMER/" ;;
  *) mkdir -p "$CONSUMER"; cp -R "$HERE/consumers/$RUNNER/." "$CONSUMER/" ;;
esac
WRAPPER_NAME="$(node -p "require('$E2E_REPO/packages/$RUNNER/package.json').name")"
e2e_write_consumer "$CONSUMER" "$CORE_TGZ" "$WRAPPER_NAME" "$WRAPPER_TGZ" "$RUNNER_DEP" ${EXTRA_DEP:+"$EXTRA_DEP"}
e2e_install "$CONSUMER" aws-secrets-manager-core "$WRAPPER_NAME"

step "start the stub"
e2e_stub_start "$WORK" "$HERE/seed.json"
echo "  $AWS_ENDPOINT_URL_SECRETS_MANAGER"

step "run the consumer tests"
cd "$CONSUMER"
case "$RUNNER" in
  cypress)
    # The live project reads these. Its default strategy 'multi' falls from profile to unset, offline.
    export E2E_RUN_ID=offline E2E_SECRET_NAME=e2e/cypress E2E_PROFILE=e2e-profile E2E_REGION=eu-west-2
    E2E_EXPECTED="$(node -p "JSON.stringify(require('$HERE/seed.json')['e2e/cypress'])")"
    export E2E_EXPECTED
    npx cypress run >cypress.log 2>cypress.err || { tail -n 40 cypress.log cypress.err >&2; exit 1; }
    grep -E 'passing|failing|All specs passed' cypress.log | sed 's/\x1b\[[0-9;]*m//g' | tail -n 3 || true
    # As in 2.x, the plugin prints its progress on stdout: Cypress marks or reorders the lines of a plugin on stderr.
    grep -q 'Secret loaded correctly' cypress.log || { echo "the plugin printed no status line on stdout" >&2; exit 1; }
    if grep -qE 'Starting plugin|Secret loaded correctly' cypress.err; then echo "the plugin printed its progress on stderr" >&2; exit 1; fi
    echo "  the plugin printed its progress on stdout"
    MERGED='{"username":"e2e-user","password":"e2e-fake-password","rotated":"rotated-offline"}'
    GETS=1
    ;;
  mocha)
    # Serial mode loads the spec files before a global setup, so the serial runs below read the secret at load time.
    npx mocha --require mocha-aws-secrets-manager/register test/serial.spec.js
    # Without silent mode, the core prints its progress. It must go to stderr: stdout is the JSON report.
    env -u ENV_LOG_MODE npx mocha --require mocha-aws-secrets-manager/register --reporter json test/serial.spec.js >mocha-report.json 2>mocha-report.err
    e2e_json_report mocha-report.json mocha-report.err
    npx mocha --config mocharc.top.js
    # updateSecret changes process.env of its worker, so no loads spec may run there after it.
    npx mocha --parallel --require mocha-aws-secrets-manager/register test/loads.spec.js
    npx mocha --parallel --require mocha-aws-secrets-manager/register test/updates.spec.js
    # override: true, and a global setup that changes process.env after the load: the workers keep its values.
    npx mocha --parallel --require ./load-override.js test/after-load.spec.js
    MERGED='{"E2E_USER":"mocha-user","E2E_TOKEN":"mocha-rotated-token","ROTATED":"rotated-mocha"}'
    # One read per run, and one by updateSecret. A worker reuses the secret it inherited and reads nothing.
    GETS=7
    ;;
  playwright)
    # playwright.config.ts imports the register. The update runs last, for the same reason as Mocha.
    npx playwright test tests/loads.spec.js tests/config.spec.js
    # Without silent mode, the core prints its progress. It must go to stderr: stdout is the JSON report.
    env -u ENV_LOG_MODE npx playwright test --reporter=json tests/loads.spec.js >pw-report.json 2>pw-report.err
    e2e_json_report pw-report.json pw-report.err
    npx playwright test -c playwright.global-setup.config.js tests/loads.spec.js
    npx playwright test tests/updates.spec.js
    # override: true, and a global setup that changes process.env after the load: the workers keep its values.
    npx playwright test -c playwright.override.config.js tests/after-load.spec.js
    MERGED='{"E2E_USER":"pw-user","E2E_TOKEN":"pw-rotated-token","ROTATED":"rotated-pw"}'
    # One read per run, and one by updateSecret. A worker reuses the secret it inherited and reads nothing.
    GETS=6
    ;;
esac

step "check what the stub received"
e2e_stub_assert "e2e/$RUNNER" "$( [ "$RUNNER" = cypress ] && echo "$GETS" || echo "=$GETS" )" 1 "$MERGED"

step "run the login templates from the installed core"
e2e_login_template "$CONSUMER" "$WORK"
e2e_login_template_assume_role "$CONSUMER" "$WORK"
echo "e2e $RUNNER: PASS"
