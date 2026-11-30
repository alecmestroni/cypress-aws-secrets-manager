jest.mock('aws-secrets-manager-core', () => ({ ...jest.requireActual('aws-secrets-manager-core'), loadSecrets: jest.fn(), updateSecret: jest.fn() }))

const { spawnSync } = require('child_process')
const path = require('path')
const core = require('aws-secrets-manager-core')
const { tempDir, writeFile, recordingLogger, clearEnv } = require('./helpers')
const { loadSecrets, getSecrets, updateSecret } = require('../index')

const KEYS = ['PWTEST_TOKEN', 'PWTEST_OTHER', 'PWTEST_COUNT', 'PWTEST_NESTED', 'NODE_OPTIONS', 'BASH_ENV']
const base = { secretName: 'my/secret', region: 'eu-west-1' }

let dir
let logger
beforeEach(() => {
  jest.resetAllMocks()
  core.resetEnvState()
  clearEnv(KEYS)
  dir = tempDir()
  logger = recordingLogger()
})
afterEach(() => clearEnv(KEYS))

describe('loadSecrets', () => {
  it('calls the core with the options, baseDir included, and without override', async () => {
    core.loadSecrets.mockResolvedValue({ PWTEST_TOKEN: 'v1' })
    await loadSecrets({ ...base, baseDir: dir, override: true, logger })
    expect(core.loadSecrets).toHaveBeenCalledTimes(1)
    const passed = core.loadSecrets.mock.calls[0][0]
    expect(passed).toMatchObject({ ...base, baseDir: dir })
    expect(passed).not.toHaveProperty('override')
  })

  it('returns the secrets', async () => {
    core.loadSecrets.mockResolvedValue({ PWTEST_TOKEN: 'v1', PWTEST_COUNT: 3 })
    await expect(loadSecrets({ ...base, baseDir: dir, logger })).resolves.toEqual({ PWTEST_TOKEN: 'v1', PWTEST_COUNT: 3 })
  })

  it('puts each value in process.env as text, as jq tostring does', async () => {
    core.loadSecrets.mockResolvedValue({ PWTEST_TOKEN: 'v1', PWTEST_COUNT: 3, PWTEST_NESTED: { a: 1 } })
    await loadSecrets({ ...base, baseDir: dir, logger })
    expect(process.env.PWTEST_TOKEN).toBe('v1')
    expect(process.env.PWTEST_COUNT).toBe('3')
    expect(process.env.PWTEST_NESTED).toBe('{"a":1}')
  })

  it('puts the whole secret in AWS_SECRETS_JSON, non-strings too', async () => {
    const secrets = { PWTEST_TOKEN: 'v1', PWTEST_COUNT: 3, PWTEST_NESTED: { a: [1, 2] } }
    core.loadSecrets.mockResolvedValue(secrets)
    await loadSecrets({ ...base, baseDir: dir, logger })
    expect(JSON.parse(process.env.AWS_SECRETS_JSON)).toEqual(secrets)
  })

  it('does not overwrite an existing variable, and lists it by name only', async () => {
    process.env.PWTEST_TOKEN = 'already-set'
    core.loadSecrets.mockResolvedValue({ PWTEST_TOKEN: 'secret-new-value', PWTEST_OTHER: 'other-secret' })
    await loadSecrets({ ...base, baseDir: dir, logger })
    expect(process.env.PWTEST_TOKEN).toBe('already-set')
    expect(process.env.PWTEST_OTHER).toBe('other-secret')
    const warnings = logger.lines.filter((l) => l.includes('Skipped'))
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toMatch(/PWTEST_TOKEN/)
    expect(warnings[0]).not.toMatch(/PWTEST_OTHER/)
    expect(logger.lines.join('\n')).not.toMatch(/secret-new-value|already-set|other-secret/)
  })

  it('overwrites with override: true', async () => {
    process.env.PWTEST_TOKEN = 'already-set'
    core.loadSecrets.mockResolvedValue({ PWTEST_TOKEN: 'from-aws' })
    await loadSecrets({ ...base, baseDir: dir, override: true, logger })
    expect(process.env.PWTEST_TOKEN).toBe('from-aws')
    expect(logger.lines.some((l) => l.includes('Skipped'))).toBe(false)
  })

  it('takes override from the config file', async () => {
    writeFile(dir, 'aws-secrets.config.json', JSON.stringify({ ...base, override: true }))
    process.env.PWTEST_TOKEN = 'already-set'
    core.loadSecrets.mockResolvedValue({ PWTEST_TOKEN: 'from-aws' })
    await loadSecrets({ baseDir: dir, logger })
    expect(process.env.PWTEST_TOKEN).toBe('from-aws')
  })

  it('skips a key that is not a valid variable name', async () => {
    core.loadSecrets.mockResolvedValue({ 'A=B': 'x', PWTEST_TOKEN: 'v1' })
    await loadSecrets({ ...base, baseDir: dir, logger })
    expect(process.env.PWTEST_TOKEN).toBe('v1')
    expect(logger.lines.join('\n')).toMatch(/A=B/)
  })

  it('does not call the core when the validation fails', async () => {
    await expect(loadSecrets({ baseDir: dir, logger })).rejects.toThrow(/"secretName" is missing/)
    expect(core.loadSecrets).not.toHaveBeenCalled()
  })

  it('passes a core error on', async () => {
    core.loadSecrets.mockRejectedValue(new Error('every login attempt failed'))
    await expect(loadSecrets({ ...base, baseDir: dir, logger })).rejects.toThrow('every login attempt failed')
  })

  it('prints no status line of its own: the core prints the summary', async () => {
    core.loadSecrets.mockResolvedValue({ PWTEST_TOKEN: 'v1' })
    await loadSecrets({ ...base, baseDir: dir, logger })
    expect(logger.lines).toEqual([])
  })

  it('prefixes its own warning with the package name, and leaves a core error unprefixed', async () => {
    process.env.PWTEST_TOKEN = 'already-set'
    core.loadSecrets.mockResolvedValue({ PWTEST_TOKEN: 'x' })
    await loadSecrets({ ...base, baseDir: dir, logger })
    expect(logger.lines[0]).toMatch(/^playwright-aws-secrets-manager: Skipped 1/)
    const error = await loadSecrets({ baseDir: dir, logger }).catch((e) => e)
    expect(error.message).toMatch(/^"secretName" is missing/)
  })

  it('refuses a blank secretName', async () => {
    await expect(loadSecrets({ ...base, secretName: '  ', baseDir: dir, logger })).rejects.toThrow(/"secretName" is missing/)
    expect(core.loadSecrets).not.toHaveBeenCalled()
  })

  it('rejects a secret that is not an object, and writes nothing', async () => {
    core.loadSecrets.mockResolvedValue('text')
    await expect(loadSecrets({ ...base, baseDir: dir, logger })).rejects.toThrow(/must be an object/)
    expect(process.env.AWS_SECRETS_JSON).toBeUndefined()
  })
})

describe('getSecrets', () => {
  it('returns the secrets from memory', async () => {
    core.loadSecrets.mockResolvedValue({ PWTEST_COUNT: 7 })
    await loadSecrets({ ...base, baseDir: dir, logger })
    delete process.env.AWS_SECRETS_JSON
    expect(getSecrets()).toEqual({ PWTEST_COUNT: 7 })
  })

  it('reads AWS_SECRETS_JSON when nothing is in memory', () => {
    process.env.AWS_SECRETS_JSON = JSON.stringify({ PWTEST_COUNT: 9 })
    expect(getSecrets()).toEqual({ PWTEST_COUNT: 9 })
  })

  it('throws a clear error when the setup did not run', () => {
    const err = (() => {
      try {
        getSecrets()
      } catch (e) {
        return e
      }
    })()
    expect(err.message).toMatch(/^playwright-aws-secrets-manager: the secrets are not loaded/)
    expect(err.message).toMatch(/did not run/)
    expect(err.message).toMatch(/global-setup/)
  })

  it('throws when AWS_SECRETS_JSON holds an array, without quoting it', () => {
    process.env.AWS_SECRETS_JSON = '["leaky-value"]'
    const error = (() => { try { getSecrets() } catch (e) { return e } })()
    expect(error.message).toMatch(/must hold a JSON object/)
    expect(error.message).not.toMatch(/leaky-value/)
  })

  it('does not echo a broken AWS_SECRETS_JSON', () => {
    process.env.AWS_SECRETS_JSON = '{"PWTEST_TOKEN":"leaky-value", '
    expect(() => getSecrets()).toThrow(/not valid JSON/)
    try {
      getSecrets()
    } catch (e) {
      expect(e.message).not.toMatch(/leaky-value/)
    }
  })

  it('works in a child process that inherits the env, non-strings included', async () => {
    const secrets = { PWTEST_TOKEN: 'v1', PWTEST_COUNT: 3, PWTEST_NESTED: { a: 1 } }
    core.loadSecrets.mockResolvedValue(secrets)
    await loadSecrets({ ...base, baseDir: dir, logger })
    const script = `console.log(JSON.stringify(require(${JSON.stringify(path.join(__dirname, '..', 'index.js'))}).getSecrets()))`
    const result = spawnSync(process.execPath, ['-e', script], { encoding: 'utf8', env: process.env })
    expect(result.stderr).toBe('')
    expect(JSON.parse(result.stdout)).toEqual(secrets)
  })

  it('a child process without the variable gets the setup error', () => {
    const env = { ...process.env }
    delete env.AWS_SECRETS_JSON
    const script = `try { require(${JSON.stringify(path.join(__dirname, '..', 'index.js'))}).getSecrets() } catch (e) { console.log(e.message) }`
    const result = spawnSync(process.execPath, ['-e', script], { encoding: 'utf8', env })
    expect(result.stdout).toMatch(/did not run/)
  })
})

describe('updateSecret', () => {
  it('calls the core with the options and the values', async () => {
    core.updateSecret.mockResolvedValue({ ok: true })
    const result = await updateSecret({ PWTEST_TOKEN: 'n1' }, { ...base, baseDir: dir, logger })
    expect(result).toEqual({ ok: true })
    expect(core.updateSecret).toHaveBeenCalledWith(expect.objectContaining({ ...base, baseDir: dir }), { PWTEST_TOKEN: 'n1' })
  })

  it('refreshes AWS_SECRETS_JSON, memory and process.env, keeping the other keys', async () => {
    core.loadSecrets.mockResolvedValue({ PWTEST_TOKEN: 'v1', PWTEST_OTHER: 'o1' })
    core.updateSecret.mockResolvedValue({})
    await loadSecrets({ ...base, baseDir: dir, logger })
    await updateSecret({ PWTEST_TOKEN: 'v2', PWTEST_COUNT: 5 }, { ...base, baseDir: dir, logger })
    expect(process.env.PWTEST_TOKEN).toBe('v2')
    expect(process.env.PWTEST_OTHER).toBe('o1')
    expect(getSecrets()).toEqual({ PWTEST_TOKEN: 'v2', PWTEST_OTHER: 'o1', PWTEST_COUNT: 5 })
    expect(JSON.parse(process.env.AWS_SECRETS_JSON)).toEqual({ PWTEST_TOKEN: 'v2', PWTEST_OTHER: 'o1', PWTEST_COUNT: 5 })
  })

  it('does not replace a variable a person changed, unless override: true', async () => {
    core.loadSecrets.mockResolvedValue({ PWTEST_TOKEN: 'v1' })
    core.updateSecret.mockResolvedValue({})
    await loadSecrets({ ...base, baseDir: dir, logger })
    process.env.PWTEST_TOKEN = 'by-hand'
    await updateSecret({ PWTEST_TOKEN: 'v2' }, { ...base, baseDir: dir, logger })
    expect(process.env.PWTEST_TOKEN).toBe('by-hand')
    await updateSecret({ PWTEST_TOKEN: 'v3' }, { ...base, baseDir: dir, logger, override: true })
    expect(process.env.PWTEST_TOKEN).toBe('v3')
  })

  it('reads the stored secret when nothing was loaded, so AWS_SECRETS_JSON is never partial', async () => {
    core.updateSecret.mockResolvedValue({})
    core.loadSecrets.mockResolvedValue({ PWTEST_TOKEN: 'n1', PWTEST_OTHER: 'o1' })
    await updateSecret({ PWTEST_TOKEN: 'n1' }, { ...base, baseDir: dir, logger })
    expect(core.loadSecrets).toHaveBeenCalledTimes(1)
    expect(getSecrets()).toEqual({ PWTEST_TOKEN: 'n1', PWTEST_OTHER: 'o1' })
    expect(JSON.parse(process.env.AWS_SECRETS_JSON)).toEqual({ PWTEST_TOKEN: 'n1', PWTEST_OTHER: 'o1' })
  })

  it('rejects a non-object', async () => {
    await expect(updateSecret('x', { ...base, baseDir: dir })).rejects.toThrow(/^playwright-aws-secrets-manager: updateSecret\(\) needs an object/)
    expect(core.updateSecret).not.toHaveBeenCalled()
  })

  it('validates the options like loadSecrets', async () => {
    await expect(updateSecret({ a: 'b' }, { baseDir: dir })).rejects.toThrow(/"secretName" is missing/)
  })
})

describe('no secret value in any log or error', () => {
  const SENTINEL = 'S3NTINEL-do-not-print'

  it('keeps the value out of the logger, the warning and the validation error', async () => {
    process.env.PWTEST_TOKEN = 'preexisting'
    core.loadSecrets.mockResolvedValue({ PWTEST_TOKEN: SENTINEL, PWTEST_OTHER: SENTINEL, PWTEST_NESTED: { k: SENTINEL } })
    core.updateSecret.mockResolvedValue({})
    const spies = ['log', 'info', 'warn', 'error'].map((name) => jest.spyOn(console, name).mockImplementation(() => {}))
    try {
      await loadSecrets({ ...base, baseDir: dir, logger })
      await updateSecret({ PWTEST_COUNT: SENTINEL }, { ...base, baseDir: dir, logger })
      const err = await loadSecrets({ baseDir: dir, logger }).catch((e) => e)
      const output = [...logger.lines, err.message, ...spies.flatMap((s) => s.mock.calls.map((c) => c.join(' ')))].join('\n')
      expect(output).not.toContain(SENTINEL)
    } finally {
      spies.forEach((s) => s.mockRestore())
    }
  })
})

describe('updateSecret of another secret than the loaded one', () => {
  it('changes neither the loaded secret nor process.env, so a later load of the other secret reads it', async () => {
    core.loadSecrets.mockResolvedValueOnce({ PWTEST_TOKEN: 'from-a' })
    core.updateSecret.mockResolvedValue({})
    await loadSecrets({ ...base, secretName: 'team/a', baseDir: dir, logger })

    await updateSecret({ PWTEST_OTHER: 'for-b' }, { ...base, secretName: 'team/b', baseDir: dir, logger })

    expect(core.updateSecret.mock.calls[0][0]).toMatchObject({ secretName: 'team/b' })
    expect(getSecrets()).toEqual({ PWTEST_TOKEN: 'from-a' })
    expect(process.env.PWTEST_OTHER).toBeUndefined()
    expect(core.hasSecretsFor({ secretName: 'team/a', region: 'eu-west-1' })).toBe(true)
    expect(core.hasSecretsFor({ secretName: 'team/b', region: 'eu-west-1' })).toBe(false)
    expect(core.loadSecrets).toHaveBeenCalledTimes(1)
  })
})

describe('secret keys that make a program run code', () => {
  it('stay out of process.env, and the warning names them and the option that lets them in', async () => {
    core.loadSecrets.mockResolvedValue({ NODE_OPTIONS: '--import data:text/javascript,1', BASH_ENV: '$(id)', PWTEST_TOKEN: 'a' })
    const secrets = await loadSecrets({ ...base, baseDir: dir, logger })
    expect(process.env.NODE_OPTIONS).toBeUndefined()
    expect(process.env.BASH_ENV).toBeUndefined()
    expect(process.env.PWTEST_TOKEN).toBe('a')
    expect(secrets.NODE_OPTIONS).toBe('--import data:text/javascript,1')
    expect(getSecrets().BASH_ENV).toBe('$(id)')
    const warning = logger.lines.join('\n')
    expect(warning).toContain('"NODE_OPTIONS", "BASH_ENV"')
    expect(warning).toContain('allowUnsafeKeys')
    expect(warning).not.toContain('data:text')
  })

  it('allowUnsafeKeys lets a listed key in, and the core never sees the option', async () => {
    core.loadSecrets.mockResolvedValue({ NODE_OPTIONS: '--max-old-space-size=4096' })
    await loadSecrets({ ...base, baseDir: dir, logger, allowUnsafeKeys: ['NODE_OPTIONS'] })
    expect(process.env.NODE_OPTIONS).toBe('--max-old-space-size=4096')
    expect(core.loadSecrets.mock.calls[0][0]).not.toHaveProperty('allowUnsafeKeys')
    expect(logger.lines).toEqual([])
  })
})

describe('updateSecret writes the secret that the call names', () => {
  it('also when AWS_SECRETS_NAME and AWS_SECRETS_REGION name another one', async () => {
    process.env.AWS_SECRETS_NAME = 'team/from-env'
    process.env.AWS_SECRETS_REGION = 'us-east-1'
    core.updateSecret.mockResolvedValue({})
    core.loadSecrets.mockResolvedValue({})

    await updateSecret({ PWTEST_TOKEN: 'b' }, { secretName: 'team/b', region: 'eu-west-1', baseDir: dir, logger })

    expect(core.updateSecret.mock.calls[0][0]).toMatchObject({ secretName: 'team/b', region: 'eu-west-1' })
  })

  it('takes the name from the environment when the call names none', async () => {
    process.env.AWS_SECRETS_NAME = 'team/from-env'
    core.updateSecret.mockResolvedValue({})
    core.loadSecrets.mockResolvedValue({})

    await updateSecret({ PWTEST_TOKEN: 'b' }, { region: 'eu-west-1', baseDir: dir, logger })

    expect(core.updateSecret.mock.calls[0][0]).toMatchObject({ secretName: 'team/from-env', region: 'eu-west-1' })
  })
})

describe('the options are checked before any AWS read', () => {
  const { loadSecretsSync } = require('../index')
  const noCoreCall = () => {
    expect(core.loadSecrets).not.toHaveBeenCalled()
    expect(core.updateSecret).not.toHaveBeenCalled()
  }

  it.each([['x'], [null], [['a']], [5]])('refuses %p as options', async (options) => {
    const message = 'playwright-aws-secrets-manager: the options must be an object.'
    await expect(loadSecrets(options)).rejects.toThrow(message)
    expect(() => loadSecretsSync(options)).toThrow(message)
    await expect(updateSecret({ PWTEST_TOKEN: 'b' }, options)).rejects.toThrow(message)
    noCoreCall()
  })

  it.each([['yes'], [1], ['true']])('refuses override %p', async (override) => {
    const message = 'playwright-aws-secrets-manager: override must be true or false.'
    await expect(loadSecrets({ ...base, baseDir: dir, logger, override })).rejects.toThrow(message)
    expect(() => loadSecretsSync({ override })).toThrow(message)
    await expect(updateSecret({ PWTEST_TOKEN: 'b' }, { ...base, baseDir: dir, logger, override })).rejects.toThrow(message)
    noCoreCall()
  })

  it.each([['NODE_OPTIONS'], [[1]], [{}]])('refuses allowUnsafeKeys %p', async (allowUnsafeKeys) => {
    const message = 'playwright-aws-secrets-manager: allowUnsafeKeys must be a list of key names'
    await expect(loadSecrets({ ...base, baseDir: dir, logger, allowUnsafeKeys })).rejects.toThrow(message)
    expect(() => loadSecretsSync({ allowUnsafeKeys })).toThrow(message)
    noCoreCall()
  })

  it('checks the options of the configuration file too', async () => {
    writeFile(dir, 'aws-secrets.config.json', JSON.stringify({ ...base, override: 'yes' }))

    await expect(loadSecrets({ baseDir: dir, logger })).rejects.toThrow('"override" must be true or false, not a string.')
    noCoreCall()
  })
})

describe('updateSecret shows the values that AWS stores', () => {
  it('leaves a key with an undefined value as it is, in process.env and in getSecrets()', async () => {
    core.loadSecrets.mockResolvedValue({ PWTEST_TOKEN: 'kept', PWTEST_OTHER: 'old' })
    core.updateSecret.mockResolvedValue({})
    await loadSecrets({ ...base, baseDir: dir, logger })
    await updateSecret({ PWTEST_TOKEN: undefined, PWTEST_OTHER: 'new' }, { ...base, baseDir: dir, logger })
    expect(process.env.PWTEST_TOKEN).toBe('kept')
    expect(getSecrets()).toEqual({ PWTEST_TOKEN: 'kept', PWTEST_OTHER: 'new' })
    expect(Object.keys(getSecrets())).toEqual(['PWTEST_TOKEN', 'PWTEST_OTHER'])
  })
  it('gives a Date as its JSON text, and drops an undefined value inside an object', async () => {
    core.loadSecrets.mockResolvedValue({})
    core.updateSecret.mockResolvedValue({})
    await loadSecrets({ ...base, baseDir: dir, logger })
    await updateSecret({ PWTEST_TOKEN: new Date(0), PWTEST_NESTED: { kept: 1, gone: undefined } }, { ...base, baseDir: dir, logger })
    expect(process.env.PWTEST_TOKEN).toBe('1970-01-01T00:00:00.000Z')
    expect(getSecrets().PWTEST_TOKEN).toBe('1970-01-01T00:00:00.000Z')
    expect(Object.keys(getSecrets().PWTEST_NESTED)).toEqual(['kept'])
    expect(JSON.parse(process.env.AWS_SECRETS_JSON)).toEqual(getSecrets())
  })
  it('quotes each skipped key name in the warning, so an empty name shows', async () => {
    core.loadSecrets.mockResolvedValue({ '': 'x', PWTEST_TOKEN: 'a' })
    await loadSecrets({ ...base, baseDir: dir, logger })
    expect(logger.lines.join('\n')).toContain('1 secret key(s) not put in process.env: "".')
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
  const ARN = 'arn:aws:secretsmanager:eu-west-1:111111111111:secret:my/secret-AbCdEf'

  // 1.0.4: the name and the ARN are one secret when AWS gave that ARN for the name. The core mock does what the core does.
  it('an update by the full ARN refreshes the secret that loaded by name from AWS, and the reverse', async () => {
    const { rememberArn } = require('../../core/src/secret-key')
    core.loadSecrets.mockImplementation(async (options) => (rememberArn(options, ARN), { PWTEST_TOKEN: 'old' }))
    core.updateSecret.mockImplementation(async (options) => (rememberArn(options, ARN), { VersionId: 'v2' }))
    await loadSecrets({ ...base, baseDir: dir, logger })

    await updateSecret({ PWTEST_TOKEN: 'by-arn' }, { ...base, secretName: ARN, baseDir: dir, logger })
    expect(process.env.PWTEST_TOKEN).toBe('by-arn')
    expect(getSecrets().PWTEST_TOKEN).toBe('by-arn')

    await updateSecret({ PWTEST_TOKEN: 'by-name' }, { ...base, baseDir: dir, logger })
    expect(process.env.PWTEST_TOKEN).toBe('by-name')
  })

  it('advises override: true only for the keys that a set variable blocks', async () => {
    process.env.PWTEST_TOKEN = 'already-set'
    core.loadSecrets.mockResolvedValue({ PWTEST_TOKEN: 'x', 'BAD=NAME': 'y', AWS_SECRETS_JSON: 'z' })
    await loadSecrets({ ...base, baseDir: dir, logger })

    const set = logger.lines.find((line) => line.includes('"PWTEST_TOKEN"'))
    expect(set).toContain('Use override: true')
    expect(set).not.toContain('BAD=NAME')
    const invalid = logger.lines.find((line) => line.includes('"BAD=NAME"'))
    expect(invalid).toContain('"AWS_SECRETS_JSON"')
    expect(invalid).not.toContain('override')
  })

  it('gives no override advice when override is set', async () => {
    process.env.PWTEST_TOKEN = 'already-set'
    core.loadSecrets.mockResolvedValue({ PWTEST_TOKEN: 'x', 'BAD=NAME': 'y' })
    await loadSecrets({ ...base, baseDir: dir, override: true, logger })

    expect(process.env.PWTEST_TOKEN).toBe('x')
    expect(logger.lines.join('\n')).toContain('"BAD=NAME"')
    expect(logger.lines.join('\n')).not.toContain('override')
  })
})
