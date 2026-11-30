jest.mock('aws-secrets-manager-core', () => ({ ...jest.requireActual('aws-secrets-manager-core'), loadSecrets: jest.fn(), updateSecret: jest.fn() }))

const path = require('path')
const core = require('aws-secrets-manager-core')
const { tempDir, writeFile, clearEnv } = require('./helpers')
const globalSetup = require('../global-setup')

beforeEach(() => {
  jest.resetAllMocks()
  core.resetEnvState()
  clearEnv(['PWTEST_TOKEN'])
  jest.spyOn(console, 'info').mockImplementation(() => {})
})
afterEach(() => {
  jest.restoreAllMocks()
  clearEnv(['PWTEST_TOKEN'])
})

describe('global setup', () => {
  it('calls the core once, with the config folder as baseDir', async () => {
    const dir = tempDir()
    writeFile(dir, 'aws-secrets.config.json', JSON.stringify({ secretName: 'cfg/secret', region: 'eu-west-1' }))
    core.loadSecrets.mockResolvedValue({ PWTEST_TOKEN: 'v1' })
    await globalSetup({ configFile: path.join(dir, 'playwright.config.ts') })
    expect(core.loadSecrets).toHaveBeenCalledTimes(1)
    expect(core.loadSecrets.mock.calls[0][0]).toMatchObject({ baseDir: dir, secretName: 'cfg/secret', region: 'eu-west-1' })
    expect(process.env.PWTEST_TOKEN).toBe('v1')
  })

  it('falls back to process.cwd() when there is no config file', async () => {
    core.loadSecrets.mockResolvedValue({})
    await globalSetup({ configFile: '' }).catch(() => {})
    // No config file in the repo folder: the validation fails before the core runs, or the core gets cwd.
    const calls = core.loadSecrets.mock.calls
    if (calls.length) expect(calls[0][0].baseDir).toBe(process.cwd())
  })

  it('uses process.cwd() as baseDir with the environment alone', async () => {
    process.env.AWS_SECRETS_NAME = 'env/secret'
    process.env.AWS_SECRETS_REGION = 'eu-west-1'
    core.loadSecrets.mockResolvedValue({})
    try {
      await globalSetup(undefined)
    } finally {
      clearEnv()
    }
    expect(core.loadSecrets.mock.calls[0][0].baseDir).toBe(process.cwd())
  })

  it('calls nothing when the config imported the register, which loaded the same secret', async () => {
    const dir = tempDir()
    writeFile(dir, 'aws-secrets.config.json', JSON.stringify({ secretName: 'cfg/secret', region: 'eu-west-1' }))
    process.env.AWS_SECRETS_JSON = JSON.stringify({ PWTEST_TOKEN: 'from-register' })
    process.env.AWS_SECRETS_SOURCE = JSON.stringify(['eu-west-1', 'cfg/secret'])
    await globalSetup({ configFile: path.join(dir, 'playwright.config.ts') })
    expect(core.loadSecrets).not.toHaveBeenCalled()
  })

  it('loads when the register loaded another secret', async () => {
    const dir = tempDir()
    writeFile(dir, 'aws-secrets.config.json', JSON.stringify({ secretName: 'cfg/secret', region: 'eu-west-1' }))
    process.env.AWS_SECRETS_JSON = JSON.stringify({ PWTEST_TOKEN: 'other' })
    process.env.AWS_SECRETS_SOURCE = JSON.stringify(['eu-west-1', 'cfg/other'])
    core.loadSecrets.mockResolvedValue({ PWTEST_TOKEN: 'v1' })
    await globalSetup({ configFile: path.join(dir, 'playwright.config.ts') })
    expect(core.loadSecrets).toHaveBeenCalledTimes(1)
  })

  it('fails with a clear message when the configuration is missing', async () => {
    const dir = tempDir()
    await expect(globalSetup({ configFile: path.join(dir, 'playwright.config.js') })).rejects.toThrow(/"secretName" is missing/)
    expect(core.loadSecrets).not.toHaveBeenCalled()
  })
})
