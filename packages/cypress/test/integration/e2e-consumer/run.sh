#!/bin/bash
# End-to-end check of the packed plugin: a fresh Cypress project, set up as the README says, reads a
# real throwaway secret and updates it. The secret is deleted on exit, whatever happens.
# Run it by hand, never in CI:  AWS_IT_PROFILE=<sso profile> [AWS_IT_REGION=eu-west-2] npm run test:e2e-aws
set -u -o pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../../.." && pwd)"
# The packing, install and guard helpers are shared with the offline e2e in the repository root.
# shellcheck source=../../../../../e2e/lib.sh
source "$REPO/../../e2e/lib.sh"
PROFILE="${AWS_IT_PROFILE:-}"
REGION="${AWS_IT_REGION:-eu-west-2}"
if [ -z "$PROFILE" ]; then
  echo "Set AWS_IT_PROFILE to an AWS SSO profile you are logged in with (aws sso login --profile <name>)."
  exit 2
fi
# The Cypress version of the test project, so its binary is already in the cache.
CYPRESS_VERSION=$(cd "$REPO/test" && node -p "require('cypress/package.json').version" 2>/dev/null) || {
  echo "Run npm ci in test/ first."
  exit 2
}
export E2E_RUN_ID E2E_PASSWORD
E2E_RUN_ID=$(openssl rand -hex 4)
E2E_PASSWORD="e2e-password-$(openssl rand -hex 8)"
NAME="cypress-aws-secrets-manager-e2e/$E2E_RUN_ID"
WORK=$(mktemp -d "${TMPDIR:-/tmp}/casm-e2e-XXXXXX")
CREATED=""
FAILED=0
aws_() { aws --profile "$PROFILE" --region "$REGION" "$@"; }

cleanup() {
  if [ -n "$CREATED" ]; then
    if aws_ secretsmanager delete-secret --secret-id "$NAME" --force-delete-without-recovery >/dev/null; then
      echo "cleanup: secret deleted"
    else
      echo "cleanup: secret NOT deleted, delete $NAME by hand"
    fi
  fi
  rm -rf "$WORK"
}
trap cleanup EXIT
cp -R "$HERE/cypress" "$HERE/cypress.config.js" "$WORK/"
cd "$WORK" || exit 1

echo "== 1. pack the core and the plugin, install them in a fresh project"
CORE_TGZ=$(e2e_pack "$REPO/../core" "$WORK/tarballs") || { echo "npm pack failed for the core"; exit 1; }
TGZ=$(e2e_pack "$REPO" "$WORK/tarballs") || { echo "npm pack failed for the plugin"; exit 1; }
echo "tarball $(basename "$TGZ") holds: $(tar tzf "$TGZ" | sed 's|^package/||' | sort | tr '\n' ' ')"
# The core is a direct dependency with an override, so the registry never provides it. The guard checks the lockfile.
e2e_write_consumer "$WORK" "$CORE_TGZ" cypress-aws-secrets-manager "$TGZ" "cypress@$CYPRESS_VERSION" || exit 1
e2e_install "$WORK" aws-secrets-manager-core cypress-aws-secrets-manager || exit 1
echo "installed: cypress-aws-secrets-manager $(node -p "require('cypress-aws-secrets-manager/package.json').version")," \
  "core $(node -p "require('aws-secrets-manager-core/package.json').version")," \
  "SDK $(node -p "require('@aws-sdk/client-secrets-manager/package.json').version"), Cypress $CYPRESS_VERSION"

echo "== 2. create the throwaway secret"
python3 -c 'import json, os; print(json.dumps({"username": "e2e-user", "password": os.environ["E2E_PASSWORD"]}))' >value.json
chmod 600 value.json
aws_ secretsmanager create-secret --name "$NAME" --secret-string file://value.json \
  --tags Key=purpose,Value=cypress-aws-secrets-manager-it --query Name --output text || exit 1
CREATED=1
# Secrets Manager is eventually consistent: wait until the new secret can be read.
for _ in 1 2 3 4 5; do
  aws_ secretsmanager get-secret-value --secret-id "$NAME" --query Name --output text >/dev/null 2>&1 && break
  sleep 1
done

echo "== 3. cypress run (default strategy 'multi', local copy in ./secrets)"
E2E_SECRET_NAME="$NAME" E2E_PROFILE="$PROFILE" E2E_REGION="$REGION" E2E_EXPECTED="$(cat value.json)" \
  npx cypress run >cypress.log 2>&1
CY=$?
echo "cypress exit code: $CY"
[ "$CY" -eq 0 ] || FAILED=1
# The log is printed with the password masked, and the check says whether it appeared at all.
python3 - <<'EOF' || FAILED=1
import os, re, sys
text = re.sub(r'\x1b\[[0-9;]*m', '', open('cypress.log').read())
print(text.replace(os.environ['E2E_PASSWORD'], '***'))
leaked = os.environ['E2E_PASSWORD'] in text
print('CHECK the password never reaches the cypress output:', 'FAIL' if leaked else 'PASS')
sys.exit(1 if leaked else 0)
EOF

echo "== 4. what AWS and the local copy hold after the run"
aws_ secretsmanager get-secret-value --secret-id "$NAME" --query SecretString --output text >stored.json
LOCAL="secrets/$NAME.json" python3 - <<'EOF' || FAILED=1
import json, os, sys
run, password, local = os.environ['E2E_RUN_ID'], os.environ['E2E_PASSWORD'], os.environ['LOCAL']
stored = json.load(open('stored.json'))
mode = lambda path: oct(os.stat(path).st_mode & 0o777) if os.path.exists(path) else 'missing'
checks = {
    'AWS holds the key the task added': stored.get('rotated') == f'rotated-{run}',
    'AWS kept the existing keys': stored.get('password') == password and stored.get('username') == 'e2e-user',
    'the local copy is next to cypress.config.js': os.path.exists(local),
    f'the local copy is 0600 ({mode(local)})': mode(local) == '0o600',
    f'its folder is 0700 ({mode(os.path.dirname(local))})': mode(os.path.dirname(local)) == '0o700',
    f'secrets/ is 0700 ({mode("secrets")})': mode('secrets') == '0o700',
}
if os.path.exists(local):
    checks['the local copy mirrors the updated secret'] = json.load(open(local)) == stored
for title, ok in checks.items():
    print('CHECK', title + ':', 'PASS' if ok else 'FAIL')
sys.exit(0 if all(checks.values()) else 1)
EOF

[ "$FAILED" -eq 0 ] && echo "RESULT: PASS" || echo "RESULT: FAIL"
exit "$FAILED"
