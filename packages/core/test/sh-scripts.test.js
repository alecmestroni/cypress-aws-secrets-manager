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
const INJECTED_NAME = "TEST[$($'\\164\\157\\165\\143\\150' PWNED)]"
const ACCOUNT = '111111111111'
// The 2.3.4 README started the template with sh: dash on Debian, Ubuntu and WSL, bash in POSIX mode on macOS.
const SH_SHELLS = ['sh', ...(spawnSync('dash', ['-c', 'true']).status === 0 ? ['dash'] : [])]

// Records every call. The SSO session is valid when STUB_ACCOUNT is set.
const AWS_STUB = `#!/bin/bash
echo "aws $*" >> "$STUB_LOG"
case "$1 $2" in
  'sts get-caller-identity')
    [ -n "$STUB_ACCOUNT" ] || { echo 'Error when retrieving token from sso: Token has expired' >&2; exit 255; }
    echo "$STUB_ACCOUNT" ;;
  'sso login')
    [ -z "$STUB_LOGIN_OUTPUT" ] || printf '%s\\n' "$STUB_LOGIN_OUTPUT"
    exit "\${STUB_LOGIN_STATUS:-0}" ;;
  'sts assume-role')
    [ -z "$STUB_ARGS" ] || printf '[%s]' "$@" > "$STUB_ARGS"
    # STUB_PROFILE_OUTPUT=text answers as a profile with output = text does, unless the call asks for JSON.
    if [ "$STUB_PROFILE_OUTPUT" = text ] && [[ " $* " != *' --output json '* ]]; then
      printf 'ASSUMEDROLEUSER\tarn:aws:sts::%s:assumed-role/r/s\tAROASTUB:s\nCREDENTIALS\tAKIANEW\t2099-01-01T00:00:00Z\tnew-secret\tnew-token\n' "$STUB_ACCOUNT"
      exit 0
    fi
    [ -z "$STUB_STS" ] || printf '%s' "$STUB_STS" ;;
  'configure list-profiles')
    [ -z "$STUB_PROFILES" ] || echo "$STUB_PROFILES" ;;
  '--version ')
    # STUB_AWS_VERSION=1 answers as AWS CLI 1.
    if [ "$STUB_AWS_VERSION" = 1 ]; then echo 'aws-cli/1.29.62 Python/3.11.6 Darwin/25.6.0 botocore/1.31.62'
    else echo 'aws-cli/2.17.0 Python/3.12.6 Linux/6.8 exe/x86_64'; fi ;;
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
// Records every call, and runs nothing as root.
const SUDO_STUB = '#!/bin/bash\necho "sudo $*" >> "$STUB_LOG"\n'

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
function run(args, env = {}, shell = 'bash') {
  const log = path.join(tmp, 'calls.log')
  const result = spawnSync(shell, args, {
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

  it('a valid session skips the login on Windows too, where the AWS CLI ends each line with CRLF', () => {
    const { out, calls } = run([setup(), 'test', 'echo COMMAND-RAN'], { STUB_ACCOUNT: `${ACCOUNT}\r` })
    expect(out).toContain('AWS SSO session still valid')
    expect(loggedIn(calls)).toEqual([])
    expect(out).toContain('COMMAND-RAN')
  })

  it('an expired session logs in with the profile of the environment, then runs the command', () => {
    const { code, out, calls } = run([setup(), 'test', 'echo COMMAND-RAN'])
    expect(out).toContain('AWS SSO session expired, login needed')
    expect(loggedIn(calls)).toEqual([`aws sso login --profile ${PROFILE}`])
    expect(out).toContain('COMMAND-RAN')
    expect(code).toBe(0)
  })

  it.each(SH_SHELLS)('started with %s, as the 2.3.4 README showed, it logs in, then runs the command', (shell) => {
    const { code, out, calls } = run([setup(), 'test', 'echo COMMAND-RAN'], {}, shell)
    expect(loggedIn(calls)).toEqual([`aws sso login --profile ${PROFILE}`])
    expect(out).toContain('COMMAND-RAN')
    expect(code).toBe(0)
  })

  // A login cannot change the account of a profile: a wrong ACCOUNT_ID_<ENV> stops the run.
  it('a session on another account stops with the profile, the variable and both accounts, and logs in nowhere', () => {
    const { code, out, calls } = run([setup(), 'test', 'echo COMMAND-RAN'], { STUB_ACCOUNT: '222222222222' })
    expect(loggedIn(calls)).toEqual([])
    expect(out).not.toContain('COMMAND-RAN')
    for (const text of [PROFILE, 'ACCOUNT_ID_TEST', ACCOUNT, '222222222222']) expect(out).toContain(text)
    expect(code).toBe(1)
  })

  it('a login that ends on another account stops too, and the command never runs', () => {
    // The first sts call fails (expired). After the login, it answers another account.
    const stub = `#!/bin/bash
echo "aws $*" >> "$STUB_LOG"
case "$1 $2" in
  'sts get-caller-identity') [ -f "$STUB_LOG.login" ] && echo 222222222222 || exit 255 ;;
  'sso login') touch "$STUB_LOG.login" ;;
esac
`
    fs.writeFileSync(path.join(tmp, 'bin', 'aws'), stub, { mode: 0o755 })
    const { code, out, calls } = run([setup(), 'test', 'echo COMMAND-RAN'])
    expect(loggedIn(calls)).toHaveLength(1)
    expect(out).not.toContain('COMMAND-RAN')
    for (const text of [PROFILE, 'ACCOUNT_ID_TEST', ACCOUNT, '222222222222']) expect(out).toContain(text)
    expect(code).toBe(1)
  })

  // Only an account ID can stop the run. Any other answer is no answer: the script logs in, as 1.0.2 did.
  it.each([
    ['an empty answer', ''],
    ['an answer that is no account ID', '"111111111111"']
  ])('%s from the AWS CLI is no account: the script logs in, then runs the command', (_, answer) => {
    const stub = `#!/bin/bash
echo "aws $*" >> "$STUB_LOG"
[ "$1 $2" = 'sts get-caller-identity' ] && printf '%s\\n' '${answer}'
exit 0
`
    fs.writeFileSync(path.join(tmp, 'bin', 'aws'), stub, { mode: 0o755 })
    const { code, out, calls } = run([setup(), 'test', 'echo COMMAND-RAN'])
    expect(loggedIn(calls)).toEqual([`aws sso login --profile ${PROFILE}`])
    expect(out).not.toContain('reaches account')
    expect(out).toContain('COMMAND-RAN')
    expect(code).toBe(0)
  })

  it('the command never sees AWS_AUTHENTICATE_BASH, and a nested copy started with dash still restarts with bash', () => {
    if (!SH_SHELLS.includes('dash')) return
    const caller = setup()
    // An old copy of the template does not unset the variable: the helper must.
    fs.writeFileSync(caller, fs.readFileSync(caller, 'utf8').replace(/^unset AWS_AUTHENTICATE_BASH$/m, ''))
    const { code, out } = run([caller, 'test', `dash ${caller} test true`], { STUB_ACCOUNT: ACCOUNT }, 'dash')
    expect(out).not.toMatch(/Bad substitution|not found/)
    expect(code).toBe(0)
  })

  it('an environment without a profile stops before the command', () => {
    const { code, out, calls } = run([setup(), 'prod', 'echo COMMAND-RAN'])
    expect(out).toContain('Define AWS_PROFILE_PROD and ACCOUNT_ID_PROD in aws_authenticate.sh')
    expect(out).not.toContain('COMMAND-RAN')
    expect(calls).toEqual([])
    expect(code).toBe(1)
  })

  it('an environment name that is not a plain name stops at once, and runs nothing that it holds', () => {
    // bash evaluates the subscript of an array name in ${!name}. The octal escapes spell touch, and survive the upper-casing.
    const { code, out, calls } = run([setup(), INJECTED_NAME, 'echo COMMAND-RAN'], { STUB_ACCOUNT: ACCOUNT })
    expect(fs.readdirSync(tmp)).not.toContain('PWNED')
    expect(out).toContain('Invalid environment name')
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

  it('an environment name that is not a plain name stops at once, and runs nothing that it holds', () => {
    installCore()
    const caller = install(template, 'aws_authenticate.sh', { configured: true })
    fs.writeFileSync(caller, fs.readFileSync(caller, 'utf8').replace('ROLE_NAME=""', 'ROLE_NAME="it-role"'))
    // bash evaluates the subscript of an array name in ${!name}. The octal escapes spell touch, and survive the upper-casing.
    const { code, out } = run([caller, INJECTED_NAME, 'echo COMMAND-RAN'], { STUB_ACCOUNT: ACCOUNT })
    expect(fs.readdirSync(tmp)).not.toContain('PWNED')
    expect(out).toContain('Invalid environment name')
    expect(out).not.toContain('COMMAND-RAN')
    expect(code).toBe(1)
  })

  // The whole template, with a saved method and a valid SSO session: the command is what the script hands the keys to.
  function runTemplate({ method, env = {}, command, shell = 'bash' }) {
    installCore()
    const caller = install(template, 'aws_authenticate.sh', { configured: true })
    fs.writeFileSync(caller, fs.readFileSync(caller, 'utf8').replace('ROLE_NAME=""', 'ROLE_NAME="it-role"'))
    fs.writeFileSync(path.join(project, 'aws_user_identifier.json'), JSON.stringify({ USER_IDENTIFIER: 'XXXalice', AWS_METHOD: method }))
    const sts = { Credentials: { AccessKeyId: 'AKIANEW', SecretAccessKey: 'new-secret', SessionToken: 'new-token' }, AssumedRoleUser: { Arn: `arn:aws:sts::${ACCOUNT}:assumed-role/it-role/s` } }
    return run([caller, 'test', command], { STUB_ACCOUNT: ACCOUNT, STUB_PROFILES: PROFILE, STUB_STS: JSON.stringify(sts), ...env }, shell)
  }

  // The AWS SDK for JavaScript v3 uses a profile before the role keys, so the command must not see one.
  it.each(['export', 'credentials'])('the %s method hides AWS_PROFILE and AWS_DEFAULT_PROFILE from the command, and still uses the profile itself', (method) => {
    const env = { AWS_PROFILE: 'my-dev-profile', AWS_DEFAULT_PROFILE: 'my-default-profile', STUB_ACCOUNT: '222222222222' }
    // The command is `env`: it lists what the command sees.
    const { code, out, calls } = runTemplate({ method, env, command: 'env' })
    expect(out).not.toMatch(/^AWS_(DEFAULT_)?PROFILE=/m)
    expect(/^AWS_ACCESS_KEY_ID=AKIANEW$/m.test(out)).toBe(method === 'export')
    expect(calls.filter((call) => call.startsWith('aws sts assume-role'))[0]).toContain(`--profile ${PROFILE}`)
    expect(code).toBe(0)
  })

  // A child process cannot set the variables of its terminal: the text must not say so.
  it('the method menu says that export keys reach the command of this run only', () => {
    const script = fs.readFileSync(path.join(shDir, 'assume_role', 'aws_assume_role.sh'), 'utf8')
    expect(script).not.toContain('for the current terminal session')
    expect(script).not.toContain('lost when the terminal session ends')
    expect(script).toContain('They reach only the command of this run')
  })

  it('the credentials method on a first run prints no grep error and no red cross', () => {
    const { code, out } = runTemplate({ method: 'credentials', command: 'true' })
    expect(out).not.toContain('grep:')
    expect(out).not.toContain('No such file')
    expect(out).not.toContain('Missing AWS credentials in file')
    expect(code).toBe(0)
  })

  // The AWS SDK and CLI read the key variables before the shared files.
  it.each(['credentials', 'export'])('the %s method gives the command its own keys, never the static keys of the shell', (method) => {
    const env = { AWS_ACCESS_KEY_ID: 'AKIAFAKEFAKEFAKE0000', AWS_SECRET_ACCESS_KEY: 'fake-static', AWS_SESSION_TOKEN: 'fake-static-token' }
    const { code, out } = runTemplate({ method, env, command: 'env' })
    expect(out).not.toMatch(/^AWS_ACCESS_KEY_ID=AKIAFAKE/m)
    expect(out).not.toContain('fake-static')
    expect(/^AWS_ACCESS_KEY_ID=AKIANEW$/m.test(out)).toBe(method === 'export')
    if (method === 'credentials') expect(out).toContain('static AWS keys')
    expect(code).toBe(0)
  })

  it('the command never sees AWS_AUTHENTICATE_BASH after a dash start', () => {
    if (!SH_SHELLS.includes('dash')) return
    const { out } = runTemplate({ method: 'credentials', command: 'env', shell: 'dash' })
    expect(out).not.toContain('AWS_AUTHENTICATE_BASH')
  })

  it('AWS CLI 1 stops with the version found and the install page', () => {
    const { code, out } = runTemplate({ method: 'export', command: 'echo COMMAND-RAN', env: { STUB_AWS_VERSION: '1' } })
    expect(out).toContain('AWS CLI version 2 is required')
    expect(out).toContain('1.29.62')
    expect(out).toContain('https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html')
    expect(out).not.toContain('COMMAND-RAN')
    expect(code).toBe(1)
  })

  // Review of 1.0.3: the status of the check went through `||`, so the general line followed the reason.
  it('AWS CLI 1 prints its reason only, without "Unable to install prerequisites."', () => {
    const { out } = runTemplate({ method: 'export', command: 'echo COMMAND-RAN', env: { STUB_AWS_VERSION: '1' } })
    expect(out).toContain('AWS CLI version 2 is required')
    expect(out).not.toContain('Unable to install prerequisites.')
  })

  // Review of 1.0.4: aws configure sso asks for an output format. With text, jq read nothing: the script wrote empty
  // keys, said that the login worked and ran the command.
  it.each(['credentials', 'export'])('the %s method gets the keys of the role when the profile sets output = text', (method) => {
    const { code, out, calls } = runTemplate({ method, command: 'env', env: { STUB_PROFILE_OUTPUT: 'text' } })
    expect(calls.filter((call) => call.startsWith('aws sts assume-role'))[0]).toMatch(/ --output json$/)
    expect(out).not.toContain('jq:')
    if (method === 'export') expect(out).toMatch(/^AWS_ACCESS_KEY_ID=AKIANEW$/m)
    else expect(fs.readFileSync(path.join(tmp, '.aws', 'credentials'), 'utf8')).toContain('aws_access_key_id = AKIANEW\n')
    expect(code).toBe(0)
  })

  // The upgrade: the file that 1.0.4 wrote with output = text has empty keys and no account ID, with an expiration
  // date one hour away. The next run must not take it as valid.
  it('the credentials method replaces the empty keys that 1.0.4 wrote, at the next run', () => {
    const expiration = Math.floor(Date.now() / 1000) + 3600
    fs.mkdirSync(path.join(tmp, '.aws'), { recursive: true })
    const empty = ['[default]', 'aws_access_key_id = ', 'aws_secret_access_key = ', 'aws_session_token = ', `aws_credentials_expiration = ${expiration}`, 'aws_account_id = ']
    fs.writeFileSync(path.join(tmp, '.aws', 'credentials'), empty.join('\n') + '\n')
    const { code, out, calls } = runTemplate({ method: 'credentials', command: 'echo COMMAND-RAN', env: { STUB_PROFILE_OUTPUT: 'text' } })
    expect(calls.filter((call) => call.startsWith('aws sts assume-role'))).toHaveLength(1)
    expect(fs.readFileSync(path.join(tmp, '.aws', 'credentials'), 'utf8')).toContain('aws_access_key_id = AKIANEW\n')
    expect(out).toContain('COMMAND-RAN')
    expect(code).toBe(0)
  })

  // Review of 1.0.3: the SSO profile can be in another account than the role. Its valid session needs no login.
  it('a valid session of a profile in another account logs in nowhere, assumes the role and runs the command', () => {
    const { code, out, calls } = runTemplate({ method: 'export', command: 'echo COMMAND-RAN', env: { STUB_ACCOUNT: '222222222222' } })
    expect(loggedIn(calls)).toEqual([])
    expect(out).not.toContain('AWS SSO session expired')
    expect(out).toContain(`Session of profile ${PROFILE} still valid`)
    expect(calls.filter((call) => call.startsWith('aws sts assume-role'))).toHaveLength(1)
    expect(out).toContain('COMMAND-RAN')
    expect(code).toBe(0)
  })

  // Guard: an answer that is no account ID still logs in, as in 1.0.3.
  it('an answer that is no account ID logs in, then runs the command', () => {
    const { code, out, calls } = runTemplate({ method: 'export', command: 'echo COMMAND-RAN', env: { STUB_ACCOUNT: '12345' } })
    expect(loggedIn(calls)).toEqual([`aws sso login --profile ${PROFILE}`])
    expect(out).toContain('COMMAND-RAN')
    expect(code).toBe(0)
  })

  // The exit status of aws sso login was lost, so the script went on to assume the role.
  it('a failed SSO login stops the script with the login error, before any assume-role call', () => {
    const { code, out, calls } = runTemplate({ method: 'export', command: 'echo COMMAND-RAN', env: { STUB_ACCOUNT: '', STUB_LOGIN_STATUS: '1', STUB_LOGIN_OUTPUT: 'login refused' } })
    expect(out).toContain('AWS SSO login failed.')
    expect(out).not.toContain("Assuming role 'it-role' failed.")
    expect(calls.filter((call) => call.startsWith('aws sts assume-role'))).toEqual([])
    expect(out).not.toContain('COMMAND-RAN')
    expect(code).toBe(1)
  })

  // valid_credentials hid the exported values with empty locals, so the script assumed the role again.
  it('the export method reuses the valid credentials of the environment, and calls no assume-role', () => {
    const expiration = String(Math.floor(Date.now() / 1000) + 3000)
    const env = { AWS_ACCESS_KEY_ID: 'AKIAKEEP', AWS_SECRET_ACCESS_KEY: 'keep', AWS_SESSION_TOKEN: 'keep', AWS_CREDENTIALS_EXPIRATION: expiration, AWS_ACCOUNT_ID: ACCOUNT }
    const { code, out, calls } = runTemplate({ method: 'export', command: 'env', env })
    expect(out).toContain('Time remaining until credential expiration')
    expect(out).not.toContain('Missing AWS credentials in environment.')
    expect(calls.filter((call) => call.startsWith('aws sts assume-role'))).toEqual([])
    expect(out).toMatch(/^AWS_ACCESS_KEY_ID=AKIAKEEP$/m)
    expect(code).toBe(0)
  })

  it.each(SH_SHELLS)('started with %s, as the 2.3.4 README showed, it runs the core script with bash', (shell) => {
    installCore()
    const { code, out } = run([install(template, 'aws_authenticate.sh'), 'test', 'echo COMMAND-RAN'], {}, shell)
    expect(out).toContain("The required variable 'ROLE_NAME' is not defined")
    expect(out).not.toMatch(/syntax error/i)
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

  // The expiration is in seconds: 125 minutes left must not print as 5.
  it('valid_credentials prints the real number of minutes left, not the minutes modulo one hour', () => {
    expect(validCredentials({ expiresIn: 125 * 60 + 30 })).toContain('expiration: 125 minutes')
  })

  it('valid_credentials refuses expired credentials, and credentials of another account', () => {
    expect(validCredentials({ expiresIn: -60 })).toContain('exit=1')
    expect(validCredentials({ expiresIn: 3600, account: '222222222222' })).toContain('exit=1')
  })

  it('keeps aws_user_identifier.json in the folder that AWS_USER_ID_DIR names', () => {
    const dir = path.join(tmp, 'project')
    const script = `source "$0" test; AWS_USER_ID_FILE_NAME=aws_user_identifier.json; AWS_USER_ID_DIR="$1"; set_aws_user_identifier_file; echo "$AWS_USER_ID_FILE_PATH"`
    const { out } = run(['-c', script, functions(), dir])
    expect(out.trim()).toBe(path.join(dir, 'aws_user_identifier.json'))
    expect(fs.existsSync(path.join(dir, 'aws_user_identifier.json'))).toBe(true)
  })

  // What export_credentials gets from `aws sts assume-role`.
  const STS_OUTPUT = JSON.stringify({
    Credentials: { AccessKeyId: 'AKIANEW', SecretAccessKey: 'new-secret', SessionToken: 'new-token' },
    AssumedRoleUser: { Arn: `arn:aws:sts::${ACCOUNT}:assumed-role/role/session` }
  })

  // On Windows the AWS CLI ends each line with CRLF, and so does a native jq.exe in Git Bash.
  const crlfJq = () => {
    const realJq = spawnSync('bash', ['-c', 'command -v jq'], { encoding: 'utf8' }).stdout.trim()
    fs.writeFileSync(path.join(tmp, 'bin', 'jq'), `#!/bin/bash\nset -o pipefail\n"${realJq}" "$@" | awk '{ printf "%s\\r\\n", $0 }'\n`, { mode: 0o755 })
  }
  const listProfiles = (lines, eol = '\\r\\n') =>
    fs.writeFileSync(path.join(tmp, 'bin', 'aws'), `#!/bin/bash\nprintf '%s${eol}' ${lines.map((line) => `'${line}'`).join(' ')}\n`, { mode: 0o755 })
  const checkProfile = (profile) => run(['-c', `source "$0" test; AWS_PROFILE_TEST='${profile}'; check_aws_profiles TEST; echo "rc=$?"`, functions()]).out

  it('finds the profile in the list of the AWS CLI on Windows, whose lines end with CRLF', () => {
    listProfiles(['default', PROFILE])
    expect(checkProfile(PROFILE)).toContain('rc=0')
  })

  it('compares the profile name as text, not as a pattern', () => {
    listProfiles(['default', 'team-dev'], '\\n')
    expect(checkProfile('team.dev')).toContain('rc=1')
  })

  it('reads the saved identifier and method without the CR of a native jq.exe', () => {
    crlfJq()
    const file = path.join(tmp, 'id.json')
    fs.writeFileSync(file, '{"USER_IDENTIFIER": "xxx-it", "AWS_METHOD": "export"}\n')
    const script = 'source "$0" test; AWS_USER_ID_FILE_PATH="$1"; read_session_user; read_aws_method; printf "[%s]" "$SESSION_USER" "$AWS_METHOD"'
    expect(run(['-c', script, functions(), file]).out).toBe('[xxx-it][export]')
  })

  it('exports the assumed credentials without the CR of a native jq.exe', () => {
    crlfJq()
    const script = `source "$0" test; AWS_METHOD=export; AWS_STS_OUTPUT='${STS_OUTPUT}'; export_credentials >/dev/null; printf '[%s]' "$AWS_ACCESS_KEY_ID" "$AWS_SESSION_TOKEN" "$AWS_ACCOUNT_ID"`
    expect(run(['-c', script, functions()]).out).toBe(`[AKIANEW][new-token][${ACCOUNT}]`)
  })

  it('ignores a saved method that is neither credentials nor export, so the script asks for it', () => {
    const file = path.join(tmp, 'id.json')
    fs.writeFileSync(file, '{"USER_IDENTIFIER": "xxx-it", "AWS_METHOD": "exports"}\n')
    const script = 'source "$0" test; AWS_USER_ID_FILE_PATH="$1"; read_aws_method; printf "[%s]" "$AWS_METHOD"'
    expect(run(['-c', script, functions(), file]).out).toBe('[]')
  })

  it('a role step that cannot export the credentials fails, and never reports success', () => {
    const script = `source "$0" test; ACCOUNT_ID=${ACCOUNT}; ROLE_NAME=it-role; SESSION_USER=xxx-it; AWS_METHOD=exports; assume_role_and_save_credentials; echo "rc=$?"`
    expect(run(['-c', script, functions()]).out).toContain('rc=1')
  })

  // Review of 1.0.4: an answer without credentials gave empty keys or the word null, and the script reported success.
  it.each([
    ['the text form of a profile with output = text', `CREDENTIALS\tAKIANEW\t2099-01-01T00:00:00Z\tnew-secret\tnew-token`],
    ['an answer without credentials', '{}'],
    ['an empty session token', JSON.stringify({ ...JSON.parse(STS_OUTPUT), Credentials: { AccessKeyId: 'AKIANEW', SecretAccessKey: 'new-secret', SessionToken: '' } })],
    ['an answer without the role ARN', JSON.stringify({ Credentials: JSON.parse(STS_OUTPUT).Credentials })]
  ])('export_credentials stops on %s, and writes and exports nothing', (_, answer) => {
    for (const method of ['credentials', 'export']) {
      const script = `source "$0" test; AWS_METHOD=${method}; export_credentials; echo "rc=$?"; printf '[%s]' "\${AWS_ACCESS_KEY_ID-unset}"`
      const { out } = run(['-c', script, functions()], { AWS_STS_OUTPUT: answer })
      expect(out).toContain('rc=1')
      expect(out).toContain('holds no credentials. Nothing was written or exported.')
      expect(out).toContain('[unset]')
      expect(out).not.toContain('jq:')
      expect(fs.existsSync(path.join(tmp, '.aws', 'credentials'))).toBe(false)
    }
  })

  it('export_credentials replaces the [default] profile and keeps every other profile', () => {
    const file = path.join(tmp, '.aws', 'credentials')
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const before = ['[work]', 'aws_access_key_id = AKIAWORK', 'aws_secret_access_key = work', '', '[default]', 'aws_access_key_id = AKIAOLD']
    before.push('aws_secret_access_key = old', '', '[other]', 'aws_access_key_id = AKIAOTHER', '')
    fs.writeFileSync(file, before.join('\n'), { mode: 0o600 })

    const { out } = run(['-c', 'source "$0" test; AWS_METHOD=credentials; export_credentials; echo "exit=$?"', functions()], { AWS_STS_OUTPUT: STS_OUTPUT })

    expect(out).toContain('exit=0')
    const text = fs.readFileSync(file, 'utf8')
    expect(text).toContain('[work]\naws_access_key_id = AKIAWORK\naws_secret_access_key = work')
    expect(text).toContain('[other]\naws_access_key_id = AKIAOTHER')
    expect(text).toContain('[default]\naws_access_key_id = AKIANEW\naws_secret_access_key = new-secret\naws_session_token = new-token')
    expect(text).not.toContain('AKIAOLD')
    expect(text.match(/^\[default\]$/gm)).toHaveLength(1)
    expect(fs.statSync(file).mode & 0o777).toBe(0o600)
  })

  it('export_credentials creates ~/.aws/credentials, readable by its owner only, and valid_credentials accepts it', () => {
    const write = run(['-c', 'source "$0" test; AWS_METHOD=credentials; export_credentials; echo "exit=$?"', functions()], { AWS_STS_OUTPUT: STS_OUTPUT })
    expect(write.out).toContain('exit=0')
    const file = path.join(tmp, '.aws', 'credentials')
    expect(fs.statSync(file).mode & 0o777).toBe(0o600)
    const check = run(['-c', `source "$0" test; AWS_METHOD=credentials; ACCOUNT_ID=${ACCOUNT}; valid_credentials; echo "exit=$?"`, functions()])
    expect(check.out).toContain('exit=0')
  })

  it.each([
    ['a device code in eu-west-1', 'gio: https://device.sso.eu-west-1.amazonaws.com/?user_code=ABCD-EFGH: Operation not supported'],
    ['a device code in us-east-1', 'gio: https://device.sso.us-east-1.amazonaws.com/?user_code=ABCD-EFGH: Operation not supported'],
    ['the authorization page of a newer AWS CLI', 'gio: https://oidc.ap-southeast-2.amazonaws.com/authorize?response_type=code&client_id=x: Operation not supported'],
    ['xdg-open', 'xdg-open: no method available for opening https://device.sso.us-west-2.amazonaws.com/']
  ])('browser_open_failed sees that the browser did not open for %s', (_, line) => {
    const { out } = run(['-c', 'source "$0" test; browser_open_failed "$1" && echo YES || echo NO', functions(), line])
    expect(out.trim()).toBe('YES')
  })

  it('browser_open_failed ignores an ordinary line', () => {
    const { out } = run(['-c', 'source "$0" test; browser_open_failed "$1" && echo YES || echo NO', functions(), 'Successfully logged into Start URL'])
    expect(out.trim()).toBe('NO')
  })

  // The template fills USER_IDENTIFIER with its prefixes or its suffixes. The prompt reads the identifier from stdin.
  const PREFIXES = 'USER_IDENTIFIER_PREFIX=("XXX" "YYY"); USER_IDENTIFIER=("${USER_IDENTIFIER_PREFIX[@]}")'
  const SUFFIXES = 'USER_IDENTIFIER_SUFFIX=("@acme.com"); USER_IDENTIFIER=("${USER_IDENTIFIER_SUFFIX[@]}")'
  const prompt = (identifiers, input) =>
    run(['-c', `source "$0" test; ${identifiers}; prompt_for_session_user <<< "$1"; echo "rc=$? user=$SESSION_USER"`, functions(), input]).out
  const validate = (identifiers, user) =>
    run(['-c', `source "$0" test; ${identifiers}; SESSION_USER="$1"; validate_session_user; echo "rc=$?"`, functions(), user]).out.trim()

  it('the prompt accepts an identifier that starts with a prefix of the template, in any case', () => {
    expect(prompt(PREFIXES, 'XXX123')).toContain('rc=0 user=XXX123')
    expect(prompt(PREFIXES, 'yyy-john')).toContain('rc=0 user=yyy-john')
  })

  it('a saved identifier that ends with the suffix is valid, so the script does not ask for it at each run', () => {
    expect(validate(SUFFIXES, 'John@ACME.com')).toBe('rc=0')
    expect(validate(SUFFIXES, 'john@acme.com.evil.io')).toBe('rc=1')
  })

  it('reads a prefix as text, not as a pattern', () => {
    expect(validate('USER_IDENTIFIER_PREFIX=("a.b"); USER_IDENTIFIER=("${USER_IDENTIFIER_PREFIX[@]}")', 'axb-john')).toBe('rc=1')
  })

  it('in suffix mode, the prompt says that the identifier must end with a suffix', () => {
    const out = prompt(SUFFIXES, 'john@other.com')
    expect(out).toContain('It must end with one of: @acme.com.')
    expect(out).toContain('rc=1')
  })

  // A stub node prints the version. The stub curl records each download. A "y" answers any question.
  const checkNode = (version) => {
    fs.writeFileSync(path.join(tmp, 'bin', 'node'), `#!/bin/bash\necho v${version}\n`, { mode: 0o755 })
    return run(['-c', 'source "$0" test; check_node <<< y; echo "rc=$?"', functions()])
  }
  const downloads = (calls) => calls.filter((call) => call.startsWith('curl'))

  it('an old Node gives a warning, and the script installs nothing, even after a yes', () => {
    const { out, calls } = checkNode('20.11.0')
    expect(out).toContain('Node.js 20.11.0 is older than 22.')
    expect(out).not.toContain('(y/n)')
    expect(downloads(calls)).toEqual([])
    expect(out).toContain('rc=1')
  })

  it.each(['22.14.0', '24.0.0', '100.0.0'])('check_node accepts Node %s', (version) => {
    const { out } = checkNode(version)
    expect(out).not.toContain('older than 22')
    expect(out).toContain('rc=0')
  })

  it('after an old Node, prerequisites goes on and says so: the login needs no Node 22', () => {
    fs.writeFileSync(path.join(tmp, 'bin', 'node'), '#!/bin/bash\necho v20.11.0\n', { mode: 0o755 })
    const { out } = run(['-c', 'source "$0" test; prerequisites </dev/null; echo "rc=$?"', functions()])
    expect(out).toContain('The login goes on.')
    expect(out).not.toContain('(y/n)')
    expect(out).toContain('rc=0')
  })

  // The AWS CLI could not open a browser for its login page. The stub sudo installs nothing.
  const BROWSER_FAILED = 'xdg-open: no method available for opening https://device.sso.us-west-2.amazonaws.com/'
  const sudoCalls = (calls) => calls.filter((call) => call.startsWith('sudo'))
  const bashrc = () => {
    const file = path.join(tmp, '.bashrc')
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''
  }
  const loginWithSso = ({ wsl, answer = '', output = BROWSER_FAILED }) => {
    fs.writeFileSync(path.join(tmp, 'bin', 'sudo'), SUDO_STUB, { mode: 0o755 })
    // bash reads ~/.bashrc when stdin is a socket, as with Node: the run starts with no BROWSER all the same.
    const script = `unset BROWSER; source "$0" test; is_wsl() { return ${wsl ? 0 : 1}; }; AWS_PROFILE=${PROFILE}; ACCOUNT_ID=${ACCOUNT}; login_with_sso <<< "$1"; echo "rc=$?"`
    return run(['-c', script, functions(), answer], { STUB_LOGIN_OUTPUT: output })
  }

  it('on WSL, when the browser does not open, the script asks before it installs wslu, and installs nothing without a yes', () => {
    const { out, calls } = loginWithSso({ wsl: true })
    expect(out).toContain('Open the URL above in a browser')
    expect(out).toContain('Would you like to install wslu')
    expect(sudoCalls(calls)).toEqual([])
    expect(bashrc()).toBe('')
    expect(loggedIn(calls)).toHaveLength(1)
  })

  it('after a yes, it installs wslu with apt-get, removes no other package, and writes the BROWSER line once', () => {
    loginWithSso({ wsl: true, answer: 'y' })
    const { calls } = loginWithSso({ wsl: true, answer: 'y' })
    const install = ['sudo apt-get update', 'sudo apt-get install -y wslu']
    expect(sudoCalls(calls)).toEqual([...install, ...install])
    expect(bashrc().match(/^export BROWSER=wslview$/gm)).toHaveLength(1)
    // One login per run: the script waits for the login that runs, and never starts a second one.
    expect(loggedIn(calls)).toHaveLength(2)
  })

  it('outside WSL, a browser that does not open gets the hint only', () => {
    const { out, calls } = loginWithSso({ wsl: false, answer: 'y' })
    expect(out).toContain('Open the URL above in a browser')
    expect(out).not.toContain('(y/n)')
    expect(sudoCalls(calls)).toEqual([])
  })

  it('prints each line of the AWS CLI as it is', () => {
    const { out } = loginWithSso({ wsl: false, output: 'Then enter the code:  *  ABCD-EFGH' })
    expect(out).toContain('Then enter the code:  *  ABCD-EFGH')
  })

  it('gives AWS the profile, the role and the session user as one argument each, whatever they hold', () => {
    const args = path.join(tmp, 'args.txt')
    const script = `source "$0" test; AWS_PROFILE="my profile"; ACCOUNT_ID=${ACCOUNT}; ROLE_NAME="it role"; SESSION_USER="first last"; assume_role_and_save_credentials`
    run(['-c', script, functions()], { STUB_ARGS: args })
    expect(fs.readFileSync(args, 'utf8')).toBe(
      `[sts][assume-role][--profile][my profile][--role-arn][arn:aws:iam::${ACCOUNT}:role/it role][--role-session-name][first last][--output][json]`
    )
  })

  // The AWS CLI prefers exported keys to AWS_PROFILE. The session check used the profile, so the role must too.
  it('assumes the role with the profile, also when the shell exports static keys', () => {
    const args = path.join(tmp, 'args.txt')
    const script = `source "$0" test; AWS_PROFILE=${PROFILE}; ACCOUNT_ID=${ACCOUNT}; ROLE_NAME=it-role; SESSION_USER=xxx-it; assume_role_and_save_credentials`
    run(['-c', script, functions()], { STUB_ARGS: args, AWS_ACCESS_KEY_ID: 'AKIAFAKESTATIC000001', AWS_SECRET_ACCESS_KEY: 'fake' })
    expect(fs.readFileSync(args, 'utf8')).toContain(`[--profile][${PROFILE}]`)
  })

  it('saves any identifier as valid JSON', () => {
    const file = path.join(tmp, 'id.json')
    const script = 'source "$0" test; AWS_USER_ID_FILE_PATH="$1"; SESSION_USER="$2"; AWS_METHOD=export; write_user_and_method; jq -r .USER_IDENTIFIER "$1"'
    const { out } = run(['-c', script, functions(), file, 'a"b\\c'])
    expect(out.trim()).toBe('a"b\\c')
  })

  it('set_path adds /usr/local/bin to the PATH of the script only, and edits no file', () => {
    const bare = [path.join(tmp, 'bin'), '/usr/bin', '/bin'].join(path.delimiter)
    const { out } = run(['-c', 'source "$0" test; set_path; echo "PATH=$PATH"', functions()], { PATH: bare })
    expect(out).toContain(`PATH=/usr/local/bin${path.delimiter}${bare}`)
    expect(bashrc()).toBe('')
  })

  const itShellcheck = spawnSync('shellcheck', ['--version']).status === 0 ? it : it.skip

  itShellcheck('shellcheck finds no unquoted expansion, no read without -r and no variable in a printf format', () => {
    const scripts = ['assume_role/aws_assume_role.sh', 'sso/aws_sso.sh'].map((file) => path.join(shDir, file))
    const result = spawnSync('shellcheck', ['-s', 'bash', '-f', 'gcc', '--include=SC2086,SC2046,SC2059,SC2162', ...scripts], { encoding: 'utf8' })
    expect(result.stdout).toBe('')
    expect(result.status).toBe(0)
  })

  // A machine without Homebrew and without the AWS CLI. The stubs stay first. whoami is a stub too, so
  // no code path reaches the real home folder.
  const bareSystem = () => {
    fs.writeFileSync(path.join(tmp, 'bin', 'whoami'), '#!/bin/bash\necho casm-nobody\n', { mode: 0o755 })
    const system = process.env.PATH.split(path.delimiter).filter((dir) => !['brew', 'aws'].some((tool) => fs.existsSync(path.join(dir, tool))))
    return [path.join(tmp, 'bin'), ...system].join(path.delimiter)
  }

  it('check_brew never runs the Homebrew installer, even after a yes: it says where to get Homebrew', () => {
    const { out, calls } = run(['-c', 'source "$0" test; check_brew <<< y; echo "rc=$?"', functions()], { PATH: bareSystem() })
    expect(downloads(calls)).toEqual([])
    expect(out).toContain('https://brew.sh')
    expect(out).toContain('rc=1')
  })

  it('on Linux without Homebrew, install_jq installs jq with apt-get', () => {
    fs.writeFileSync(path.join(tmp, 'bin', 'sudo'), SUDO_STUB, { mode: 0o755 })
    fs.writeFileSync(path.join(tmp, 'bin', 'apt-get'), '#!/bin/bash\n', { mode: 0o755 })
    const { calls } = run(['-c', 'source "$0" test; OSTYPE=linux-gnu; install_jq </dev/null', functions()], { PATH: bareSystem() })
    expect(sudoCalls(calls)).toEqual(['sudo apt-get update', 'sudo apt-get install -y jq'])
    expect(downloads(calls)).toEqual([])
  })

  it('without Homebrew, install_aws_cli gives the AWS install steps, and runs no installer', () => {
    const { out, calls } = run(['-c', 'source "$0" test; install_aws_cli </dev/null; echo "rc=$?"', functions()], { PATH: bareSystem() })
    expect(out).toContain('https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html')
    expect(out).not.toContain('command not found')
    expect(downloads(calls)).toEqual([])
    expect(out).toContain('rc=1')
  })

  it('checks the local tools before the AWS profiles, so a machine without the AWS CLI gets the offer to install it', () => {
    fs.rmSync(path.join(tmp, 'bin', 'aws'))
    fs.writeFileSync(path.join(tmp, 'bin', 'node'), '#!/bin/bash\necho v22.14.0\n', { mode: 0o755 })
    const settings = `ROLE_NAME=it-role; AWS_PROFILE_TEST=${PROFILE}; ACCOUNT_ID_TEST=${ACCOUNT}; AWS_USER_ID_FILE_NAME=id.json; USER_IDENTIFIER_PREFIX=("x")`
    // set_path adds /usr/local/bin, where a CI runner can keep its AWS CLI. Here it adds nothing, as on
    // a machine without the CLI.
    const noUsrLocalBin = 'set_path() { :; }'
    const { out } = run(['-c', `source "$0" test; ${settings}; ${noUsrLocalBin}; set_aws_credentials test </dev/null`, functions()], { PATH: bareSystem() })
    expect(out).toContain("The 'aws' package is required for this script.")
    expect(out).not.toContain('AWS CLI is not installed or not in PATH.')
  })

  it('on WSL, check_wsl copies the AWS config of the Windows user, wherever the project is', () => {
    const windowsHome = path.join(tmp, 'windows-home')
    fs.mkdirSync(path.join(windowsHome, '.aws'), { recursive: true })
    fs.writeFileSync(path.join(windowsHome, '.aws', 'config'), '[profile it-profile]\n')
    fs.writeFileSync(path.join(tmp, 'bin', 'cmd.exe'), "#!/bin/bash\nprintf '%s\\r\\n' 'C:\\Users\\it-user'\n", { mode: 0o755 })
    fs.writeFileSync(path.join(tmp, 'bin', 'wslpath'), `#!/bin/bash\nif [ "$1" = 'C:\\Users\\it-user' ]; then echo '${windowsHome}'; fi\n`, { mode: 0o755 })
    run(['-c', 'source "$0" test; is_wsl() { return 0; }; check_wsl', functions()])
    expect(fs.readFileSync(path.join(tmp, '.aws', 'config'), 'utf8')).toBe('[profile it-profile]\n')
  })
})

describePosix('sh/assume_role: aws_authenticate.sh gives the login script its own folder', () => {
  it('so aws_user_identifier.json stays next to the template, never inside node_modules', () => {
    // A stand-in core: its login script prints the folder it got, and does nothing else.
    const fakeCore = path.join(project, 'node_modules', 'aws-secrets-manager-core')
    fs.mkdirSync(path.join(fakeCore, 'sh', 'assume_role'), { recursive: true })
    fs.writeFileSync(path.join(fakeCore, 'package.json'), JSON.stringify({ name: 'aws-secrets-manager-core', version: '1.0.0' }))
    fs.writeFileSync(path.join(fakeCore, 'sh', 'assume_role', 'aws_assume_role.sh'), 'echo "AWS_USER_ID_DIR=[$AWS_USER_ID_DIR]"\n')
    const template = install(path.join(shDir, 'assume_role', 'aws_authenticate.sh'), path.join('scripts', 'aws_authenticate.sh'))

    const { out } = run([template, 'test', 'true'])

    const printed = out.match(/AWS_USER_ID_DIR=\[(.*)\]/)?.[1]
    expect(printed).toBeTruthy()
    expect(fs.realpathSync(printed)).toBe(fs.realpathSync(path.join(project, 'scripts')))
  })
})

