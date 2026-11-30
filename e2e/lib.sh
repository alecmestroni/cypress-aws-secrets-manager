#!/bin/bash
# Shared helpers of the offline e2e and of the live check. Source this file; it sets no shell options.
# Each function returns non-zero on failure, so a caller without `set -e` can still stop.
E2E_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
E2E_REPO="$(cd "$E2E_DIR/.." && pwd)"

# Puts the AWS SDK offline: fake keys, no metadata server, and no file of the developer.
e2e_offline_env() {
  local work="$1"
  : >"$work/aws-config"
  : >"$work/aws-credentials"
  export AWS_CONFIG_FILE="$work/aws-config" AWS_SHARED_CREDENTIALS_FILE="$work/aws-credentials"
  export AWS_ACCESS_KEY_ID=AKIAE2EFAKE AWS_SECRET_ACCESS_KEY=e2e-fake AWS_EC2_METADATA_DISABLED=true
  unset AWS_PROFILE AWS_SESSION_TOKEN AWS_DEFAULT_PROFILE AWS_ENDPOINT_URL AWS_WEB_IDENTITY_TOKEN_FILE AWS_ROLE_ARN \
    AWS_CONTAINER_CREDENTIALS_FULL_URI AWS_CONTAINER_CREDENTIALS_RELATIVE_URI \
    AWS_SECRETS_NAME AWS_SECRETS_REGION AWS_SECRETS_PROFILE AWS_SSO_STRATEGY AWS_SECRETS_LOCAL_DIR
  export ENV_LOG_MODE=silent
}

# Packs a package into a folder and prints the absolute path of the tarball.
e2e_pack() {
  local package_dir="$1" dest="$2" file
  mkdir -p "$dest"
  file="$(cd "$package_dir" && npm pack --pack-destination "$dest" --silent 2>/dev/null | tail -n 1)" || return 1
  [ -f "$dest/$file" ] || { echo "npm pack made no tarball for $package_dir" >&2; return 1; }
  echo "$dest/$file"
}

# Writes the consumer package.json: our tarballs as direct dependencies, plus an override on the core.
# Why: the wrapper asks for a range of the core, and the override stops that range from reaching the registry.
# Usage: e2e_write_consumer <dir> <core tarball> <wrapper name> <wrapper tarball> [<name@range> ...]
e2e_write_consumer() {
  local dir="$1" core_tgz="$2" wrapper="$3" wrapper_tgz="$4"
  shift 4
  mkdir -p "$dir"
  node -e '
    const [dir, coreTgz, wrapper, wrapperTgz, ...others] = process.argv.slice(1)
    const dependencies = { "aws-secrets-manager-core": `file:${coreTgz}`, [wrapper]: `file:${wrapperTgz}` }
    for (const spec of others) {
      const at = spec.lastIndexOf("@")
      dependencies[spec.slice(0, at)] = spec.slice(at + 1)
    }
    const pkg = { name: "e2e-consumer", version: "0.0.0", private: true, dependencies, overrides: { "aws-secrets-manager-core": `file:${coreTgz}` } }
    require("fs").writeFileSync(require("path").join(dir, "package.json"), JSON.stringify(pkg, null, 2))
  ' "$dir" "$core_tgz" "$wrapper" "$wrapper_tgz" "$@"
}

# Installs the consumer, then runs the guard on its lockfile. The guard knows the four unpublished names.
# Usage: e2e_install <dir> <required name> [<required name> ...]
e2e_install() {
  local dir="$1"
  shift
  (cd "$dir" && npm install --no-audit --no-fund >install.log 2>&1) || { echo "npm install failed:" >&2; tail -n 20 "$dir/install.log" >&2; return 1; }
  node "$E2E_DIR/guard.js" "$dir" "$@" || return 1
}

# The Cypress version: the variable, else the test project install, else its lockfile.
e2e_cypress_version() {
  local test_dir="$E2E_REPO/packages/cypress/test"
  if [ -n "${E2E_CYPRESS_VERSION:-}" ]; then
    echo "$E2E_CYPRESS_VERSION"
  elif [ -f "$test_dir/node_modules/cypress/package.json" ]; then
    node -p "require('$test_dir/node_modules/cypress/package.json').version"
  else
    node -p "require('$test_dir/package-lock.json').packages['node_modules/cypress'].version"
  fi
}

# Starts the stub on a free port and exports the SDK endpoint. Usage: e2e_stub_start <work dir> <seed>
e2e_stub_start() {
  local work="$1" seed="$2" tries=0
  E2E_STUB_LOG="$work/stub-calls.log"
  E2E_STUB_STATE="$work/stub-state.json"
  rm -f "$work/stub-port" "$work/stub-pid" "$E2E_STUB_LOG" "$E2E_STUB_STATE"
  : >"$E2E_STUB_LOG"
  node "$E2E_DIR/stub-secrets-manager.js" --seed "$seed" --log "$E2E_STUB_LOG" --state "$E2E_STUB_STATE" \
    --port-file "$work/stub-port" --pid-file "$work/stub-pid" --watch-pid "$$" &
  E2E_STUB_PID=$!
  until [ -s "$work/stub-port" ]; do
    tries=$((tries + 1))
    if [ "$tries" -gt 100 ] || ! kill -0 "$E2E_STUB_PID" 2>/dev/null; then echo "the stub did not start" >&2; return 1; fi
    sleep 0.1
  done
  # With a node shim, $! is the shim. The stub writes its own PID before the port.
  E2E_STUB_NODE_PID="$(cat "$work/stub-pid")"
  export AWS_ENDPOINT_URL_SECRETS_MANAGER="http://127.0.0.1:$(cat "$work/stub-port")"
}

e2e_stub_stop() {
  if [ -n "${E2E_STUB_PID:-}" ]; then
    kill ${E2E_STUB_NODE_PID:+"$E2E_STUB_NODE_PID"} "$E2E_STUB_PID" 2>/dev/null || true
    wait "$E2E_STUB_PID" 2>/dev/null || true
    E2E_STUB_PID=""
    E2E_STUB_NODE_PID=""
  fi
}

# Checks what the stub got. Usage: e2e_stub_assert <secret> <min gets> <exact updates> '<merged json>'
e2e_stub_assert() {
  node "$E2E_DIR/assert-stub.js" "$E2E_STUB_LOG" "$E2E_STUB_STATE" "$@"
}

# Runs the copied login template with a stub aws first on PATH, as the user would.
# Why: it proves the template finds aws_sso.sh in a real npm install. E2E_LOGIN_SHELL picks the shell
# that starts the template (default bash): the 2.3.4 README showed sh.
e2e_login_template() {
  local dir="$1" work="$2" out
  local calls="$work/aws-calls.log"
  mkdir -p "$work/bin"
  printf '#!/bin/bash\necho "aws $*" >> "%s"\n' "$calls" >"$work/bin/aws"
  chmod +x "$work/bin/aws"
  : >"$calls"
  sed -e 's/^AWS_PROFILE_TEST=""/AWS_PROFILE_TEST="e2e-sso"/' -e 's/^ACCOUNT_ID_TEST=""/ACCOUNT_ID_TEST="111111111111"/' \
    "$dir/node_modules/aws-secrets-manager-core/sh/sso/aws_authenticate.sh" >"$dir/aws_authenticate.sh"
  out="$(cd "$dir" && PATH="$work/bin:$PATH" "${E2E_LOGIN_SHELL:-bash}" aws_authenticate.sh test 'echo COMMAND-RAN' 2>&1)" || { echo "$out" >&2; echo "the login template failed" >&2; return 1; }
  grep -q 'COMMAND-RAN' <<<"$out" || { echo "$out" >&2; echo "the command after the login did not run" >&2; return 1; }
  grep -q '^aws sso login --profile e2e-sso$' "$calls" || { echo "the stub aws did not get the SSO login" >&2; return 1; }
  echo "  login template ok (${E2E_LOGIN_SHELL:-bash}): found aws_sso.sh in the installed core, ran the stub aws login"
}

# Runs the copied assume-role template with a stub aws first on PATH, after a first run saved the
# identifier. The stub ends its lines with CRLF, as the AWS CLI does on Windows. E2E_CRLF_JQ=1 does
# the same to jq, as a native jq.exe does in Git Bash. Why: there node gives the template a Windows path.
e2e_login_template_assume_role() {
  local dir="$1" work="$2" out real_jq
  local calls="$work/aws-assume-calls.log" bin="$work/bin-assume"
  mkdir -p "$bin" "$work/home"
  cat >"$bin/aws" <<EOF
#!/bin/bash
echo "aws \$*" >>"$calls"
case "\$1 \$2" in
  '--version ') printf 'aws-cli/2.17.0 Python/3.12.6 Windows/10 exe/AMD64\r\n' ;;
  'configure list-profiles') printf 'default\r\ne2e-assume\r\n' ;;
  'sts get-caller-identity') printf '"111111111111"\r\n' ;;
  'sts assume-role') printf '{\r\n  "Credentials": {"AccessKeyId": "ASIAE2EFAKE", "SecretAccessKey": "e2e-fake", "SessionToken": "e2e-token", "Expiration": "2099-01-01T00:00:00Z"},\r\n  "AssumedRoleUser": {"Arn": "arn:aws:sts::111111111111:assumed-role/e2e-role/XXX-e2e"}\r\n}\r\n' ;;
esac
EOF
  chmod +x "$bin/aws"
  if [ "${E2E_CRLF_JQ:-}" = 1 ]; then
    real_jq="$(command -v jq)" || { echo "jq is not installed" >&2; return 1; }
    # awk, not sed: BSD sed writes \r as the letter r.
    cat >"$bin/jq" <<EOF
#!/bin/bash
set -o pipefail
"$real_jq" "\$@" | awk '{ printf "%s\r\n", \$0 }'
EOF
    chmod +x "$bin/jq"
  fi
  : >"$calls"
  sed -e 's/^ROLE_NAME=""/ROLE_NAME="e2e-role"/' -e 's/^AWS_PROFILE_TEST=""/AWS_PROFILE_TEST="e2e-assume"/' \
    -e 's/^ACCOUNT_ID_TEST=""/ACCOUNT_ID_TEST="111111111111"/' \
    "$dir/node_modules/aws-secrets-manager-core/sh/assume_role/aws_authenticate.sh" >"$dir/aws_authenticate_assume.sh"
  printf '{"USER_IDENTIFIER": "XXX-e2e", "AWS_METHOD": "export"}\n' >"$dir/aws_user_identifier.json"
  out="$(cd "$dir" && HOME="$work/home" PATH="$bin:$PATH" "${E2E_LOGIN_SHELL:-bash}" aws_authenticate_assume.sh test 'printenv AWS_ACCESS_KEY_ID' 2>&1 </dev/null)" ||
    { echo "$out" >&2; echo "the assume-role template failed" >&2; return 1; }
  grep -qx 'ASIAE2EFAKE' <<<"$out" || { echo "$out" | cat -v >&2; echo "the command did not get the assumed credentials" >&2; return 1; }
  # --profile, as the session check: the AWS CLI prefers keys that the shell exports to AWS_PROFILE.
  # --output json: the profile can set text, and jq reads JSON only.
  grep -qx 'aws sts assume-role --profile e2e-assume --role-arn arn:aws:iam::111111111111:role/e2e-role --role-session-name XXX-e2e --output json' "$calls" ||
    { cat -v "$calls" >&2; echo "the stub aws did not get the assume-role call" >&2; return 1; }
  echo "  assume-role template ok (${E2E_LOGIN_SHELL:-bash}): found aws_assume_role.sh in the installed core, read CRLF lines, the command got the credentials"
}

# Checks that a runner's JSON report on stdout parses, and that the core's lines went to stderr instead.
# Usage: e2e_json_report <stdout file> <stderr file>
e2e_json_report() {
  local report="$1" errors="$2"
  node -e '
    const fs = require("fs")
    const [report, errors] = process.argv.slice(1)
    let parsed
    try {
      parsed = JSON.parse(fs.readFileSync(report, "utf8"))
    } catch (err) {
      console.error(`stdout is not a JSON report (${err.message}). Its first line: ${fs.readFileSync(report, "utf8").split("\n")[0].slice(0, 120)}`)
      process.exit(1)
    }
    const passed = parsed.stats?.passes ?? parsed.stats?.expected
    if (!(passed > 0)) { console.error("the JSON report holds no passed test"); process.exit(1) }
    if (!fs.readFileSync(errors, "utf8").includes("Secret loaded correctly")) { console.error("the core printed nothing on stderr"); process.exit(1) }
    console.log(`  ${report}: valid JSON, ${passed} passed; the core printed on stderr`)
  ' "$report" "$errors"
}
