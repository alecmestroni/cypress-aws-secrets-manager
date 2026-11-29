const path = require('path')
const { spawnSync } = require('child_process')
const { makeDir, silentLogger, isolateEnv } = require('./helpers')

jest.mock('aws-secrets-manager-core', () => ({ ...jest.requireActual('aws-secrets-manager-core'), loadSecrets: jest.fn(), updateSecret: jest.fn() }))

const KEYS = ['PLAIN_ONE', 'PLAIN_TWO', 'EXISTING', 'NUM_ONE']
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
  it('does not put non-string values in process.env one by one', async () => {
    core.loadSecrets.mockResolvedValue({ NUM_ONE: 5, PLAIN_ONE: 'x' })
    await api.loadSecrets(opts())
    expect(process.env.NUM_ONE).toBeUndefined()
    expect(api.getSecrets().NUM_ONE).toBe(5)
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

describe('mochaGlobalSetup', () => {
  it('calls the core once and fills the env', async () => {
    core.loadSecrets.mockResolvedValue({ PLAIN_ONE: 'x' })
    process.env.AWS_SECRETS_NAME = 'n'
    process.env.AWS_SECRETS_REGION = 'r'
    process.env.ENV_LOG_MODE = 'silent'
    const { mochaGlobalSetup } = require('../register')
    await mochaGlobalSetup()
    expect(core.loadSecrets).toHaveBeenCalledTimes(1)
    expect(process.env.PLAIN_ONE).toBe('x')
  })
  it('exports a function only', () => {
    expect(Object.keys(require('../register'))).toEqual(['mochaGlobalSetup'])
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
