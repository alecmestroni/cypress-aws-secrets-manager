// One test per bug that the review of the published 1.0.5 found in the wrappers. The core reads no AWS here.
const { isolateEnv } = require('./helpers')

jest.mock('aws-secrets-manager-core', () => ({ ...jest.requireActual('aws-secrets-manager-core'), loadSync: jest.fn() }))

isolateEnv(['API_KEY', 'BASE_URL', 'NODE_OPTIONS'])

const SECRET = { API_KEY: 'k-111', BASE_URL: 'http://from-secret', NODE_OPTIONS: '--max-old-space-size=4096' }
const OPTIONS = { secretName: 'my-team/e2e', region: 'eu-west-2' }
let core
let api
let warn

beforeEach(() => {
  core = require('aws-secrets-manager-core')
  core.loadSync.mockReset()
  api = require('../index')
  warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => warn.mockRestore())

// The main process loads with the options of the configuration file. A worker that requires the register again
// starts with no memory, and the same options give a reuse.
const loadInMain = (options = {}) => {
  core.loadSync.mockReturnValueOnce({ reused: false, secrets: SECRET, options: { ...OPTIONS, ...options } })
  return api.loadSecretsSync()
}
const reuseInWorker = (options = {}) => {
  core.resetEnvState()
  core.loadSync.mockReturnValueOnce({ reused: true, options: { ...OPTIONS, ...options } })
  return api.loadSecretsSync()
}

describe('playwright F1, also in this wrapper: a reuse never undoes a change made after the load', () => {
  it('with override: true in the configuration file, a worker keeps the value that a global setup gave', () => {
    loadInMain({ override: true })
    process.env.BASE_URL = 'http://127.0.0.1:4321'
    expect(reuseInWorker({ override: true })).toEqual(SECRET)
    expect(process.env.BASE_URL).toBe('http://127.0.0.1:4321')
  })

  it('with allowUnsafeKeys in the configuration file, a key that a global setup removed stays out', () => {
    loadInMain({ allowUnsafeKeys: ['PAGER'] })
    delete process.env.API_KEY
    reuseInWorker({ allowUnsafeKeys: ['PAGER'] })
    expect(process.env.API_KEY).toBeUndefined()
  })

  it('a reuse with override still places the key that the load skipped, and only that key', () => {
    process.env.BASE_URL = 'http://stale'
    loadInMain()
    expect(process.env.BASE_URL).toBe('http://stale')
    delete process.env.API_KEY
    reuseInWorker({ override: true })
    expect(process.env.BASE_URL).toBe('http://from-secret')
    expect(process.env.API_KEY).toBeUndefined()
    expect(process.env.NODE_OPTIONS).toBeUndefined()
    expect(process.env.AWS_SECRETS_SKIPPED).toBe(JSON.stringify(['NODE_OPTIONS']))
  })

  it('a reuse with allowUnsafeKeys places the unsafe key that it lists, and leaves the others', () => {
    loadInMain()
    process.env.BASE_URL = 'http://127.0.0.1:4321'
    reuseInWorker({ allowUnsafeKeys: ['NODE_OPTIONS'] })
    expect(process.env.NODE_OPTIONS).toBe(SECRET.NODE_OPTIONS)
    expect(process.env.BASE_URL).toBe('http://127.0.0.1:4321')
    expect(process.env.AWS_SECRETS_SKIPPED).toBeUndefined()
  })

  it('a second call in the same process with override places the key that the first call skipped', () => {
    process.env.BASE_URL = 'http://stale'
    loadInMain()
    core.loadSync.mockReturnValueOnce({ reused: true, options: { ...OPTIONS, override: true } })
    api.loadSecretsSync({ override: true })
    expect(process.env.BASE_URL).toBe('http://from-secret')
  })
})
