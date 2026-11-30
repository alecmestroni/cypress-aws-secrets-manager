// One test per bug that the review of the published 1.0.0 found. AWS is mocked, the file system is real.
const fs = require('fs')
const os = require('os')
const path = require('path')
const { spawn, spawnSync } = require('child_process')
const { mockClient } = require('aws-sdk-client-mock')
const { SecretsManagerClient, GetSecretValueCommand, UpdateSecretCommand } = require('@aws-sdk/client-secrets-manager')
const core = require('..')
const { withSecretLock, lockPathFor, settings } = require('../src/lock')
const { writeSecretsToFile, getLocalSecrets, settings: copySettings } = require('../src/local-copy')
const { config, captureConsole, makeTmp, writeJson, failure } = require('./helpers')

const sm = mockClient(SecretsManagerClient)
const itPosix = process.platform === 'win32' ? it.skip : it
const LOCK_MODULE = path.join(__dirname, '..', 'src', 'lock.js')
const defaults = { ...settings }
const copyDefaults = { ...copySettings }
let output
let tmp

const printed = () => output.join('\n')
const count = (text, part) => text.split(part).length - 1
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
// A secret name of its own, so a lock test never waits for another test file.
const lockOptions = () => ({ secretName: `lock-test/${process.pid}-${Math.random().toString(36).slice(2)}`, region: 'eu-west-2' })
// A process ID that no process has: the process ended.
const deadPid = () => spawnSync(process.execPath, ['-e', '']).pid
const busy = (code) => () => {
  throw Object.assign(new Error(`${code}: resource busy or locked`), { code })
}
// Runs fn as on another platform: only the code that reads process.platform changes.
const asPlatform = (platform, fn) => {
  const descriptor = Object.getOwnPropertyDescriptor(process, 'platform')
  Object.defineProperty(process, 'platform', { value: platform, configurable: true, enumerable: true })
  try {
    return fn()
  } finally {
    Object.defineProperty(process, 'platform', descriptor)
  }
}

beforeEach(() => {
  sm.reset()
  core.resetEnvState()
  output = captureConsole()
  tmp = makeTmp()
})

afterEach(() => {
  jest.restoreAllMocks()
  Object.assign(settings, defaults)
  Object.assign(copySettings, copyDefaults)
  fs.rmSync(tmp, { recursive: true, force: true })
})

// Answers as Secrets Manager does: each read gives the text of the last write.
const fakeStore = (text, delayMs = 0) => {
  const store = { text }
  sm.on(GetSecretValueCommand).callsFake(async () => {
    await sleep(delayMs)
    return { SecretString: store.text }
  })
  sm.on(UpdateSecretCommand).callsFake(async ({ SecretString }) => {
    await sleep(delayMs)
    store.text = SecretString
    return { Name: config.secretName }
  })
  return store
}

describe('updateSecret changes only what it is asked to change', () => {
  const STORED = '{"a":"1","bigId":12345678901234567890,"ratio":1.0,"sci":1e2,"nested":{"x":2.50},"list":[1.0,-0.0]}'

  it('keeps the stored text of every number in AWS and in the local copy', async () => {
    const store = fakeStore(STORED)

    await core.updateSecret({ ...config, strategy: 'unset', localDir: 'aws-secrets', baseDir: tmp }, { a: '2', added: 'new' })

    expect(store.text).toBe('{"a":"2","bigId":12345678901234567890,"ratio":1.0,"sci":1e2,"nested":{"x":2.50},"list":[1.0,-0.0],"added":"new"}')
    const copy = fs.readFileSync(path.join(tmp, 'aws-secrets', 'team', 'app.json'), 'utf8')
    for (const text of ['12345678901234567890', '"ratio": 1.0', '"sci": 1e2', '2.50']) expect(copy).toContain(text)
  })

  it('writes the local copy of a load with the stored text, and the run gets the same values as before', async () => {
    fakeStore(STORED)

    const secrets = await core.loadSecrets({ ...config, strategy: 'unset', localDir: 'aws-secrets', baseDir: tmp })

    expect(secrets).toEqual(JSON.parse(STORED))
    const copy = fs.readFileSync(path.join(tmp, 'aws-secrets', 'team', 'app.json'), 'utf8')
    expect(copy).toContain('12345678901234567890')
    expect(await core.loadSecrets({ ...config, localDir: 'aws-secrets', baseDir: tmp })).toEqual(JSON.parse(STORED))
  })

  it('leaves out a key whose value is undefined, so AWS and the local copy keep it', async () => {
    const store = fakeStore('{"keep":"yes","a":"1"}')

    await core.updateSecret({ ...config, strategy: 'unset', localDir: 'aws-secrets', baseDir: tmp }, { keep: undefined, added: 'x' })

    expect(JSON.parse(store.text)).toEqual({ keep: 'yes', a: '1', added: 'x' })
    expect(getLocalSecrets(path.join(tmp, 'aws-secrets', 'team', 'app.json'))).toEqual({ keep: 'yes', a: '1', added: 'x' })
  })

  it('writes null, which a person can set on purpose', async () => {
    const store = fakeStore('{"keep":"yes"}')

    await core.updateSecret({ ...config, strategy: 'unset' }, { keep: null })

    expect(JSON.parse(store.text)).toEqual({ keep: null })
  })
})

describe('updates of one secret at the same time', () => {
  it('keep every merge when one process starts them together', async () => {
    const store = fakeStore('{"base":"0"}', 10)

    await Promise.all([1, 2, 3, 4, 5].map((n) => core.updateSecret({ ...config, strategy: 'unset' }, { [`k${n}`]: 'v' })))

    expect(JSON.parse(store.text)).toEqual({ base: '0', k1: 'v', k2: 'v', k3: 'v', k4: 'v', k5: 'v' })
  })

  it('run one at a time across processes on the same machine', async () => {
    const counter = path.join(tmp, 'counter')
    fs.writeFileSync(counter, '0')
    const { secretName, region } = lockOptions()
    // Each process reads, waits and writes 3 times. Without the lock, the processes lose increments.
    const script = `
      const fs = require('fs')
      const { withSecretLock } = require(${JSON.stringify(LOCK_MODULE)})
      const [file, secretName, region] = process.argv.slice(1)
      ;(async () => {
        for (let i = 0; i < 3; i++) {
          await withSecretLock({ secretName, region }, async () => {
            const n = Number(fs.readFileSync(file, 'utf8'))
            await new Promise((resolve) => setTimeout(resolve, 20))
            fs.writeFileSync(file, String(n + 1))
          })
        }
      })()`
    const runs = [1, 2, 3, 4].map(
      () => new Promise((resolve) => spawn(process.execPath, ['-e', script, counter, secretName, region], { stdio: 'inherit' }).on('exit', resolve))
    )

    expect(await Promise.all(runs)).toEqual([0, 0, 0, 0])
    expect(fs.readFileSync(counter, 'utf8')).toBe('12')
    expect(fs.existsSync(lockPathFor({ secretName, region }))).toBe(false)
  }, 30_000)
})

describe('the update lock', () => {
  const holdLock = (options, owner) => {
    const lockPath = lockPathFor(options)
    fs.mkdirSync(lockPath)
    if (owner !== undefined) fs.writeFileSync(path.join(lockPath, 'owner'), owner)
    return lockPath
  }

  it('keeps the secret name out of the temp folder', () => {
    const lockPath = lockPathFor({ secretName: 'team/app', region: 'eu-west-2' })
    expect(path.dirname(lockPath)).toBe(os.tmpdir())
    expect(lockPath).not.toContain('team')
    expect(lockPathFor({ secretName: 'team/app', region: 'us-east-1' })).not.toBe(lockPath)
  })

  it('takes over the lock of a process that ended', async () => {
    const options = lockOptions()
    const lockPath = holdLock(options, `${deadPid()} token`)

    await expect(withSecretLock(options, async () => 'ran')).resolves.toBe('ran')
    expect(fs.existsSync(lockPath)).toBe(false)
  })

  it('takes over a lock left without its owner file', async () => {
    const options = lockOptions()
    const lockPath = holdLock(options)
    const old = (Date.now() - 60_000) / 1000
    fs.utimesSync(lockPath, old, old)

    await expect(withSecretLock(options, async () => 'ran')).resolves.toBe('ran')
  })

  it('waits while a running process holds the lock', async () => {
    const options = lockOptions()
    const lockPath = holdLock(options, `${process.pid} another-update`)
    const start = Date.now()
    setTimeout(() => fs.rmSync(lockPath, { recursive: true, force: true }), 300)

    await withSecretLock(options, async () => {})

    expect(Date.now() - start).toBeGreaterThanOrEqual(250)
  })

  it('stops with an error that names the folder when the lock stays held', async () => {
    settings.waitMs = 200
    const options = lockOptions()
    const lockPath = holdLock(options, `${process.pid} another-update`)
    const ran = jest.fn()

    const err = await failure(withSecretLock(options, ran))

    expect(err.message).toBe(`Another process has been updating this secret for more than 0.2 seconds. If no update runs, delete the folder "${lockPath}".`)
    expect(ran).not.toHaveBeenCalled()
    fs.rmSync(lockPath, { recursive: true, force: true })
  })

  it('runs the update without the lock when the temp folder refuses it', async () => {
    // On Windows the lock tries again first, for busyMs.
    settings.busyMs = 100
    const { mkdirSync } = fs
    jest.spyOn(fs, 'mkdirSync').mockImplementation((target, ...rest) => {
      if (String(target).endsWith('.lock')) throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' })
      return mkdirSync(target, ...rest)
    })

    await expect(withSecretLock(lockOptions(), async () => 'ran')).resolves.toBe('ran')
  })

  it('runs the update without the lock when a stale lock cannot be removed', async () => {
    // On Windows the lock tries again first, for busyMs, and each removal for retryMs.
    Object.assign(settings, { busyMs: 100, retryMs: 20 })
    const options = lockOptions()
    const lockPath = holdLock(options, `${deadPid()} token`)
    const { rmSync } = fs
    jest.spyOn(fs, 'rmSync').mockImplementation((target, ...rest) => {
      if (target === lockPath) throw Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM' })
      return rmSync(target, ...rest)
    })

    await expect(withSecretLock(options, async () => 'ran')).resolves.toBe('ran')
    jest.restoreAllMocks()
    fs.rmSync(lockPath, { recursive: true, force: true })
  })

  it('removes no lock that another process took over meanwhile', async () => {
    const options = lockOptions()
    const lockPath = lockPathFor(options)

    await withSecretLock(options, async () => fs.writeFileSync(path.join(lockPath, 'owner'), `${process.pid} other-update`))

    expect(fs.existsSync(lockPath)).toBe(true)
    fs.rmSync(lockPath, { recursive: true, force: true })
  })

  it('releases the lock when the update fails, so the next update runs', async () => {
    const options = lockOptions()

    await expect(withSecretLock(options, async () => Promise.reject(new Error('AWS failed')))).rejects.toThrow('AWS failed')

    expect(fs.existsSync(lockPathFor(options))).toBe(false)
    await expect(withSecretLock(options, async () => 'next')).resolves.toBe('next')
  })
})

describe('the local copy', () => {
  it('is written through a new file, and no temp file stays', () => {
    const file = path.join(tmp, 'aws-secrets', 'team', 'app.json')

    writeSecretsToFile(file, { a: 'b' })
    writeSecretsToFile(file, { a: 'c' })

    expect(fs.readdirSync(path.dirname(file))).toEqual(['app.json'])
    expect(getLocalSecrets(file)).toEqual({ a: 'c' })
  })

  itPosix('is written in place, readable by its owner only, when the rename fails', () => {
    const file = path.join(tmp, 'aws-secrets', 'team', 'app.json')
    writeJson(file, { a: 'old' })
    jest.spyOn(fs, 'renameSync').mockImplementation(() => {
      throw Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM' })
    })

    writeSecretsToFile(file, { a: 'new' })

    expect(getLocalSecrets(file)).toEqual({ a: 'new' })
    expect(fs.statSync(file).mode & 0o777).toBe(0o600)
    expect(fs.readdirSync(path.dirname(file))).toEqual(['app.json'])
  })

  it('tries the rename again on Windows while another process holds the file', () => {
    const file = path.join(tmp, 'aws-secrets', 'team', 'app.json')
    writeJson(file, { a: 'old' })
    const { renameSync } = fs
    const rename = jest.spyOn(fs, 'renameSync').mockImplementationOnce(busy('EBUSY')).mockImplementationOnce(busy('EPERM')).mockImplementation(renameSync)
    const write = jest.spyOn(fs, 'writeFileSync')

    asPlatform('win32', () => writeSecretsToFile(file, { a: 'new' }))

    expect(rename).toHaveBeenCalledTimes(3)
    expect(write.mock.calls.map(([target]) => target)).not.toContain(file)
    expect(getLocalSecrets(file)).toEqual({ a: 'new' })
    expect(fs.readdirSync(path.dirname(file))).toEqual(['app.json'])
  })

  it('writes in place on Windows when the rename stays refused', () => {
    const file = path.join(tmp, 'aws-secrets', 'team', 'app.json')
    writeJson(file, { a: 'old' })
    copySettings.renameRetryMs = 50
    const rename = jest.spyOn(fs, 'renameSync').mockImplementation(busy('EPERM'))

    asPlatform('win32', () => writeSecretsToFile(file, { a: 'new' }))

    expect(rename.mock.calls.length).toBeGreaterThan(1)
    expect(getLocalSecrets(file)).toEqual({ a: 'new' })
    expect(fs.readdirSync(path.dirname(file))).toEqual(['app.json'])
  })

  it('does not try the rename again off Windows', () => {
    const file = path.join(tmp, 'aws-secrets', 'team', 'app.json')
    writeJson(file, { a: 'old' })
    const rename = jest.spyOn(fs, 'renameSync').mockImplementation(busy('EPERM'))

    asPlatform('linux', () => writeSecretsToFile(file, { a: 'new' }))

    expect(rename).toHaveBeenCalledTimes(1)
    expect(getLocalSecrets(file)).toEqual({ a: 'new' })
  })

  it('reads again when it gets half a file, as during a write in place', () => {
    const file = path.join(tmp, 'aws-secrets', 'team', 'app.json')
    writeJson(file, { a: 'b' })
    const read = jest.spyOn(fs, 'readFileSync').mockImplementationOnce(() => '').mockImplementationOnce(() => '{"a":')

    expect(getLocalSecrets(file)).toEqual({ a: 'b' })
    expect(read).toHaveBeenCalledTimes(3)
  })

  it('fails on a copy that stays invalid, after a short retry', () => {
    const file = path.join(tmp, 'aws-secrets', 'team', 'app.json')
    writeJson(file, '{"password": hunter2}')
    copySettings.readRetryMs = 50
    const start = Date.now()

    expect(() => getLocalSecrets(file)).toThrow(/is not valid JSON$/)
    expect(Date.now() - start).toBeGreaterThanOrEqual(50)
  })

  it('reads again on Windows when the file is busy', () => {
    const file = path.join(tmp, 'aws-secrets', 'team', 'app.json')
    writeJson(file, { a: 'b' })
    const read = jest.spyOn(fs, 'readFileSync').mockImplementationOnce(busy('EBUSY'))

    expect(asPlatform('win32', () => getLocalSecrets(file))).toEqual({ a: 'b' })
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('fails at once when the read is refused off Windows', () => {
    const file = path.join(tmp, 'aws-secrets', 'team', 'app.json')
    writeJson(file, { a: 'b' })
    const read = jest.spyOn(fs, 'readFileSync').mockImplementation(busy('EACCES'))

    expect(() => asPlatform('linux', () => getLocalSecrets(file))).toThrow(/^Cannot read the local copy/)
    expect(read).toHaveBeenCalledTimes(1)
  })

  it('never shows half a file to a process that reads it during a write', async () => {
    const file = path.join(tmp, 'race', 'app.json')
    writeSecretsToFile(file, { start: 'x'.repeat(200_000) })
    const localCopy = path.join(__dirname, '..', 'src', 'local-copy.js')
    const writer = `
      const { writeSecretsToFile } = require(${JSON.stringify(localCopy)})
      for (let i = 0; i < 150; i++) writeSecretsToFile(process.argv[1], { n: i, pad: 'y'.repeat(200_000 + i) })`
    const reader = `
      const { getLocalSecrets } = require(${JSON.stringify(localCopy)})
      let errors = 0
      const end = Date.now() + 1500
      while (Date.now() < end) { try { getLocalSecrets(process.argv[1]) } catch { errors++ } }
      console.log(errors)`
    const run = (script) =>
      new Promise((resolve) => {
        const child = spawn(process.execPath, ['-e', script, file], { stdio: ['ignore', 'pipe', 'inherit'] })
        let out = ''
        child.stdout.on('data', (chunk) => (out += chunk))
        child.on('exit', () => resolve(out.trim()))
      })

    const [, errors] = await Promise.all([run(writer), run(reader)])

    expect(errors).toBe('0')
  }, 30_000)
})

describe('publishToEnv', () => {
  let env
  beforeEach(() => {
    env = {}
  })

  it('puts the keys named after members of Object.prototype', () => {
    expect(core.publishToEnv({ toString: 'a', constructor: 'b', valueOf: 'c', hasOwnProperty: 'd' }, { env })).toEqual([])
    expect(env).toMatchObject({ toString: 'a', constructor: 'b', valueOf: 'c', hasOwnProperty: 'd' })
  })

  it('puts them in process.env too, which inherits those members', () => {
    const script = `
      const core = require(${JSON.stringify(path.join(__dirname, '..'))})
      const skipped = core.publishToEnv({ toString: 'a', constructor: 'b' })
      console.log(JSON.stringify([skipped, Object.hasOwn(process.env, 'toString') && process.env.toString]))`
    const result = spawnSync(process.execPath, ['-e', script], { encoding: 'utf8', env: { PATH: process.env.PATH } })
    expect(JSON.parse(result.stdout)).toEqual([[], 'a'])
  })

  it('removes a variable it published when the secret now holds null', () => {
    core.publishToEnv({ token: 't0', other: 'o' }, { env })

    expect(core.publishToEnv({ token: null, other: 'o' }, { env })).toEqual([])
    expect(env).not.toHaveProperty('token')
    expect(env.other).toBe('o')
  })

  it('in a worker, removes a variable that the parent process published', () => {
    env = { token: 't0', [core.JSON_VARIABLE]: '{"token":"t0"}' }

    core.publishToEnv({ token: null }, { env })

    expect(env).not.toHaveProperty('token')
  })

  it('keeps a variable you set yourself when the secret holds null', () => {
    env.token = 'mine'

    expect(core.publishToEnv({ token: null }, { env })).toEqual([])
    expect(env.token).toBe('mine')
  })

  it('skips the names it uses itself, so the caller can name them', () => {
    const secrets = { AWS_SECRETS_JSON: 'x', AWS_SECRETS_SOURCE: 'y', aws_secrets_json: 'z', OK: '1' }

    expect(core.publishToEnv(secrets, { env, source: config })).toEqual(['AWS_SECRETS_JSON', 'AWS_SECRETS_SOURCE', 'aws_secrets_json'])
    expect(JSON.parse(env.AWS_SECRETS_JSON)).toEqual(secrets)
    expect(env.AWS_SECRETS_SOURCE).toBe(JSON.stringify([config.region, config.secretName]))
    expect(env.OK).toBe('1')
  })

  it('skips a value with a NUL character, which the system would cut', () => {
    expect(core.publishToEnv({ A: 'ab\u0000cd', B: 'ok' }, { env })).toEqual(['A'])
    expect(env).not.toHaveProperty('A')
    expect(core.readSecrets()).toEqual({ A: 'ab\u0000cd', B: 'ok' })
  })

  it.each([['not json'], ['[1,2]'], ['"text"'], ['null']])('hasSecrets() is false when AWS_SECRETS_JSON holds %s, as readSecrets() refuses it', (raw) => {
    expect(core.hasSecrets({ env: { [core.JSON_VARIABLE]: raw } })).toBe(false)
  })

  it('hasSecrets() is true when AWS_SECRETS_JSON holds an object', () => {
    expect(core.hasSecrets({ env: { [core.JSON_VARIABLE]: '{}' } })).toBe(true)
  })
})

describe('a file that a Windows editor saved with a byte order mark', () => {
  const BOM = '﻿'

  it('is a valid aws-secrets.config.json', async () => {
    fs.writeFileSync(path.join(tmp, 'aws-secrets.config.json'), BOM + JSON.stringify(config))
    fs.writeFileSync(path.join(tmp, 'package.json'), '{}')

    await expect(core.resolveOptions({ baseDir: tmp }, { env: {} })).resolves.toMatchObject(config)
  })

  it('is a valid JSON credentials file', async () => {
    fs.writeFileSync(path.join(tmp, 'creds.json'), BOM + JSON.stringify({ accessKeyId: 'AKIAEXAMPLE', secretAccessKey: 'fake' }))
    sm.on(GetSecretValueCommand).resolves({ SecretString: '{"a":"b"}' })

    await expect(core.loadSecrets({ ...config, strategy: 'credentials', pathToCredentials: 'creds.json', baseDir: tmp })).resolves.toEqual({ a: 'b' })
  })

  it('is a valid local copy', async () => {
    writeJson(path.join(tmp, 'aws-secrets', 'team', 'app.json'), BOM + '{"a":"b"}')

    await expect(core.loadSecrets({ ...config, localDir: 'aws-secrets', baseDir: tmp })).resolves.toEqual({ a: 'b' })
    expect(sm.calls()).toHaveLength(0)
  })
})

describe('an error prints once', () => {
  it('when updateSecret cannot read the secret', async () => {
    sm.on(GetSecretValueCommand).rejects(Object.assign(new Error("Secrets Manager can't find the specified secret."), { name: 'ResourceNotFoundException' }))

    await expect(core.updateSecret({ ...config, strategy: 'unset' }, { a: 'b' })).rejects.toThrow("can't find the specified secret")

    expect(count(printed(), "can't find the specified secret")).toBe(1)
  })

  it('when the credentials file misses a key', async () => {
    fs.writeFileSync(path.join(tmp, 'creds.json'), JSON.stringify({ accessKeyId: 'AKIAEXAMPLE' }))

    await expect(core.loadSecrets({ ...config, strategy: 'credentials', pathToCredentials: 'creds.json', baseDir: tmp })).rejects.toThrow(
      'lacks: secretAccessKey'
    )

    expect(count(printed(), 'Incorrect plugin configuration!')).toBe(1)
  })

  it('when updateSecret waits too long for the lock, the error is printed', async () => {
    settings.waitMs = 100
    const lockPath = lockPathFor(config)
    fs.mkdirSync(lockPath)
    fs.writeFileSync(path.join(lockPath, 'owner'), `${process.pid} another-update`)
    try {
      await expect(core.updateSecret({ ...config, strategy: 'unset' }, { a: 'b' })).rejects.toThrow('Another process has been updating this secret')
      expect(count(printed(), 'Another process has been updating this secret')).toBe(1)
    } finally {
      fs.rmSync(lockPath, { recursive: true, force: true })
    }
  })
})
