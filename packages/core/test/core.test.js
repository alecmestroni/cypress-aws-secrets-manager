// The core API, its options and its building blocks. AWS is mocked, the file system is real.
const fs = require('fs')
const path = require('path')
const { spawnSync } = require('child_process')
const { mockClient } = require('aws-sdk-client-mock')
const { SecretsManagerClient, GetSecretValueCommand } = require('@aws-sdk/client-secrets-manager')
const core = require('..')
const { createFilePath, writeSecretsToFile, getLocalSecrets } = require('../src/local-copy')
const { config, captureConsole, makeTmp, writeJson, failure } = require('./helpers')

const sm = mockClient(SecretsManagerClient)
const itPosix = process.platform === 'win32' ? it.skip : it
let output
let tmp

beforeEach(() => {
  sm.reset()
  output = captureConsole()
  tmp = makeTmp()
})

afterEach(() => {
  jest.restoreAllMocks()
  fs.rmSync(tmp, { recursive: true, force: true })
})

const awsError = (name, message) => Object.assign(new Error(message), { name })

describe('public API', () => {
  it('exports what index.d.ts declares', () => {
    expect(Object.keys(core).sort()).toEqual(
      [
        'CONFIG_FILES',
        'ENV_OPTIONS',
        'JSON_VARIABLE',
        'STRATEGIES',
        'checkOnMandatoryKeys',
        'createLogger',
        'SOURCE_VARIABLE',
        'SKIPPED_VARIABLE',
        'hasSecrets',
        'hasSecretsFor',
        'isPlainObject',
        'isUnsafeEnvName',
        'loadSecrets',
        'loadSync',
        'publishToEnv',
        'readSecrets',
        'resetEnvState',
        'resolveOptions',
        'separator',
        'updateSecret'
      ].sort()
    )
    expect(core.STRATEGIES).toEqual(['profile', 'default', 'unset', 'credentials', 'multi'])
  })

  it('does not load the AWS SDK until the first call', () => {
    const probe = `require(${JSON.stringify(path.join(__dirname, '..'))});` + "process.stdout.write(String(Object.keys(require.cache).some((file) => file.includes('@aws-sdk'))))"
    const result = spawnSync(process.execPath, ['-e', probe], { encoding: 'utf8' })

    expect(result.stderr).toBe('')
    expect(result.stdout).toBe('false')
  })
})

describe('options', () => {
  it.each([['secretName'], ['region']])('refuses options without %s, and calls nothing', async (key) => {
    const options = { ...config, baseDir: tmp }
    delete options[key]

    await expect(core.loadSecrets(options)).rejects.toThrow('The object MUST contain these mandatory properties: secretName,region')
    expect(sm.calls()).toHaveLength(0)
  })

  it.each([[undefined], [null], ['x'], [['a']]])('refuses %p as options', async (options) => {
    await expect(core.loadSecrets(options)).rejects.toThrow()
    expect(sm.calls()).toHaveLength(0)
  })

  it('refuses an unknown strategy before it calls AWS', async () => {
    await expect(core.loadSecrets({ ...config, strategy: 'sso' })).rejects.toThrow(
      'Invalid strategy "sso". Use one of: profile, default, unset, credentials, multi.'
    )
    expect(sm.calls()).toHaveLength(0)
  })

  it('reads relative paths from baseDir, and from the working directory without it', async () => {
    writeJson(path.join(tmp, 'aws-secrets', 'team', 'app.json'), { a: 'local' })
    const cwd = jest.spyOn(process, 'cwd').mockReturnValue(tmp)

    await expect(core.loadSecrets({ ...config, localDir: 'aws-secrets', baseDir: tmp })).resolves.toEqual({ a: 'local' })
    await expect(core.loadSecrets({ ...config, localDir: 'aws-secrets' })).resolves.toEqual({ a: 'local' })
    cwd.mockRestore()
  })
})

describe('errors', () => {
  it('keeps the name of an AWS error, which says what failed', async () => {
    sm.on(GetSecretValueCommand).rejects(awsError('ResourceNotFoundException', "Secrets Manager can't find the specified secret."))

    const err = await failure(core.loadSecrets({ ...config, strategy: 'unset' }))

    expect(err.message).toBe("ResourceNotFoundException: Secrets Manager can't find the specified secret.")
  })

  it('drops the prefix of a plain Error', async () => {
    const err = await failure(core.loadSecrets({ ...config, strategy: 'profile' }))

    expect(err.message).toBe("The 'profile' strategy needs the 'profile' option")
  })

  it('adds a hint to an expired token', async () => {
    sm.on(GetSecretValueCommand).rejects(awsError('ExpiredTokenException', 'The security token included in the request is expired'))

    const err = await failure(core.loadSecrets({ ...config, strategy: 'unset' }))

    expect(err.message).toContain("or maybe the environment not configured correctly to use the 'unset' strategy")
  })

  it('a secret without SecretString is refused', async () => {
    sm.on(GetSecretValueCommand).resolves({ SecretBinary: new Uint8Array([1]) })

    await expect(core.loadSecrets({ ...config, strategy: 'unset' })).rejects.toThrow('binary secrets are not supported')
  })
})

describe('logger', () => {
  const customLogger = () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn() })

  it('sends every line to a custom logger, and nothing to the console', async () => {
    sm.on(GetSecretValueCommand).resolves({ SecretString: '{"a":"b"}' })
    const logger = customLogger()

    await core.loadSecrets({ ...config, strategy: 'unset', logger })

    expect(logger.info.mock.calls.flat().join('\n')).toContain('Secret loaded correctly')
    expect(output).toEqual([])
  })

  it('in silent mode, sends the status lines only', async () => {
    sm.on(GetSecretValueCommand).resolves({ SecretString: '{"a":"b"}' })
    const logger = customLogger()

    await core.loadSecrets({ ...config, strategy: 'unset', logger, silent: true })

    const lines = logger.info.mock.calls.flat().join('\n')
    expect(lines).toContain('Secret loaded correctly')
    expect(lines).not.toMatch(/attempt|credentials are set up/)
  })

  it('sends failures to the error method', async () => {
    sm.on(GetSecretValueCommand).rejects(new Error('boom'))
    const logger = customLogger()

    await failure(core.loadSecrets({ ...config, strategy: 'unset', logger }))

    expect(logger.error.mock.calls.flat().join('\n')).toContain('boom')
  })

  // index.d.ts: log is "Used for the status lines when present. Otherwise info prints them."
  it('createLogger sends the status lines to log and the progress lines to info, when the target has both', () => {
    const target = { log: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() }
    const log = core.createLogger({ logger: target })

    log.log('status')
    log.info('progress')

    expect(target.log.mock.calls).toEqual([['status']])
    expect(target.info.mock.calls).toEqual([['progress']])
  })
})

describe('local copy files', () => {
  it('names the file after the secret, or after the name inside an ARN', () => {
    expect(createFilePath('/some/directory', 'mysecret')).toBe(path.join('/some/directory', 'mysecret.json'))
    expect(createFilePath('/some/directory', 'arn:aws:secretsmanager:region:account-id:secret:mysecret')).toBe(
      path.join('/some/directory', 'mysecret.json')
    )
  })

  it('reads back what it writes', () => {
    const file = path.join(tmp, 'copy', 'secret.json')

    writeSecretsToFile(file, { key: 'value' })

    expect(getLocalSecrets(file)).toEqual({ key: 'value' })
  })

  itPosix('makes an existing copy owner-only when it writes it again', () => {
    const file = path.join(tmp, 'secret.json')
    fs.writeFileSync(file, '{}', { mode: 0o644 })

    writeSecretsToFile(file, { key: 'value' })

    expect(fs.statSync(file).mode & 0o777).toBe(0o600)
  })

  it('names the file when it cannot read it', () => {
    const file = path.join(tmp, 'missing.json')

    expect(() => getLocalSecrets(file)).toThrow(`Cannot read the local copy "${file}"`)
  })

  it('refuses a copy that does not hold an object', () => {
    const file = path.join(tmp, 'list.json')
    fs.writeFileSync(file, '[1, 2]')

    expect(() => getLocalSecrets(file)).toThrow('must hold a JSON object of key/value pairs')
  })
})

describe('checkOnMandatoryKeys', () => {
  it('throws when one key or every key is missing', () => {
    expect(() => core.checkOnMandatoryKeys({ region: 'r' }, ['secretName', 'region'])).toThrow(
      'The object MUST contain these mandatory properties: secretName,region'
    )
    expect(() => core.checkOnMandatoryKeys({}, ['secretName', 'region'])).toThrow('MUST contain these mandatory properties')
  })

  it('returns quietly when every key is there', () => {
    expect(() => core.checkOnMandatoryKeys({ secretName: 's', region: 'r' }, ['secretName', 'region'])).not.toThrow()
    expect(output).toEqual([])
  })
})

describe('the default logger', () => {
  it('writes every line to stderr, so stdout carries only what the runner prints, such as a JSON report', () => {
    const script = `const log = require(${JSON.stringify(path.join(__dirname, '..'))}).createLogger()
log.log('STATUS-LINE'); log.info('PROGRESS-LINE'); log.warn('WARNING-LINE'); log.error('FAILURE-LINE')`
    const result = spawnSync(process.execPath, ['-e', script], { encoding: 'utf8' })
    expect(result.stdout).toBe('')
    for (const line of ['STATUS-LINE', 'PROGRESS-LINE', 'WARNING-LINE', 'FAILURE-LINE']) expect(result.stderr).toContain(line)
  })

  it('in silent mode, still writes the status line to stderr only', () => {
    const script = `const log = require(${JSON.stringify(path.join(__dirname, '..'))}).createLogger({ silent: true })
log.log('STATUS-LINE'); log.info('PROGRESS-LINE')`
    const result = spawnSync(process.execPath, ['-e', script], { encoding: 'utf8' })
    expect(result.stdout).toBe('')
    expect(result.stderr).toContain('STATUS-LINE')
    expect(result.stderr).not.toContain('PROGRESS-LINE')
  })
})
