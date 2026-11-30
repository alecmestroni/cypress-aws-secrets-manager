// One test per bug that the review of the published 1.0.3 found in this wrapper. The core reads no AWS here.
jest.mock('aws-secrets-manager-core', () => ({ ...jest.requireActual('aws-secrets-manager-core'), loadSecrets: jest.fn(), loadSync: jest.fn(), updateSecret: jest.fn() }))

const core = require('aws-secrets-manager-core')
const { rememberArn } = require('../../core/src/secret-key')
const { tempDir, recordingLogger, clearEnv } = require('./helpers')
const { loadSecrets, loadSecretsSync, getSecrets, updateSecret } = require('../index')

const KEYS = ['PWTEST_TOKEN']
const base = { secretName: 'my/secret', region: 'eu-west-1' }
const ARN_A = 'arn:aws:secretsmanager:eu-west-1:111111111111:secret:my/secret-AbCdEf'
const ARN_B = 'arn:aws:secretsmanager:eu-west-1:222222222222:secret:my/secret-BbBbBb'

let dir
let logger
beforeEach(() => {
  jest.resetAllMocks()
  jest.restoreAllMocks()
  core.resetEnvState()
  clearEnv(KEYS)
  dir = tempDir()
  logger = recordingLogger()
})
afterEach(() => clearEnv(KEYS))

const opts = (extra = {}) => ({ ...base, baseDir: dir, logger, ...extra })
// The core keeps the ARN that AWS gives for a call, as the real core does after a read from AWS.
const awsGave = (options, arn) => rememberArn?.(options, arn)

describe('mocha F1, also in this wrapper: a secret of the same name in another account is another secret', () => {
  it('an update by its ARN leaves process.env and getSecrets(), when the name came from a local copy', async () => {
    core.loadSecrets.mockResolvedValue({ PWTEST_TOKEN: 'A' })
    core.updateSecret.mockImplementation(async (options) => (awsGave(options, ARN_B), { VersionId: 'v2' }))
    await loadSecrets(opts())

    await updateSecret({ PWTEST_TOKEN: 'B' }, opts({ secretName: ARN_B }))

    expect(process.env.PWTEST_TOKEN).toBe('A')
    expect(getSecrets().PWTEST_TOKEN).toBe('A')
  })

  it('an update by its ARN leaves process.env and getSecrets(), when AWS gave the name its own ARN', async () => {
    core.loadSecrets.mockImplementation(async (options) => (awsGave(options, ARN_A), { PWTEST_TOKEN: 'A' }))
    core.updateSecret.mockImplementation(async (options) => (awsGave(options, ARN_B), { VersionId: 'v2' }))
    await loadSecrets(opts())

    await updateSecret({ PWTEST_TOKEN: 'B' }, opts({ secretName: ARN_B }))

    expect(process.env.PWTEST_TOKEN).toBe('A')
    expect(getSecrets().PWTEST_TOKEN).toBe('A')
  })
})

describe('playwright F7: null counts as not set', () => {
  it('override: null and allowUnsafeKeys: null in code load the secret', async () => {
    core.loadSecrets.mockResolvedValue({ PWTEST_TOKEN: 'a' })
    await expect(loadSecrets(opts({ override: null, allowUnsafeKeys: null }))).resolves.toEqual({ PWTEST_TOKEN: 'a' })
    expect(process.env.PWTEST_TOKEN).toBe('a')
  })

  it('override: null in the configuration file does not stop the register after the read', () => {
    core.loadSync.mockReturnValue({ reused: false, secrets: { PWTEST_TOKEN: 'a' }, options: { ...base, override: null, allowUnsafeKeys: null } })
    expect(loadSecretsSync()).toEqual({ PWTEST_TOKEN: 'a' })
    expect(process.env.PWTEST_TOKEN).toBe('a')
  })
})

describe('playwright F8: getSecrets() in a worker', () => {
  it('returns the same object at each call, as in the main process', () => {
    // A worker: the secret is in the variable that the main process published, and not in memory.
    process.env.AWS_SECRETS_JSON = JSON.stringify({ PWTEST_TOKEN: 'v' })
    try {
      const first = getSecrets()
      first.added = 'kept'
      expect(getSecrets()).toBe(first)
      expect(getSecrets().added).toBe('kept')
    } finally {
      delete process.env.AWS_SECRETS_JSON
    }
  })
})

describe('a skip reason that a newer core adds', () => {
  it('gets the general advice, and the load goes on', async () => {
    core.loadSecrets.mockResolvedValue({ PWTEST_TOKEN: 'a' })
    jest.spyOn(core, 'publishToEnv').mockImplementation((secrets, { onSkip }) => (onSkip('PWTEST_TOKEN', 'future'), ['PWTEST_TOKEN']))

    await expect(loadSecrets(opts())).resolves.toEqual({ PWTEST_TOKEN: 'a' })

    expect(logger.lines.join('\n')).toContain('Skipped 1 secret key(s) not put in process.env: "PWTEST_TOKEN". getSecrets() still returns them.')
  })
})
