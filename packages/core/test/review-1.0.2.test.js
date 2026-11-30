// One test per bug that the review of the published 1.0.2 found. AWS is mocked, the file system is real.
const fs = require('fs')
const path = require('path')
const vm = require('vm')
const { mockClient } = require('aws-sdk-client-mock')
const { SecretsManagerClient, GetSecretValueCommand, UpdateSecretCommand } = require('@aws-sdk/client-secrets-manager')
const core = require('..')
const { lockPathFor, secretIdOf } = require('../src/lock')
const { createFilePath } = require('../src/local-copy')
const { config, captureConsole, makeTmp, writeJson, failure } = require('./helpers')

const awsSettings = require('../src/aws').settings
const sm = mockClient(SecretsManagerClient)
const awsDefaults = { ...awsSettings }
const STRATEGY_LIST = 'Use one of: profile, default, unset, credentials, multi.'
let output
let tmp
let used

const printed = () => output.join('\n')
const recordOf = (options) => lockPathFor(options).replace(/\.lock$/, '.version')
const awsError = (name, message, extra = {}) => Object.assign(new Error(message), { name, ...extra })
const arnOf = (secretName, account = '111111111111', region = 'eu-west-2') => `arn:aws:secretsmanager:${region}:${account}:secret:${secretName}-AbCdEf`
// A secret of its own per test: the record of the last write stays in the temp folder for a minute.
const ownSecret = () => {
  const options = { secretName: `review-102/${process.pid}-${Math.random().toString(36).slice(2)}`, region: 'eu-west-2', strategy: 'unset' }
  used.push(options)
  return options
}

beforeEach(() => {
  sm.reset()
  core.resetEnvState()
  output = captureConsole()
  tmp = makeTmp()
  used = []
})

afterEach(() => {
  jest.restoreAllMocks()
  Object.assign(awsSettings, awsDefaults)
  for (const options of used) {
    fs.rmSync(recordOf(options), { force: true })
    fs.rmSync(lockPathFor(options), { recursive: true, force: true })
  }
  fs.rmSync(tmp, { recursive: true, force: true })
})

// Answers as Secrets Manager does, with the ARN of the secret in each answer.
const storeWithArn = (arn, text = '{"base":"b"}') => {
  const versions = [{ id: 'v0', text, created: new Date(1_700_000_000_000) }]
  sm.on(GetSecretValueCommand).callsFake(async ({ VersionId }) => {
    const version = VersionId ? versions.find(({ id }) => id === VersionId) : versions.at(-1)
    if (!version) throw awsError('ResourceNotFoundException', `Secrets Manager can't find the specified secret value for VersionId: ${VersionId}`)
    return { ARN: arn, SecretString: version.text, VersionId: version.id, CreatedDate: version.created }
  })
  sm.on(UpdateSecretCommand).callsFake(async ({ SecretString }) => {
    versions.push({ id: `v${versions.length}`, text: SecretString, created: new Date(1_700_000_000_000 + versions.length * 1000) })
    return { ARN: arn, Name: 'secret', VersionId: versions.at(-1).id }
  })
  return { current: () => JSON.parse(versions.at(-1).text) }
}

describe('false turns an optional setting off, as in 1.0.1', () => {
  it('loadSecrets: localDir false loads from AWS and writes no local copy', async () => {
    sm.on(GetSecretValueCommand).resolves({ SecretString: '{"a":"1"}' })

    await expect(core.loadSecrets({ ...config, strategy: 'unset', localDir: false, baseDir: tmp })).resolves.toEqual({ a: '1' })

    expect(fs.readdirSync(tmp)).toEqual([])
  })

  it('updateSecret: kmsKeyId false sends no KmsKeyId', async () => {
    const options = ownSecret()
    storeWithArn(arnOf(options.secretName))

    await core.updateSecret({ ...options, kmsKeyId: false }, { k: 'v' })

    expect(sm.commandCalls(UpdateSecretCommand)[0].args[0].input).not.toHaveProperty('KmsKeyId')
  })

  it('pathToCredentials false counts as not set', async () => {
    const err = await failure(core.loadSecrets({ ...config, strategy: 'credentials', pathToCredentials: false }))

    expect(err.message).toContain("The 'credentials' strategy needs the 'pathToCredentials' option")
  })

  it('baseDir false is the working directory', async () => {
    sm.on(GetSecretValueCommand).resolves({ SecretString: '{"a":"1"}' })

    await expect(core.loadSecrets({ ...config, strategy: 'unset', baseDir: false })).resolves.toEqual({ a: '1' })
    await expect(core.resolveOptions({ ...config, baseDir: false }, { env: {} })).resolves.toMatchObject({ baseDir: path.resolve(process.cwd()) })
  })

  it('secretName false is missing', async () => {
    await expect(core.resolveOptions({ ...config, secretName: false, baseDir: tmp }, { env: {} })).rejects.toThrow('"secretName" is missing.')
  })

  it.each(['profile', 'kmsKeyId', 'pathToCredentials', 'localDir'])('resolveOptions: %s false in code turns off the value of the file', async (key) => {
    writeJson(path.join(tmp, 'package.json'), {})
    writeJson(path.join(tmp, 'aws-secrets.config.json'), { ...config, [key]: 'from-file' })

    const resolved = await core.resolveOptions({ baseDir: tmp, [key]: false }, { env: {} })

    expect(resolved[key]).toBeUndefined()
  })

  it('true is still a wrong type', async () => {
    await expect(core.loadSecrets({ ...config, localDir: true })).rejects.toThrow('"localDir" must be a text, not a boolean.')
  })

  it('a strategy that is not a text gets the strategy message, as in 1.0.1', async () => {
    await expect(core.loadSecrets({ ...config, strategy: true })).rejects.toThrow(`Invalid strategy "true". ${STRATEGY_LIST}`)
    await expect(core.resolveOptions({ ...config, strategy: 1, baseDir: tmp }, { env: {} })).rejects.toThrow(
      '"strategy" must be one of profile, default, unset, credentials, multi, not "1".'
    )
    expect(sm.calls()).toHaveLength(0)
  })
})

describe('the record of the last write names the secret by its ARN', () => {
  // 1.0.4: the record holds a hash of the ARN, so the shared temp folder shows no account ID.
  it('a record of another account does not stop the update, and the new record holds a hash of the ARN', async () => {
    awsSettings.consistencyMs = 300
    const options = ownSecret()
    const arn = arnOf(options.secretName, '222222222222')
    const store = storeWithArn(arn)
    // Account 111111111111 updated a secret of the same name and region on this machine a moment ago.
    const other = { versionId: 'a-v7', createdDate: Date.now(), previousId: 'a-v6', arn: arnOf(options.secretName), savedAt: Date.now() }
    fs.writeFileSync(recordOf(options), JSON.stringify(other))

    await core.updateSecret(options, { fromB: 'b' })

    expect(store.current()).toEqual({ base: 'b', fromB: 'b' })
    const record = fs.readFileSync(recordOf(options), 'utf8')
    expect(JSON.parse(record).secret).toBe(secretIdOf(arn))
    expect(record).not.toContain('222222222222')
  })

  it('a record of the same ARN still makes the update wait for a version that is not older', async () => {
    awsSettings.consistencyMs = 300
    const options = ownSecret()
    const arn = arnOf(options.secretName)
    storeWithArn(arn)
    fs.writeFileSync(recordOf(options), JSON.stringify({ versionId: 'v9', createdDate: Date.now(), previousId: 'v8', arn, savedAt: Date.now() }))

    const err = await failure(core.updateSecret(options, { k: 'v' }))

    expect(err.message).toContain('that is older than the update made on this machine')
    expect(sm.commandCalls(UpdateSecretCommand)).toHaveLength(0)
  })
})

// 1.0.4: a name is the secret of an ARN only when AWS gave that ARN for the name. The name can be of another account.
describe('the name and the full ARN name one secret when AWS says so', () => {
  it('hasSecretsFor matches the ARN of a secret that loaded by name from AWS, and the name of one that loaded by ARN', async () => {
    const options = ownSecret()
    const arn = arnOf(options.secretName)
    storeWithArn(arn)
    const byName = {}
    core.publishToEnv(await core.loadSecrets(options), { env: byName, source: options })
    expect(core.hasSecretsFor({ ...options, secretName: arn }, { env: byName })).toBe(true)

    core.resetEnvState()
    const byArn = {}
    core.publishToEnv(await core.loadSecrets({ ...options, secretName: arn }), { env: byArn, source: { ...options, secretName: arn } })
    expect(core.hasSecretsFor({ ...options, secretName: arn }, { env: byArn })).toBe(true)
    expect(core.hasSecretsFor({ ...options, secretName: 'team/other' }, { env: byArn })).toBe(false)
    expect(core.hasSecretsFor({ ...options, secretName: arnOf(options.secretName, '111111111111', 'us-east-1') }, { env: byArn })).toBe(false)
    // This process has not asked AWS for the name: it can be a secret of another account.
    expect(core.hasSecretsFor(options, { env: byArn })).toBe(false)
  })

  it('the local copy of a full ARN keeps its suffix, and a partial ARN gives the file of its name', () => {
    expect(createFilePath('.secrets', arnOf('team/app'))).toBe(path.join('.secrets', 'team', 'app-AbCdEf.json'))
    expect(createFilePath('.secrets', 'arn:aws:secretsmanager:eu-west-2:111111111111:secret:team/app')).toBe(createFilePath('.secrets', 'team/app'))
  })

  it('an update by ARN rewrites the local copy that the next load by name reads', async () => {
    const options = ownSecret()
    storeWithArn(arnOf(options.secretName))
    const local = { ...options, localDir: '.secrets', baseDir: tmp }
    await core.loadSecrets(local)

    await core.updateSecret({ ...local, secretName: arnOf(options.secretName) }, { added: 'by-arn' })

    sm.reset()
    await expect(core.loadSecrets(local)).resolves.toEqual({ base: 'b', added: 'by-arn' })
    expect(sm.calls()).toHaveLength(0)
  })
})

describe('multi, when the login works and Secrets Manager cannot be reached', () => {
  const unreachable = (host) => awsError('Error', `getaddrinfo ENOTFOUND ${host}`, { code: 'ENOTFOUND', syscall: 'getaddrinfo', hostname: host })

  it('says that the login worked, and names the region and the network error', async () => {
    sm.on(GetSecretValueCommand).rejects(unreachable('secretsmanager.eu-west-9.amazonaws.com'))

    const err = await failure(core.loadSecrets({ ...config, region: 'eu-west-9' }))

    expect(err.message).toContain('The login of the "default" strategy worked, but Secrets Manager could not be reached in region eu-west-9')
    expect(err.message).toContain('getaddrinfo ENOTFOUND secretsmanager.eu-west-9.amazonaws.com')
    expect(err.message).toContain('Check the region and the network.')
    expect(err.message).not.toContain('All login attempts have been exhausted')
  })

  it('a network error of the login itself, or of another host, is still a failed login', async () => {
    sm.on(GetSecretValueCommand)
      .rejectsOnce(awsError('CredentialsProviderError', 'getaddrinfo ENOTFOUND portal.sso.eu-west-9.amazonaws.com', { code: 'ENOTFOUND' }))
      .rejects(unreachable('sts.eu-west-9.amazonaws.com'))

    const err = await failure(core.loadSecrets({ ...config, region: 'eu-west-9' }))

    expect(err.message).toContain('All login attempts have been exhausted.')
    expect(err.message).not.toContain('could not be reached')
  })
})

describe('multi, when a login works and another SSO session has ended', () => {
  it('names the login that worked first, and still gives the command for the ended session', async () => {
    sm.on(GetSecretValueCommand)
      .rejectsOnce(awsError('CredentialsProviderError', 'The SSO session associated with this profile is invalid. To refresh this SSO session run aws sso login with the corresponding profile.'))
      .rejects(awsError('ResourceNotFoundException', "Secrets Manager can't find the specified secret."))

    const err = await failure(core.loadSecrets({ ...config }))

    expect(err.message.split('\n')[0]).toContain('The login of the "unset" strategy worked, but Secrets Manager did not give the secret "team/app" in region eu-west-2')
    expect(err.message).toContain('aws sso login --profile default')
    expect(printed()).not.toContain('The AWS SSO session has ended')
  })

  it('an ended session and no login that worked still asks for the login', async () => {
    sm.on(GetSecretValueCommand).rejects(awsError('CredentialsProviderError', 'The SSO session associated with this profile is invalid. To refresh this SSO session run aws sso login with the corresponding profile.'))

    const err = await failure(core.loadSecrets({ ...config }))

    expect(err.message).toContain('The AWS SSO session of profile "default" has ended.')
  })
})

describe('updateSecret, with an object that JSON writes as {}', () => {
  it.each([
    ['a Map', () => new Map([['a', 1]])],
    ['a Set', () => new Set([1])],
    ['a WeakMap', () => new WeakMap()],
    ['a WeakSet', () => new WeakSet()],
    ['a RegExp', () => /x/],
    ['an Error', () => new TypeError('x')],
    ['a Promise', () => Promise.resolve(1)],
    ['a Map', () => vm.runInNewContext('new Map([[1, 2]])')]
  ])('%s, also nested, stops the update before any AWS call', async (what, make) => {
    const err = await failure(core.updateSecret({ ...config, strategy: 'unset' }, { top: { nested: make() } }))

    expect(err.message).toContain(`The value of "top.nested" is ${what}, which JSON cannot hold.`)
    expect(sm.calls()).toHaveLength(0)
  })

  it('a Date still goes in as its JSON text', async () => {
    const options = ownSecret()
    const store = storeWithArn(arnOf(options.secretName))

    await core.updateSecret(options, { when: new Date(0) })

    expect(store.current().when).toBe('1970-01-01T00:00:00.000Z')
  })
})

describe('a custom logger', () => {
  const recorder = ({ withLog = true } = {}) => {
    const calls = { info: [], log: [], warn: [], error: [] }
    const logger = Object.fromEntries(Object.keys(calls).map((method) => [method, (...args) => calls[method].push(args.join(' '))]))
    if (!withLog) delete logger.log
    return { logger, calls }
  }

  it('gets the progress lines on info, and the status line on log', async () => {
    sm.on(GetSecretValueCommand).resolves({ SecretString: '{"a":"1"}' })
    const { logger, calls } = recorder()

    await core.loadSecrets({ ...config, strategy: 'unset', logger })

    expect(calls.info.length).toBeGreaterThan(0)
    expect(calls.log).toHaveLength(1)
    expect(calls.log[0]).toContain('Secret loaded correctly from')
  })

  it('a logger whose log reads (level, message), as winston, loads, and gets the status line on info', async () => {
    sm.on(GetSecretValueCommand).resolves({ SecretString: '{"a":"1"}' })
    const lines = []
    const winstonLike = {
      log(entry) {
        if (typeof entry !== 'object') throw new TypeError(`Cannot create property 'Symbol(level)' on string '${entry}'`)
        lines.push(entry.message)
      },
      info: (...args) => lines.push(args.join(' ')),
      warn: (...args) => lines.push(args.join(' ')),
      error: (...args) => lines.push(args.join(' '))
    }

    await expect(core.loadSecrets({ ...config, strategy: 'unset', logger: winstonLike, silent: true })).resolves.toEqual({ a: '1' })

    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('Secret loaded correctly from')
  })

  it('silent hides the progress lines, and keeps the status line', async () => {
    sm.on(GetSecretValueCommand).resolves({ SecretString: '{"a":"1"}' })
    const { logger, calls } = recorder()

    await core.loadSecrets({ ...config, strategy: 'unset', logger, silent: true })

    expect(calls.info).toEqual([])
    expect(calls.log).toHaveLength(1)
  })

  it.each([[{}], ['x'], [false], [{ info() {} }]])('logger %p: resolveOptions and loadSecrets name the option, before any AWS call', async (logger) => {
    const message = '"logger" must be an object with info (or log), warn and error functions, such as console.'

    await expect(core.resolveOptions({ ...config, baseDir: tmp, logger }, { env: {} })).rejects.toThrow(message)
    await expect(core.loadSecrets({ ...config, logger })).rejects.toThrow(message)
    expect(sm.calls()).toHaveLength(0)
  })
})

describe('the places that a "missing" message names', () => {
  it('the folder where the search stopped, and the options in generic words', async () => {
    const root = path.join(tmp, 'root')
    const app = path.join(root, 'app')
    writeJson(path.join(root, 'package.json'), {})
    writeJson(path.join(root, 'aws-secrets.config.json'), config)
    writeJson(path.join(app, 'package.json'), {})

    const err = await failure(core.resolveOptions({ baseDir: app }, { env: {} }))

    expect(err.message).toContain(`aws-secrets.config.json in the folder "${app}"`)
    expect(err.message).toContain('the options passed in code')
    expect(err.message).not.toContain('loadSecrets()')
  })

  it('every folder of the search, from baseDir up to the top', async () => {
    const app = path.join(tmp, 'app')
    const sub = path.join(app, 'e2e')
    writeJson(path.join(app, 'package.json'), {})
    fs.mkdirSync(sub)

    const err = await failure(core.resolveOptions({ baseDir: sub }, { env: {} }))

    expect(err.message).toContain(`aws-secrets.config.json in "${sub}" or a parent folder up to "${app}"`)
  })
})

describe('publishToEnv tells why it skips each key', () => {
  it('invalid, unsafe or set, in the order of the keys', () => {
    const env = { SET: 'mine' }
    const reasons = []

    const skipped = core.publishToEnv(
      { SET: 'x', 'A=B': 'y', AWS_SECRETS_JSON: 'z', NODE_OPTIONS: '--x', NUL: 'a\0b', OK: 'v' },
      { env, onSkip: (key, reason) => reasons.push([key, reason]) }
    )

    expect(reasons).toEqual([['SET', 'set'], ['A=B', 'invalid'], ['AWS_SECRETS_JSON', 'invalid'], ['NODE_OPTIONS', 'unsafe'], ['NUL', 'invalid']])
    expect(skipped).toEqual(reasons.map(([key]) => key))
    expect(env.OK).toBe('v')
  })

  it('a set variable is no skip with override', () => {
    const env = { SET: 'mine' }
    const reasons = []

    core.publishToEnv({ SET: 'x' }, { env, override: true, onSkip: (key, reason) => reasons.push([key, reason]) })

    expect(reasons).toEqual([])
    expect(env.SET).toBe('x')
  })
})
