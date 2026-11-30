// One test per bug that the review of the published 1.0.4 found in this wrapper. The core reads no AWS here.
const { isolateEnv } = require('./helpers')

jest.mock('aws-secrets-manager-core', () => ({ ...jest.requireActual('aws-secrets-manager-core'), loadSync: jest.fn() }))

isolateEnv(['API_URL', 'NODE_OPTIONS', 'OK'])

const SECRET = { API_URL: 'from-secret', NODE_OPTIONS: '--max-old-space-size=4096', OK: 'fine' }
const SOURCE = JSON.stringify(['eu-west-1', 'my-secret', 'arn:aws:secretsmanager:eu-west-1:111111111111:secret:my-secret-AbCdEf'])
let core
let api

// A parent process published the secret: API_URL kept the value of the user, and NODE_OPTIONS stayed out.
// Since core 1.0.6, AWS_SECRETS_SKIPPED names both, so a reuse can try them again.
beforeEach(() => {
  core = require('aws-secrets-manager-core')
  core.loadSync.mockReset()
  api = require('../index')
  process.env.AWS_SECRETS_JSON = JSON.stringify(SECRET)
  process.env.AWS_SECRETS_SOURCE = SOURCE
  process.env.AWS_SECRETS_SKIPPED = JSON.stringify(['API_URL', 'NODE_OPTIONS'])
  process.env.API_URL = 'mine'
  process.env.OK = 'fine'
})

const reused = (extra = {}) => ({ reused: true, options: { secretName: 'my-secret', region: 'eu-west-1', ...extra } })

describe('mocha F2: a reused loadSecretsSync() applies its own override and allowUnsafeKeys', () => {
  it('override: true replaces a variable of another value, with no warning, and keeps the source', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
    core.loadSync.mockReturnValue(reused({ override: true }))
    expect(api.loadSecretsSync({ override: true })).toEqual(SECRET)
    expect(process.env.API_URL).toBe('from-secret')
    expect(process.env.NODE_OPTIONS).toBeUndefined()
    expect(process.env.AWS_SECRETS_SOURCE).toBe(SOURCE)
    expect(warn).not.toHaveBeenCalled()
    warn.mockRestore()
  })

  it('allowUnsafeKeys places the unsafe key that it lists', () => {
    core.loadSync.mockReturnValue(reused({ allowUnsafeKeys: ['NODE_OPTIONS'] }))
    api.loadSecretsSync({ allowUnsafeKeys: ['NODE_OPTIONS'] })
    expect(process.env.NODE_OPTIONS).toBe(SECRET.NODE_OPTIONS)
    expect(process.env.API_URL).toBe('mine')
    expect(process.env.AWS_SECRETS_SOURCE).toBe(SOURCE)
  })

  it('without override or a list, a reuse writes nothing, as before', () => {
    core.loadSync.mockReturnValue(reused({ override: false, allowUnsafeKeys: [] }))
    expect(api.loadSecretsSync()).toEqual(SECRET)
    expect(process.env.API_URL).toBe('mine')
    expect(process.env.NODE_OPTIONS).toBeUndefined()
  })

  it('a reuse without options, from a core before 1.0.5, writes nothing', () => {
    core.loadSync.mockReturnValue({ reused: true })
    api.loadSecretsSync({ override: true })
    expect(process.env.API_URL).toBe('mine')
  })
})
