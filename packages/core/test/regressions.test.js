// One test per bug fixed after the code review of 2.3.4, through the core API.
const fs = require('fs')
const path = require('path')
const { mockClient } = require('aws-sdk-client-mock')
const { SecretsManagerClient, GetSecretValueCommand, UpdateSecretCommand } = require('@aws-sdk/client-secrets-manager')
const core = require('..')
const { createFilePath } = require('../src/local-copy')
const { config, captureConsole, makeTmp, writeJson, failure } = require('./helpers')

const sm = mockClient(SecretsManagerClient)
const itPosix = process.platform === 'win32' ? it.skip : it
let output
let tmp

const printed = () => output.join('\n')

beforeEach(() => {
  sm.reset()
  output = captureConsole()
  tmp = makeTmp()
})

afterEach(() => {
  jest.restoreAllMocks()
  fs.rmSync(tmp, { recursive: true, force: true })
})

describe('secret values never reach the logs', () => {
  it('a plaintext secret fails without printing its value', async () => {
    sm.on(GetSecretValueCommand).resolves({ SecretString: 'hunter2-plaintext' })

    const err = await failure(core.loadSecrets({ ...config, strategy: 'unset', baseDir: tmp }))

    expect(err.message).toContain('plaintext secrets are not supported')
    expect(err.message).not.toContain('hunter2')
    expect(printed()).not.toContain('hunter2')
  })

  it('the same holds when multi reads the secret', async () => {
    sm.on(GetSecretValueCommand).resolves({ SecretString: 'hunter2-plaintext' })

    const err = await failure(core.loadSecrets({ ...config, profile: 'p', baseDir: tmp }))

    expect(err.message).not.toContain('hunter2')
    expect(printed()).not.toContain('hunter2')
  })

  it('a JSON value that is not an object is refused', async () => {
    sm.on(GetSecretValueCommand).resolves({ SecretString: '["a","b"]' })

    await expect(core.loadSecrets({ ...config, strategy: 'unset', baseDir: tmp })).rejects.toThrow('is not a JSON object of key/value pairs')
  })

  it('a malformed local copy fails without printing its content', async () => {
    writeJson(path.join(tmp, 'aws-secrets', 'team', 'app.json'), '{"password": hunter2}')

    const err = await failure(core.loadSecrets({ ...config, strategy: 'unset', localDir: 'aws-secrets', baseDir: tmp }))

    expect(err.message).toContain('is not valid JSON')
    expect(err.message).not.toContain('hunter2')
    expect(printed()).not.toContain('hunter2')
  })

  it('a credentials file that fails validation prints key names, never values', async () => {
    writeJson(path.join(tmp, 'creds.json'), { accessKeyId: 'AKIAEXAMPLELEAK', sessionToken: 'TOKENLEAK' })

    const err = await failure(core.loadSecrets({ ...config, strategy: 'credentials', pathToCredentials: 'creds.json', baseDir: tmp }))

    expect(err.message).toContain('MUST contain these mandatory properties')
    expect(printed()).toContain('secretAccessKey')
    expect(printed()).not.toContain('AKIAEXAMPLELEAK')
    expect(printed()).not.toContain('TOKENLEAK')
  })
})

describe('credentials strategy', () => {
  it('accepts long-term IAM keys without a session token', async () => {
    writeJson(path.join(tmp, 'creds.json'), { accessKeyId: 'AKIAEXAMPLE', secretAccessKey: 'secret' })
    sm.on(GetSecretValueCommand).resolves({ SecretString: '{"a":"b"}' })

    const secrets = await core.loadSecrets({ ...config, strategy: 'credentials', pathToCredentials: 'creds.json', baseDir: tmp })

    expect(secrets.a).toBe('b')
    const credentials = await sm.send.getCall(0).thisValue.config.credentials()
    expect(credentials.accessKeyId).toBe('AKIAEXAMPLE')
    expect(credentials.sessionToken).toBeUndefined()
  })

  it('uses an absolute pathToCredentials as it is', async () => {
    const outside = path.join(tmp, 'outside', 'creds.json')
    writeJson(outside, { accessKeyId: 'AKIAEXAMPLE', secretAccessKey: 'secret', sessionToken: 'token' })
    sm.on(GetSecretValueCommand).resolves({ SecretString: '{"a":"b"}' })

    const secrets = await core.loadSecrets({
      ...config,
      strategy: 'credentials',
      pathToCredentials: outside,
      baseDir: path.join(tmp, 'project')
    })

    expect(secrets.a).toBe('b')
  })

  it('still finds a .json credentials file named without its extension', async () => {
    writeJson(path.join(tmp, 'creds.json'), { accessKeyId: 'AKIAEXAMPLE', secretAccessKey: 'secret' })
    sm.on(GetSecretValueCommand).resolves({ SecretString: '{"a":"b"}' })

    const secrets = await core.loadSecrets({ ...config, strategy: 'credentials', pathToCredentials: 'creds', baseDir: tmp })

    expect(secrets.a).toBe('b')
  })

  it('reads a JSON credentials file again on every call', async () => {
    const file = path.join(tmp, 'creds.json')
    writeJson(file, { accessKeyId: 'AKIAFIRST', secretAccessKey: 'secret' })
    sm.on(GetSecretValueCommand).resolves({ SecretString: '{"a":"b"}' })
    const options = { ...config, strategy: 'credentials', pathToCredentials: 'creds.json', baseDir: tmp }

    await core.loadSecrets(options)
    writeJson(file, { accessKeyId: 'AKIASECOND', secretAccessKey: 'secret' })
    await core.loadSecrets(options)

    const credentials = await sm.send.getCall(1).thisValue.config.credentials()
    expect(credentials.accessKeyId).toBe('AKIASECOND')
  })
})

describe('updateSecret', () => {
  it('works with the default strategy (multi) and reuses the client that read the secret', async () => {
    sm.on(GetSecretValueCommand).resolves({ SecretString: '{"a":"1"}' })
    sm.on(UpdateSecretCommand).resolves({ Name: 'team/app' })

    await core.updateSecret({ ...config, profile: 'p', baseDir: tmp }, { b: '2' })

    const [update] = sm.commandCalls(UpdateSecretCommand)
    expect(update.args[0].input).toEqual({ SecretId: 'team/app', SecretString: JSON.stringify({ a: '1', b: '2' }) })
    expect(sm.send.getCall(1).thisValue).toBe(sm.send.getCall(0).thisValue)
  })

  it('reads pathToCredentials from baseDir', async () => {
    writeJson(path.join(tmp, 'creds.json'), { accessKeyId: 'AKIAEXAMPLE', secretAccessKey: 'secret' })
    sm.on(GetSecretValueCommand).resolves({ SecretString: '{"a":"1"}' })
    sm.on(UpdateSecretCommand).resolves({})

    await core.updateSecret({ ...config, strategy: 'credentials', pathToCredentials: 'creds.json', baseDir: tmp }, { b: '2' })

    expect(sm.commandCalls(UpdateSecretCommand)).toHaveLength(1)
  })

  it.each([[null], [['x']], ['x'], [1]])('refuses %p as values and sends nothing', async (values) => {
    await expect(core.updateSecret({ ...config, strategy: 'unset', baseDir: tmp }, values)).rejects.toThrow(
      'The values to merge must be an object of key/value pairs'
    )
    expect(sm.calls()).toHaveLength(0)
  })

  it('sends KmsKeyId only when the options have one', async () => {
    sm.on(GetSecretValueCommand).resolves({ SecretString: '{}' })
    sm.on(UpdateSecretCommand).resolves({})

    await core.updateSecret({ ...config, strategy: 'unset', baseDir: tmp }, { b: '2' })
    await core.updateSecret({ ...config, strategy: 'unset', kmsKeyId: 'key-1', baseDir: tmp }, { b: '2' })

    const [first, second] = sm.commandCalls(UpdateSecretCommand)
    expect(first.args[0].input).not.toHaveProperty('KmsKeyId')
    expect(second.args[0].input.KmsKeyId).toBe('key-1')
  })

  it('names the kmsKeyId in the log only when there is one', async () => {
    sm.on(GetSecretValueCommand).resolves({ SecretString: '{}' })
    sm.on(UpdateSecretCommand).resolves({})

    await core.updateSecret({ ...config, strategy: 'unset', baseDir: tmp }, { b: '2' })

    expect(printed()).not.toContain('undefined')
  })

  it('refreshes the local copy, so the next run does not load stale values', async () => {
    const options = { ...config, strategy: 'unset', localDir: 'aws-secrets', baseDir: tmp }
    writeJson(path.join(tmp, 'aws-secrets', 'team', 'app.json'), { a: '1' })
    sm.on(GetSecretValueCommand).resolves({ SecretString: '{"a":"1"}' })
    sm.on(UpdateSecretCommand).resolves({})

    await core.updateSecret(options, { b: '2' })
    sm.reset()
    const loaded = await core.loadSecrets(options)

    expect(loaded).toEqual({ a: '1', b: '2' })
    expect(sm.calls()).toHaveLength(0)
  })
})

describe('local copy', () => {
  it('gives two ARNs with dashes in the name two different files', () => {
    const a = createFilePath('d', 'arn:aws:secretsmanager:eu-west-2:111122223333:secret:team-app-db-AbCdEf')
    const b = createFilePath('d', 'arn:aws:secretsmanager:eu-west-2:111122223333:secret:team-web-api-XyZ123')

    expect(a).toBe(path.join('d', 'team-app-db-AbCdEf.json'))
    expect(b).toBe(path.join('d', 'team-web-api-XyZ123.json'))
  })

  it('refuses a secret name that leaves the directory', async () => {
    await expect(core.loadSecrets({ ...config, secretName: '../../etc/passwd', localDir: 'aws-secrets', baseDir: tmp })).rejects.toThrow(
      'resolves outside the local secrets directory'
    )
    expect(sm.calls()).toHaveLength(0)
  })

  itPosix('writes the copy readable by its owner only', async () => {
    sm.on(GetSecretValueCommand).resolves({ SecretString: '{"a":"b"}' })

    await core.loadSecrets({ ...config, strategy: 'unset', localDir: 'aws-secrets', baseDir: tmp })

    expect(fs.statSync(path.join(tmp, 'aws-secrets', 'team', 'app.json')).mode & 0o777).toBe(0o600)
    expect(fs.statSync(path.join(tmp, 'aws-secrets')).mode & 0o777).toBe(0o700)
  })

  it('uses an absolute localDir as it is', async () => {
    const cache = path.join(tmp, 'cache')
    sm.on(GetSecretValueCommand).resolves({ SecretString: '{"a":"b"}' })

    await core.loadSecrets({ ...config, strategy: 'unset', localDir: cache, baseDir: path.join(tmp, 'project') })

    expect(fs.existsSync(path.join(cache, 'team', 'app.json'))).toBe(true)
  })

  it('loads the local copy without calling AWS', async () => {
    writeJson(path.join(tmp, 'aws-secrets', 'team', 'app.json'), { a: 'local' })

    const secrets = await core.loadSecrets({ ...config, localDir: 'aws-secrets', baseDir: tmp })

    expect(secrets).toEqual({ a: 'local' })
    expect(sm.calls()).toHaveLength(0)
  })
})

describe('strategies', () => {
  it("'default' leaves the caller's profile alone, also inside multi", async () => {
    const options = { ...config, profile: 'mine', baseDir: tmp }
    sm.on(GetSecretValueCommand).rejectsOnce(new Error('expired')).resolves({ SecretString: '{"a":"b"}' })

    await core.loadSecrets({ ...options, strategy: 'multi' })
    await core.loadSecrets({ ...options, strategy: 'default' })

    expect(options.profile).toBe('mine')
  })

  it('multi names the reason of every failed attempt', async () => {
    sm.on(GetSecretValueCommand).rejects(new Error('Could not load credentials from any providers'))

    const err = await failure(core.loadSecrets({ ...config, baseDir: tmp }))

    expect(err.message).toContain("profile: The 'profile' strategy needs the 'profile' option")
    expect(err.message).toContain('unset: Could not load credentials from any providers')
    expect(err.message).toContain("credentials: The 'credentials' strategy needs the 'pathToCredentials' option")
    expect(printed()).not.toContain('Cannot read properties of undefined')
  })

  it('silent mode prints the status lines only', async () => {
    sm.on(GetSecretValueCommand).resolves({ SecretString: '{"a":"b"}' })

    await core.loadSecrets({ ...config, strategy: 'unset', silent: true, baseDir: tmp })

    expect(printed()).toContain('Secret loaded correctly')
    expect(printed()).not.toMatch(/attempt|Extracting|credentials are set up/)
  })

  it('prints no debug leftovers', async () => {
    sm.on(GetSecretValueCommand).resolves({ SecretString: '{"a":"b"}' })

    await core.loadSecrets({ ...config, strategy: 'profile', profile: 'p', baseDir: tmp })

    expect(output).not.toContain('HERE')
  })
})
