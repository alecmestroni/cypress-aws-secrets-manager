// One test per bug that the review of the published 1.0.5 found in this wrapper. The core reads no AWS here.
jest.mock('aws-secrets-manager-core', () => ({ ...jest.requireActual('aws-secrets-manager-core'), loadSync: jest.fn() }))

const core = require('aws-secrets-manager-core')
const { clearEnv } = require('./helpers')
const { loadSecretsSync } = require('../index')

const KEYS = ['API_KEY', 'BASE_URL', 'NODE_OPTIONS']
const SECRET = { API_KEY: 'k-111', BASE_URL: 'http://from-secret', NODE_OPTIONS: '--max-old-space-size=4096' }
const OPTIONS = { secretName: 'my-team/e2e', region: 'eu-west-2' }

// NODE_OPTIONS of the shell comes back after each test.
let saved
let warn
beforeEach(() => {
  saved = process.env.NODE_OPTIONS
  jest.resetAllMocks()
  core.resetEnvState()
  clearEnv(KEYS)
  warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  warn.mockRestore()
  clearEnv(KEYS)
  if (saved !== undefined) process.env.NODE_OPTIONS = saved
})

// The runner evaluates playwright.config with the options of the configuration file. Each worker evaluates it
// again, with no memory, and the same options give a reuse.
const loadInRunner = (options = {}) => {
  core.loadSync.mockReturnValueOnce({ reused: false, secrets: SECRET, options: { ...OPTIONS, ...options } })
  return loadSecretsSync()
}
const reuseInWorker = (options = {}) => {
  core.resetEnvState()
  core.loadSync.mockReturnValueOnce({ reused: true, options: { ...OPTIONS, ...options } })
  return loadSecretsSync()
}

describe('playwright F1: a reuse in a worker never undoes what the global setup changed after the load', () => {
  it('with override: true in the configuration file, every worker sees the value that the global setup gave', () => {
    loadInRunner({ override: true })
    process.env.BASE_URL = 'http://127.0.0.1:4321'
    expect(reuseInWorker({ override: true })).toEqual(SECRET)
    expect(process.env.BASE_URL).toBe('http://127.0.0.1:4321')
  })

  it('with allowUnsafeKeys in the configuration file, a key that the global setup removed stays out', () => {
    loadInRunner({ allowUnsafeKeys: ['PAGER'] })
    delete process.env.API_KEY
    reuseInWorker({ allowUnsafeKeys: ['PAGER'] })
    expect(process.env.API_KEY).toBeUndefined()
  })

  it('a reuse with override still places the key that the load skipped, and only that key', () => {
    process.env.BASE_URL = 'http://stale'
    loadInRunner()
    expect(process.env.BASE_URL).toBe('http://stale')
    delete process.env.API_KEY
    reuseInWorker({ override: true })
    expect(process.env.BASE_URL).toBe('http://from-secret')
    expect(process.env.API_KEY).toBeUndefined()
    expect(process.env.NODE_OPTIONS).toBeUndefined()
    expect(process.env.AWS_SECRETS_SKIPPED).toBe(JSON.stringify(['NODE_OPTIONS']))
  })

  it('a reuse with allowUnsafeKeys places the unsafe key that it lists, and leaves the others', () => {
    loadInRunner()
    process.env.BASE_URL = 'http://127.0.0.1:4321'
    reuseInWorker({ allowUnsafeKeys: ['NODE_OPTIONS'] })
    expect(process.env.NODE_OPTIONS).toBe(SECRET.NODE_OPTIONS)
    expect(process.env.BASE_URL).toBe('http://127.0.0.1:4321')
    expect(process.env.AWS_SECRETS_SKIPPED).toBeUndefined()
  })
})
