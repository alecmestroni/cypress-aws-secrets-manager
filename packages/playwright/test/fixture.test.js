jest.mock('aws-secrets-manager-core', () => ({ ...jest.requireActual('aws-secrets-manager-core'), loadSecrets: jest.fn(), updateSecret: jest.fn() }))

// The fake test object records the fixture definitions it receives.
jest.mock(
  '@playwright/test',
  () => {
    const expect = jest.fn()
    const test = { extend: jest.fn((fixtures) => ({ extended: true, fixtures })) }
    return { test, expect }
  },
  { virtual: true }
)

const core = require('aws-secrets-manager-core')
const playwright = require('@playwright/test')
const { clearEnv } = require('./helpers')

beforeEach(() => {
  core.resetEnvState()
  clearEnv()
})

describe('the test entry point', () => {
  it('extends test with a worker-scoped secrets fixture and re-exports expect', () => {
    const entry = require('../test')
    expect(entry.expect).toBe(playwright.expect)
    expect(entry.test.extended).toBe(true)
    const [fn, options] = entry.test.fixtures.secrets
    expect(options).toEqual({ scope: 'worker' })
    expect(typeof fn).toBe('function')
  })

  it('hands getSecrets() to the test', async () => {
    process.env.AWS_SECRETS_JSON = JSON.stringify({ A: 'b', N: 2 })
    const { test } = require('../test')
    const use = jest.fn()
    await test.fixtures.secrets[0]({}, use)
    expect(use).toHaveBeenCalledWith({ A: 'b', N: 2 })
  })

  it('fails with the setup error when the secrets are not loaded', async () => {
    const { test } = require('../test')
    await expect(test.fixtures.secrets[0]({}, jest.fn())).rejects.toThrow(/did not run/)
  })

  it('is not loaded by the main entry', () => {
    jest.resetModules()
    playwright.test.extend.mockClear()
    require('../index')
    require('../global-setup')
    expect(playwright.test.extend).not.toHaveBeenCalled()
  })
})
