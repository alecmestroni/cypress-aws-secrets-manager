// Runs the login scripts with stub aws and curl commands first on PATH: no AWS account is needed.
const { spawnSync } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')

const coreDir = path.join(__dirname, '..')
const shDir = path.join(coreDir, 'sh')
// Copies of aws_authenticate.sh made up to 2.3.4 download these files from main at every run.
const repoShDir = path.join(coreDir, '..', '..', 'sh')
const STOP_SCRIPTS = {
  sso: path.join(repoShDir, 'sso', 'aws_sso.sh'),
  assume_role: path.join(repoShDir, 'assume_role', 'aws_assume_role.sh')
}
const MAIN = 'https://raw.githubusercontent.com/alecmestroni/cypress-aws-secrets-manager/main/sh'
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
// Serves the file in STUB_SERVE, as raw.githubusercontent.com serves the file on main.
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
let project

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'casm-sh-'))
  project = path.join(tmp, 'project')
  fs.mkdirSync(path.join(tmp, 'bin'))
  fs.writeFileSync(path.join(tmp, 'bin', 'aws'), AWS_STUB, { mode: 0o755 })
  fs.writeFileSync(path.join(tmp, 'bin', 'curl'), CURL_STUB, { mode: 0o755 })
})

afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }))

// Copies a script into the project. "configured" fills the TEST environment, as a user does.
function install(source, name, { configured = false } = {}) {
  let body = fs.readFileSync(source, 'utf8')
  if (configured) {
    for (const line of ['AWS_PROFILE_TEST=""', 'ACCOUNT_ID_TEST=""']) {
      if (!body.includes(line)) throw new Error(`${source} has no ${line} to fill`)
    }
    body = body.replace('AWS_PROFILE_TEST=""', `AWS_PROFILE_TEST="${PROFILE}"`).replace('ACCOUNT_ID_TEST=""', `ACCOUNT_ID_TEST="${ACCOUNT}"`)
  }
  const target = path.join(project, name)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(target, body)
  return target
}

const link = (target, at) => {
  fs.mkdirSync(path.dirname(at), { recursive: true })
  fs.symlinkSync(target, at, 'dir')
}

// npm puts the core in project/node_modules: here a link to this package.
const installCore = () => link(coreDir, path.join(project, 'node_modules', 'aws-secrets-manager-core'))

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

describePosix('sh/sso: aws_authenticate.sh runs the aws_sso.sh of the installed core', () => {
  const template = path.join(shDir, 'sso', 'aws_authenticate.sh')
  const setup = (name = 'aws_authenticate.sh') => {
    installCore()
    return install(template, name, { configured: true })
  }

  it('a valid session skips the login, and the command runs with AWS_PROFILE exported', () => {
    const { code, out, calls } = run([setup(), 'test', 'printenv AWS_PROFILE'], { STUB_ACCOUNT: ACCOUNT })
    expect(out).toContain('AWS SSO session still valid')
    // No curl call: nothing is downloaded.
    expect(calls).toEqual([`aws sts get-caller-identity --query Account --output text --profile ${PROFILE}`])
    expect(out).toMatch(new RegExp(`^${PROFILE}$`, 'm'))
    expect(code).toBe(0)
  })

  it('an expired session logs in with the profile of the environment, then runs the command', () => {
    const { code, out, calls } = run([setup(), 'test', 'echo COMMAND-RAN'])
    expect(out).toContain('AWS SSO session expired, login needed')
    expect(loggedIn(calls)).toEqual([`aws sso login --profile ${PROFILE}`])
    expect(out).toContain('COMMAND-RAN')
    expect(code).toBe(0)
  })

  it('a session on another account counts as expired', () => {
    const { calls } = run([setup(), 'test', 'true'], { STUB_ACCOUNT: '222222222222' })
    expect(loggedIn(calls)).toEqual([`aws sso login --profile ${PROFILE}`])
  })

  it('an environment without a profile stops before the command', () => {
    const { code, out, calls } = run([setup(), 'prod', 'echo COMMAND-RAN'])
    expect(out).toContain('Define AWS_PROFILE_PROD and ACCOUNT_ID_PROD in aws_authenticate.sh')
    expect(out).not.toContain('COMMAND-RAN')
    expect(calls).toEqual([])
    expect(code).toBe(1)
  })

  it('finds the core of the project from a subfolder', () => {
    const { code, out } = run([setup('scripts/aws_authenticate.sh'), 'test', 'echo COMMAND-RAN'], { STUB_ACCOUNT: ACCOUNT })
    expect(out).toContain('COMMAND-RAN')
    expect(code).toBe(0)
  })

  it('finds the core through a wrapper when the package manager hides it, as pnpm does', () => {
    // pnpm keeps the dependencies of a package next to it in its store, outside project/node_modules.
    const store = path.join(project, 'node_modules', '.pnpm', 'cypress-aws-secrets-manager@3.0.0', 'node_modules')
    const wrapper = path.join(store, 'cypress-aws-secrets-manager')
    fs.mkdirSync(wrapper, { recursive: true })
    fs.writeFileSync(path.join(wrapper, 'package.json'), '{"name":"cypress-aws-secrets-manager","version":"3.0.0"}')
    link(coreDir, path.join(store, 'aws-secrets-manager-core'))
    link(wrapper, path.join(project, 'node_modules', 'cypress-aws-secrets-manager'))
    const caller = install(template, 'aws_authenticate.sh', { configured: true })

    const { code, out } = run([caller, 'test', 'echo COMMAND-RAN'], { STUB_ACCOUNT: ACCOUNT })

    expect(out).toContain('AWS SSO session still valid')
    expect(out).toContain('COMMAND-RAN')
    expect(code).toBe(0)
  })

  it('without the core, it stops with the install hint, and downloads nothing', () => {
    const caller = install(template, 'aws_authenticate.sh', { configured: true })
    const { code, out, calls } = run([caller, 'test', 'echo COMMAND-RAN'])
    expect(out).toContain('Cannot find aws-secrets-manager-core')
    expect(out).toContain('npm install --save-dev aws-secrets-manager-core')
    expect(out).not.toContain('COMMAND-RAN')
    expect(calls).toEqual([])
    expect(code).toBe(1)
  })
})

describePosix('sh/assume_role: aws_authenticate.sh runs the aws_assume_role.sh of the installed core', () => {
  const template = path.join(shDir, 'assume_role', 'aws_authenticate.sh')

  it('an unconfigured file stops at the check of the core script, before the command', () => {
    installCore()
    const { code, out } = run([install(template, 'aws_authenticate.sh'), 'test', 'echo COMMAND-RAN'])
    expect(out).toContain("The required variable 'ROLE_NAME' is not defined")
    expect(out).not.toContain('COMMAND-RAN')
    expect(code).toBe(1)
  })

  it('without the core, it stops with the install hint', () => {
    const { code, out } = run([install(template, 'aws_authenticate.sh'), 'test', 'echo COMMAND-RAN'])
    expect(out).toContain('Cannot find aws-secrets-manager-core')
    expect(out).not.toContain('COMMAND-RAN')
    expect(code).toBe(1)
  })
})

describePosix('copies of aws_authenticate.sh made up to 2.3.4 stop, and say how to migrate', () => {
  it.each([
    ['sso', 'sso_aws_authenticate.2.3.4.sh', `${MAIN}/sso/aws_sso.sh`],
    ['assume_role', 'assume_role_aws_authenticate.2.3.4.sh', `${MAIN}/assume_role/aws_assume_role.sh`]
  ])('%s: the copy downloads the stop script, prints the steps, and never runs the command', (kind, fixture, url) => {
    const caller = install(path.join(__dirname, 'fixtures', fixture), 'aws_authenticate.sh')
    const { code, out, calls } = run([caller, 'test', 'echo COMMAND-RAN'], { STUB_SERVE: STOP_SCRIPTS[kind] })
    expect(calls).toEqual([`curl ${url}`])
    expect(out).toContain('no longer supports that')
    expect(out).toContain('MIGRATION.md#login-scripts')
    expect(out).not.toContain('COMMAND-RAN')
    expect(code).toBe(1)
  })

  it('both old paths serve the same file, so one change reaches every copy', () => {
    expect(fs.readFileSync(STOP_SCRIPTS.assume_role, 'utf8')).toBe(fs.readFileSync(STOP_SCRIPTS.sso, 'utf8'))
  })

  it('sourced from an open terminal, the stop script returns, so the terminal stays open', () => {
    const { out } = run(['-i', '-c', 'source "$0"; echo "status=$? STILL-OPEN"', STOP_SCRIPTS.sso])
    expect(out).toContain('status=1 STILL-OPEN')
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
