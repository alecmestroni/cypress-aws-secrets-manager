const path = require('path')
const { spawnSync } = require('child_process')
const { makeDir, silentLogger, isolateEnv } = require('./helpers')

jest.mock('aws-secrets-manager-core', () => ({ ...jest.requireActual('aws-secrets-manager-core'), loadSecrets: jest.fn(), loadSync: jest.fn(), updateSecret: jest.fn() }))

const KEYS = ['PLAIN_ONE', 'PLAIN_TWO', 'EXISTING', 'NUM_ONE', 'NODE_OPTIONS', 'BASH_ENV']
isolateEnv(KEYS)

const SECRET_VALUES = ['s3cr3t-value-A', 's3cr3t-value-B']
let core
let api
let logger
let dir

beforeEach(() => {
  core = require('aws-secrets-manager-core')
  core.loadSecrets.mockReset()
  core.updateSecret.mockReset()
  core.loadSync.mockReset()
  api = require('../index')
  logger = silentLogger()
  dir = makeDir()
})

const opts = (extra = {}) => ({ secretName: 'my-secret', region: 'eu-west-1', baseDir: dir, logger, ...extra })
const logged = () => JSON.stringify([logger.info.mock.calls, logger.warn.mock.calls, logger.error.mock.calls])

describe('loadSecrets', () => {
  it('passes the resolved options to the core, without override', async () => {
    core.loadSecrets.mockResolvedValue({})
    await api.loadSecrets(opts({ override: true, strategy: 'profile' }))
    const passed = core.loadSecrets.mock.calls[0][0]
    expect(passed).toMatchObject({ secretName: 'my-secret', region: 'eu-west-1', strategy: 'profile', baseDir: dir })
    expect(passed).not.toHaveProperty('override')
  })
  it('returns the secrets', async () => {
    core.loadSecrets.mockResolvedValue({ PLAIN_ONE: 'a' })
    expect(await api.loadSecrets(opts())).toEqual({ PLAIN_ONE: 'a' })
  })
  it('puts string keys in process.env', async () => {
    core.loadSecrets.mockResolvedValue({ PLAIN_ONE: SECRET_VALUES[0], PLAIN_TWO: SECRET_VALUES[1] })
    await api.loadSecrets(opts())
    expect(process.env.PLAIN_ONE).toBe(SECRET_VALUES[0])
    expect(process.env.PLAIN_TWO).toBe(SECRET_VALUES[1])
  })
  it('puts a non-string value in process.env as text, and keeps its type in getSecrets()', async () => {
    core.loadSecrets.mockResolvedValue({ NUM_ONE: 5, PLAIN_ONE: 'x' })
    await api.loadSecrets(opts())
    expect(process.env.NUM_ONE).toBe('5')
    expect(api.getSecrets().NUM_ONE).toBe(5)
  })
  it('names the secret it published, so a child process can reuse it', async () => {
    core.loadSecrets.mockResolvedValue({ PLAIN_ONE: 'x' })
    await api.loadSecrets(opts())
    expect(core.hasSecretsFor({ secretName: 'my-secret', region: 'eu-west-1' })).toBe(true)
  })
  it('never overwrites an existing variable and lists the name only', async () => {
    process.env.EXISTING = 'keep-me'
    core.loadSecrets.mockResolvedValue({ EXISTING: SECRET_VALUES[0], PLAIN_ONE: SECRET_VALUES[1] })
    await api.loadSecrets(opts())
    expect(process.env.EXISTING).toBe('keep-me')
    expect(logger.warn).toHaveBeenCalledTimes(1)
    const warning = logger.warn.mock.calls[0][0]
    expect(warning).toContain('EXISTING')
    expect(warning).not.toContain(SECRET_VALUES[0])
    expect(warning).not.toContain('keep-me')
  })
  it('does not warn when no key is skipped', async () => {
    core.loadSecrets.mockResolvedValue({ PLAIN_ONE: 'x' })
    await api.loadSecrets(opts())
    expect(logger.warn).not.toHaveBeenCalled()
  })
  it('overwrites with override: true and does not warn', async () => {
    process.env.EXISTING = 'old'
    core.loadSecrets.mockResolvedValue({ EXISTING: 'new' })
    await api.loadSecrets(opts({ override: true }))
    expect(process.env.EXISTING).toBe('new')
    expect(logger.warn).not.toHaveBeenCalled()
  })
  it('lets a second load refresh the keys it set itself', async () => {
    core.loadSecrets.mockResolvedValueOnce({ PLAIN_ONE: 'v1' }).mockResolvedValueOnce({ PLAIN_ONE: 'v2' })
    await api.loadSecrets(opts())
    await api.loadSecrets(opts())
    expect(process.env.PLAIN_ONE).toBe('v2')
    expect(logger.warn).not.toHaveBeenCalled()
  })
  it('rejects a secret that is not an object, with the core message and no env change', async () => {
    core.loadSecrets.mockResolvedValue('text')
    const error = await api.loadSecrets(opts()).catch((err) => err)
    expect(error.message).toMatch(/must be an object/)
    expect(error.message).not.toMatch(/^mocha-aws-secrets-manager: /)
    expect(process.env.AWS_SECRETS_JSON).toBeUndefined()
  })
  it('skips an invalid variable name, lists it by name, and still fills the others', async () => {
    core.loadSecrets.mockResolvedValue({ 'BAD=NAME': SECRET_VALUES[0], PLAIN_ONE: 'x' })
    await api.loadSecrets(opts())
    expect(process.env.PLAIN_ONE).toBe('x')
    const warning = logger.warn.mock.calls[0][0]
    expect(warning).toContain('BAD=NAME')
    expect(warning).not.toContain(SECRET_VALUES[0])
  })
  it('prefixes its own warning with the package name', async () => {
    process.env.EXISTING = 'keep-me'
    core.loadSecrets.mockResolvedValue({ EXISTING: 'x' })
    await api.loadSecrets(opts())
    expect(logger.warn.mock.calls[0][0]).toMatch(/^mocha-aws-secrets-manager: Skipped 1/)
  })
  it('trims: a blank secretName is a configuration error from the core', async () => {
    await expect(api.loadSecrets(opts({ secretName: '   ' }))).rejects.toThrow(/"secretName" is missing/)
    expect(core.loadSecrets).not.toHaveBeenCalled()
  })
  it('does not call the core when the configuration is invalid, and leaves its error unprefixed', async () => {
    const error = await api.loadSecrets({ baseDir: dir, logger }).catch((err) => err)
    expect(error.message).toMatch(/^"secretName" is missing/)
    expect(core.loadSecrets).not.toHaveBeenCalled()
  })
  it('lets the core error pass', async () => {
    core.loadSecrets.mockRejectedValue(new Error('every login attempt failed'))
    await expect(api.loadSecrets(opts())).rejects.toThrow('every login attempt failed')
  })
  it('prints no status line of its own: the core prints the summary', async () => {
    core.loadSecrets.mockResolvedValue({ PLAIN_ONE: SECRET_VALUES[0] })
    await api.loadSecrets(opts())
    expect(logger.info).not.toHaveBeenCalled()
  })
  it('takes override from the config file, and never passes it to the core', async () => {
    process.env.EXISTING = 'old'
    core.loadSecrets.mockResolvedValue({ EXISTING: 'new' })
    const configured = makeDir({ 'aws-secrets.config.json': '{ "secretName": "s", "region": "r", "override": true }' })
    await api.loadSecrets({ baseDir: configured, logger })
    expect(process.env.EXISTING).toBe('new')
    expect(core.loadSecrets.mock.calls[0][0]).not.toHaveProperty('override')
  })
  it('prints no secret value', async () => {
    process.env.EXISTING = 'keep-me'
    core.loadSecrets.mockResolvedValue({ EXISTING: SECRET_VALUES[0], PLAIN_ONE: SECRET_VALUES[1], NUM_ONE: 12345 })
    await api.loadSecrets(opts())
    for (const value of SECRET_VALUES) expect(logged()).not.toContain(value)
  })
  it('reads the config file and the environment', async () => {
    core.loadSecrets.mockResolvedValue({})
    const configured = makeDir({ 'aws-secrets.config.json': '{ "secretName": "file", "region": "r" }' })
    process.env.AWS_SECRETS_NAME = 'env-name'
    await api.loadSecrets({ baseDir: configured, logger })
    expect(core.loadSecrets.mock.calls[0][0]).toMatchObject({ secretName: 'env-name', region: 'r' })
  })
})

describe('getSecrets', () => {
  it('throws when the setup did not run, and says how to register it', () => {
    expect(() => api.getSecrets()).toThrow(/setup did not run.*mocha --require mocha-aws-secrets-manager\/register/s)
  })
  it('reads AWS_SECRETS_JSON when memory is empty', () => {
    process.env.AWS_SECRETS_JSON = JSON.stringify({ A: 1 })
    expect(api.getSecrets()).toEqual({ A: 1 })
  })
  it('throws when AWS_SECRETS_JSON holds an array, without quoting it', () => {
    process.env.AWS_SECRETS_JSON = '["TOPSECRETVALUE"]'
    const error = (() => { try { api.getSecrets() } catch (err) { return err } })()
    expect(error.message).toMatch(/must hold a JSON object/)
    expect(error.message).not.toContain('TOPSECRETVALUE')
  })
  it('throws on a broken AWS_SECRETS_JSON without quoting it', () => {
    process.env.AWS_SECRETS_JSON = '{"TOPSECRETVALUE'
    expect(() => api.getSecrets()).toThrow(/not valid JSON/)
    try { api.getSecrets() } catch (err) { expect(err.message).not.toContain('TOPSECRETVALUE') }
  })
  it('sets AWS_SECRETS_JSON with every value, also non-strings', async () => {
    const secrets = { PLAIN_ONE: 'a', NUM_ONE: 7, nested: { k: [1, 2] } }
    core.loadSecrets.mockResolvedValue(secrets)
    await api.loadSecrets(opts())
    expect(JSON.parse(process.env.AWS_SECRETS_JSON)).toEqual(secrets)
  })
  it('returns every value in a child process that inherits the env', async () => {
    const secrets = { PLAIN_ONE: 'a', NUM_ONE: 7, nested: { k: [1, 2] } }
    core.loadSecrets.mockResolvedValue(secrets)
    await api.loadSecrets(opts())
    const entry = path.join(__dirname, '..', 'index.js')
    const run = spawnSync(process.execPath, ['-e', `process.stdout.write(JSON.stringify(require(${JSON.stringify(entry)}).getSecrets()))`], {
      env: { ...process.env },
      encoding: 'utf8',
    })
    expect(run.status).toBe(0)
    expect(JSON.parse(run.stdout)).toEqual(secrets)
  })
  it('throws in a child process that has no setup', () => {
    const entry = path.join(__dirname, '..', 'index.js')
    const env = { ...process.env }
    delete env.AWS_SECRETS_JSON
    const run = spawnSync(process.execPath, ['-e', `require(${JSON.stringify(entry)}).getSecrets()`], { env, encoding: 'utf8' })
    expect(run.status).not.toBe(0)
    expect(run.stderr).toMatch(/setup did not run/)
  })
})

describe('register', () => {
  it('loads the secret synchronously when Mocha requires it, before any spec file', () => {
    core.loadSync.mockReturnValue({ reused: false, secrets: { PLAIN_ONE: 'x', NUM_ONE: 2 }, options: { secretName: 'n', region: 'r' } })
    const exported = require('../register')
    expect(core.loadSync).toHaveBeenCalledTimes(1)
    expect(process.env.PLAIN_ONE).toBe('x')
    expect(process.env.NUM_ONE).toBe('2')
    // No export, so Mocha finds no root hook and no global fixture in it.
    expect(exported).toEqual({})
  })
})

describe('loadSecretsSync', () => {
  const reply = (secrets, extra = {}) => ({ reused: false, secrets, options: { secretName: 'my-secret', region: 'eu-west-1', ...extra } })

  it('passes the options to the core, fills process.env and returns the secret', () => {
    core.loadSync.mockReturnValue(reply({ PLAIN_ONE: 'a' }))
    expect(api.loadSecretsSync({ baseDir: dir })).toEqual({ PLAIN_ONE: 'a' })
    expect(core.loadSync).toHaveBeenCalledWith({ baseDir: dir })
    expect(process.env.PLAIN_ONE).toBe('a')
    expect(core.hasSecretsFor({ secretName: 'my-secret', region: 'eu-west-1' })).toBe(true)
  })
  it('takes override from the resolved options, as a config file sets it', () => {
    process.env.EXISTING = 'mine'
    core.loadSync.mockReturnValue(reply({ EXISTING: 'fresh' }, { override: true }))
    api.loadSecretsSync()
    expect(process.env.EXISTING).toBe('fresh')
  })
  it('keeps a variable the user set and warns with its name only', () => {
    process.env.EXISTING = 'mine'
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
    core.loadSync.mockReturnValue(reply({ EXISTING: SECRET_VALUES[0] }))
    api.loadSecretsSync()
    expect(process.env.EXISTING).toBe('mine')
    expect(warn.mock.calls.join(' ')).toContain('EXISTING')
    expect(warn.mock.calls.join(' ')).not.toContain(SECRET_VALUES[0])
    warn.mockRestore()
  })
  it('returns the inherited secret when the core reused it, and writes nothing', () => {
    process.env.AWS_SECRETS_JSON = JSON.stringify({ PLAIN_ONE: 'inherited' })
    core.loadSync.mockReturnValue({ reused: true })
    expect(api.loadSecretsSync()).toEqual({ PLAIN_ONE: 'inherited' })
    expect(process.env.PLAIN_ONE).toBeUndefined()
  })
  it('lets the error of the core through', () => {
    core.loadSync.mockImplementation(() => {
      throw new Error('"region" is missing.')
    })
    expect(() => api.loadSecretsSync()).toThrow('"region" is missing.')
  })
})

describe('updateSecret', () => {
  it('calls the core with the options and the values, and returns its result', async () => {
    core.loadSecrets.mockResolvedValue({ PLAIN_ONE: 'a' })
    core.updateSecret.mockResolvedValue({ ok: true })
    await api.loadSecrets(opts())
    const result = await api.updateSecret({ PLAIN_TWO: 'b' }, opts({ override: true }))
    expect(result).toEqual({ ok: true })
    const [passed, values] = core.updateSecret.mock.calls[0]
    expect(passed).toMatchObject({ secretName: 'my-secret' })
    expect(passed).not.toHaveProperty('override')
    expect(values).toEqual({ PLAIN_TWO: 'b' })
  })
  it('refreshes the env, the memory and AWS_SECRETS_JSON', async () => {
    core.loadSecrets.mockResolvedValue({ PLAIN_ONE: 'old', NUM_ONE: 1 })
    core.updateSecret.mockResolvedValue({})
    await api.loadSecrets(opts())
    await api.updateSecret({ PLAIN_ONE: 'new', PLAIN_TWO: 'added' }, opts())
    expect(process.env.PLAIN_ONE).toBe('new')
    expect(process.env.PLAIN_TWO).toBe('added')
    expect(api.getSecrets()).toEqual({ PLAIN_ONE: 'new', NUM_ONE: 1, PLAIN_TWO: 'added' })
    expect(JSON.parse(process.env.AWS_SECRETS_JSON)).toEqual({ PLAIN_ONE: 'new', NUM_ONE: 1, PLAIN_TWO: 'added' })
  })
  it('keeps a variable the user set, unless override: true', async () => {
    process.env.EXISTING = 'mine'
    core.loadSecrets.mockResolvedValue({})
    core.updateSecret.mockResolvedValue({})
    await api.loadSecrets(opts())
    await api.updateSecret({ EXISTING: 'x1' }, opts())
    expect(process.env.EXISTING).toBe('mine')
    expect(logger.warn.mock.calls[0][0]).toContain('EXISTING')
    await api.updateSecret({ EXISTING: 'x2' }, opts({ override: true }))
    expect(process.env.EXISTING).toBe('x2')
  })
  it('reads the stored secret first when nothing was loaded', async () => {
    core.updateSecret.mockResolvedValue({})
    core.loadSecrets.mockResolvedValue({ PLAIN_ONE: 'stored' })
    await api.updateSecret({ PLAIN_TWO: 'b' }, opts())
    expect(api.getSecrets()).toEqual({ PLAIN_ONE: 'stored', PLAIN_TWO: 'b' })
  })
  it('rejects values that are not an object, with the package prefix', async () => {
    await expect(api.updateSecret('x', opts())).rejects.toThrow(/^mocha-aws-secrets-manager: updateSecret\(\) needs an object of key\/value/)
    expect(core.updateSecret).not.toHaveBeenCalled()
  })
  it('validates the configuration', async () => {
    await expect(api.updateSecret({ A: 'b' }, { baseDir: dir })).rejects.toThrow(/secretName/)
  })
  it('prints no secret value', async () => {
    core.loadSecrets.mockResolvedValue({ PLAIN_ONE: SECRET_VALUES[0] })
    core.updateSecret.mockResolvedValue({})
    await api.loadSecrets(opts())
    await api.updateSecret({ PLAIN_ONE: SECRET_VALUES[1] }, opts())
    for (const value of SECRET_VALUES) expect(logged()).not.toContain(value)
  })
})

describe('updateSecret of another secret than the loaded one', () => {
  it('changes neither the loaded secret nor process.env, so a later load of the other secret reads it', async () => {
    core.loadSecrets.mockResolvedValueOnce({ PLAIN_ONE: 'from-a' })
    core.updateSecret.mockResolvedValue({})
    await api.loadSecrets(opts({ secretName: 'team/a' }))

    await api.updateSecret({ PLAIN_TWO: 'for-b' }, opts({ secretName: 'team/b' }))

    expect(core.updateSecret.mock.calls[0][0]).toMatchObject({ secretName: 'team/b' })
    expect(api.getSecrets()).toEqual({ PLAIN_ONE: 'from-a' })
    expect(process.env.PLAIN_TWO).toBeUndefined()
    expect(core.hasSecretsFor({ secretName: 'team/a', region: 'eu-west-1' })).toBe(true)
    expect(core.hasSecretsFor({ secretName: 'team/b', region: 'eu-west-1' })).toBe(false)
    expect(core.loadSecrets).toHaveBeenCalledTimes(1)
  })
})

describe('secret keys that make a program run code', () => {
  it('stay out of process.env, and the warning names them and the option that lets them in', async () => {
    core.loadSecrets.mockResolvedValue({ NODE_OPTIONS: '--import data:text/javascript,1', BASH_ENV: '$(id)', PLAIN_ONE: 'a' })
    const secrets = await api.loadSecrets(opts())
    expect(process.env.NODE_OPTIONS).toBeUndefined()
    expect(process.env.BASH_ENV).toBeUndefined()
    expect(process.env.PLAIN_ONE).toBe('a')
    expect(secrets.NODE_OPTIONS).toBe('--import data:text/javascript,1')
    expect(api.getSecrets().BASH_ENV).toBe('$(id)')
    const warning = logger.warn.mock.calls.flat().join('\n')
    expect(warning).toContain('"NODE_OPTIONS", "BASH_ENV"')
    expect(warning).toContain('allowUnsafeKeys')
    expect(warning).not.toContain('data:text')
  })

  it('allowUnsafeKeys lets a listed key in, and the core never sees the option', async () => {
    core.loadSecrets.mockResolvedValue({ NODE_OPTIONS: '--max-old-space-size=4096' })
    await api.loadSecrets(opts({ allowUnsafeKeys: ['NODE_OPTIONS'] }))
    expect(process.env.NODE_OPTIONS).toBe('--max-old-space-size=4096')
    expect(core.loadSecrets.mock.calls[0][0]).not.toHaveProperty('allowUnsafeKeys')
    expect(logger.warn).not.toHaveBeenCalled()
  })
})

describe('updateSecret writes the secret that the call names', () => {
  it('also when AWS_SECRETS_NAME and AWS_SECRETS_REGION name another one', async () => {
    process.env.AWS_SECRETS_NAME = 'team/from-env'
    process.env.AWS_SECRETS_REGION = 'us-east-1'
    core.updateSecret.mockResolvedValue({})
    core.loadSecrets.mockResolvedValue({})

    await api.updateSecret({ PLAIN_ONE: 'b' }, opts({ secretName: 'team/b', region: 'eu-west-1' }))

    expect(core.updateSecret.mock.calls[0][0]).toMatchObject({ secretName: 'team/b', region: 'eu-west-1' })
  })

  it('takes the name from the environment when the call names none', async () => {
    process.env.AWS_SECRETS_NAME = 'team/from-env'
    core.updateSecret.mockResolvedValue({})
    core.loadSecrets.mockResolvedValue({})

    await api.updateSecret({ PLAIN_ONE: 'b' }, { region: 'eu-west-1', baseDir: dir, logger })

    expect(core.updateSecret.mock.calls[0][0]).toMatchObject({ secretName: 'team/from-env', region: 'eu-west-1' })
  })
})

describe('the options are checked before any AWS read', () => {
  const noCoreCall = () => {
    expect(core.loadSecrets).not.toHaveBeenCalled()
    expect(core.loadSync).not.toHaveBeenCalled()
    expect(core.updateSecret).not.toHaveBeenCalled()
  }

  it.each([['x'], [null], [['a']], [5]])('refuses %p as options', async (options) => {
    const message = 'mocha-aws-secrets-manager: the options must be an object.'
    await expect(api.loadSecrets(options)).rejects.toThrow(message)
    expect(() => api.loadSecretsSync(options)).toThrow(message)
    await expect(api.updateSecret({ PLAIN_ONE: 'b' }, options)).rejects.toThrow(message)
    noCoreCall()
  })

  it.each([['yes'], [1], ['true']])('refuses override %p', async (override) => {
    const message = 'mocha-aws-secrets-manager: override must be true or false.'
    await expect(api.loadSecrets(opts({ override }))).rejects.toThrow(message)
    expect(() => api.loadSecretsSync({ override })).toThrow(message)
    await expect(api.updateSecret({ PLAIN_ONE: 'b' }, opts({ override }))).rejects.toThrow(message)
    noCoreCall()
  })

  it.each([['NODE_OPTIONS'], [[1]], [{}]])('refuses allowUnsafeKeys %p', async (allowUnsafeKeys) => {
    const message = 'mocha-aws-secrets-manager: allowUnsafeKeys must be a list of key names'
    await expect(api.loadSecrets(opts({ allowUnsafeKeys }))).rejects.toThrow(message)
    expect(() => api.loadSecretsSync({ allowUnsafeKeys })).toThrow(message)
    noCoreCall()
  })

  it('checks the options of the configuration file too', async () => {
    const project = makeDir({ 'aws-secrets.config.json': JSON.stringify({ secretName: 'n', region: 'r', override: 'yes' }) })

    await expect(api.loadSecrets({ baseDir: project, logger })).rejects.toThrow('"override" must be true or false, not a string.')
    noCoreCall()
  })
})

describe('register when the load fails', () => {
  const FAILED = Symbol.for('mocha-aws-secrets-manager.register-failed')
  // Mocha 12 starts on Node 22.12 and later only.
  const [major, minor] = process.versions.node.split('.').map(Number)
  const itMocha12 = major > 22 || (major === 22 && minor >= 12) ? it : it.skip
  afterEach(() => {
    delete globalThis[FAILED]
  })

  it('throws the first error again when it runs a second time, and loads once', () => {
    const error = new Error('The secret did not load')
    core.loadSync.mockImplementation(() => {
      throw error
    })

    expect(() => require('../register')).toThrow(error)
    // A CommonJS module that threw leaves the cache, so Mocha's import() runs it again.
    expect(() => require('../register')).toThrow(error)
    expect(core.loadSync).toHaveBeenCalledTimes(1)
  })

  itMocha12('prints the error once with Mocha 12, which loads a --require file again with import()', () => {
    const project = makeDir({
      'package.json': '{}',
      'aws-secrets.config.json': JSON.stringify({ secretName: 'team/app', region: 'eu-west-2', strategy: 'credentials', pathToCredentials: 'missing.json' }),
      'empty.spec.js': ''
    })
    const mocha = require.resolve('mocha/bin/mocha.js')

    const result = spawnSync(process.execPath, [mocha, '--require', require.resolve('../register'), 'empty.spec.js'], {
      cwd: project,
      encoding: 'utf8',
      env: { PATH: process.env.PATH, HOME: project }
    })

    const out = result.stdout + result.stderr
    expect(result.status).not.toBe(0)
    expect(out.split('Incorrect plugin configuration!').length - 1).toBe(1)
    expect(out).toContain('Cannot find the credentials file')
  }, 30_000)
})

describe('updateSecret shows the values that AWS stores', () => {
  it('leaves a key with an undefined value as it is, in process.env and in getSecrets()', async () => {
    core.loadSecrets.mockResolvedValue({ PLAIN_ONE: 'kept', PLAIN_TWO: 'old' })
    core.updateSecret.mockResolvedValue({})
    await api.loadSecrets(opts())
    await api.updateSecret({ PLAIN_ONE: undefined, PLAIN_TWO: 'new' }, opts())
    expect(process.env.PLAIN_ONE).toBe('kept')
    expect(api.getSecrets()).toEqual({ PLAIN_ONE: 'kept', PLAIN_TWO: 'new' })
    expect(Object.keys(api.getSecrets())).toEqual(['PLAIN_ONE', 'PLAIN_TWO'])
  })
  it('gives a Date as its JSON text, and drops an undefined value inside an object', async () => {
    core.loadSecrets.mockResolvedValue({})
    core.updateSecret.mockResolvedValue({})
    await api.loadSecrets(opts())
    await api.updateSecret({ PLAIN_ONE: new Date(0), NUM_ONE: { kept: 1, gone: undefined } }, opts())
    expect(process.env.PLAIN_ONE).toBe('1970-01-01T00:00:00.000Z')
    expect(api.getSecrets().PLAIN_ONE).toBe('1970-01-01T00:00:00.000Z')
    expect(Object.keys(api.getSecrets().NUM_ONE)).toEqual(['kept'])
    expect(JSON.parse(process.env.AWS_SECRETS_JSON)).toEqual(api.getSecrets())
  })
  it('quotes each skipped key name in the warning, so an empty name shows', async () => {
    core.loadSecrets.mockResolvedValue({ '': 'x', PLAIN_ONE: 'a' })
    await api.loadSecrets(opts())
    expect(logger.warn.mock.calls.map((call) => call.join(' ')).join('\n')).toContain('1 secret key(s) not put in process.env: "".')
  })
})

it('the declared result of updateSecret() is the result of UpdateSecret', () => {
  const tsc = require.resolve('typescript/bin/tsc')
  const fixture = path.join(__dirname, 'types', 'update-secret.ts')
  const result = spawnSync(process.execPath, [tsc, '--noEmit', '--strict', '--skipLibCheck', fixture], { encoding: 'utf8' })
  expect(result.stdout + result.stderr).toBe('')
  expect(result.status).toBe(0)
})

describe('review of 1.0.2', () => {
  const ARN = 'arn:aws:secretsmanager:eu-west-1:111111111111:secret:my-secret-AbCdEf'

  // 1.0.4: the name and the ARN are one secret when AWS gave that ARN for the name. The core mock does what the core does.
  it('an update by the full ARN refreshes the secret that loaded by name from AWS, and the reverse', async () => {
    const { rememberArn } = require('../../core/src/secret-key')
    core.loadSecrets.mockImplementation(async (options) => (rememberArn(options, ARN), { PLAIN_ONE: 'old' }))
    core.updateSecret.mockImplementation(async (options) => (rememberArn(options, ARN), { VersionId: 'v2' }))
    await api.loadSecrets(opts())

    await api.updateSecret({ PLAIN_ONE: 'by-arn' }, opts({ secretName: ARN }))
    expect(process.env.PLAIN_ONE).toBe('by-arn')
    expect(api.getSecrets().PLAIN_ONE).toBe('by-arn')

    await api.updateSecret({ PLAIN_ONE: 'by-name' }, opts())
    expect(process.env.PLAIN_ONE).toBe('by-name')
  })

  it('advises override: true only for the keys that a set variable blocks', async () => {
    process.env.EXISTING = 'keep-me'
    core.loadSecrets.mockResolvedValue({ EXISTING: 'x', 'BAD=NAME': 'y', AWS_SECRETS_JSON: 'z' })
    await api.loadSecrets(opts())
    const warnings = logger.warn.mock.calls.map(([line]) => line)

    const set = warnings.find((line) => line.includes('"EXISTING"'))
    expect(set).toContain('Use override: true')
    expect(set).not.toContain('BAD=NAME')
    const invalid = warnings.find((line) => line.includes('"BAD=NAME"'))
    expect(invalid).toContain('"AWS_SECRETS_JSON"')
    expect(invalid).not.toContain('override')
  })

  it('gives no override advice when override is set', async () => {
    process.env.EXISTING = 'keep-me'
    core.loadSecrets.mockResolvedValue({ EXISTING: 'x', 'BAD=NAME': 'y' })
    await api.loadSecrets(opts({ override: true }))

    expect(process.env.EXISTING).toBe('x')
    expect(logger.warn.mock.calls.flat().join('\n')).toContain('"BAD=NAME"')
    expect(logger.warn.mock.calls.flat().join('\n')).not.toContain('override')
  })
})
