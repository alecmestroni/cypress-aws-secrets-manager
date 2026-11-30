// The plugin over the real core. AWS is mocked, the file system is real.
const fs = require('fs')
const os = require('os')
const path = require('path')
const { mockClient } = require('aws-sdk-client-mock')
const { SecretsManagerClient, GetSecretValueCommand, UpdateSecretCommand } = require('@aws-sdk/client-secrets-manager')
const { getSecretFromAWS, updateSecret } = require('../../src/index')
const registerTasks = require('../../src/tasks')

const sm = mockClient(SecretsManagerClient)
const config = { secretName: 'team/app', region: 'eu-west-2' }
let output
let tmp

const printed = () => output.join('\n')
const writeJson = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(value))
}

beforeEach(() => {
  sm.reset()
  output = []
  for (const method of ['log', 'warn', 'error']) {
    jest.spyOn(console, method).mockImplementation((...args) => output.push(args.join(' ')))
  }
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'casm-cypress-'))
})

afterEach(() => {
  jest.restoreAllMocks()
  fs.rmSync(tmp, { recursive: true, force: true })
})

it('the package entry exports getSecretFromAWS and updateSecret, as index.d.ts declares', () => {
  const entry = require('../..')

  expect(typeof entry.getSecretFromAWS).toBe('function')
  expect(typeof entry.updateSecret).toBe('function')
})

it('loads a secret into env', async () => {
  sm.on(GetSecretValueCommand).resolves({ SecretString: '{"API_KEY":"k"}' })

  const env = await getSecretFromAWS({ AWS_SSO_STRATEGY: 'unset', awsSecretsManagerConfig: config }, tmp)

  expect(env.API_KEY).toBe('k')
  expect(printed()).toContain('Secret loaded correctly')
  expect(printed()).not.toContain('"k"')
})

it('a plaintext secret fails without printing its value', async () => {
  sm.on(GetSecretValueCommand).resolves({ SecretString: 'hunter2-plaintext' })

  await expect(getSecretFromAWS({ AWS_SSO_STRATEGY: 'unset', awsSecretsManagerConfig: config }, tmp)).rejects.toThrow(
    'Uncaught error loading secrets: Secret "team/app" is not a JSON object of key/value pairs'
  )
  expect(printed()).not.toContain('hunter2')
})

it('an update refreshes the local copy that the next run loads', async () => {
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

it('the updateSecret task resolves paths from config.projectRoot', async () => {
  writeJson(path.join(tmp, 'creds.json'), { accessKeyId: 'AKIAEXAMPLE', secretAccessKey: 'secret' })
  sm.on(GetSecretValueCommand).resolves({ SecretString: '{"a":"1"}' })
  sm.on(UpdateSecretCommand).resolves({ Name: 'team/app' })
  const on = jest.fn()
  const env = { AWS_SSO_STRATEGY: 'credentials', awsSecretsManagerConfig: { ...config, pathToCredentials: 'creds.json' } }

  registerTasks(on, { env, projectRoot: tmp })
  const [[, tasks]] = on.mock.calls

  await expect(tasks.updateSecret({ b: '2' })).resolves.toEqual({ Name: 'team/app' })
})

it('silent mode keeps the banner and the status line only', async () => {
  sm.on(GetSecretValueCommand).resolves({ SecretString: '{"a":"b"}' })

  await getSecretFromAWS({ ENV_LOG_MODE: 'silent', AWS_SSO_STRATEGY: 'unset', awsSecretsManagerConfig: config }, tmp)

  expect(printed()).toContain('Starting plugin')
  expect(printed()).toContain('Secret loaded correctly')
  expect(printed()).not.toMatch(/attempt|Extracting|credentials are set up/)
})

describe('the output streams, as in 2.x', () => {
  const lines = (method) => console[method].mock.calls.map((args) => args.join(' ')).join('\n')
  const notFound = () => Object.assign(new Error("Secrets Manager can't find the specified secret."), { name: 'ResourceNotFoundException' })

  it('the progress goes to stdout, and nothing to stderr', async () => {
    sm.on(GetSecretValueCommand).resolves({ SecretString: '{"a":"b"}' })

    await getSecretFromAWS({ AWS_SSO_STRATEGY: 'unset', AWS_SECRET_MANAGER_CONFIG: config }, tmp)

    expect(lines('log')).toContain('Starting plugin')
    expect(lines('log')).toContain('AWS SSO strategy')
    expect(lines('log')).toContain('Secret loaded correctly')
    expect(console.error).not.toHaveBeenCalled()
    expect(console.warn).not.toHaveBeenCalled()
  })

  it('the warning about a missing config goes to stderr', async () => {
    await getSecretFromAWS({}, tmp)

    expect(lines('warn')).toContain('Missing AWS_SECRET_MANAGER_CONFIG')
  })

  it('a load error goes to stderr, once', async () => {
    sm.on(GetSecretValueCommand).rejects(notFound())

    await expect(getSecretFromAWS({ AWS_SSO_STRATEGY: 'unset', AWS_SECRET_MANAGER_CONFIG: config }, tmp)).rejects.toThrow(
      "Uncaught error loading secrets: ResourceNotFoundException: Secrets Manager can't find the specified secret."
    )

    expect(printed().split("can't find the specified secret").length - 1).toBe(1)
    expect(lines('error')).toContain("can't find the specified secret")
  })

  it('an update error goes to stderr, once', async () => {
    sm.on(GetSecretValueCommand).rejects(notFound())

    await expect(updateSecret({ AWS_SSO_STRATEGY: 'unset', AWS_SECRET_MANAGER_CONFIG: config }, { a: '1' }, tmp)).rejects.toThrow(
      "can't find the specified secret"
    )

    expect(printed().split("can't find the specified secret").length - 1).toBe(1)
  })

  it('a numeric AWS_SECRETS_LOCAL_DIR names the folder of the local copy', async () => {
    writeJson(path.join(tmp, '2024', 'team', 'app.json'), { a: 'local' })

    await expect(getSecretFromAWS({ AWS_SECRETS_LOCAL_DIR: 2024, AWS_SECRET_MANAGER_CONFIG: config }, tmp)).resolves.toMatchObject({ a: 'local' })
    expect(sm.calls()).toHaveLength(0)
  })
})
