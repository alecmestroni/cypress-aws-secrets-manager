// Runs the login scripts with stub aws and curl commands first on PATH: no AWS account is needed.
const { spawnSync } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')

const shDir = path.join(__dirname, '..', '..', '..', '..', 'sh')
// The SSO caller as users copied it up to 2.3.4: it downloads aws_sso.sh from main at every run.
const oldSsoCaller = path.join(__dirname, 'fixtures', 'sso_aws_authenticate.2.3.4.sh')
const describePosix = process.platform === 'win32' ? describe.skip : describe
const PROFILE = 'it-profile'
const ACCOUNT = '111111111111'

// Records every call. The SSO session is valid when STUB_ACCOUNT is set.
const AWS_STUB = `#!/bin/bash
echo "aws $*" >> "$STUB_LOG"
case "$1 $2" in
  'sts get-caller-identity')
    [ -n "$STUB_ACCOUNT" ] || { echo 'Error when retrieving token from sso: Token has expired' >&2; exit 255; }
    echo "$STUB_ACCOUNT" ;;
esac
`
// Serves the aws_sso.sh of this branch, as raw.githubusercontent.com will once it is merged.
const CURL_STUB = `#!/bin/bash
while [ $# -gt 0 ]; do
  case "$1" in
    -o) out="$2"; shift 2 ;;
    -*) shift ;;
    *) url="$1"; shift ;;
  esac
done
echo "curl $url" >> "$STUB_LOG"
cp "$STUB_SERVE" "$out"
`

let tmp

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'casm-sh-'))
  fs.mkdirSync(path.join(tmp, 'bin'))
  fs.writeFileSync(path.join(tmp, 'bin', 'aws'), AWS_STUB, { mode: 0o755 })
  fs.writeFileSync(path.join(tmp, 'bin', 'curl'), CURL_STUB, { mode: 0o755 })
})

afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }))

// Copies a script into tmp/project. "configured" fills the TEST environment, as a user does.
function install(source, name, { configured = false } = {}) {
  let body = fs.readFileSync(source, 'utf8')
  if (configured) {
    for (const line of ['AWS_PROFILE_TEST=""', 'ACCOUNT_ID_TEST=""']) {
      if (!body.includes(line)) throw new Error(`${source} has no ${line} to fill`)
    }
    body = body.replace('AWS_PROFILE_TEST=""', `AWS_PROFILE_TEST="${PROFILE}"`).replace('ACCOUNT_ID_TEST=""', `ACCOUNT_ID_TEST="${ACCOUNT}"`)
  }
  const target = path.join(tmp, 'project', name)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(target, body)
  return target
}

// A clean environment: the AWS variables of the developer must not reach the scripts.
function run(args, env = {}) {
  const log = path.join(tmp, 'calls.log')
  const result = spawnSync('bash', args, {
    cwd: tmp,
    encoding: 'utf8',
    env: { PATH: `${path.join(tmp, 'bin')}${path.delimiter}${process.env.PATH}`, HOME: tmp, STUB_LOG: log, ...env }
  })
  const calls = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : []
  return { code: result.status, out: result.stdout + result.stderr, calls }
}

const loggedIn = (calls) => calls.filter((call) => call.startsWith('aws sso login'))

describePosix('sh/sso: aws_authenticate.sh runs the aws_sso.sh next to it', () => {
  const setup = (options) => {
    install(path.join(shDir, 'sso', 'aws_sso.sh'), 'aws_sso.sh')
    return install(path.join(shDir, 'sso', 'aws_authenticate.sh'), 'aws_authenticate.sh', options)
  }

  it('a valid session skips the login, and the command runs with AWS_PROFILE exported', () => {
    const { code, out, calls } = run([setup({ configured: true }), 'test', 'printenv AWS_PROFILE'], { STUB_ACCOUNT: ACCOUNT })
    expect(out).toContain('AWS SSO session still valid')
    expect(calls).toEqual([`aws sts get-caller-identity --query Account --output text --profile ${PROFILE}`])
    expect(out).toMatch(new RegExp(`^${PROFILE}$`, 'm'))
    expect(code).toBe(0)
  })

  it('an expired session logs in with the profile of the environment, then runs the command', () => {
    const { code, out, calls } = run([setup({ configured: true }), 'test', 'echo COMMAND-RAN'])
    expect(out).toContain('AWS SSO session expired, login needed')
    expect(loggedIn(calls)).toEqual([`aws sso login --profile ${PROFILE}`])
    expect(out).toContain('COMMAND-RAN')
    expect(code).toBe(0)
  })

  it('a session on another account counts as expired', () => {
    const { calls } = run([setup({ configured: true }), 'test', 'true'], { STUB_ACCOUNT: '222222222222' })
    expect(loggedIn(calls)).toEqual([`aws sso login --profile ${PROFILE}`])
  })

  it('an environment without a profile stops before the command', () => {
    const { code, out, calls } = run([setup({ configured: true }), 'prod', 'echo COMMAND-RAN'])
    expect(out).toContain('Define AWS_PROFILE_PROD and ACCOUNT_ID_PROD in aws_authenticate.sh')
    expect(out).not.toContain('COMMAND-RAN')
    expect(calls).toEqual([])
    expect(code).toBe(1)
  })

  it('without aws_sso.sh next to it, it stops with a hint and downloads nothing', () => {
    const caller = install(path.join(shDir, 'sso', 'aws_authenticate.sh'), 'aws_authenticate.sh', { configured: true })
    const { code, out, calls } = run([caller, 'test', 'echo COMMAND-RAN'])
    expect(out).toContain('aws_sso.sh not found next to aws_authenticate.sh')
    expect(out).not.toContain('COMMAND-RAN')
    expect(calls).toEqual([])
    expect(code).toBe(1)
  })
})

describePosix('sh/sso: an aws_authenticate.sh copied up to 2.3.4 runs the aws_sso.sh of main', () => {
  // Those copies download aws_sso.sh from main at every run, so a merge changes their login at once.
  const serve = { STUB_SERVE: path.join(shDir, 'sso', 'aws_sso.sh') }
  const url = 'https://raw.githubusercontent.com/alecmestroni/cypress-aws-secrets-manager/main/sh/sso/aws_sso.sh'

  it('a configured copy logs in with its own profile, then runs the command', () => {
    const caller = install(oldSsoCaller, 'aws_authenticate.sh', { configured: true })
    const { out, calls } = run([caller, 'test', 'echo COMMAND-RAN'], serve)
    expect(calls[0]).toBe(`curl ${url}`)
    expect(loggedIn(calls)).toEqual([`aws sso login --profile ${PROFILE}`])
    expect(out).toContain('COMMAND-RAN')
  })

  it('a configured copy with a valid session skips the login', () => {
    const caller = install(oldSsoCaller, 'aws_authenticate.sh', { configured: true })
    const { out, calls } = run([caller, 'test', 'echo COMMAND-RAN'], { ...serve, STUB_ACCOUNT: ACCOUNT })
    expect(out).toContain('AWS SSO session still valid')
    expect(loggedIn(calls)).toEqual([])
    expect(out).toContain('COMMAND-RAN')
  })

  it('an unconfigured copy prints the hint, and runs the command as it always did', () => {
    const caller = install(oldSsoCaller, 'aws_authenticate.sh')
    const { out, calls } = run([caller, 'test', 'echo COMMAND-RAN'], serve)
    expect(out).toContain('Define AWS_PROFILE_TEST and ACCOUNT_ID_TEST in aws_authenticate.sh')
    expect(loggedIn(calls)).toEqual([])
    // The old copy ignores a failed source: only the new aws_authenticate.sh stops here.
    expect(out).toContain('COMMAND-RAN')
  })
})

describePosix('sh/assume_role: aws_assume_role.sh', () => {
  // The functions only: the lines from the start marker on run the whole login.
  function functions() {
    const script = fs.readFileSync(path.join(shDir, 'assume_role', 'aws_assume_role.sh'), 'utf8')
    const start = script.indexOf('# Start of the script')
    if (start === -1) throw new Error('aws_assume_role.sh has no "# Start of the script" marker')
    const file = path.join(tmp, 'functions.sh')
    fs.writeFileSync(file, script.slice(0, start))
    return file
  }

  it('set_environment reads the profile and the account of the environment', () => {
    const { out } = run(['-c', 'source "$0" test; AWS_PROFILE_TEST=p; ACCOUNT_ID_TEST=1; set_environment; echo "$AWS_PROFILE $ACCOUNT_ID"', functions()])
    expect(out.trim()).toBe('p 1')
  })

  it('set_environment never runs the environment name as a command', () => {
    // ENV is set after the source, so the payload does not depend on the upper-casing of $1.
    run(['-c', `source "$0" test; ENV='x;touch pwned'; set_environment`, functions()])
    expect(fs.readdirSync(tmp).map((name) => name.toLowerCase())).not.toContain('pwned')
  })

  // The file holds what export_credentials writes; ACCOUNT_ID is the account the role must reach.
  function validCredentials({ expiresIn, account = ACCOUNT }) {
    fs.mkdirSync(path.join(tmp, '.aws'), { recursive: true })
    const expiration = Math.floor(Date.now() / 1000) + expiresIn
    const lines = ['[default]', 'aws_access_key_id = AKIAEXAMPLE', 'aws_secret_access_key = example', 'aws_session_token = example']
    lines.push(`aws_credentials_expiration = ${expiration}`, `aws_account_id = ${account}`, '')
    fs.writeFileSync(path.join(tmp, '.aws', 'credentials'), lines.join('\n'))
    const check = `source "$0" test; AWS_METHOD=credentials; ACCOUNT_ID=${ACCOUNT}; valid_credentials; echo "exit=$?"`
    return run(['-c', check, functions()]).out
  }

  it('valid_credentials reads the expiration and the account from ~/.aws/credentials', () => {
    const out = validCredentials({ expiresIn: 3600 })
    expect(out).toContain('Time remaining until credential expiration')
    expect(out).toContain('exit=0')
  })

  it('valid_credentials refuses expired credentials, and credentials of another account', () => {
    expect(validCredentials({ expiresIn: -60 })).toContain('exit=1')
    expect(validCredentials({ expiresIn: 3600, account: '222222222222' })).toContain('exit=1')
  })
})
