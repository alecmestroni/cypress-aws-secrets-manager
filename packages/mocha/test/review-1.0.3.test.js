// One test per bug that the review of the published 1.0.3 found in this wrapper. The core reads no AWS here.
const { makeDir, silentLogger, isolateEnv } = require('./helpers')

jest.mock('aws-secrets-manager-core', () => ({ ...jest.requireActual('aws-secrets-manager-core'), loadSecrets: jest.fn(), loadSync: jest.fn(), updateSecret: jest.fn() }))

isolateEnv(['PLAIN_ONE', 'PLAIN_TWO'])

const ARN_A = 'arn:aws:secretsmanager:eu-west-1:111111111111:secret:my-secret-AbCdEf'
const ARN_B = 'arn:aws:secretsmanager:eu-west-1:222222222222:secret:my-secret-BbBbBb'
let core
let api
let logger
let dir

beforeEach(() => {
  core = require('aws-secrets-manager-core')
  core.loadSecrets.mockReset()
  core.updateSecret.mockReset()
  core.loadSync.mockReset()
  api = require('../index')
  logger = silentLogger()
  dir = makeDir()
})

const opts = (extra = {}) => ({ secretName: 'my-secret', region: 'eu-west-1', baseDir: dir, logger, ...extra })
const warned = () => logger.warn.mock.calls.map((call) => call.join(' ')).join('\n')
// The core keeps the ARN that AWS gives for a call, as the real core does after a read from AWS.
const awsGave = (options, arn) => require('../../core/src/secret-key').rememberArn?.(options, arn)

describe('mocha F1: a secret of the same name in another account is another secret', () => {
  it('an update by its ARN leaves process.env and getSecrets(), when the name came from a local copy', async () => {
    core.loadSecrets.mockResolvedValue({ PLAIN_ONE: 'A' })
    core.updateSecret.mockImplementation(async (options) => (awsGave(options, ARN_B), { VersionId: 'v2' }))
    await api.loadSecrets(opts())

    await api.updateSecret({ PLAIN_ONE: 'B' }, opts({ secretName: ARN_B }))

    expect(process.env.PLAIN_ONE).toBe('A')
    expect(api.getSecrets().PLAIN_ONE).toBe('A')
  })

  it('an update by its ARN leaves process.env and getSecrets(), when AWS gave the name its own ARN', async () => {
    core.loadSecrets.mockImplementation(async (options) => (awsGave(options, ARN_A), { PLAIN_ONE: 'A' }))
    core.updateSecret.mockImplementation(async (options) => (awsGave(options, ARN_B), { VersionId: 'v2' }))
    await api.loadSecrets(opts())

    await api.updateSecret({ PLAIN_ONE: 'B' }, opts({ secretName: ARN_B }))

    expect(process.env.PLAIN_ONE).toBe('A')
    expect(api.getSecrets().PLAIN_ONE).toBe('A')
  })

  // Guard of the 1.0.3 fix.
  it('an update by the ARN that AWS gave for the name still refreshes process.env and getSecrets()', async () => {
    core.loadSecrets.mockImplementation(async (options) => (awsGave(options, ARN_A), { PLAIN_ONE: 'old' }))
    core.updateSecret.mockImplementation(async (options) => (awsGave(options, ARN_A), { VersionId: 'v2' }))
    await api.loadSecrets(opts())

    await api.updateSecret({ PLAIN_ONE: 'new' }, opts({ secretName: ARN_A }))

    expect(process.env.PLAIN_ONE).toBe('new')
    expect(api.getSecrets().PLAIN_ONE).toBe('new')
  })
})

describe('playwright F7, also in this wrapper: null counts as not set', () => {
  it('override: null and allowUnsafeKeys: null in code load the secret', async () => {
    core.loadSecrets.mockResolvedValue({ PLAIN_ONE: 'a' })
    await expect(api.loadSecrets(opts({ override: null, allowUnsafeKeys: null }))).resolves.toEqual({ PLAIN_ONE: 'a' })
    expect(process.env.PLAIN_ONE).toBe('a')
  })

  it('override: null in the configuration file does not stop the register after the read', () => {
    core.loadSync.mockReturnValue({ reused: false, secrets: { PLAIN_ONE: 'a' }, options: { secretName: 'my-secret', region: 'eu-west-1', override: null, allowUnsafeKeys: null } })
    expect(api.loadSecretsSync()).toEqual({ PLAIN_ONE: 'a' })
    expect(process.env.PLAIN_ONE).toBe('a')
  })
})

describe('a skip reason that a newer core adds', () => {
  it('gets the general advice, and the load goes on', async () => {
    core.loadSecrets.mockResolvedValue({ PLAIN_ONE: 'a' })
    jest.spyOn(core, 'publishToEnv').mockImplementation((secrets, { onSkip }) => (onSkip('PLAIN_ONE', 'future'), ['PLAIN_ONE']))

    await expect(api.loadSecrets(opts())).resolves.toEqual({ PLAIN_ONE: 'a' })

    expect(warned()).toContain('Skipped 1 secret key(s) not put in process.env: "PLAIN_ONE". getSecrets() still returns them.')
  })
})
