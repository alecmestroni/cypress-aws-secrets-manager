// One test per bug fixed after the code review. AWS is mocked, the file system is real.
const fs = require('fs')
const os = require('os')
const path = require('path')
const { mockClient } = require('aws-sdk-client-mock')
const { SecretsManagerClient, GetSecretValueCommand, UpdateSecretCommand } = require('@aws-sdk/client-secrets-manager')
const { getSecretFromAWS, updateSecret } = require('../../src/index')
const utils = require('../../src/utils')
const registerTasks = require('../../src/tasks')
const { setSilentMode } = require('../../src/config')

const sm = mockClient(SecretsManagerClient)
const config = { secretName: 'team/app', region: 'eu-west-2' }
const itPosix = process.platform === 'win32' ? it.skip : it
let output
let tmp

const printed = () => output.join('\n')
const writeJson = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value))
}
const failure = (promise) => promise.then(() => { throw new Error('expected a rejection') }, (err) => err)

beforeEach(() => {
  sm.reset()
  setSilentMode(false)
  output = []
  for (const method of ['log', 'warn', 'error']) {
    jest.spyOn(console, method).mockImplementation((...args) => output.push(args.join(' ')))
  }
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'casm-'))
})

afterEach(() => {
  jest.restoreAllMocks()
  fs.rmSync(tmp, { recursive: true, force: true })
})

describe('secret values never reach the logs', () => {
  it('a plaintext secret fails without printing its value', async () => {
    sm.on(GetSecretValueCommand).resolves({ SecretString: 'hunter2-plaintext' })

    const err = await failure(getSecretFromAWS({ AWS_SSO_STRATEGY: 'unset', awsSecretsManagerConfig: config }, tmp))

    expect(err.message).toContain('plaintext secrets are not supported')
    expect(err.message).not.toContain('hunter2')
    expect(printed()).not.toContain('hunter2')
  })

  it('the same holds when multi reads the secret', async () => {
    sm.on(GetSecretValueCommand).resolves({ SecretString: 'hunter2-plaintext' })

    const err = await failure(getSecretFromAWS({ awsSecretsManagerConfig: { ...config, profile: 'p' } }, tmp))

    expect(err.message).not.toContain('hunter2')
    expect(printed()).not.toContain('hunter2')
  })

  it('a JSON value that is not an object is refused', async () => {
    sm.on(GetSecretValueCommand).resolves({ SecretString: '["a","b"]' })

    await expect(getSecretFromAWS({ AWS_SSO_STRATEGY: 'unset', awsSecretsManagerConfig: config }, tmp)).rejects.toThrow(
      'is not a JSON object of key/value pairs'
    )
  })

  it('a malformed local copy fails without printing its content', async () => {
    writeJson(path.join(tmp, 'aws-secrets', 'team', 'app.json'), '{"password": hunter2}')

    const err = await failure(
      getSecretFromAWS({ AWS_SSO_STRATEGY: 'unset', AWS_SECRETS_LOCAL_DIR: 'aws-secrets', awsSecretsManagerConfig: config }, tmp)
    )

    expect(err.message).toContain('is not valid JSON')
    expect(err.message).not.toContain('hunter2')
    expect(printed()).not.toContain('hunter2')
  })

  it('a credentials file that fails validation prints key names, never values', async () => {
    writeJson(path.join(tmp, 'creds.json'), { accessKeyId: 'AKIAEXAMPLELEAK', sessionToken: 'TOKENLEAK' })

    const err = await failure(
      getSecretFromAWS({ AWS_SSO_STRATEGY: 'credentials', awsSecretsManagerConfig: { ...config, pathToCredentials: 'creds.json' } }, tmp)
    )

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

    const env = await getSecretFromAWS(
      { AWS_SSO_STRATEGY: 'credentials', awsSecretsManagerConfig: { ...config, pathToCredentials: 'creds.json' } },
      tmp
    )

    expect(env.a).toBe('b')
    const credentials = await sm.send.getCall(0).thisValue.config.credentials()
    expect(credentials.accessKeyId).toBe('AKIAEXAMPLE')
    expect(credentials.sessionToken).toBeUndefined()
  })

  it('uses an absolute pathToCredentials as it is', async () => {
    const outside = path.join(tmp, 'outside', 'creds.json')
    writeJson(outside, { accessKeyId: 'AKIAEXAMPLE', secretAccessKey: 'secret', sessionToken: 'token' })
    sm.on(GetSecretValueCommand).resolves({ SecretString: '{"a":"b"}' })

    const env = await getSecretFromAWS(
      { AWS_SSO_STRATEGY: 'credentials', awsSecretsManagerConfig: { ...config, pathToCredentials: outside } },
      path.join(tmp, 'project')
    )

    expect(env.a).toBe('b')
  })

  it('still finds a .json credentials file named without its extension', async () => {
    writeJson(path.join(tmp, 'creds.json'), { accessKeyId: 'AKIAEXAMPLE', secretAccessKey: 'secret' })
    sm.on(GetSecretValueCommand).resolves({ SecretString: '{"a":"b"}' })

    const env = await getSecretFromAWS(
      { AWS_SSO_STRATEGY: 'credentials', awsSecretsManagerConfig: { ...config, pathToCredentials: 'creds' } },
      tmp
    )

    expect(env.a).toBe('b')
  })
})

describe('updateSecret', () => {
  it('works with the default strategy (multi) and reuses the client that read the secret', async () => {
    sm.on(GetSecretValueCommand).resolves({ SecretString: '{"a":"1"}' })
    sm.on(UpdateSecretCommand).resolves({ Name: 'team/app' })

    await updateSecret({ awsSecretsManagerConfig: { ...config, profile: 'p' } }, { b: '2' }, tmp)

    const [update] = sm.commandCalls(UpdateSecretCommand)
    expect(update.args[0].input).toEqual({ SecretId: 'team/app', SecretString: JSON.stringify({ a: '1', b: '2' }) })
    expect(sm.send.getCall(1).thisValue).toBe(sm.send.getCall(0).thisValue)
  })

  it('reads pathToCredentials from the directory it is given', async () => {
    writeJson(path.join(tmp, 'creds.json'), { accessKeyId: 'AKIAEXAMPLE', secretAccessKey: 'secret' })
    sm.on(GetSecretValueCommand).resolves({ SecretString: '{"a":"1"}' })
    sm.on(UpdateSecretCommand).resolves({})

    await updateSecret(
      { AWS_SSO_STRATEGY: 'credentials', awsSecretsManagerConfig: { ...config, pathToCredentials: 'creds.json' } },
      { b: '2' },
      tmp
    )

    expect(sm.commandCalls(UpdateSecretCommand)).toHaveLength(1)
  })

  it.each([[null], [['x']], ['x'], [1]])('refuses %p as secretValue and sends nothing', async (secretValue) => {
    await expect(updateSecret({ AWS_SSO_STRATEGY: 'unset', awsSecretsManagerConfig: config }, secretValue, tmp)).rejects.toThrow(
      'secretValue must be an object of key/value pairs'
    )
    expect(sm.calls()).toHaveLength(0)
  })

  it('sends KmsKeyId only when the config has one', async () => {
    sm.on(GetSecretValueCommand).resolves({ SecretString: '{}' })
    sm.on(UpdateSecretCommand).resolves({})

    await updateSecret({ AWS_SSO_STRATEGY: 'unset', awsSecretsManagerConfig: { ...config, kmsKeyId: 'key-1' } }, { b: '2' }, tmp)

    expect(sm.commandCalls(UpdateSecretCommand)[0].args[0].input.KmsKeyId).toBe('key-1')
  })

  it('refreshes the local copy, so the next run does not load stale values', async () => {
    const env = { AWS_SSO_STRATEGY: 'unset', AWS_SECRETS_LOCAL_DIR: 'aws-secrets', awsSecretsManagerConfig: config }
    writeJson(path.join(tmp, 'aws-secrets', 'team', 'app.json'), { a: '1' })
    sm.on(GetSecretValueCommand).resolves({ SecretString: '{"a":"1"}' })
    sm.on(UpdateSecretCommand).resolves({})

    await updateSecret(env, { b: '2' }, tmp)
    sm.reset()
    const loaded = await getSecretFromAWS(env, tmp)

    expect(loaded).toMatchObject({ a: '1', b: '2' })
    expect(sm.calls()).toHaveLength(0)
  })
})

describe('local copy', () => {
  it('gives two ARNs with dashes in the name two different files', () => {
    const a = utils.createFilePath('d', 'arn:aws:secretsmanager:eu-west-2:111122223333:secret:team-app-db-AbCdEf')
    const b = utils.createFilePath('d', 'arn:aws:secretsmanager:eu-west-2:111122223333:secret:team-web-api-XyZ123')

    expect(a).toBe(path.join('d', 'team-app-db-AbCdEf.json'))
    expect(b).toBe(path.join('d', 'team-web-api-XyZ123.json'))
  })

  it('refuses a secret name that leaves the directory', () => {
    expect(() => utils.createFilePath('aws-secrets', '../../etc/passwd')).toThrow('resolves outside the local secrets directory')
  })

  itPosix('writes the copy readable by its owner only', async () => {
    sm.on(GetSecretValueCommand).resolves({ SecretString: '{"a":"b"}' })

    await getSecretFromAWS({ AWS_SSO_STRATEGY: 'unset', AWS_SECRETS_LOCAL_DIR: 'aws-secrets', awsSecretsManagerConfig: config }, tmp)

    expect(fs.statSync(path.join(tmp, 'aws-secrets', 'team', 'app.json')).mode & 0o777).toBe(0o600)
    expect(fs.statSync(path.join(tmp, 'aws-secrets')).mode & 0o777).toBe(0o700)
  })

  it('uses an absolute AWS_SECRETS_LOCAL_DIR as it is', async () => {
    const cache = path.join(tmp, 'cache')
    sm.on(GetSecretValueCommand).resolves({ SecretString: '{"a":"b"}' })

    await getSecretFromAWS({ AWS_SSO_STRATEGY: 'unset', AWS_SECRETS_LOCAL_DIR: cache, awsSecretsManagerConfig: config }, path.join(tmp, 'project'))

    expect(fs.existsSync(path.join(cache, 'team', 'app.json'))).toBe(true)
  })
})

describe('strategies', () => {
  it("'default' leaves the caller's profile alone, also inside multi", async () => {
    const callerConfig = { ...config, profile: 'mine' }
    sm.on(GetSecretValueCommand).rejectsOnce(new Error('expired')).resolves({ SecretString: '{"a":"b"}' })

    await utils.getAwsSecrets('multi', callerConfig, tmp)
    await utils.getAwsSecrets('default', callerConfig, tmp)

    expect(callerConfig.profile).toBe('mine')
  })

  it('multi names the reason of every failed attempt', async () => {
    sm.on(GetSecretValueCommand).rejects(new Error('Could not load credentials from any providers'))

    const err = await failure(utils.getAwsSecrets('multi', config, tmp))

    expect(err.message).toContain("profile: Missing 'profile' key in awsSecretsManagerConfig")
    expect(err.message).toContain('unset: Could not load credentials from any providers')
    expect(err.message).toContain("credentials: Missing 'pathToCredentials' key in awsSecretsManagerConfig")
    expect(printed()).not.toContain('Cannot read properties of undefined')
  })

  it('silent mode prints the status lines only', async () => {
    sm.on(GetSecretValueCommand).resolves({ SecretString: '{"a":"b"}' })

    await getSecretFromAWS({ ENV_LOG_MODE: 'silent', AWS_SSO_STRATEGY: 'unset', awsSecretsManagerConfig: config }, tmp)

    expect(printed()).toContain('Secret loaded correctly')
    expect(printed()).not.toMatch(/attempt|Extracting|credentials are set up/)
  })

  it('prints no debug leftovers', async () => {
    sm.on(GetSecretValueCommand).resolves({ SecretString: '{"a":"b"}' })

    await getSecretFromAWS({ AWS_SSO_STRATEGY: 'profile', awsSecretsManagerConfig: { ...config, profile: 'p' } }, tmp)

    expect(output).not.toContain('HERE')
  })
})

describe('public API', () => {
  it('the package entry exports getSecretFromAWS and updateSecret, as index.d.ts declares', () => {
    const entry = require('../..')

    expect(typeof entry.getSecretFromAWS).toBe('function')
    expect(typeof entry.updateSecret).toBe('function')
  })

  it('the updateSecret task resolves paths from config.projectRoot', async () => {
    writeJson(path.join(tmp, 'creds.json'), { accessKeyId: 'AKIAEXAMPLE', secretAccessKey: 'secret' })
    sm.on(GetSecretValueCommand).resolves({ SecretString: '{"a":"1"}' })
    sm.on(UpdateSecretCommand).resolves({ Name: 'team/app' })
    const on = jest.fn()
    const env = { AWS_SSO_STRATEGY: 'credentials', awsSecretsManagerConfig: { ...config, pathToCredentials: 'creds.json' } }

    registerTasks(on, { env, projectRoot: tmp })
    const [[event, tasks]] = on.mock.calls

    expect(event).toBe('task')
    await expect(tasks.updateSecret({ b: '2' })).resolves.toEqual({ Name: 'team/app' })
  })
})
