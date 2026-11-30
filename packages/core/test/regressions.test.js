// One test per bug fixed after the code review of 2.3.4, through the core API.
const fs = require('fs')
const path = require('path')
const { spawnSync } = require('child_process')
const { mockClient } = require('aws-sdk-client-mock')
const { SecretsManagerClient, GetSecretValueCommand, UpdateSecretCommand } = require('@aws-sdk/client-secrets-manager')
const core = require('..')
const { createFilePath } = require('../src/local-copy')
const { config, captureConsole, makeTmp, writeJson, failure } = require('./helpers')

const sm = mockClient(SecretsManagerClient)
const itPosix = process.platform === 'win32' ? it.skip : it
let output
let tmp

const printed = () => output.join('\n')

beforeEach(() => {
  sm.reset()
  output = captureConsole()
  tmp = makeTmp()
})

afterEach(() => {
  jest.restoreAllMocks()
  fs.rmSync(tmp, { recursive: true, force: true })
})

describe('secret values never reach the logs', () => {
  it('a plaintext secret fails without printing its value', async () => {
    sm.on(GetSecretValueCommand).resolves({ SecretString: 'hunter2-plaintext' })

    const err = await failure(core.loadSecrets({ ...config, strategy: 'unset', baseDir: tmp }))

    expect(err.message).toContain('plaintext secrets are not supported')
    expect(err.message).not.toContain('hunter2')
    expect(printed()).not.toContain('hunter2')
  })

  it('the same holds when multi reads the secret', async () => {
    sm.on(GetSecretValueCommand).resolves({ SecretString: 'hunter2-plaintext' })

    const err = await failure(core.loadSecrets({ ...config, profile: 'p', baseDir: tmp }))

    expect(err.message).not.toContain('hunter2')
    expect(printed()).not.toContain('hunter2')
  })

  it('a JSON value that is not an object is refused', async () => {
    sm.on(GetSecretValueCommand).resolves({ SecretString: '["a","b"]' })

    await expect(core.loadSecrets({ ...config, strategy: 'unset', baseDir: tmp })).rejects.toThrow('is not a JSON object of key/value pairs')
  })

  it('a malformed local copy fails without printing its content', async () => {
    writeJson(path.join(tmp, 'aws-secrets', 'team', 'app.json'), '{"password": hunter2}')

    const err = await failure(core.loadSecrets({ ...config, strategy: 'unset', localDir: 'aws-secrets', baseDir: tmp }))

    expect(err.message).toContain('is not valid JSON')
    expect(err.message).not.toContain('hunter2')
    expect(printed()).not.toContain('hunter2')
  })

  it('a credentials file that fails validation prints key names, never values', async () => {
    writeJson(path.join(tmp, 'creds.json'), { accessKeyId: 'AKIAEXAMPLELEAK', sessionToken: 'TOKENLEAK' })

    const err = await failure(core.loadSecrets({ ...config, strategy: 'credentials', pathToCredentials: 'creds.json', baseDir: tmp }))

    expect(err.message).toContain('lacks: secretAccessKey')
    expect(printed()).toContain('secretAccessKey')
    expect(printed()).not.toContain('AKIAEXAMPLELEAK')
    expect(printed()).not.toContain('TOKENLEAK')
  })
})

describe('credentials strategy', () => {
  it('accepts long-term IAM keys without a session token', async () => {
    writeJson(path.join(tmp, 'creds.json'), { accessKeyId: 'AKIAEXAMPLE', secretAccessKey: 'secret' })
    sm.on(GetSecretValueCommand).resolves({ SecretString: '{"a":"b"}' })

    const secrets = await core.loadSecrets({ ...config, strategy: 'credentials', pathToCredentials: 'creds.json', baseDir: tmp })

    expect(secrets.a).toBe('b')
    const credentials = await sm.send.getCall(0).thisValue.config.credentials()
    expect(credentials.accessKeyId).toBe('AKIAEXAMPLE')
    expect(credentials.sessionToken).toBeUndefined()
  })

  it('uses an absolute pathToCredentials as it is', async () => {
    const outside = path.join(tmp, 'outside', 'creds.json')
    writeJson(outside, { accessKeyId: 'AKIAEXAMPLE', secretAccessKey: 'secret', sessionToken: 'token' })
    sm.on(GetSecretValueCommand).resolves({ SecretString: '{"a":"b"}' })

    const secrets = await core.loadSecrets({
      ...config,
      strategy: 'credentials',
      pathToCredentials: outside,
      baseDir: path.join(tmp, 'project')
    })

    expect(secrets.a).toBe('b')
  })

  it('still finds a .json credentials file named without its extension', async () => {
    writeJson(path.join(tmp, 'creds.json'), { accessKeyId: 'AKIAEXAMPLE', secretAccessKey: 'secret' })
    sm.on(GetSecretValueCommand).resolves({ SecretString: '{"a":"b"}' })

    const secrets = await core.loadSecrets({ ...config, strategy: 'credentials', pathToCredentials: 'creds', baseDir: tmp })

    expect(secrets.a).toBe('b')
  })

  it('reads a JSON credentials file again on every call', async () => {
    const file = path.join(tmp, 'creds.json')
    writeJson(file, { accessKeyId: 'AKIAFIRST', secretAccessKey: 'secret' })
    sm.on(GetSecretValueCommand).resolves({ SecretString: '{"a":"b"}' })
    const options = { ...config, strategy: 'credentials', pathToCredentials: 'creds.json', baseDir: tmp }

    await core.loadSecrets(options)
    writeJson(file, { accessKeyId: 'AKIASECOND', secretAccessKey: 'secret' })
    await core.loadSecrets(options)

    const credentials = await sm.send.getCall(1).thisValue.config.credentials()
    expect(credentials.accessKeyId).toBe('AKIASECOND')
  })
})

describe('updateSecret', () => {
  it('works with the default strategy (multi) and reuses the client that read the secret', async () => {
    sm.on(GetSecretValueCommand).resolves({ SecretString: '{"a":"1"}' })
    sm.on(UpdateSecretCommand).resolves({ Name: 'team/app' })

    await core.updateSecret({ ...config, profile: 'p', baseDir: tmp }, { b: '2' })

    const [update] = sm.commandCalls(UpdateSecretCommand)
    expect(update.args[0].input).toEqual({ SecretId: 'team/app', SecretString: JSON.stringify({ a: '1', b: '2' }) })
    expect(sm.send.getCall(1).thisValue).toBe(sm.send.getCall(0).thisValue)
  })

  it('reads pathToCredentials from baseDir', async () => {
    writeJson(path.join(tmp, 'creds.json'), { accessKeyId: 'AKIAEXAMPLE', secretAccessKey: 'secret' })
    sm.on(GetSecretValueCommand).resolves({ SecretString: '{"a":"1"}' })
    sm.on(UpdateSecretCommand).resolves({})

    await core.updateSecret({ ...config, strategy: 'credentials', pathToCredentials: 'creds.json', baseDir: tmp }, { b: '2' })

    expect(sm.commandCalls(UpdateSecretCommand)).toHaveLength(1)
  })

  it.each([[null], [['x']], ['x'], [1]])('refuses %p as values and sends nothing', async (values) => {
    await expect(core.updateSecret({ ...config, strategy: 'unset', baseDir: tmp }, values)).rejects.toThrow(
      'The values to merge must be an object of key/value pairs'
    )
    expect(sm.calls()).toHaveLength(0)
  })

  it('sends KmsKeyId only when the options have one', async () => {
    sm.on(GetSecretValueCommand).resolves({ SecretString: '{}' })
    sm.on(UpdateSecretCommand).resolves({})

    await core.updateSecret({ ...config, strategy: 'unset', baseDir: tmp }, { b: '2' })
    await core.updateSecret({ ...config, strategy: 'unset', kmsKeyId: 'key-1', baseDir: tmp }, { b: '2' })

    const [first, second] = sm.commandCalls(UpdateSecretCommand)
    expect(first.args[0].input).not.toHaveProperty('KmsKeyId')
    expect(second.args[0].input.KmsKeyId).toBe('key-1')
  })

  it('names the kmsKeyId in the log only when there is one', async () => {
    sm.on(GetSecretValueCommand).resolves({ SecretString: '{}' })
    sm.on(UpdateSecretCommand).resolves({})

    await core.updateSecret({ ...config, strategy: 'unset', baseDir: tmp }, { b: '2' })

    expect(printed()).not.toContain('undefined')
  })

  it('refreshes the local copy, so the next run does not load stale values', async () => {
    const options = { ...config, strategy: 'unset', localDir: 'aws-secrets', baseDir: tmp }
    writeJson(path.join(tmp, 'aws-secrets', 'team', 'app.json'), { a: '1' })
    sm.on(GetSecretValueCommand).resolves({ SecretString: '{"a":"1"}' })
    sm.on(UpdateSecretCommand).resolves({})

    await core.updateSecret(options, { b: '2' })
    sm.reset()
    const loaded = await core.loadSecrets(options)

    expect(loaded).toEqual({ a: '1', b: '2' })
    expect(sm.calls()).toHaveLength(0)
  })
})

describe('local copy', () => {
  // A full ARN keeps its suffix, as in 1.0.2: a secret of the same name in another account gets its own file.
  it('gives two ARNs with dashes in the name two different files, with their suffixes', () => {
    const a = createFilePath('d', 'arn:aws:secretsmanager:eu-west-2:111122223333:secret:team-app-db-AbCdEf')
    const b = createFilePath('d', 'arn:aws:secretsmanager:eu-west-2:111122223333:secret:team-web-api-XyZ123')

    expect(a).toBe(path.join('d', 'team-app-db-AbCdEf.json'))
    expect(b).toBe(path.join('d', 'team-web-api-XyZ123.json'))
  })

  it('refuses a secret name that leaves the directory', async () => {
    await expect(core.loadSecrets({ ...config, secretName: '../../etc/passwd', localDir: 'aws-secrets', baseDir: tmp })).rejects.toThrow(
      'resolves outside the local secrets directory'
    )
    expect(sm.calls()).toHaveLength(0)
  })

  itPosix('writes the copy readable by its owner only', async () => {
    sm.on(GetSecretValueCommand).resolves({ SecretString: '{"a":"b"}' })

    await core.loadSecrets({ ...config, strategy: 'unset', localDir: 'aws-secrets', baseDir: tmp })

    expect(fs.statSync(path.join(tmp, 'aws-secrets', 'team', 'app.json')).mode & 0o777).toBe(0o600)
    expect(fs.statSync(path.join(tmp, 'aws-secrets')).mode & 0o777).toBe(0o700)
  })

  it('uses an absolute localDir as it is', async () => {
    const cache = path.join(tmp, 'cache')
    sm.on(GetSecretValueCommand).resolves({ SecretString: '{"a":"b"}' })

    await core.loadSecrets({ ...config, strategy: 'unset', localDir: cache, baseDir: path.join(tmp, 'project') })

    expect(fs.existsSync(path.join(cache, 'team', 'app.json'))).toBe(true)
  })

  it('loads the local copy without calling AWS', async () => {
    writeJson(path.join(tmp, 'aws-secrets', 'team', 'app.json'), { a: 'local' })

    const secrets = await core.loadSecrets({ ...config, localDir: 'aws-secrets', baseDir: tmp })

    expect(secrets).toEqual({ a: 'local' })
    expect(sm.calls()).toHaveLength(0)
  })
})

describe('strategies', () => {
  it("'default' leaves the caller's profile alone, also inside multi", async () => {
    const options = { ...config, profile: 'mine', baseDir: tmp }
    sm.on(GetSecretValueCommand).rejectsOnce(new Error('expired')).resolves({ SecretString: '{"a":"b"}' })

    await core.loadSecrets({ ...options, strategy: 'multi' })
    await core.loadSecrets({ ...options, strategy: 'default' })

    expect(options.profile).toBe('mine')
  })

  it('multi names the reason of every failed attempt', async () => {
    sm.on(GetSecretValueCommand).rejects(new Error('Could not load credentials from any providers'))

    const err = await failure(core.loadSecrets({ ...config, baseDir: tmp }))

    expect(err.message).toContain("profile: The 'profile' strategy needs the 'profile' option")
    expect(err.message).toContain('unset: Could not load credentials from any providers')
    expect(err.message).toContain("credentials: The 'credentials' strategy needs the 'pathToCredentials' option")
    expect(printed()).not.toContain('Cannot read properties of undefined')
  })

  it('silent mode prints the status lines only', async () => {
    sm.on(GetSecretValueCommand).resolves({ SecretString: '{"a":"b"}' })

    await core.loadSecrets({ ...config, strategy: 'unset', silent: true, baseDir: tmp })

    expect(printed()).toContain('Secret loaded correctly')
    expect(printed()).not.toMatch(/attempt|Extracting|credentials are set up/)
  })

  it('prints no debug leftovers', async () => {
    sm.on(GetSecretValueCommand).resolves({ SecretString: '{"a":"b"}' })

    await core.loadSecrets({ ...config, strategy: 'profile', profile: 'p', baseDir: tmp })

    expect(output).not.toContain('HERE')
  })
})

describe('an ended SSO session', () => {
  // The advice that the AWS SDK puts in each error that needs a new SSO login.
  const ended = () => new Error("Token is expired. To refresh this SSO session run 'aws sso login' with the corresponding profile.")
  const unreachable = () => new Error('Could not load credentials from any providers')
  const savedProfile = process.env.AWS_PROFILE

  afterEach(() => {
    if (savedProfile === undefined) delete process.env.AWS_PROFILE
    else process.env.AWS_PROFILE = savedProfile
  })

  it('multi says so on the first line, with the command for the profile', async () => {
    sm.on(GetSecretValueCommand).rejectsOnce(ended()).rejects(unreachable())

    const err = await failure(core.loadSecrets({ ...config, profile: 'team-sso', baseDir: tmp }))

    const [first, second] = err.message.split('\n')
    expect(first).toBe('The AWS SSO session of profile "team-sso" has ended. Log in again with this command, then start the run again:')
    expect(second).toBe('  aws sso login --profile team-sso')
    expect(err.message).toContain('unset: Could not load credentials from any providers')
    expect(printed()).toContain('The AWS SSO session has ended')
    expect(printed()).not.toContain('Incorrect plugin configuration')
  })

  it.each([
    ['profile', { profile: 'team-sso' }, 'aws sso login --profile team-sso'],
    ['default', {}, 'aws sso login --profile default'],
    ['unset', {}, 'aws sso login --profile from-env'],
  ])('the %s strategy names the profile it logs in with', async (strategy, extra, command) => {
    process.env.AWS_PROFILE = 'from-env'
    sm.on(GetSecretValueCommand).rejects(ended())

    const err = await failure(core.loadSecrets({ ...config, ...extra, strategy, baseDir: tmp }))

    expect(err.message.split('\n')[1]).toBe(`  ${command}`)
  })

  it('gives the bare command when no profile is known', async () => {
    delete process.env.AWS_PROFILE
    sm.on(GetSecretValueCommand).rejects(ended())

    const err = await failure(core.loadSecrets({ ...config, strategy: 'unset', baseDir: tmp }))

    expect(err.message).toMatch(/^The AWS SSO session has ended\./)
    expect(err.message.split('\n')[1]).toBe('  aws sso login')
  })

  it('quotes a profile name that a shell would split', async () => {
    sm.on(GetSecretValueCommand).rejects(ended())

    const err = await failure(core.loadSecrets({ ...config, strategy: 'profile', profile: 'my team', baseDir: tmp }))

    expect(err.message.split('\n')[1]).toBe('  aws sso login --profile "my team"')
  })

  it('keeps the configuration title for any other failure', async () => {
    sm.on(GetSecretValueCommand).rejects(unreachable())

    await failure(core.loadSecrets({ ...config, profile: 'p', baseDir: tmp }))

    expect(printed()).toContain('Incorrect plugin configuration')
    expect(printed()).not.toContain('SSO session has ended')
  })

  it('a strategy that succeeds after an ended session still loads the secret', async () => {
    sm.on(GetSecretValueCommand).rejectsOnce(ended()).resolves({ SecretString: '{"a":"b"}' })

    await expect(core.loadSecrets({ ...config, profile: 'team-sso', baseDir: tmp })).resolves.toEqual({ a: 'b' })
  })
})

describe('a credentials path without extension finds what require() found in 2.x', () => {
  const credentialsOf = async (pathToCredentials) => {
    sm.on(GetSecretValueCommand).resolves({ SecretString: '{"a":"b"}' })
    await core.loadSecrets({ ...config, strategy: 'credentials', pathToCredentials, baseDir: tmp })
    return sm.send.getCall(0).thisValue.config.credentials()
  }

  it('a .js file', async () => {
    fs.writeFileSync(path.join(tmp, 'creds.js'), "module.exports = { accessKeyId: 'AKIAFROMJS', secretAccessKey: 'secret' }")
    expect((await credentialsOf('creds')).accessKeyId).toBe('AKIAFROMJS')
  })

  it('the index.js of a folder', async () => {
    fs.mkdirSync(path.join(tmp, 'creds'))
    fs.writeFileSync(path.join(tmp, 'creds', 'index.js'), "module.exports = { accessKeyId: 'AKIAFROMINDEX', secretAccessKey: 'secret' }")
    expect((await credentialsOf('creds')).accessKeyId).toBe('AKIAFROMINDEX')
  })

  it('a file without extension that holds JSON, which 2.x could not read', async () => {
    writeJson(path.join(tmp, 'creds'), { accessKeyId: 'AKIAPLAIN', secretAccessKey: 'secret' })
    expect((await credentialsOf('creds')).accessKeyId).toBe('AKIAPLAIN')
  })

  it('names the path when it finds nothing', async () => {
    const err = await failure(core.loadSecrets({ ...config, strategy: 'credentials', pathToCredentials: 'missing', baseDir: tmp }))
    expect(err.message).toContain(`Cannot find the credentials file "${path.join(tmp, 'missing')}"`)
  })
})

describe('a credentials file that is an ES module', () => {
  // jest has its own require(), which cannot load an ES module. A child Node process runs the core instead.
  const coreEntry = path.join(__dirname, '..', 'index.js')
  const load = (file, nodeArgs = []) => {
    const script = `const fromCore = require('module').createRequire(${JSON.stringify(coreEntry)})
const { mockClient } = fromCore('aws-sdk-client-mock')
const { SecretsManagerClient, GetSecretValueCommand } = fromCore('@aws-sdk/client-secrets-manager')
const sm = mockClient(SecretsManagerClient)
sm.on(GetSecretValueCommand).resolves({ SecretString: '{"a":"b"}' })
const quiet = { info() {}, warn() {}, error() {} }
const options = { secretName: 's', region: 'eu-west-1', strategy: 'credentials', pathToCredentials: ${JSON.stringify(file)}, logger: quiet }
fromCore(${JSON.stringify(coreEntry)}).loadSecrets(options)
  .then(async (secrets) => ({ secrets, id: (await sm.send.getCall(0).thisValue.config.credentials()).accessKeyId }))
  .then((result) => process.stdout.write(JSON.stringify(result)), (err) => process.stdout.write('FAILED: ' + err.message))`
    return spawnSync(process.execPath, [...nodeArgs, '-e', script], { encoding: 'utf8', env: { PATH: process.env.PATH } }).stdout
  }

  it.each([
    ['export default in a .js file of a "type": "module" package', 'creds.js'],
    ['export default in an .mjs file', 'creds.mjs']
  ])('%s gives its default export', (_, name) => {
    if (name.endsWith('.js')) fs.writeFileSync(path.join(tmp, 'package.json'), '{"type":"module"}')
    fs.writeFileSync(path.join(tmp, name), "export default { accessKeyId: 'AKIAFROMESM', secretAccessKey: 'secret' }")
    expect(load(path.join(tmp, name))).toBe('{"secrets":{"a":"b"},"id":"AKIAFROMESM"}')
  })

  // Node 22.0 to 22.11 cannot require() an ES module. The flag gives a newer Node the same refusal.
  it('a Node that cannot require() an ES module reads it with import()', () => {
    fs.writeFileSync(path.join(tmp, 'creds.mjs'), "export default { accessKeyId: 'AKIAFROMESM', secretAccessKey: 'secret' }")
    expect(load(path.join(tmp, 'creds.mjs'), ['--no-experimental-require-module'])).toBe('{"secrets":{"a":"b"},"id":"AKIAFROMESM"}')
  })
})

describe('a credentials file that changes between two loads in one process', () => {
  // jest has its own require() and module cache. A child Node process runs the core, as a config file does.
  const coreEntry = path.join(__dirname, '..', 'index.js')
  const loadTwice = ({ realFile, loadedFile = realFile, esm, nodeArgs = [] }) => {
    const body = (id) => `${esm ? 'export default' : 'module.exports ='} { accessKeyId: '${id}', secretAccessKey: 'secret' }`
    const script = `const fs = require('fs')
const fromCore = require('module').createRequire(${JSON.stringify(coreEntry)})
const { mockClient } = fromCore('aws-sdk-client-mock')
const { SecretsManagerClient, GetSecretValueCommand } = fromCore('@aws-sdk/client-secrets-manager')
const sm = mockClient(SecretsManagerClient)
sm.on(GetSecretValueCommand).resolves({ SecretString: '{"a":"b"}' })
const quiet = { info() {}, warn() {}, error() {} }
const options = { secretName: 's', region: 'eu-west-1', strategy: 'credentials', pathToCredentials: ${JSON.stringify(loadedFile)}, logger: quiet }
const core = fromCore(${JSON.stringify(coreEntry)})
;(async () => {
  const ids = []
  for (const [call, body] of ${JSON.stringify([body('AKIAFIRST'), body('AKIASECOND')])}.entries()) {
    fs.writeFileSync(${JSON.stringify(realFile)}, body)
    await core.loadSecrets(options)
    ids.push((await sm.send.getCall(call).thisValue.config.credentials()).accessKeyId)
  }
  process.stdout.write(ids.join(' '))
})().catch((err) => process.stdout.write('FAILED: ' + err.message))`
    return spawnSync(process.execPath, [...nodeArgs, '-e', script], { encoding: 'utf8', env: { PATH: process.env.PATH } }).stdout
  }

  it('a CommonJS file reached through a symlinked folder', () => {
    const real = path.join(tmp, 'real')
    fs.mkdirSync(real)
    // A junction on Windows needs no privilege. Other systems ignore the type.
    fs.symlinkSync(real, path.join(tmp, 'link'), 'junction')
    expect(loadTwice({ realFile: path.join(real, 'creds.js'), loadedFile: path.join(tmp, 'link', 'creds.js') })).toBe('AKIAFIRST AKIASECOND')
  })

  it('an .mjs file', () => {
    expect(loadTwice({ realFile: path.join(tmp, 'creds.mjs'), esm: true })).toBe('AKIAFIRST AKIASECOND')
  })

  it('a .js file of a "type": "module" package', () => {
    fs.writeFileSync(path.join(tmp, 'package.json'), '{"type":"module"}')
    expect(loadTwice({ realFile: path.join(tmp, 'creds.js'), esm: true })).toBe('AKIAFIRST AKIASECOND')
  })

  // Node 22.0 to 22.11 cannot require() an ES module. The flag gives a newer Node the same refusal.
  it('an .mjs file on a Node that cannot require() an ES module', () => {
    const realFile = path.join(tmp, 'creds.mjs')
    expect(loadTwice({ realFile, esm: true, nodeArgs: ['--no-experimental-require-module'] })).toBe('AKIAFIRST AKIASECOND')
  })
})

describe('a local copy that an older version wrote', () => {
  itPosix('becomes readable by its owner only before updateSecret writes the new values into it', async () => {
    const file = path.join(tmp, 'aws-secrets', 'team', 'app.json')
    writeJson(file, { a: 'old' })
    fs.chmodSync(file, 0o644)
    sm.on(GetSecretValueCommand).resolves({ SecretString: '{"a":"b"}' })
    sm.on(UpdateSecretCommand).resolves({ Name: 'team/app' })
    // The new values go into a new file, which then replaces the copy: its mode counts when it takes the place.
    const modeAtSwap = []
    const { renameSync } = fs
    jest.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (to === file) modeAtSwap.push(fs.statSync(from).mode & 0o777)
      return renameSync(from, to)
    })

    await core.updateSecret({ ...config, strategy: 'unset', localDir: 'aws-secrets', baseDir: tmp }, { c: 'd' })

    expect(modeAtSwap).toEqual([0o600])
    expect(fs.statSync(file).mode & 0o777).toBe(0o600)
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ a: 'b', c: 'd' })
  })

  itPosix('becomes readable by its owner only when it is read, and AWS is not called', async () => {
    const file = path.join(tmp, 'aws-secrets', 'team', 'app.json')
    writeJson(file, { a: 'b' })
    fs.chmodSync(file, 0o644)

    expect(await core.loadSecrets({ ...config, localDir: 'aws-secrets', baseDir: tmp })).toEqual({ a: 'b' })

    expect(fs.statSync(file).mode & 0o777).toBe(0o600)
    expect(sm.calls()).toHaveLength(0)
  })
})
