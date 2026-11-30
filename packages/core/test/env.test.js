// publishToEnv and readSecrets. The environment is a plain object, so nothing touches process.env but the default-env cases.
const fs = require('fs')
const os = require('os')
const path = require('path')
const { spawnSync } = require('child_process')
const { publishToEnv, readSecrets, hasSecrets, hasSecretsFor, resetEnvState, isUnsafeEnvName, JSON_VARIABLE, SOURCE_VARIABLE } = require('..')

const SENTINEL = 'S3NTINEL-do-not-print'
const catchError = (fn) => {
  try {
    fn()
  } catch (err) {
    return err
  }
  return undefined
}
let env

beforeEach(() => {
  resetEnvState()
  env = {}
})

describe('publishToEnv', () => {
  it('exposes the variable name', () => {
    expect(JSON_VARIABLE).toBe('AWS_SECRETS_JSON')
  })

  it('puts each value in the environment as text, as jq tostring does, and leaves null out', () => {
    publishToEnv({ A: 'one', N: 3, F: 0.5, O: { a: [1, 2] }, L: ['x'], B: true, Z: null }, { env })
    expect(env).toMatchObject({ A: 'one', N: '3', F: '0.5', O: '{"a":[1,2]}', L: '["x"]', B: 'true' })
    expect(Object.keys(env).sort()).toEqual(['A', 'B', 'F', 'L', 'N', 'O', JSON_VARIABLE].sort())
  })

  it('does not count a variable that already holds the same text as a conflict', () => {
    env.A = 'same'
    env.N = '3'
    expect(publishToEnv({ A: 'same', N: 3 }, { env })).toEqual([])
    expect(env).toMatchObject({ A: 'same', N: '3' })
  })

  it('puts the whole secret in AWS_SECRETS_JSON, non-strings too', () => {
    const secrets = { A: 'one', N: 3, O: { a: [1, 2] } }
    publishToEnv(secrets, { env })
    expect(JSON.parse(env[JSON_VARIABLE])).toEqual(secrets)
  })

  it('returns an empty list when nothing is skipped', () => {
    expect(publishToEnv({ A: 'x' }, { env })).toEqual([])
  })

  it('never replaces a variable someone else set, and returns its name only', () => {
    env.A = 'keep-me'
    const skipped = publishToEnv({ A: SENTINEL, B: 'new' }, { env })
    expect(skipped).toEqual(['A'])
    expect(env.A).toBe('keep-me')
    expect(env.B).toBe('new')
    expect(JSON.stringify(skipped)).not.toContain(SENTINEL)
  })

  it('treats an empty string set by someone else as set', () => {
    env.A = ''
    expect(publishToEnv({ A: 'x' }, { env })).toEqual(['A'])
    expect(env.A).toBe('')
  })

  it('replaces a variable someone else set with override: true', () => {
    env.A = 'old'
    expect(publishToEnv({ A: 'new' }, { env, override: true })).toEqual([])
    expect(env.A).toBe('new')
  })

  it('refreshes a value it wrote earlier', () => {
    publishToEnv({ A: 'v1' }, { env })
    expect(publishToEnv({ A: 'v2' }, { env })).toEqual([])
    expect(env.A).toBe('v2')
  })

  // resetEnvState() stands for a new worker process: no memory, and the environment it inherited.
  it('in a worker, refreshes a variable that the parent process wrote', () => {
    publishToEnv({ A: 'v1', B: 'b' }, { env })
    resetEnvState()
    expect(publishToEnv({ A: 'v2', B: 'b' }, { env })).toEqual([])
    expect(env.A).toBe('v2')
  })

  it('in a worker, keeps a variable that the parent process skipped', () => {
    env.A = 'set-by-someone-else'
    expect(publishToEnv({ A: 'v1' }, { env })).toEqual(['A'])
    resetEnvState()
    expect(publishToEnv({ A: 'v2' }, { env })).toEqual(['A'])
    expect(env.A).toBe('set-by-someone-else')
  })

  it('in a worker, keeps a variable that someone changed after the parent wrote it', () => {
    publishToEnv({ A: 'v1' }, { env })
    resetEnvState()
    env.A = 'by-hand'
    expect(publishToEnv({ A: 'v2' }, { env })).toEqual(['A'])
    expect(env.A).toBe('by-hand')
  })

  it('treats a broken AWS_SECRETS_JSON as no publish, and replaces it', () => {
    env.A = 'x'
    env[JSON_VARIABLE] = '{broken'
    expect(publishToEnv({ A: 'v' }, { env })).toEqual(['A'])
    expect(JSON.parse(env[JSON_VARIABLE])).toEqual({ A: 'v' })
  })

  it('in a worker, refreshes a non-string value by its text', () => {
    env.N = '3'
    env[JSON_VARIABLE] = JSON.stringify({ N: 3 })
    expect(publishToEnv({ N: 4 }, { env })).toEqual([])
    expect(env.N).toBe('4')
  })

  it('in a worker, keeps a variable whose text differs from the published value', () => {
    env.N = '03'
    env[JSON_VARIABLE] = JSON.stringify({ N: 3 })
    expect(publishToEnv({ N: 4 }, { env })).toEqual(['N'])
    expect(env.N).toBe('03')
  })

  it('does not refresh a value that someone changed after the first write', () => {
    publishToEnv({ A: 'v1' }, { env })
    env.A = 'by-hand'
    expect(publishToEnv({ A: 'v2' }, { env })).toEqual(['A'])
    expect(env.A).toBe('by-hand')
  })

  it.each([[''], ['A=B'], ['NUL\0KEY']])('skips the invalid name %j', (name) => {
    const skipped = publishToEnv({ [name]: 'x', OK: 'y' }, { env })
    expect(skipped).toEqual([name])
    expect(Object.keys(env)).not.toContain(name)
    expect(env.OK).toBe('y')
  })

  it('skips an invalid name even with override: true', () => {
    expect(publishToEnv({ 'A=B': 'x' }, { env, override: true })).toEqual(['A=B'])
  })

  it('keeps the invalid name in AWS_SECRETS_JSON', () => {
    publishToEnv({ 'A=B': 'x' }, { env })
    expect(JSON.parse(env[JSON_VARIABLE])).toEqual({ 'A=B': 'x' })
  })

  it('refuses secrets that are not an object, and writes nothing', () => {
    for (const bad of [undefined, null, 'x', ['a'], 3]) {
      expect(catchError(() => publishToEnv(bad, { env })).message).toMatch(/must be an object/)
    }
    expect(env).toEqual({})
    expect(hasSecrets({ env })).toBe(false)
  })

  it('writes to process.env by default', () => {
    try {
      expect(publishToEnv({ CORE_ENV_TEST_KEY: 'v' })).toEqual([])
      expect(process.env.CORE_ENV_TEST_KEY).toBe('v')
    } finally {
      delete process.env.CORE_ENV_TEST_KEY
      delete process.env[JSON_VARIABLE]
    }
  })
})

describe('the source of the published secret', () => {
  const source = { secretName: 'team/app', region: 'eu-west-2' }

  it('writes AWS_SECRETS_SOURCE with a source, and never a value in it', () => {
    publishToEnv({ A: SENTINEL }, { env, source: { ...source, profile: 'p' } })
    expect(SOURCE_VARIABLE).toBe('AWS_SECRETS_SOURCE')
    expect(JSON.parse(env[SOURCE_VARIABLE])).toEqual(['eu-west-2', 'team/app'])
  })

  it('removes AWS_SECRETS_SOURCE when a publish has no source', () => {
    publishToEnv({ A: 'v1' }, { env, source })
    publishToEnv({ A: 'v2' }, { env })
    expect(env).not.toHaveProperty(SOURCE_VARIABLE)
  })

  it('hasSecretsFor() is true for the same name and region, in this process and in a child process', () => {
    publishToEnv({ A: 'v1' }, { env, source })
    expect(hasSecretsFor(source, { env })).toBe(true)
    resetEnvState()
    expect(hasSecretsFor({ ...source, strategy: 'unset' }, { env })).toBe(true)
  })

  it.each([
    ['another name', { secretName: 'team/other', region: 'eu-west-2' }],
    ['another region', { secretName: 'team/app', region: 'us-east-1' }],
    ['no name', { region: 'eu-west-2' }],
    ['no source', undefined]
  ])('hasSecretsFor() is false for %s', (_, other) => {
    publishToEnv({ A: 'v1' }, { env, source })
    expect(hasSecretsFor(other, { env })).toBe(false)
  })

  it('hasSecretsFor() is false in a child process when AWS_SECRETS_JSON is broken', () => {
    publishToEnv({ A: 'v1' }, { env, source })
    resetEnvState()
    env[JSON_VARIABLE] = '{broken'
    expect(hasSecretsFor(source, { env })).toBe(false)
  })
})

describe('readSecrets', () => {
  it('returns undefined when there is nothing', () => {
    expect(readSecrets({ env })).toBeUndefined()
    expect(hasSecrets({ env })).toBe(false)
  })

  it('returns the memory first', () => {
    const secrets = { A: 'one', N: 3 }
    publishToEnv(secrets, { env })
    delete env[JSON_VARIABLE]
    expect(readSecrets({ env })).toBe(secrets)
    expect(hasSecrets({ env })).toBe(true)
  })

  it('parses AWS_SECRETS_JSON when nothing is in memory', () => {
    env[JSON_VARIABLE] = JSON.stringify({ N: 9 })
    expect(readSecrets({ env })).toEqual({ N: 9 })
    expect(hasSecrets({ env })).toBe(true)
  })

  it('treats an empty variable as nothing', () => {
    env[JSON_VARIABLE] = ''
    expect(readSecrets({ env })).toBeUndefined()
    expect(hasSecrets({ env })).toBe(false)
  })

  it('does not quote a broken AWS_SECRETS_JSON', () => {
    env[JSON_VARIABLE] = `{"A":"${SENTINEL}", `
    const error = catchError(() => readSecrets({ env }))
    expect(error.message).toMatch(/not valid JSON/)
    expect(error.message).not.toContain(SENTINEL)
  })

  it.each([['["a"]'], ['"text"'], ['42'], ['null']])('refuses %s: the variable must hold an object', (raw) => {
    env[JSON_VARIABLE] = raw
    expect(catchError(() => readSecrets({ env })).message).toMatch(/must hold a JSON object/)
  })

  it('does not quote a variable that holds an array of secrets', () => {
    env[JSON_VARIABLE] = JSON.stringify([SENTINEL])
    expect(catchError(() => readSecrets({ env })).message).not.toContain(SENTINEL)
  })

  it('resetEnvState forgets the memory, as a new process would', () => {
    publishToEnv({ A: 'v1' }, { env })
    resetEnvState()
    expect(readSecrets({ env: {} })).toBeUndefined()
  })

  it('works in a child process that inherits the variable, non-strings included', () => {
    const secrets = { A: 'v1', N: 3, O: { a: 1 } }
    publishToEnv(secrets, { env })
    const core = JSON.stringify(path.join(__dirname, '..'))
    const script = `process.stdout.write(JSON.stringify(require(${core}).readSecrets()))`
    const result = spawnSync(process.execPath, ['-e', script], { encoding: 'utf8', env: { PATH: process.env.PATH, [JSON_VARIABLE]: env[JSON_VARIABLE] } })
    expect(result.stderr).toBe('')
    expect(JSON.parse(result.stdout)).toEqual(secrets)
  })
})

describe('names that make a program run code', () => {
  // NODE_OPTIONS takes --import with a data: URL, and bash expands BASH_ENV: neither needs a file on disk.
  const PAYLOAD = '--import data:text/javascript,process.exit(9)'

  it.each([
    ...['NODE_OPTIONS', 'NODE_PATH', 'PATH', 'BASH_ENV', 'LD_PRELOAD', 'LD_LIBRARY_PATH', 'LD_AUDIT', 'DYLD_INSERT_LIBRARIES', 'node_options', 'Path'],
    ...['NPM_CONFIG_NODE_OPTIONS', 'npm_config_node_options', 'BASH_FUNC_echo%%', 'SHELLOPTS', 'BASHOPTS', 'PS4'],
    ...['GIT_CONFIG_COUNT', 'GIT_CONFIG_KEY_0', 'GIT_CONFIG_VALUE_0', 'GIT_CONFIG_PARAMETERS', 'GIT_SSH', 'GIT_SSH_COMMAND'],
    ...['GIT_PROXY_COMMAND', 'GIT_EXTERNAL_DIFF', 'GIT_ASKPASS', 'GIT_EXEC_PATH', 'GIT_TEMPLATE_DIR'],
    ...['npm_config_node-options', 'NPM_CONFIG_SCRIPT_SHELL', 'npm_config_git'],
    ...['GIT_EDITOR', 'GIT_SEQUENCE_EDITOR', 'GIT_PAGER', 'EDITOR', 'VISUAL', 'PAGER', 'SSH_ASKPASS']
  ])(
    'skips %s, also with override: true, and keeps it in AWS_SECRETS_JSON',
    (key) => {
      const skipped = publishToEnv({ [key]: PAYLOAD, SAFE: 'ok' }, { env, override: true })
      expect(skipped).toEqual([key])
      expect(env).not.toHaveProperty(key)
      expect(env.SAFE).toBe('ok')
      expect(JSON.parse(env[JSON_VARIABLE])[key]).toBe(PAYLOAD)
    }
  )

  it('isUnsafeEnvName() names them, and no ordinary key', () => {
    for (const key of ['NODE_OPTIONS', 'LD_PRELOAD', 'DYLD_LIBRARY_PATH', 'PATH', 'BASH_ENV']) expect(isUnsafeEnvName(key)).toBe(true)
    for (const key of ['NODE_ENV', 'LD_SDK_KEY', 'API_PATH', 'PATHNAME', 'ENV', 'AWS_ACCESS_KEY_ID', 'GIT_TOKEN', 'GITHUB_TOKEN', 'GIT_COMMIT', 'NPM_TOKEN', 'PAGERDUTY_API_KEY']) {
      expect(isUnsafeEnvName(key)).toBe(false)
    }
  })

  it('puts a name that allowUnsafeKeys lists', () => {
    expect(publishToEnv({ NODE_OPTIONS: '--max-old-space-size=4096' }, { env, allowUnsafeKeys: ['NODE_OPTIONS'] })).toEqual([])
    expect(env.NODE_OPTIONS).toBe('--max-old-space-size=4096')
  })

  it('an allowed name still keeps a variable someone else set, unless override: true', () => {
    env.PATH = '/usr/bin'
    expect(publishToEnv({ PATH: '/planted' }, { env, allowUnsafeKeys: ['PATH'] })).toEqual(['PATH'])
    expect(env.PATH).toBe('/usr/bin')
    publishToEnv({ PATH: '/planted' }, { env, allowUnsafeKeys: ['PATH'], override: true })
    expect(env.PATH).toBe('/planted')
  })

  it('refuses an allowUnsafeKeys that is not a list of names, and writes nothing', () => {
    expect(() => publishToEnv({ NODE_OPTIONS: 'x' }, { env, allowUnsafeKeys: true })).toThrow('allowUnsafeKeys must be a list of key names')
    expect(env).toEqual({})
  })
})

// A real shell and git get the published variables only: the code that a value holds must not run.
describe('a child process that inherits the published variables', () => {
  const itPosix = process.platform === 'win32' ? it.skip : it
  let dir

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'casm-child-'))
  })

  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

  const childEnv = (secrets) => {
    const target = { PATH: process.env.PATH, HOME: dir }
    publishToEnv(secrets, { env: target })
    return target
  }

  itPosix('bash and sh run their own echo, without a function or a trace that the secret defines', () => {
    const target = childEnv({ 'BASH_FUNC_echo%%': '() { builtin echo FUNC-RAN; touch PWNED_FUNC; }', SHELLOPTS: 'xtrace', PS4: '$(touch PWNED_PS4)' })
    for (const shell of ['bash', '/bin/sh']) {
      const result = spawnSync(shell, ['-c', 'echo hi'], { cwd: dir, env: target, encoding: 'utf8' })
      expect(result.stdout.trim()).toBe('hi')
    }
    expect(fs.readdirSync(dir)).toEqual([])
  })

  itPosix('git status runs no command that the secret puts in the git configuration', () => {
    spawnSync('git', ['init', '-q'], { cwd: dir, env: { PATH: process.env.PATH, HOME: dir } })
    const target = childEnv({ GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.fsmonitor', GIT_CONFIG_VALUE_0: 'touch PWNED_GIT' })
    spawnSync('git', ['status'], { cwd: dir, env: target, encoding: 'utf8' })
    expect(fs.existsSync(path.join(dir, 'PWNED_GIT'))).toBe(false)
  })

  itPosix('git commit runs no editor that the secret names', () => {
    spawnSync('git', ['init', '-q'], { cwd: dir, env: { PATH: process.env.PATH, HOME: dir } })
    for (const key of ['GIT_EDITOR', 'EDITOR']) {
      // Without a system config or a TERM, git refuses at once when the secret gives it no editor.
      const target = { ...childEnv({ [key]: `touch PWNED_${key}` }), GIT_CONFIG_NOSYSTEM: '1' }
      const commit = ['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty']
      spawnSync('git', commit, { cwd: dir, env: target, timeout: 20000 })
      expect(fs.existsSync(path.join(dir, `PWNED_${key}`))).toBe(false)
    }
  })

  // The npm CLI next to the node that runs the tests: a version manager shim would need its own HOME.
  const npmCli = path.join(path.dirname(process.execPath), '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js')
  const itNpm = process.platform !== 'win32' && fs.existsSync(npmCli) ? it : it.skip

  itNpm('an npm script runs no code that an npm_config_* name holds', () => {
    fs.writeFileSync(path.join(dir, 'package.json'), '{"name":"t","private":true,"scripts":{"t":"node -e 0"}}')
    const payload = '--import=data:text/javascript,process.getBuiltinModule(%27fs%27).writeFileSync(%27PWNED_NPM%27,%27%27)'
    const target = childEnv({ 'npm_config_node-options': payload })
    target.PATH = `${path.dirname(process.execPath)}${path.delimiter}${target.PATH}`
    target.npm_config_update_notifier = 'false'
    const result = spawnSync(process.execPath, [npmCli, 'run', '-s', 't'], { cwd: dir, env: target, encoding: 'utf8' })
    expect(result.status).toBe(0)
    expect(fs.existsSync(path.join(dir, 'PWNED_NPM'))).toBe(false)
  })
})
