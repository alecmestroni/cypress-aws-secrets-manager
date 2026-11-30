// One test per bug that the review of the published 1.0.3 found, and guards for what 1.0.3 did right.
// AWS is mocked, the file system is real. The loadSync case starts a child process with a local AWS stub.
const fs = require('fs')
const http = require('http')
const path = require('path')
const { spawn } = require('child_process')
const { mockClient } = require('aws-sdk-client-mock')
const { SecretsManagerClient, GetSecretValueCommand, UpdateSecretCommand } = require('@aws-sdk/client-secrets-manager')
const core = require('..')
const { lockPathFor, recordPathFor } = require('../src/lock')
const { createFilePath } = require('../src/local-copy')
const { config, captureConsole, makeTmp, writeJson, failure } = require('./helpers')

const sm = mockClient(SecretsManagerClient)
const A = '111111111111'
const B = '222222222222'
const STRATEGY_LIST = 'Use one of: profile, default, unset, credentials, multi.'
const JSON_ADVICE = 'which JSON cannot hold. Pass a text, a number, true, false, null, a list or an object.'
let output
let tmp
let used

const printed = () => output.join('\n')
const awsError = (name, message) => Object.assign(new Error(message), { name })
const arnOf = (name, { account = A, region = 'eu-west-2', suffix = 'AbCdEf' } = {}) => `arn:aws:secretsmanager:${region}:${account}:secret:${name}-${suffix}`
// A name of its own per test: the record of the last write stays in the temp folder for a minute.
const unique = (base, regions = ['eu-west-2']) => {
  const name = `review-103/${base}-${process.pid}-${Math.random().toString(36).slice(2, 7)}`
  for (const region of regions) used.push({ secretName: name, region })
  return name
}
const copyOf = (name) => path.join(tmp, '.secrets', `${name}.json`)
const readCopy = (name) => JSON.parse(fs.readFileSync(copyOf(name), 'utf8'))

beforeEach(() => {
  sm.reset()
  core.resetEnvState()
  output = captureConsole()
  tmp = makeTmp()
  used = []
})

afterEach(() => {
  jest.restoreAllMocks()
  for (const options of used) {
    fs.rmSync(recordPathFor(lockPathFor(options)), { force: true })
    fs.rmSync(lockPathFor(options), { recursive: true, force: true })
  }
  fs.rmSync(tmp, { recursive: true, force: true })
})

// Secrets Manager with secrets in two accounts, as AWS answers. A name finds the secret of the account of the login,
// in the region of the client. A full ARN finds its own secret, and a partial ARN the secret of its name.
function fakeAws(secrets, { login = A, denyNames = false } = {}) {
  const partsOf = (arn) => {
    const [, , , region, account, , resource] = arn.split(':')
    return { region, account, resource, name: resource.replace(/-[A-Za-z0-9]{6}$/, '') }
  }
  const store = secrets.map(({ arn, value }) => ({ arn, versions: [{ id: 'v0', text: JSON.stringify(value), created: new Date(1_700_000_000_000) }] }))
  const reads = []
  const find = async (id, getClient) => {
    const region = await getClient().config.region()
    if (!id.startsWith('arn:') && denyNames) throw awsError('AccessDeniedException', 'User is not authorized to perform: secretsmanager:GetSecretValue')
    const wanted = id.startsWith('arn:') ? partsOf(id) : undefined
    const secret = wanted
      ? (store.find(({ arn }) => arn === id) ??
        store.find(({ arn }) => {
          const parts = partsOf(arn)
          return parts.account === wanted.account && parts.region === wanted.region && parts.name === wanted.resource
        }))
      : store.find(({ arn }) => {
          const parts = partsOf(arn)
          return parts.account === login && parts.region === region && parts.name === id
        })
    if (!secret) throw awsError('ResourceNotFoundException', "Secrets Manager can't find the specified secret.")
    return secret
  }
  sm.on(GetSecretValueCommand).callsFake(async ({ SecretId, VersionId }, getClient) => {
    reads.push(SecretId)
    const secret = await find(SecretId, getClient)
    const version = VersionId ? secret.versions.find(({ id }) => id === VersionId) : secret.versions.at(-1)
    if (!version) throw awsError('ResourceNotFoundException', `Secrets Manager can't find the specified secret value for VersionId: ${VersionId}`)
    return { ARN: secret.arn, Name: partsOf(secret.arn).name, SecretString: version.text, VersionId: version.id, CreatedDate: version.created }
  })
  sm.on(UpdateSecretCommand).callsFake(async ({ SecretId, SecretString }, getClient) => {
    const secret = await find(SecretId, getClient)
    secret.versions.push({ id: `v${secret.versions.length}`, text: SecretString, created: new Date(1_700_000_000_000 + secret.versions.length * 1000) })
    return { ARN: secret.arn, Name: partsOf(secret.arn).name, VersionId: secret.versions.at(-1).id }
  })
  return { reads, valueOf: (arn) => JSON.parse(store.find((secret) => secret.arn === arn).versions.at(-1).text) }
}

// Makes one fs method fail for a local copy and its temp file, and pass every other call through.
const failFor = (method, file) => {
  const original = fs[method]
  const temp = path.join(path.dirname(file), `.${path.basename(file)}.`)
  return jest.spyOn(fs, method).mockImplementation(function (target, ...rest) {
    if (String(target) === file || String(target).startsWith(temp)) throw Object.assign(new Error(`EIO: i/o error, ${method} '${target}'`), { code: 'EIO' })
    return original.call(this, target, ...rest)
  })
}

describe('core F1: one name in two accounts or two regions is two secrets', () => {
  const options = (extra) => ({ region: 'eu-west-2', strategy: 'unset', localDir: '.secrets', baseDir: tmp, ...extra })

  it('two full ARNs of one name, in two regions, get two local copies, and each load returns its own secret', async () => {
    const name = unique('regions', ['eu-west-2', 'us-east-1'])
    const eu = arnOf(name)
    const us = arnOf(name, { region: 'us-east-1', suffix: 'UsEaSt' })
    fakeAws([
      { arn: eu, value: { env: 'eu' } },
      { arn: us, value: { env: 'us' } }
    ])

    expect(await core.loadSecrets(options({ secretName: eu }))).toEqual({ env: 'eu' })
    expect(await core.loadSecrets(options({ secretName: us, region: 'us-east-1' }))).toEqual({ env: 'us' })
    expect(await core.loadSecrets(options({ secretName: eu }))).toEqual({ env: 'eu' })
  })

  it('two full ARNs of one name, in two accounts, get two copies, and an update by one leaves the copy of the other', async () => {
    const name = unique('accounts')
    const a = arnOf(name)
    const b = arnOf(name, { account: B, suffix: 'BbBbBb' })
    const aws = fakeAws([
      { arn: a, value: { owner: 'A' } },
      { arn: b, value: { owner: 'B' } }
    ])

    await core.loadSecrets(options({ secretName: a }))
    expect(await core.loadSecrets(options({ secretName: b }))).toEqual({ owner: 'B' })
    await core.updateSecret(options({ secretName: b }), { shared: 'new' })

    expect(aws.valueOf(b)).toEqual({ owner: 'B', shared: 'new' })
    expect(await core.loadSecrets(options({ secretName: a }))).toEqual({ owner: 'A' })
    expect(await core.loadSecrets(options({ secretName: b }))).toEqual({ owner: 'B', shared: 'new' })
  })

  it('an update by the ARN of another account leaves the copy of the name, which the login account loaded', async () => {
    const name = unique('name-copy')
    const a = arnOf(name)
    const b = arnOf(name, { account: B, suffix: 'BbBbBb' })
    fakeAws([
      { arn: a, value: { owner: 'A' } },
      { arn: b, value: { owner: 'B' } }
    ])

    expect(await core.loadSecrets(options({ secretName: name }))).toEqual({ owner: 'A' })
    await core.updateSecret(options({ secretName: b }), { shared: 'new' })

    expect(readCopy(name)).toEqual({ owner: 'A' })
    core.resetEnvState()
    expect(await core.loadSecrets(options({ secretName: name }))).toEqual({ owner: 'A' })
  })

  it('in a new process, the copy of a name of another account stays: one read by name tells', async () => {
    const name = unique('probe-other')
    const a = arnOf(name)
    const b = arnOf(name, { account: B, suffix: 'BbBbBb' })
    // The login is account B. Account A shares its secret of the same name by ARN.
    const aws = fakeAws(
      [
        { arn: a, value: { owner: 'A' } },
        { arn: b, value: { owner: 'B' } }
      ],
      { login: B }
    )
    writeJson(copyOf(name), { owner: 'B' })

    await core.updateSecret(options({ secretName: a }), { shared: 'new' })

    expect(aws.valueOf(a)).toEqual({ owner: 'A', shared: 'new' })
    expect(readCopy(name)).toEqual({ owner: 'B' })
    expect(aws.reads.filter((id) => id === name)).toHaveLength(1)
  })

  it('when AWS does not tell which secret the name is, the copy of the name stays, and a warning says so', async () => {
    const name = unique('probe-denied')
    const a = arnOf(name)
    fakeAws([{ arn: a, value: { owner: 'A' } }], { denyNames: true })
    writeJson(copyOf(name), { owner: 'old' })

    await core.updateSecret(options({ secretName: a }), { shared: 'new' })

    expect(readCopy(name)).toEqual({ owner: 'old' })
    expect(printed()).toContain(`The local copy "${copyOf(name)}" was not updated: AWS did not tell whether the name "${name}" is this secret`)
    expect(printed()).toContain('AccessDeniedException')
  })

  // Guards: what 1.0.3 fixed for one secret still holds.
  it('an update by the full ARN still rewrites the copy that a load by name reads, also in a new process', async () => {
    const name = unique('same')
    const a = arnOf(name)
    const aws = fakeAws([{ arn: a, value: { k: 'old' } }])
    writeJson(copyOf(name), { k: 'old' })

    await core.updateSecret(options({ secretName: a }), { k: 'new' })

    expect(await core.loadSecrets(options({ secretName: name }))).toEqual({ k: 'new' })
    expect(aws.reads.filter((id) => id === name).length).toBeLessThanOrEqual(1)
  })

  it('an update by the full ARN reads nothing by name when no copy and no process.env holds the name', async () => {
    const name = unique('no-probe')
    const a = arnOf(name)
    const aws = fakeAws([{ arn: a, value: { k: 'old' } }])

    await core.updateSecret({ secretName: a, region: 'eu-west-2', strategy: 'unset' }, { k: 'new' })

    expect(aws.reads.filter((id) => id === name)).toEqual([])
  })
})

describe('core F1 and mocha F1: process.env names its secret, so a child process reuses only the same secret', () => {
  const ENV_KEYS = ['AWS_SECRETS_SOURCE', 'AWS_SECRETS_JSON']
  let saved
  beforeEach(() => {
    saved = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]))
  })
  afterEach(() => {
    for (const key of ENV_KEYS) {
      if (saved[key] === undefined) delete process.env[key]
      else process.env[key] = saved[key]
    }
  })

  it('a secret published by the ARN of one account is not the secret of the ARN of another account', () => {
    const env = {}
    core.publishToEnv({ A: '1' }, { env, source: { secretName: arnOf('team/app'), region: 'eu-west-2' } })

    expect(core.hasSecretsFor({ secretName: arnOf('team/app', { account: B }), region: 'eu-west-2' }, { env })).toBe(false)
    expect(core.hasSecretsFor({ secretName: arnOf('team/app'), region: 'eu-west-2' }, { env })).toBe(true)
  })

  it('a name that came from a local copy is not the secret of an ARN: it can be a secret of another account', () => {
    const env = {}
    core.publishToEnv({ A: '1' }, { env, source: config })

    expect(core.hasSecretsFor({ ...config, secretName: arnOf('team/app', { account: B }) }, { env })).toBe(false)
    expect(core.hasSecretsFor({ ...config, secretName: arnOf('team/app') }, { env })).toBe(false)
    expect(core.hasSecretsFor(config, { env })).toBe(true)
  })

  it('a parent that loaded a name from AWS publishes its ARN, so a child with the ARN of another account loads its own', async () => {
    const name = unique('child')
    const a = arnOf(name)
    const b = arnOf(name, { account: B, suffix: 'BbBbBb' })
    fakeAws([
      { arn: a, value: { owner: 'A' } },
      { arn: b, value: { owner: 'B' } }
    ])
    const options = { secretName: name, region: 'eu-west-2', strategy: 'unset' }
    const env = {}
    core.publishToEnv(await core.loadSecrets(options), { env, source: options })

    // The child process: no memory, and no ARN that AWS gave.
    core.resetEnvState()
    expect(core.hasSecretsFor({ ...options, secretName: b }, { env })).toBe(false)
    expect(core.hasSecretsFor({ ...options, secretName: a }, { env })).toBe(true)
    expect(core.hasSecretsFor(options, { env })).toBe(true)
  })

  // Guard of the 1.0.3 fix: the wrappers refresh process.env when hasSecretsFor() says that the update is that secret.
  it('after an update by the full ARN, a name that came from a local copy is known as that secret', async () => {
    const name = unique('env-probe')
    const a = arnOf(name)
    const aws = fakeAws([{ arn: a, value: { k: 'old' } }])
    process.env.AWS_SECRETS_SOURCE = JSON.stringify(['eu-west-2', name])
    process.env.AWS_SECRETS_JSON = JSON.stringify({ k: 'old' })

    await core.updateSecret({ secretName: a, region: 'eu-west-2', strategy: 'unset' }, { k: 'new' })

    expect(core.hasSecretsFor({ secretName: a, region: 'eu-west-2' })).toBe(true)
    expect(aws.reads.filter((id) => id === name).length).toBeLessThanOrEqual(1)
  })
})

describe('core F1: loadSync gives the parent the ARN that AWS gave to the child', () => {
  // The mock of this process does not reach a child process: a local stub answers as Secrets Manager.
  const startStub = (secret) =>
    new Promise((resolve) => {
      const server = http.createServer((req, res) => {
        req.resume()
        req.on('end', () => {
          res.setHeader('content-type', 'application/x-amz-json-1.1')
          if (req.headers['x-amz-target'] !== 'secretsmanager.GetSecretValue') {
            res.statusCode = 400
            return res.end(JSON.stringify({ __type: 'InvalidRequestException', message: 'not in the stub' }))
          }
          res.end(JSON.stringify({ ARN: secret.arn, Name: secret.name, SecretString: JSON.stringify(secret.value), VersionId: 'v0', CreatedDate: 1_700_000_000 }))
        })
      })
      server.listen(0, '127.0.0.1', () => resolve(server))
    })
  const runNode = (script, env) =>
    new Promise((resolve) => {
      const child = spawn(process.execPath, ['-e', script], { cwd: tmp, env, stdio: ['ignore', 'pipe', 'pipe'] })
      let out = ''
      child.stdout.on('data', (data) => (out += data))
      child.stderr.on('data', (data) => (out += data))
      child.on('close', () => {
        const line = out.split('\n').find((text) => text.startsWith('RESULT '))
        resolve(line ? JSON.parse(line.slice(7)) : { out })
      })
    })

  it('the parent publishes the ARN, and the secret of another account is not reused', async () => {
    const name = 'team/app'
    const arn = arnOf(name)
    const server = await startStub({ arn, name, value: { owner: 'A' } })
    try {
      fs.writeFileSync(path.join(tmp, 'empty'), '')
      const script = `const core = require(${JSON.stringify(path.join(__dirname, '..'))})
const reply = core.loadSync({ secretName: ${JSON.stringify(name)}, region: 'eu-west-2', strategy: 'unset', baseDir: ${JSON.stringify(tmp)} })
core.publishToEnv(reply.secrets, { source: reply.options })
console.log('RESULT ' + JSON.stringify({
  source: process.env.AWS_SECRETS_SOURCE,
  same: core.hasSecretsFor({ secretName: ${JSON.stringify(arn)}, region: 'eu-west-2' }),
  other: core.hasSecretsFor({ secretName: ${JSON.stringify(arnOf(name, { account: B }))}, region: 'eu-west-2' })
}))`
      const result = await runNode(script, {
        PATH: process.env.PATH,
        HOME: tmp,
        ENV_LOG_MODE: 'silent',
        AWS_ENDPOINT_URL_SECRETS_MANAGER: `http://127.0.0.1:${server.address().port}`,
        AWS_ACCESS_KEY_ID: 'AKIAABFAKE00000000',
        AWS_SECRET_ACCESS_KEY: 'ab-fake',
        AWS_CONFIG_FILE: path.join(tmp, 'empty'),
        AWS_SHARED_CREDENTIALS_FILE: path.join(tmp, 'empty')
      })

      expect(result).toEqual({ source: JSON.stringify(['eu-west-2', name, arn]), same: true, other: false })
    } finally {
      server.close()
    }
  }, 30_000)
})

describe('core F2 and F10: the JSON check finds every value that JSON changes, and names its path', () => {
  const options = () => ({ secretName: unique('json'), region: 'eu-west-2', strategy: 'unset' })
  const ownSecret = () => {
    const secret = options()
    fakeAws([{ arn: arnOf(secret.secretName), value: { keep: 'k' } }])
    return secret
  }

  it.each([
    ['an object of class URLSearchParams', () => new URLSearchParams('a=1')],
    ['an object of class Headers', () => new Headers({ a: '1' })],
    ['an object of class ArrayBuffer', () => new ArrayBuffer(4)],
    ['an object of class WeakRef', () => new WeakRef({})],
    ['an object of class Collator', () => new Intl.Collator('en')],
    ['an object of class Token', () => new (class Token {
      #value = 'x'
      get value() {
        return this.#value
      }
    })()],
    ['an object of a class with no own keys', () => new (class {})()],
    ['an object whose toJSON() returns nothing', () => ({ toJSON: () => undefined })],
    ['an invalid Date', () => new Date(Number.NaN)],
    ['NaN in a Number object', () => new Number(Number.NaN)],
    ['Infinity in a Number object', () => new Number(Infinity)]
  ])('%s stops the update before any AWS call', async (what, make) => {
    const secret = ownSecret()

    const err = await failure(core.updateSecret(secret, { target: make() }))

    expect(err.message).toBe(`The value of "target" is ${what}, ${JSON_ADVICE}`)
    expect(sm.calls()).toHaveLength(0)
  })

  it.each([
    ['target[0]', 'a Map', () => ({ target: [new Map()] })],
    ['top["x y"]', 'NaN', () => ({ top: { 'x y': Number.NaN } })],
    ['list[0].deep', 'a symbol', () => ({ list: [{ deep: Symbol('s') }] })]
  ])('names the path %s of a nested value', async (where, what, make) => {
    const secret = ownSecret()

    const err = await failure(core.updateSecret(secret, make()))

    expect(err.message).toBe(`The value of "${where}" is ${what}, ${JSON_ADVICE}`)
    expect(sm.calls()).toHaveLength(0)
  })

  // Guard: JSON keeps the data of these values, so the update goes on.
  it('stores an empty object, an empty list, a Date, a boxed value, a class with fields and bytes, as JSON writes them', async () => {
    const secret = options()
    const aws = fakeAws([{ arn: arnOf(secret.secretName), value: { keep: 'k' } }])
    const values = {
      o: {},
      l: [],
      d: new Date(0),
      s: new String('s'),
      n: new Number(2),
      b: new Boolean(false),
      p: new (class Point {
        constructor() {
          this.x = 1
        }
      })(),
      z: Object.create(null),
      u: new Uint8Array([7])
    }

    await core.updateSecret(secret, values)

    expect(aws.valueOf(arnOf(secret.secretName))).toEqual({ keep: 'k', ...JSON.parse(JSON.stringify(values)) })
  })
})

describe('core F4: a null value stays out of process.env without an onSkip call, as documented', () => {
  it('calls onSkip for the empty name only', () => {
    const seen = []
    const env = {}
    core.publishToEnv({ OK: 'v', NUL: null, '': 'e' }, { env, onSkip: (key, reason) => seen.push(`${key}=${reason}`) })
    expect(seen).toEqual(['=invalid'])
    expect(env).not.toHaveProperty('NUL')
  })
})

describe('core F5, mocha F6, playwright F6: an option from the environment', () => {
  const resolve = (env, extra = {}) => core.resolveOptions({ ...config, baseDir: tmp, ...extra }, { env })

  beforeEach(() => writeJson(path.join(tmp, 'package.json'), {}))

  it('AWS_SECRETS_LOCAL_DIR=false keeps no local copy, and writes no folder named false', async () => {
    const options = await resolve({ AWS_SECRETS_LOCAL_DIR: 'false' }, { strategy: 'unset' })
    sm.on(GetSecretValueCommand).resolves({ SecretString: '{"a":"1"}' })

    expect(options.localDir).toBeUndefined()
    await core.loadSecrets(options)
    expect(fs.existsSync(path.join(tmp, 'false'))).toBe(false)
  })

  it('AWS_SECRETS_LOCAL_DIR=false and AWS_SECRETS_PROFILE=false turn off the values of the configuration file', async () => {
    writeJson(path.join(tmp, 'aws-secrets.config.json'), { localDir: '.secrets', profile: 'from-file' })

    const options = await resolve({ AWS_SECRETS_LOCAL_DIR: 'false', AWS_SECRETS_PROFILE: 'false' })

    expect(options.localDir).toBeUndefined()
    expect(options.profile).toBeUndefined()
  })

  it('AWS_SECRETS_LOCAL_DIR=true gets the error of true', async () => {
    await expect(resolve({ AWS_SECRETS_LOCAL_DIR: 'true' })).rejects.toThrow('"localDir" must be a text, not a boolean.')
  })

  it('a relative AWS_SECRETS_LOCAL_DIR starts from the current folder, so every baseDir finds the same copy', async () => {
    const other = path.join(tmp, 'specs')
    fs.mkdirSync(other)

    const first = await resolve({ AWS_SECRETS_LOCAL_DIR: '.secrets' })
    const second = await core.resolveOptions({ ...config, baseDir: other }, { env: { AWS_SECRETS_LOCAL_DIR: '.secrets' } })

    expect(first.localDir).toBe(path.resolve('.secrets'))
    expect(second.localDir).toBe(first.localDir)
  })
})

describe('core F7: a wrong onSkip stops publishToEnv before the first change', () => {
  it('throws a clear message and leaves the environment as it was', () => {
    const env = {}
    expect(() => core.publishToEnv({ A1: 'x', '': 'y', A2: 'z' }, { env, onSkip: 'nope' })).toThrow('onSkip must be a function, such as (key, reason) => {}.')
    expect(env).toEqual({})
  })

  // Guard: 1.0.3 took null as no callback.
  it('null is no callback', () => {
    const env = {}
    expect(core.publishToEnv({ A1: 'x', '': 'y' }, { env, onSkip: null })).toEqual([''])
    expect(env.A1).toBe('x')
  })
})

describe('core F8, cypress F6: the record of the last write holds no account ID and no name', () => {
  it('names the secret by a hash of its ARN', async () => {
    const name = unique('record')
    fakeAws([{ arn: arnOf(name), value: { k: 'v' } }])
    const options = { secretName: name, region: 'eu-west-2', strategy: 'unset' }

    await core.updateSecret(options, { k: 'new' })

    const text = fs.readFileSync(recordPathFor(lockPathFor(options)), 'utf8')
    expect(text).not.toContain(A)
    expect(text).not.toContain(name)
    expect(JSON.parse(text).secret).toMatch(/^[0-9a-f]{24}$/)
  })
})

describe('cypress F2: a region that is not an AWS region name', () => {
  it.each(['EU-WEST-2', 'eu_west_2', 'eu-west-2 '])('%j stops before AWS, with a message that quotes it', async (region) => {
    sm.on(GetSecretValueCommand).resolves({ SecretString: '{"a":"1"}' })

    await expect(core.loadSecrets({ ...config, region, strategy: 'unset' })).rejects.toThrow(
      `"region" must be an AWS region name, such as eu-west-1, not ${JSON.stringify(region)}.`
    )
    await expect(core.resolveOptions({ ...config, region, baseDir: tmp }, { env: {} })).rejects.toThrow(
      `"region" must be an AWS region name, such as eu-west-1, not ${JSON.stringify(region)}. Set it in one of:`
    )
    expect(sm.calls()).toHaveLength(0)
  })

  // Guard: the partitions of AWS.
  it.each(['us-east-1', 'us-gov-west-1', 'cn-north-1', 'eu-isoe-west-1', 'il-central-1'])('%s loads', async (region) => {
    sm.on(GetSecretValueCommand).resolves({ SecretString: '{"a":"1"}' })
    await expect(core.loadSecrets({ ...config, region, strategy: 'unset' })).resolves.toEqual({ a: '1' })
  })
})

describe('cypress F4: a local copy that cannot be written after the update', () => {
  const setup = (base) => {
    const name = unique(base)
    const aws = fakeAws([{ arn: arnOf(name), value: { k: 'old' } }])
    return { name, aws, options: { secretName: name, region: 'eu-west-2', strategy: 'unset', localDir: '.secrets', baseDir: tmp } }
  }

  it('a localDir that is a file: the update returns the answer of AWS, and a warning names the copy', async () => {
    const { name, aws, options } = setup('copy-file')
    fs.writeFileSync(path.join(tmp, 'lc-file'), 'not a folder')

    const response = await core.updateSecret({ ...options, localDir: 'lc-file' }, { k: 'new' })

    expect(response.VersionId).toBe('v1')
    expect(aws.valueOf(arnOf(name))).toEqual({ k: 'new' })
    expect(printed()).toContain('could not be written')
    expect(printed()).toContain('So the next run reads AWS.')
    expect(printed()).not.toContain('Error updating secret')
  })

  it('an old copy that cannot be written is deleted, so the next run reads AWS', async () => {
    const { name, options } = setup('copy-deleted')
    writeJson(copyOf(name), { k: 'old' })
    failFor('writeFileSync', copyOf(name))

    await core.updateSecret(options, { k: 'new' })

    expect(fs.existsSync(copyOf(name))).toBe(false)
    expect(printed()).toContain(`The local copy "${copyOf(name)}" could not be written`)
    expect(printed()).toContain('It was deleted, so the next run reads AWS.')
  })

  it('an old copy that can be neither written nor deleted stops with the copy to delete, and says that AWS has the update', async () => {
    const { name, aws, options } = setup('copy-stale')
    writeJson(copyOf(name), { k: 'old' })
    failFor('writeFileSync', copyOf(name))
    failFor('rmSync', copyOf(name))

    const err = await failure(core.updateSecret(options, { k: 'new' }))

    expect(err.message).toContain(`The secret is updated in AWS, but the local copy keeps the old values: "${copyOf(name)}"`)
    expect(aws.valueOf(arnOf(name))).toEqual({ k: 'new' })
    expect(printed().split('The secret is updated in AWS').length - 1).toBe(1)
    expect(printed()).not.toContain('Error updating secret')
  })
})

describe('cypress F5: a partial ARN that ends in a hyphen and six characters', () => {
  it('reads the copy of its own name, never the copy of another secret', async () => {
    const base = unique('partial')
    const other = `${base}-abc123`
    used.push({ secretName: other, region: 'eu-west-2' })
    fakeAws([
      { arn: arnOf(base), value: { owner: 'A' } },
      { arn: arnOf(other, { suffix: 'QwErTy' }), value: { owner: 'B' } }
    ])
    writeJson(copyOf(base), { owner: 'A' })
    const partial = `arn:aws:secretsmanager:eu-west-2:${A}:secret:${other}`

    expect(createFilePath('.secrets', partial)).toBe(path.join('.secrets', `${other}.json`))
    await expect(core.loadSecrets({ secretName: partial, region: 'eu-west-2', strategy: 'unset', localDir: '.secrets', baseDir: tmp })).resolves.toEqual({ owner: 'B' })
  })
})

describe('cypress F7: a strategy that is a list or an object', () => {
  it('the message shows the kind, not the text of the value', async () => {
    await expect(core.loadSecrets({ ...config, strategy: ['unset'] })).rejects.toThrow(`Invalid strategy: a list. ${STRATEGY_LIST}`)
    await expect(core.loadSecrets({ ...config, strategy: { a: 1 } })).rejects.toThrow(`Invalid strategy: an object. ${STRATEGY_LIST}`)
    await expect(core.resolveOptions({ ...config, strategy: ['unset'], baseDir: tmp }, { env: {} })).rejects.toThrow(
      '"strategy" must be one of profile, default, unset, credentials, multi, not a list.'
    )
    expect(sm.calls()).toHaveLength(0)
  })

  it('null counts as not set in resolveOptions, as in loadSecrets', async () => {
    writeJson(path.join(tmp, 'package.json'), {})
    await expect(core.resolveOptions({ ...config, strategy: null, baseDir: tmp }, { env: {} })).resolves.toMatchObject({ secretName: 'team/app' })
  })
})

describe('mocha F9 and F11: a secret that is not a JSON object of key/value pairs', () => {
  it.each(['unset', 'multi'])('prints the error block, then throws, and never prints the value (%s)', async (strategy) => {
    sm.on(GetSecretValueCommand).resolves({ SecretString: 'plain-value-x' })

    const err = await failure(core.loadSecrets({ ...config, strategy }))

    expect(err.message).toBe('Secret "team/app" is not a JSON object of key/value pairs: plaintext secrets are not supported')
    expect(printed()).toContain('⚠️  Incorrect plugin configuration!')
    expect(printed()).toContain('ERROR: Secret "team/app" is not a JSON object of key/value pairs')
    expect(printed()).not.toContain('plain-value-x')
  })

  it.each(['', '  \n'])('an empty SecretString %j is empty, not binary', async (text) => {
    sm.on(GetSecretValueCommand).resolves({ SecretString: text })
    await expect(core.loadSecrets({ ...config, strategy: 'unset' })).rejects.toThrow('Secret "team/app" is not a JSON object of key/value pairs: it is empty')
  })

  // Guard: a binary secret keeps its message.
  it('a binary secret is still binary', async () => {
    sm.on(GetSecretValueCommand).resolves({ SecretBinary: new Uint8Array([1]) })
    await expect(core.loadSecrets({ ...config, strategy: 'unset' })).rejects.toThrow('has no SecretString: binary secrets are not supported')
  })
})

describe('playwright F8: readSecrets() in a worker', () => {
  it('returns the same object while the variable holds the same text', () => {
    const env = { AWS_SECRETS_JSON: '{"a":"1"}' }
    const first = core.readSecrets({ env })

    expect(core.readSecrets({ env })).toBe(first)
    env.AWS_SECRETS_JSON = '{"a":"2"}'
    expect(core.readSecrets({ env })).toEqual({ a: '2' })
  })
})

describe('playwright F9: a full ARN of another region', () => {
  it.each(['unset', 'multi'])('goes to the endpoint of the region of the ARN (%s)', async (strategy) => {
    const arn = arnOf('team/app', { region: 'us-east-1' })
    const regions = []
    sm.on(GetSecretValueCommand).callsFake(async (input, getClient) => {
      regions.push(await getClient().config.region())
      return { ARN: arn, SecretString: '{"a":"1"}' }
    })

    await core.loadSecrets({ secretName: arn, region: 'eu-west-2', strategy, baseDir: tmp })

    expect(regions).toEqual(['us-east-1'])
  })
})
