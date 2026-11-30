// One test per bug that the reviews of the published 1.0.4 found, and guards for what 1.0.4 did right.
// AWS is mocked, the file system is real. The loadSync case starts a child process with a local AWS stub.
const fs = require('fs')
const http = require('http')
const path = require('path')
const { spawn } = require('child_process')
const { mockClient } = require('aws-sdk-client-mock')
const { SecretsManagerClient, GetSecretValueCommand, UpdateSecretCommand } = require('@aws-sdk/client-secrets-manager')
const core = require('..')
const { withSecretLock, lockPathFor, lockPathsFor, recordPathFor } = require('../src/lock')
const { captureConsole, makeTmp } = require('./helpers')

const sm = mockClient(SecretsManagerClient)
const A = '111111111111'
const B = '222222222222'
let tmp
let used

const awsError = (name, message) => Object.assign(new Error(message), { name })
const partialOf = (name, { account = A, region = 'eu-west-2' } = {}) => `arn:aws:secretsmanager:${region}:${account}:secret:${name}`
const arnOf = (name, { suffix = 'AbCdEf', ...where } = {}) => `${partialOf(name, where)}-${suffix}`
// A name of its own per test: the record of the last write stays in the temp folder for a minute.
const unique = (base) => {
  const name = `review-104/${base}-${process.pid}-${Math.random().toString(36).slice(2, 7)}`
  used.push({ secretName: name, region: 'eu-west-2' })
  return name
}

// Secrets Manager with secrets in two accounts, as AWS answers. A name finds the secret of the account of the login,
// in the region of the client. A full ARN finds its own secret, and a partial ARN the secret of its name.
function fakeAws(secrets, { login = A } = {}) {
  const partsOf = (arn) => {
    const [, , , region, account, , resource] = arn.split(':')
    return { region, account, resource, name: resource.replace(/-[A-Za-z0-9]{6}$/, '') }
  }
  const store = secrets.map(({ arn, value }) => ({ arn, versions: [{ id: 'v0', text: JSON.stringify(value), created: new Date(1_700_000_000_000) }] }))
  const reads = []
  const find = async (id, getClient) => {
    const region = await getClient().config.region()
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

beforeEach(() => {
  sm.reset()
  core.resetEnvState()
  captureConsole()
  tmp = makeTmp()
  used = []
})

afterEach(() => {
  jest.restoreAllMocks()
  for (const lockPath of used.flatMap(lockPathsFor)) {
    fs.rmSync(recordPathFor(lockPath), { force: true })
    fs.rmSync(lockPath, { recursive: true, force: true })
  }
  fs.rmSync(tmp, { recursive: true, force: true })
})

describe('core F1, mocha F1, playwright F1: a child process reuses a secret named by a partial ARN', () => {
  // The parent loads by the partial ARN, and AWS gives the full ARN. Returns what the parent published.
  const loadInParent = async (partial) => {
    const options = { secretName: partial, region: 'eu-west-2', strategy: 'unset' }
    const env = {}
    core.publishToEnv(await core.loadSecrets(options), { env, source: options })
    // The child process: no memory, and no ARN that AWS gave.
    core.resetEnvState()
    return { options, env }
  }

  it('the parent publishes the ARN as written next to the full ARN, and a new process with that ARN reuses the secret', async () => {
    const name = unique('partial')
    fakeAws([{ arn: arnOf(name), value: { owner: 'A' } }])

    const { options, env } = await loadInParent(partialOf(name))

    expect(JSON.parse(env.AWS_SECRETS_SOURCE)).toEqual(['eu-west-2', null, arnOf(name), partialOf(name)])
    expect(core.hasSecretsFor(options, { env })).toBe(true)
    expect(core.hasSecretsFor({ ...options, secretName: arnOf(name) }, { env })).toBe(true)
  })

  // Guards of 1.0.4: one name in two accounts or two regions is two secrets, and a name can be another account.
  it('a partial ARN of another account or another region, or the name alone, is not that secret', async () => {
    const name = unique('partial-guard')
    fakeAws([{ arn: arnOf(name), value: { owner: 'A' } }])

    const { options, env } = await loadInParent(partialOf(name))

    expect(core.hasSecretsFor({ ...options, secretName: partialOf(name, { account: B }) }, { env })).toBe(false)
    expect(core.hasSecretsFor({ secretName: partialOf(name, { region: 'eu-west-1' }), region: 'eu-west-1' }, { env })).toBe(false)
    expect(core.hasSecretsFor({ ...options, secretName: name }, { env })).toBe(false)
  })

  it('a full ARN as written gives the variable of 1.0.4, and a partial ARN in a new process does not guess its secret', async () => {
    const name = unique('full')
    fakeAws([{ arn: arnOf(name), value: { owner: 'A' } }])

    const { options, env } = await loadInParent(arnOf(name))

    expect(JSON.parse(env.AWS_SECRETS_SOURCE)).toEqual(['eu-west-2', null, arnOf(name)])
    expect(core.hasSecretsFor(options, { env })).toBe(true)
    // The text of an ARN cannot tell a full ARN from a partial ARN whose name ends in six characters.
    expect(core.hasSecretsFor({ ...options, secretName: partialOf(name) }, { env })).toBe(false)
  })

  it('a secret that was deleted and created again is another secret, though both processes wrote the same partial ARN', async () => {
    const name = unique('recreated')
    fakeAws([{ arn: arnOf(name), value: { owner: 'old' } }])
    const { options, env } = await loadInParent(partialOf(name))

    // In the new process, AWS gives the full ARN of the new secret.
    sm.reset()
    fakeAws([{ arn: arnOf(name, { suffix: 'NeWnEw' }), value: { owner: 'new' } }])
    await core.loadSecrets(options)

    expect(core.hasSecretsFor(options, { env })).toBe(false)
  })

  // The mock of this process does not reach a child process: a local stub answers as Secrets Manager.
  it('a second loadSync of the partial ARN makes no AWS call: its child process reuses the secret', async () => {
    const name = 'team/app'
    let reads = 0
    const server = await new Promise((resolve) => {
      const stub = http.createServer((req, res) => {
        req.resume()
        req.on('end', () => {
          res.setHeader('content-type', 'application/x-amz-json-1.1')
          if (req.headers['x-amz-target'] !== 'secretsmanager.GetSecretValue') {
            res.statusCode = 400
            return res.end(JSON.stringify({ __type: 'InvalidRequestException', message: 'not in the stub' }))
          }
          reads++
          res.end(JSON.stringify({ ARN: arnOf(name), Name: name, SecretString: JSON.stringify({ owner: 'A' }), VersionId: 'v0', CreatedDate: 1_700_000_000 }))
        })
      })
      stub.listen(0, '127.0.0.1', () => resolve(stub))
    })
    try {
      fs.writeFileSync(path.join(tmp, 'empty'), '')
      const options = { secretName: partialOf(name), region: 'eu-west-2', strategy: 'unset', baseDir: tmp }
      const script = `const core = require(${JSON.stringify(path.join(__dirname, '..'))})
const first = core.loadSync(${JSON.stringify(options)})
core.publishToEnv(first.secrets, { source: first.options })
const second = core.loadSync(${JSON.stringify(options)})
console.log('RESULT ' + JSON.stringify({ first: first.reused, second: second.reused, owner: core.readSecrets().owner }))`
      const result = await new Promise((resolve) => {
        const env = {
          PATH: process.env.PATH,
          HOME: tmp,
          ENV_LOG_MODE: 'silent',
          AWS_ENDPOINT_URL_SECRETS_MANAGER: `http://127.0.0.1:${server.address().port}`,
          AWS_ACCESS_KEY_ID: 'AKIAABFAKE00000000',
          AWS_SECRET_ACCESS_KEY: 'ab-fake',
          AWS_CONFIG_FILE: path.join(tmp, 'empty'),
          AWS_SHARED_CREDENTIALS_FILE: path.join(tmp, 'empty')
        }
        const child = spawn(process.execPath, ['-e', script], { cwd: tmp, env, stdio: ['ignore', 'pipe', 'pipe'] })
        let out = ''
        child.stdout.on('data', (data) => (out += data))
        child.stderr.on('data', (data) => (out += data))
        child.on('close', () => {
          const line = out.split('\n').find((text) => text.startsWith('RESULT '))
          resolve(line ? JSON.parse(line.slice(7)) : { out })
        })
      })

      expect(result).toEqual({ first: false, second: true, owner: 'A' })
      expect(reads).toBe(1)
    } finally {
      server.close()
    }
  }, 30_000)
})

describe('cypress F1: every form of a name that ends in a hyphen and six characters shares the update lock', () => {
  // A folder of its own per test, and a name that ends in -config: the shape of the random suffix of a full ARN.
  const ownName = (tail) => {
    const name = `review-104/${process.pid}-${Math.random().toString(36).slice(2, 7)}/${tail}`
    used.push({ secretName: name, region: 'eu-west-2' }, { secretName: partialOf(name) }, { secretName: arnOf(name) })
    return name
  }
  const update = (secretName, values) => core.updateSecret({ secretName, region: 'eu-west-2', strategy: 'unset' }, values)

  it('the name, the partial ARN and the full ARN share a lock, and an ARN keeps the lock of 1.0.4', () => {
    const name = ownName('web-config')
    const [byName, byPartial, byFull] = [name, partialOf(name), arnOf(name)].map((secretName) => lockPathsFor({ secretName, region: 'eu-west-2' }))
    const shared = (a, b) => a.some((lockPath) => b.includes(lockPath))

    expect(shared(byName, byPartial) && shared(byName, byFull) && shared(byPartial, byFull)).toBe(true)
    for (const secretName of [partialOf(name), arnOf(name)]) expect(lockPathsFor({ secretName })).toContain(lockPathFor({ secretName }))
    expect(lockPathsFor({ secretName: name, region: 'eu-west-2' })).toEqual([lockPathFor({ secretName: name, region: 'eu-west-2' })])
  })

  it('updates at the same time by the name, the partial ARN and the full ARN keep every merge', async () => {
    const name = ownName('web-config')
    const aws = fakeAws([{ arn: arnOf(name), value: { base: '0' } }])
    const forms = [name, partialOf(name), arnOf(name)]

    await Promise.all([0, 1, 2, 3, 4, 5].map((i) => update(forms[i % 3], { [`k${i}`]: String(i) })))

    expect(aws.valueOf(arnOf(name))).toEqual({ base: '0', k0: '0', k1: '1', k2: '2', k3: '3', k4: '4', k5: '5' })
  })

  it('updates of two secrets whose locks overlap all finish, and each secret keeps its merges', async () => {
    const config = ownName('web-config')
    const web = config.replace(/-config$/, '')
    used.push({ secretName: web, region: 'eu-west-2' })
    const aws = fakeAws([
      { arn: arnOf(config), value: {} },
      { arn: arnOf(web, { suffix: 'WeBwEb' }), value: {} }
    ])

    await Promise.all([update(partialOf(config), { a: '1' }), update(web, { b: '1' }), update(config, { c: '1' }), update(web, { d: '1' })])

    expect(aws.valueOf(arnOf(config))).toEqual({ a: '1', c: '1' })
    expect(aws.valueOf(arnOf(web, { suffix: 'WeBwEb' }))).toEqual({ b: '1', d: '1' })
  })

  // A partial ARN of web-config also takes the lock of the name web. A newer record of web must not hide its own.
  it('a newer record of another secret on a shared lock does not hide the record of this secret', async () => {
    const config = ownName('web-config')
    const web = config.replace(/-config$/, '')
    used.push({ secretName: web, region: 'eu-west-2' })
    await withSecretLock({ secretName: config, region: 'eu-west-2' }, ({ save }) => save({ versionId: 'config-v1', createdDate: 1, arn: arnOf(config) }))
    await withSecretLock({ secretName: web, region: 'eu-west-2' }, ({ save }) => save({ versionId: 'web-v1', createdDate: 2, arn: arnOf(web) }))

    const last = await withSecretLock({ secretName: partialOf(config) }, ({ last: lastOf }) => lastOf(arnOf(config)))

    expect(last?.versionId).toBe('config-v1')
  })
})
