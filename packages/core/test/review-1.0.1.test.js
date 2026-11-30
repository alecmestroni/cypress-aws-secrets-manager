// One test per bug that the review of the published 1.0.1 found. AWS is mocked, the file system is real.
const fs = require('fs')
const path = require('path')
const vm = require('vm')
const { spawn, spawnSync } = require('child_process')
const { mockClient } = require('aws-sdk-client-mock')
const { SecretsManagerClient, GetSecretValueCommand, UpdateSecretCommand } = require('@aws-sdk/client-secrets-manager')
const core = require('..')
const { withSecretLock, lockPathFor, settings: lockSettings } = require('../src/lock')
const { config, captureConsole, makeTmp, failure } = require('./helpers')

// 1.0.1 has no such settings. The fallback lets the old code run these tests, and fail them, for the A/B.
const awsSettings = require('../src/aws').settings ?? {}
const sm = mockClient(SecretsManagerClient)
const LOCK_MODULE = path.join(__dirname, '..', 'src', 'lock.js')
const CORE_ENTRY = path.join(__dirname, '..', 'index.js')
const lockDefaults = { ...lockSettings }
const awsDefaults = { ...awsSettings }
let output
let tmp
let used

const printed = () => output.join('\n')
const count = (text, part) => text.split(part).length - 1
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const recordOf = (options) => lockPathFor(options).replace(/\.lock$/, '.version')
// A secret of its own per test: the record of the last write stays in the temp folder for a minute.
const ownSecret = () => {
  const options = { secretName: `review-101/${process.pid}-${Math.random().toString(36).slice(2)}`, region: 'eu-west-2', strategy: 'unset' }
  used.push(options)
  return options
}
// A process ID that no process has: the process ended.
const deadPid = () => spawnSync(process.execPath, ['-e', '']).pid
const awsError = (name, message) => Object.assign(new Error(message), { name })

beforeEach(() => {
  sm.reset()
  core.resetEnvState()
  output = captureConsole()
  tmp = makeTmp()
  used = []
})

afterEach(() => {
  jest.restoreAllMocks()
  Object.assign(lockSettings, lockDefaults)
  Object.assign(awsSettings, awsDefaults)
  for (const options of used) {
    fs.rmSync(recordOf(options), { force: true })
    fs.rmSync(lockPathFor(options), { recursive: true, force: true })
  }
  fs.rmSync(tmp, { recursive: true, force: true })
})

// Answers as Secrets Manager does: each write makes a version with an id and a date. After a write, the next
// `stale` reads of the current version return the version before it, and the next `unseen` reads by the new id
// find nothing, as on a server that does not have the write yet.
const versionedStore = (...texts) => {
  const store = { versions: [], stale: 0, unseen: 0, staleAfterWrite: 0, unseenAfterWrite: 0 }
  const add = (text) => {
    const created = new Date(1_700_000_000_000 + (store.sameDate ? 0 : store.versions.length * 1000))
    store.versions.push({ id: `v${store.versions.length}`, text, created })
    return store.versions.at(-1)
  }
  for (const text of texts) add(text)
  const answer = ({ id, text, created }) => ({ SecretString: text, VersionId: id, CreatedDate: created })
  sm.on(GetSecretValueCommand).callsFake(async ({ VersionId }) => {
    if (VersionId) {
      const version = store.versions.find(({ id }) => id === VersionId)
      if (version === store.versions.at(-1) && store.unseen > 0) store.unseen -= 1
      else if (version) return answer(version)
      throw awsError('ResourceNotFoundException', `Secrets Manager can't find the specified secret value for VersionId: ${VersionId}`)
    }
    if (store.stale > 0 && store.versions.length > 1) {
      store.stale -= 1
      return answer(store.versions.at(-2))
    }
    return answer(store.versions.at(-1))
  })
  sm.on(UpdateSecretCommand).callsFake(async ({ SecretString }) => {
    const version = add(SecretString)
    store.stale = store.staleAfterWrite
    store.unseen = store.unseenAfterWrite
    return { Name: 'secret', VersionId: version.id }
  })
  store.current = () => JSON.parse(store.versions.at(-1).text)
  // Another machine writes a newer version, which every server returns at once.
  store.writeElsewhere = (values) => {
    add(JSON.stringify({ ...store.current(), ...values }))
    store.stale = 0
  }
  return store
}

const currentReads = () => sm.commandCalls(GetSecretValueCommand).filter((call) => !call.args[0].input.VersionId)
const versionReads = () => sm.commandCalls(GetSecretValueCommand).filter((call) => call.args[0].input.VersionId)

describe('an update after an update of this machine', () => {
  it('merges into the version that the last update wrote, when a read still returns the version before', async () => {
    const options = ownSecret()
    const store = versionedStore('{"a":"1"}')
    store.staleAfterWrite = 2

    await core.updateSecret(options, { added: 'first' })
    await core.updateSecret(options, { other: 'second' })

    expect(store.current()).toEqual({ a: '1', added: 'first', other: 'second' })
  })

  it('tells the version before its write by its id, also when the dates are equal', async () => {
    const options = ownSecret()
    const store = versionedStore('{"a":"1"}')
    store.sameDate = true
    store.staleAfterWrite = 2

    await core.updateSecret(options, { added: 'first' })
    await core.updateSecret(options, { other: 'second' })

    expect(store.current()).toEqual({ a: '1', added: 'first', other: 'second' })
  })

  it('reads back the version that it wrote, and records its date for the next update', async () => {
    const options = ownSecret()
    const store = versionedStore('{"a":"1"}')
    store.unseenAfterWrite = 2

    await core.updateSecret(options, { b: '2' })

    expect(versionReads().map((call) => call.args[0].input.VersionId)).toEqual(['v1', 'v1', 'v1'])
    expect(JSON.parse(fs.readFileSync(recordOf(options), 'utf8'))).toMatchObject({ versionId: 'v1', createdDate: store.versions[1].created.getTime(), previousId: 'v0' })
  })

  it('stops before it writes when the reads stay older than the last update, and names the reason', async () => {
    awsSettings.consistencyMs = 300
    const options = ownSecret()
    const store = versionedStore('{"a":"1"}')
    store.staleAfterWrite = Infinity

    await core.updateSecret(options, { added: 'first' })
    const err = await failure(core.updateSecret(options, { other: 'second' }))

    expect(err.message).toContain(`Secrets Manager still returns a version of "${options.secretName}" that is older than the update made on this machine`)
    expect(err.message).toContain('The update stopped, so it drops no key. Run it again.')
    expect(sm.commandCalls(UpdateSecretCommand)).toHaveLength(1)
    expect(store.current()).toEqual({ a: '1', added: 'first' })
  })

  it('takes at once the newer version that another machine wrote', async () => {
    const options = ownSecret()
    const store = versionedStore('{"a":"1"}')

    await core.updateSecret(options, { added: 'first' })
    store.writeElsewhere({ remote: 'yes' })
    const readsBefore = currentReads().length
    await core.updateSecret(options, { other: 'second' })

    expect(currentReads().length - readsBefore).toBe(1)
    expect(store.current()).toEqual({ a: '1', added: 'first', remote: 'yes', other: 'second' })
  })

  it('uses the record that another process on this machine wrote', async () => {
    const options = ownSecret()
    const store = versionedStore('{"a":"1"}', '{"a":"1","added":"first"}')
    const { secretName, region } = options
    // The other process wrote v1 and recorded it. This process still gets v0 from the next two reads.
    const script = `require(${JSON.stringify(LOCK_MODULE)}).withSecretLock(${JSON.stringify({ secretName, region })}, ({ save }) =>
      save({ versionId: 'v1', createdDate: ${store.versions[1].created.getTime()} }))`
    expect(spawnSync(process.execPath, ['-e', script], { encoding: 'utf8' }).status).toBe(0)
    store.stale = 2

    await core.updateSecret(options, { other: 'second' })

    expect(store.current()).toEqual({ a: '1', added: 'first', other: 'second' })
  })

  it('forgets a record older than the time in which a read can be stale', async () => {
    lockSettings.lastWriteMs = 0
    const options = ownSecret()
    await withSecretLock(options, ({ save }) => save({ versionId: 'v1', createdDate: 1 }))
    await sleep(5)

    expect(await withSecretLock(options, ({ last }) => last())).toBeUndefined()
  })
})

describe('the update lock', () => {
  it('is the same for the name and the full ARN of a secret', () => {
    const arn = 'arn:aws:secretsmanager:eu-west-1:123456789012:secret:team/app-AbC123'
    expect(lockPathFor({ secretName: arn, region: 'us-east-1' })).toBe(lockPathFor({ secretName: 'team/app', region: 'eu-west-1' }))
    const govArn = 'arn:aws-us-gov:secretsmanager:us-gov-west-1:123456789012:secret:team/app-xYz789'
    expect(lockPathFor({ secretName: govArn })).toBe(lockPathFor({ secretName: 'team/app', region: 'us-gov-west-1' }))
  })

  it('differs for the same name in another region', () => {
    expect(lockPathFor({ secretName: 'team/app', region: 'eu-west-1' })).not.toBe(lockPathFor({ secretName: 'team/app', region: 'eu-west-2' }))
  })

  it('goes to one process only when many processes find the same stale lock at once', async () => {
    const holders = `const fs = require('fs')
const { withSecretLock } = require(${JSON.stringify(LOCK_MODULE)})
const [log, secretName, startAt] = process.argv.slice(1)
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
;(async () => {
  await sleep(Number(startAt) - Date.now())
  await withSecretLock({ secretName, region: 'eu-west-2' }, async () => {
    fs.appendFileSync(log, 'in\\n')
    await sleep(20)
    fs.appendFileSync(log, 'out\\n')
  })
})()`
    const most = []
    for (let round = 0; round < 6; round++) {
      const options = ownSecret()
      // The lock that a killed update leaves: its owner process ended.
      fs.mkdirSync(lockPathFor(options))
      fs.writeFileSync(path.join(lockPathFor(options), 'owner'), `${deadPid()} 0123456789abcdef`)
      const log = path.join(tmp, `round-${round}.log`)
      fs.writeFileSync(log, '')
      const startAt = Date.now() + 1000
      const exits = Array.from(
        { length: 10 },
        () => new Promise((resolve) => spawn(process.execPath, ['-e', holders, log, options.secretName, String(startAt)], { stdio: 'inherit' }).on('exit', resolve))
      )
      expect(await Promise.all(exits)).toEqual(Array(10).fill(0))
      let inside = 0
      let peak = 0
      for (const line of fs.readFileSync(log, 'utf8').trim().split('\n')) {
        inside += line === 'in' ? 1 : -1
        peak = Math.max(peak, inside)
      }
      most.push(peak)
    }

    expect(most).toEqual(Array(6).fill(1))
  }, 60_000)
})

describe('multi, when a login works and Secrets Manager does not give the secret', () => {
  it('says that the login worked, and names the secret, the region and the AWS error', async () => {
    sm.on(GetSecretValueCommand).rejects(awsError('ResourceNotFoundException', "Secrets Manager can't find the specified secret."))

    const err = await failure(core.loadSecrets({ ...config }))

    expect(err.message).toContain(`The login of the "default" strategy worked, but Secrets Manager did not give the secret "team/app" in region eu-west-2`)
    expect(err.message).toContain('ResourceNotFoundException')
    expect(err.message).toContain('Check the secret name, the region and the permissions.')
    expect(err.message).not.toContain('Unable to log in')
  })

  it('still says that no login worked when every login failed', async () => {
    sm.on(GetSecretValueCommand).rejects(awsError('CredentialsProviderError', 'Could not load credentials from any providers'))

    const err = await failure(core.loadSecrets({ ...config }))

    expect(err.message).toContain('All login attempts have been exhausted.')
  })
})

describe('a JavaScript credentials file that does not run', () => {
  // A child Node process runs the core: jest has its own require(), which reports a syntax error in its own words.
  const loadWith = (file) => {
    const script = `const fromCore = require('module').createRequire(${JSON.stringify(CORE_ENTRY)})
const { mockClient } = fromCore('aws-sdk-client-mock')
const { SecretsManagerClient, GetSecretValueCommand } = fromCore('@aws-sdk/client-secrets-manager')
mockClient(SecretsManagerClient).on(GetSecretValueCommand).resolves({ SecretString: '{"a":"b"}' })
const lines = []
const keep = (...args) => lines.push(args.join(' '))
const logger = { log: keep, info: keep, warn: keep, error: keep }
const options = { secretName: 's', region: 'eu-west-1', strategy: 'credentials', pathToCredentials: ${JSON.stringify(file)}, logger }
fromCore(${JSON.stringify(CORE_ENTRY)}).loadSecrets(options)
  .then(() => process.stdout.write(JSON.stringify({ lines })), (err) => process.stdout.write(JSON.stringify({ message: err.message, lines })))`
    const result = spawnSync(process.execPath, ['-e', script], { encoding: 'utf8', env: { PATH: process.env.PATH } })
    return { ...JSON.parse(result.stdout), stderr: result.stderr }
  }

  it.each([
    ['a .js file with a syntax error', 'creds.js', 'module.exports = {\n  accessKeyId: AKIAEXAMPLE LEAKEDKEYTEXT\n}\n', () => 'SyntaxError at line 2'],
    ['a .js file with a key that is not quoted', 'creds.js', "module.exports = {\n  accessKeyId: 'AKIAEXAMPLE',\n  secretAccessKey: LEAKEDKEYTEXT\n}\n", () => 'ReferenceError at line 3'],
    ['an .mjs file with a key that is not quoted', 'creds.mjs', "export default {\n  accessKeyId: 'AKIAEXAMPLE',\n  secretAccessKey: LEAKEDKEYTEXT\n}\n", () => 'ReferenceError at line 3'],
    // Node gives no line for a syntax error in an ES module.
    ['an .mjs file with a syntax error', 'creds.mjs', 'export default {\n  accessKeyId: AKIAEXAMPLE LEAKEDKEYTEXT\n}\n', (file) => `SyntaxError. Check its JavaScript: node --check "${file}" shows the line`]
  ])('%s: the error names the kind and the line, never the text', (_, name, text, where) => {
    const file = path.join(tmp, name)
    fs.writeFileSync(file, text)

    const result = loadWith(file)

    expect(result.message).toContain(`Cannot load the credentials file "${file}": ${where(file)}`)
    expect(JSON.stringify(result)).not.toContain('LEAKEDKEYTEXT')
  })
})

describe('updateSecret, with a value that JSON cannot hold', () => {
  it.each([
    ['a function', { stored: () => 1 }, 'The value of "stored" is a function, which JSON cannot hold.'],
    ['a Symbol', { stored: Symbol('x') }, 'The value of "stored" is a symbol, which JSON cannot hold.'],
    ['a BigInt', { stored: 10n }, 'The value of "stored" is a BigInt, which JSON cannot hold.'],
    ['NaN', { stored: NaN }, 'The value of "stored" is NaN, which JSON cannot hold.'],
    ['-Infinity', { stored: -Infinity }, 'The value of "stored" is -Infinity, which JSON cannot hold.'],
    ['NaN inside an object', { nested: { deep: NaN } }, 'The value of "nested.deep" is NaN, which JSON cannot hold.']
  ])('%s: stops before it reads, and the stored key stays', async (_, values, message) => {
    sm.on(GetSecretValueCommand).resolves({ SecretString: '{"stored":"keep"}' })
    sm.on(UpdateSecretCommand).resolves({})

    await expect(core.updateSecret(ownSecret(), values)).rejects.toThrow(message)

    expect(sm.calls()).toHaveLength(0)
  })
})

describe('isPlainObject', () => {
  it('is false for a Map, a Date and a list, and true for an object of another realm', () => {
    expect(core.isPlainObject(new Map([['a', 1]]))).toBe(false)
    expect(core.isPlainObject(new Date())).toBe(false)
    expect(core.isPlainObject([])).toBe(false)
    expect(core.isPlainObject(null)).toBe(false)
    expect(core.isPlainObject(Object.create(null))).toBe(true)
    expect(core.isPlainObject(vm.runInNewContext('({ a: 1 })'))).toBe(true)
  })

  it('makes updateSecret refuse a Map, whose entries it would drop', async () => {
    sm.on(GetSecretValueCommand).resolves({ SecretString: '{"a":"1"}' })
    sm.on(UpdateSecretCommand).resolves({})

    await expect(core.updateSecret(ownSecret(), new Map([['a', '2']]))).rejects.toThrow('The values to merge must be an object of key/value pairs')
    expect(sm.calls()).toHaveLength(0)
  })

  it('keeps a configuration .mjs file with named exports only working', () => {
    fs.writeFileSync(path.join(tmp, 'package.json'), '{}')
    fs.writeFileSync(path.join(tmp, 'aws-secrets.config.mjs'), "export const secretName = 'from/mjs'\nexport const region = 'eu-west-3'\n")
    const script = `require(${JSON.stringify(CORE_ENTRY)}).resolveOptions({ baseDir: ${JSON.stringify(tmp)} }, { env: {} })
  .then((o) => process.stdout.write(JSON.stringify([o.secretName, o.region])), (err) => process.stdout.write('FAILED: ' + err.message))`

    expect(spawnSync(process.execPath, ['-e', script], { encoding: 'utf8' }).stdout).toBe('["from/mjs","eu-west-3"]')
  })
})

describe('an option of the wrong type', () => {
  it.each([
    [{ region: 5 }, '"region" must be a text, not a number.'],
    [{ profile: {} }, '"profile" must be a text, not an object.'],
    [{ localDir: ['a'] }, '"localDir" must be a text, not a list.'],
    [{ silent: 'false' }, '"silent" must be true or false, not a string.'],
    [{ override: 'yes' }, '"override" must be true or false, not a string.'],
    [{ allowUnsafeKeys: 'NODE_OPTIONS' }, '"allowUnsafeKeys" must be a list of key names, such as ["NODE_OPTIONS"].'],
    [{ allowUnsafeKeys: [1] }, '"allowUnsafeKeys" must be a list of key names, such as ["NODE_OPTIONS"].']
  ])('%p: resolveOptions names the option and the type', async (extra, message) => {
    await expect(core.resolveOptions({ ...config, ...extra, baseDir: tmp }, { env: {} })).rejects.toThrow(message)
  })

  it('in the configuration file: the error comes before the secret loads', async () => {
    fs.writeFileSync(path.join(tmp, 'package.json'), '{}')
    fs.writeFileSync(path.join(tmp, 'aws-secrets.config.json'), JSON.stringify({ ...config, silent: 'false' }))

    await expect(core.resolveOptions({ baseDir: tmp }, { env: {} })).rejects.toThrow('"silent" must be true or false, not a string.')
  })

  it('baseDir: the error names it, not a path function', async () => {
    await expect(core.resolveOptions({ ...config, baseDir: 42 }, { env: {} })).rejects.toThrow('"baseDir" must be a text: the path of a folder.')
  })

  it('loadSecrets: the error comes before any AWS read', async () => {
    await expect(core.loadSecrets({ ...config, silent: 'false' })).rejects.toThrow('"silent" must be true or false, not a string.')
    expect(sm.calls()).toHaveLength(0)
  })
})

describe('a secret that is valid JSON but not an object', () => {
  it.each([
    ['[1,2]', 'it holds a JSON array'],
    ['null', 'it holds a JSON null'],
    ['"text"', 'it holds a JSON string'],
    ['42', 'it holds a JSON number']
  ])('%s: the error names what it holds', async (text, kind) => {
    sm.on(GetSecretValueCommand).resolves({ SecretString: text })

    await expect(core.loadSecrets({ ...config, strategy: 'unset' })).rejects.toThrow(`Secret "team/app" is not a JSON object of key/value pairs: ${kind}`)
  })

  it('plaintext keeps its message, which never quotes the secret', async () => {
    sm.on(GetSecretValueCommand).resolves({ SecretString: 'plain-secret-value' })

    const err = await failure(core.loadSecrets({ ...config, strategy: 'unset' }))

    expect(err.message).toContain('plaintext secrets are not supported')
    expect(err.message + printed()).not.toContain('plain-secret-value')
  })
})

describe('the log of the login attempts', () => {
  it('says "none set" for the profile attempt without a profile', async () => {
    sm.on(GetSecretValueCommand).resolves({ SecretString: '{"a":"1"}' })

    await core.loadSecrets({ ...config })

    expect(printed()).toContain('Trying to retrieve secrets using profile: none set')
    expect(printed()).not.toContain('profile: undefined')
  })

  it('prints one error block when the credentials file of multi misses a key', async () => {
    fs.writeFileSync(path.join(tmp, 'creds.json'), JSON.stringify({ accessKeyId: 'AKIAEXAMPLE' }))
    sm.on(GetSecretValueCommand).rejects(awsError('CredentialsProviderError', 'Could not load credentials from any providers'))

    const err = await failure(core.loadSecrets({ ...config, pathToCredentials: 'creds.json', baseDir: tmp }))

    expect(err.message).toContain('lacks: secretAccessKey')
    expect(count(printed(), 'Incorrect plugin configuration!')).toBe(1)
    expect(printed()).not.toContain('AKIAEXAMPLE')
  })
})
