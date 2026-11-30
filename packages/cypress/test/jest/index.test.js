// The plugin maps config.env onto the core options. The core is mocked here.
jest.mock('aws-secrets-manager-core', () => ({
  ...jest.requireActual('aws-secrets-manager-core'),
  loadSecrets: jest.fn(),
  updateSecret: jest.fn()
}))

const path = require('path')
const { spawnSync } = require('child_process')
const core = require('aws-secrets-manager-core')
const { getSecretFromAWS, updateSecret } = require('../../src/index')
const registerTasks = require('../../src/tasks')

const config = { secretName: 'test-secret', region: 'us-west-2' }
const directory = '/some/directory'

let output

beforeEach(() => {
  jest.clearAllMocks()
  output = []
  for (const method of ['log', 'warn', 'error']) {
    jest.spyOn(console, method).mockImplementation((...args) => output.push(args.join(' ')))
  }
})

afterEach(() => jest.restoreAllMocks())

describe('getSecretFromAWS', () => {
  it('returns env as it is and warns when the config is missing', async () => {
    const env = { AWS_SSO_STRATEGY: 'unset' }

    await expect(getSecretFromAWS(env, directory)).resolves.toBe(env)

    expect(output.join('\n')).toContain('Continuing without secrets!')
    expect(core.loadSecrets).not.toHaveBeenCalled()
  })

  it.each([[{ region: 'us-west-2' }], [{ secretName: 'secretName' }]])('throws when %p misses a mandatory key', async (partial) => {
    await expect(getSecretFromAWS({ AWS_SECRET_MANAGER_CONFIG: partial }, directory)).rejects.toThrow(
      'The object MUST contain these mandatory properties: secretName,region'
    )
    expect(core.loadSecrets).not.toHaveBeenCalled()
  })

  it('maps every setting onto the core options', async () => {
    core.loadSecrets.mockResolvedValue({})
    const fullConfig = { ...config, profile: 'p', kmsKeyId: 'k', pathToCredentials: 'creds.json', extra: 'ignored' }

    await getSecretFromAWS(
      { AWS_SSO_STRATEGY: 'credentials', AWS_SECRETS_LOCAL_DIR: 'aws-secrets', ENV_LOG_MODE: 'silent', AWS_SECRET_MANAGER_CONFIG: fullConfig },
      directory
    )

    expect(core.loadSecrets).toHaveBeenCalledWith({
      secretName: 'test-secret',
      region: 'us-west-2',
      profile: 'p',
      kmsKeyId: 'k',
      pathToCredentials: 'creds.json',
      strategy: 'credentials',
      localDir: 'aws-secrets',
      baseDir: directory,
      silent: true,
      logger: { log: expect.any(Function), warn: expect.any(Function), error: expect.any(Function) }
    })
  })

  it('defaults to the multi strategy and to the working directory', async () => {
    core.loadSecrets.mockResolvedValue({})

    await getSecretFromAWS({ AWS_SECRET_MANAGER_CONFIG: config })

    expect(core.loadSecrets).toHaveBeenCalledWith(expect.objectContaining({ strategy: 'multi', baseDir: process.cwd(), silent: false }))
  })

  // A value on the command line must win over the old name in the config file.
  it('prefers AWS_SECRET_MANAGER_CONFIG when both spellings are set', async () => {
    core.loadSecrets.mockResolvedValue({})

    await getSecretFromAWS({ awsSecretsManagerConfig: config, AWS_SECRET_MANAGER_CONFIG: { ...config, secretName: 'other' } }, directory)

    expect(core.loadSecrets).toHaveBeenCalledWith(expect.objectContaining({ secretName: 'other' }))
  })

  it('returns env merged with the secret, and the secret wins', async () => {
    core.loadSecrets.mockResolvedValue({ key: 'remote', other: 'x' })
    const env = { key: 'old', keep: 'yes', AWS_SECRET_MANAGER_CONFIG: config }

    await expect(getSecretFromAWS(env, directory)).resolves.toEqual({ ...env, key: 'remote', other: 'x' })
  })

  it('wraps a core failure, and logs it', async () => {
    core.loadSecrets.mockRejectedValue(new Error('AWS error'))

    await expect(getSecretFromAWS({ AWS_SECRET_MANAGER_CONFIG: config }, directory)).rejects.toThrow('Uncaught error loading secrets: AWS error')
    expect(output.join('\n')).toContain('AWS error')
  })

  it('prints the start banner, also in silent mode', async () => {
    core.loadSecrets.mockResolvedValue({})

    await getSecretFromAWS({ ENV_LOG_MODE: 'silent', AWS_SECRET_MANAGER_CONFIG: config }, directory)

    expect(output.join('\n')).toContain('Starting plugin: ')
  })
})

describe('a wrong setup gets a clear message', () => {
  it('names AWS_SECRET_MANAGER_CONFIG when the config is missing', async () => {
    await getSecretFromAWS({}, directory)

    expect(output.join('\n')).toContain('Missing AWS_SECRET_MANAGER_CONFIG in env variables. Continuing without secrets!')
  })

  it('takes no env at all, and warns', async () => {
    await expect(getSecretFromAWS(undefined, directory)).resolves.toEqual({})

    expect(output.join('\n')).toContain('Missing AWS_SECRET_MANAGER_CONFIG')
  })

  // Cypress gives --env AWS_SECRET_MANAGER_CONFIG=my-team/e2e as text. Its key list was "0" to "10".
  it('refuses a config that is text, and lists no character', async () => {
    await expect(getSecretFromAWS({ AWS_SECRET_MANAGER_CONFIG: 'my-team/e2e' }, directory)).rejects.toThrow(
      'AWS_SECRET_MANAGER_CONFIG must be an object with secretName and region'
    )
    await expect(updateSecret({ AWS_SECRET_MANAGER_CONFIG: 'my-team/e2e' }, { a: '1' }, directory)).rejects.toThrow(
      'AWS_SECRET_MANAGER_CONFIG must be an object with secretName and region'
    )

    expect(output.join('\n')).not.toContain('"0"')
    expect(core.loadSecrets).not.toHaveBeenCalled()
    expect(core.updateSecret).not.toHaveBeenCalled()
  })

  it('passes a numeric AWS_SECRETS_LOCAL_DIR as a folder name', async () => {
    core.loadSecrets.mockResolvedValue({})

    await getSecretFromAWS({ AWS_SECRETS_LOCAL_DIR: 2024, AWS_SECRET_MANAGER_CONFIG: config }, directory)

    expect(core.loadSecrets).toHaveBeenCalledWith(expect.objectContaining({ localDir: '2024' }))
  })

  it('does not print again an error that the core printed', async () => {
    const reported = Object.defineProperty(new Error('All login attempts have been exhausted.'), Symbol.for('aws-secrets-manager-core.reported'), { value: true })
    core.loadSecrets.mockRejectedValue(reported)

    await expect(getSecretFromAWS({ AWS_SECRET_MANAGER_CONFIG: config }, directory)).rejects.toThrow(
      'Uncaught error loading secrets: All login attempts have been exhausted.'
    )

    expect(output.join('\n')).not.toContain('All login attempts')
  })
})

describe('updateSecret', () => {
  it('throws when the config is missing', async () => {
    await expect(updateSecret({}, { a: '1' }, directory)).rejects.toThrow('Missing AWS_SECRET_MANAGER_CONFIG in env variables')
    expect(core.updateSecret).not.toHaveBeenCalled()
  })

  it.each([[null], [['x']], ['x'], [1]])('refuses %p as secretValue', async (secretValue) => {
    await expect(updateSecret({ AWS_SECRET_MANAGER_CONFIG: config }, secretValue, directory)).rejects.toThrow(
      'secretValue must be an object of key/value pairs'
    )
    expect(core.updateSecret).not.toHaveBeenCalled()
  })

  it('passes the mapped options and the values to the core, and returns its result', async () => {
    core.updateSecret.mockResolvedValue({ Name: 'test-secret' })

    const result = await updateSecret({ AWS_SSO_STRATEGY: 'unset', AWS_SECRET_MANAGER_CONFIG: config }, { a: '1' }, directory)

    expect(result).toEqual({ Name: 'test-secret' })
    expect(core.updateSecret).toHaveBeenCalledWith(expect.objectContaining({ ...config, strategy: 'unset', baseDir: directory }), { a: '1' })
  })
})

describe('tasks', () => {
  it('registers updateSecret, with config.env and config.projectRoot', async () => {
    core.updateSecret.mockResolvedValue({ Name: 'test-secret' })
    const on = jest.fn()
    const env = { AWS_SECRET_MANAGER_CONFIG: config }

    registerTasks(on, { env, projectRoot: directory })
    const [[event, tasks]] = on.mock.calls

    expect(event).toBe('task')
    await expect(tasks.updateSecret({ a: '1' })).resolves.toEqual({ Name: 'test-secret' })
    expect(core.updateSecret).toHaveBeenCalledWith(expect.objectContaining({ baseDir: directory }), { a: '1' })
  })

  // Cypress gives the absolute path of the config file. The README passes its folder, __dirname, to getSecretFromAWS.
  it('uses the folder of the config file, also when --config-file puts it in a subfolder', async () => {
    core.updateSecret.mockResolvedValue({ Name: 'test-secret' })
    const on = jest.fn()
    const configFile = path.join(directory, 'config', 'cypress.config.js')

    registerTasks(on, { env: { AWS_SECRET_MANAGER_CONFIG: config }, projectRoot: directory, configFile })
    await on.mock.calls[0][1].updateSecret({ a: '1' })

    expect(core.updateSecret).toHaveBeenCalledWith(expect.objectContaining({ baseDir: path.join(directory, 'config') }), { a: '1' })
  })

  it('takes the folder as a third argument, for a project that passes another folder to getSecretFromAWS', async () => {
    core.updateSecret.mockResolvedValue({ Name: 'test-secret' })
    const on = jest.fn()
    const configFile = path.join(directory, 'cypress.config.js')

    registerTasks(on, { env: { AWS_SECRET_MANAGER_CONFIG: config }, projectRoot: directory, configFile }, path.join(directory, 'e2e'))
    await on.mock.calls[0][1].updateSecret({ a: '1' })

    expect(core.updateSecret).toHaveBeenCalledWith(expect.objectContaining({ baseDir: path.join(directory, 'e2e') }), { a: '1' })
  })
})

describe('tasks types', () => {
  it('accept the config that Cypress passes, and a folder as the third argument', () => {
    const tsc = require.resolve('typescript/bin/tsc')
    const fixture = path.join(__dirname, '..', 'types', 'tasks.ts')
    const result = spawnSync(process.execPath, [tsc, '--noEmit', '--strict', '--skipLibCheck', fixture], { encoding: 'utf8' })
    expect(result.stdout + result.stderr).toBe('')
    expect(result.status).toBe(0)
  })
})
