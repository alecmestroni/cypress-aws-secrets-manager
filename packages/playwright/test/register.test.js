jest.mock('aws-secrets-manager-core', () => ({ ...jest.requireActual('aws-secrets-manager-core'), loadSync: jest.fn() }))

const core = require('aws-secrets-manager-core')
const { clearEnv } = require('./helpers')

const KEYS = ['PWTEST_TOKEN', 'PWTEST_COUNT']
const reply = (secrets, extra = {}) => ({ reused: false, secrets, options: { secretName: 'my/secret', region: 'eu-west-1', ...extra } })

beforeEach(() => {
  jest.resetAllMocks()
  core.resetEnvState()
  clearEnv(KEYS)
})
afterEach(() => clearEnv(KEYS))

describe('register', () => {
  it('loads the secret synchronously when the config imports it', () => {
    core.loadSync.mockReturnValue(reply({ PWTEST_TOKEN: 'v1', PWTEST_COUNT: 3 }))
    jest.isolateModules(() => require('../register'))
    expect(core.loadSync).toHaveBeenCalledTimes(1)
    expect(process.env.PWTEST_TOKEN).toBe('v1')
    expect(process.env.PWTEST_COUNT).toBe('3')
  })
})

describe('loadSecretsSync', () => {
  const { loadSecretsSync, getSecrets } = require('../index')

  it('fills process.env, names the source and returns the secret', () => {
    core.loadSync.mockReturnValue(reply({ PWTEST_TOKEN: 'v1' }))
    expect(loadSecretsSync({ baseDir: __dirname })).toEqual({ PWTEST_TOKEN: 'v1' })
    expect(core.loadSync).toHaveBeenCalledWith({ baseDir: __dirname })
    expect(getSecrets()).toEqual({ PWTEST_TOKEN: 'v1' })
    expect(core.hasSecretsFor({ secretName: 'my/secret', region: 'eu-west-1' })).toBe(true)
  })

  it('in a worker, returns the inherited secret and writes nothing', () => {
    process.env.AWS_SECRETS_JSON = JSON.stringify({ PWTEST_TOKEN: 'inherited' })
    core.loadSync.mockReturnValue({ reused: true })
    expect(loadSecretsSync()).toEqual({ PWTEST_TOKEN: 'inherited' })
    expect(process.env.PWTEST_TOKEN).toBeUndefined()
  })

  it('takes override from the resolved options', () => {
    process.env.PWTEST_TOKEN = 'mine'
    core.loadSync.mockReturnValue(reply({ PWTEST_TOKEN: 'fresh' }, { override: true }))
    loadSecretsSync()
    expect(process.env.PWTEST_TOKEN).toBe('fresh')
  })
})
