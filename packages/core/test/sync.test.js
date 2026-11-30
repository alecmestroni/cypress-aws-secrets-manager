// loadSync: real child processes. The secret comes from a local copy, so AWS is never called.
// Each case runs in a fresh Node process, as a config file does, so the output can be checked.
const fs = require('fs')
const path = require('path')
const { spawnSync } = require('child_process')
const { loadSync, JSON_VARIABLE, SOURCE_VARIABLE } = require('..')
const { CHILD_FLAG } = require('../src/sync')
const { makeTmp } = require('./helpers')

const CORE = JSON.stringify(path.join(__dirname, '..'))
const SENTINEL = 'S3NTINEL-do-not-print'
const SECRET = { USER: 'u1', TOKEN: SENTINEL, PORT: 8443 }
const SOURCE = ['eu-west-2', 'team/app']
const dirs = []

// A repository with the config file at its root and the local copy under it.
const makeRepo = (config = {}) => {
  const root = makeTmp()
  dirs.push(root)
  fs.mkdirSync(path.join(root, '.git'))
  fs.mkdirSync(path.join(root, 'ui'))
  const file = { secretName: 'team/app', region: 'eu-west-2', localDir: '.secrets', ...config }
  fs.writeFileSync(path.join(root, 'aws-secrets.config.json'), JSON.stringify(file))
  fs.mkdirSync(path.join(root, '.secrets', 'team'), { recursive: true })
  fs.writeFileSync(path.join(root, '.secrets', 'team', 'app.json'), JSON.stringify(SECRET), { mode: 0o600 })
  return root
}

// Prints one RESULT line: key names and checks, never a value.
const run = (code, { cwd, env = {} } = {}) => {
  const script = `const core = require(${CORE})
try {
  ${code}
} catch (err) {
  console.log('RESULT ' + JSON.stringify({ error: err.message }))
}`
  const result = spawnSync(process.execPath, ['-e', script], {
    cwd,
    encoding: 'utf8',
    timeout: 30000,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, ENV_LOG_MODE: 'silent', ...env }
  })
  const line = result.stdout.split('\n').find((text) => text.startsWith('RESULT '))
  return { ...result, output: result.stdout + result.stderr, reply: line ? JSON.parse(line.slice(7)) : undefined }
}

const LOAD = `const reply = core.loadSync()
console.log('RESULT ' + JSON.stringify({
  reused: reply.reused,
  keys: reply.secrets && Object.keys(reply.secrets),
  same: reply.secrets && JSON.stringify(reply.secrets) === ${JSON.stringify(JSON.stringify(SECRET))},
  options: reply.options && { secretName: reply.options.secretName, localDir: reply.options.localDir, logger: 'logger' in reply.options }
}))`

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

describe('loadSync', () => {
  // The Mocha and Playwright registers call loadSync: the child checks the file before it reads the secret.
  it('stops on an option of the wrong type in the configuration file, before it reads the secret', () => {
    const root = makeRepo({ override: 'yes' })
    const { reply, output } = run(LOAD, { cwd: root })
    expect(reply.error).toContain('"override" must be true or false, not a string.')
    expect(output).not.toContain(SENTINEL)
  })

  it('loads the secret in a child process, from a subfolder, and never prints a value', () => {
    const root = makeRepo()
    const { reply, output, status } = run(LOAD, { cwd: path.join(root, 'ui') })
    expect(status).toBe(0)
    expect(reply).toEqual({
      reused: false,
      keys: ['USER', 'TOKEN', 'PORT'],
      same: true,
      options: { secretName: 'team/app', localDir: path.join(fs.realpathSync(root), '.secrets'), logger: false }
    })
    expect(output).toContain('Secret loaded correctly')
    expect(output).not.toContain(SENTINEL)
  })

  it('reuses the secret that a parent process published for the same name and region', () => {
    const root = makeRepo()
    fs.rmSync(path.join(root, '.secrets'), { recursive: true })
    const env = { [JSON_VARIABLE]: JSON.stringify(SECRET), [SOURCE_VARIABLE]: JSON.stringify(SOURCE) }
    const { reply, output } = run(LOAD, { cwd: root, env })
    expect(reply).toMatchObject({ reused: true })
    expect(output).not.toContain('Secret loaded correctly')
  })

  // A wrapper publishes the reused secret again when its own call asks for override or for unsafe keys.
  it('gives the resolved options with a reuse, without the logger', () => {
    const root = makeRepo({ override: true })
    fs.rmSync(path.join(root, '.secrets'), { recursive: true })
    const env = { [JSON_VARIABLE]: JSON.stringify(SECRET), [SOURCE_VARIABLE]: JSON.stringify(SOURCE) }
    const code = `const reply = core.loadSync({ allowUnsafeKeys: ['NODE_OPTIONS'] })
const { override, allowUnsafeKeys, secretName } = reply.options ?? {}
console.log('RESULT ' + JSON.stringify({ reused: reply.reused, secrets: 'secrets' in reply, override, allowUnsafeKeys, secretName, logger: 'logger' in (reply.options ?? {}) }))`
    const { reply } = run(code, { cwd: root, env })
    expect(reply).toEqual({ reused: true, secrets: false, override: true, allowUnsafeKeys: ['NODE_OPTIONS'], secretName: 'team/app', logger: false })
  })

  it('loads again when the inherited secret is another one', () => {
    const root = makeRepo()
    const env = { [JSON_VARIABLE]: JSON.stringify({ OTHER: 'x' }), [SOURCE_VARIABLE]: JSON.stringify(['eu-west-2', 'team/other']) }
    expect(run(LOAD, { cwd: root, env }).reply).toMatchObject({ reused: false, same: true })
  })

  it('loads again when the inherited secret has no source', () => {
    const root = makeRepo()
    expect(run(LOAD, { cwd: root, env: { [JSON_VARIABLE]: JSON.stringify(SECRET) } }).reply).toMatchObject({ reused: false })
  })

  it('throws the error of the core in the parent process', () => {
    const root = makeRepo({ region: undefined })
    fs.writeFileSync(path.join(root, 'aws-secrets.config.json'), JSON.stringify({ secretName: 'team/app' }))
    expect(run(LOAD, { cwd: root }).reply).toEqual({ error: expect.stringContaining('"region" is missing') })
  })

  it('passes the options it gets to the child', () => {
    const root = makeRepo()
    const code = LOAD.replace('core.loadSync()', `core.loadSync({ baseDir: ${JSON.stringify(path.join(root, 'ui'))}, secretName: 'team/app' })`)
    expect(run(code, { cwd: makeTmp() }).reply).toMatchObject({ reused: false, same: true })
  })

  it('returns when a handle stays open in the child', () => {
    const root = makeRepo()
    fs.rmSync(path.join(root, 'aws-secrets.config.json'))
    fs.writeFileSync(
      path.join(root, 'aws-secrets.config.js'),
      "setInterval(() => {}, 60000)\nmodule.exports = { secretName: 'team/app', region: 'eu-west-2', localDir: '.secrets' }"
    )
    const started = Date.now()
    expect(run(LOAD, { cwd: root }).reply).toMatchObject({ reused: false, same: true })
    expect(Date.now() - started).toBeLessThan(15000)
  })

  it('marks the child, so a register that NODE_OPTIONS preloads there starts no other child', () => {
    const root = makeRepo()
    const seen = path.join(root, 'seen.txt')
    fs.rmSync(path.join(root, 'aws-secrets.config.json'))
    fs.writeFileSync(
      path.join(root, 'aws-secrets.config.js'),
      `require('fs').writeFileSync(${JSON.stringify(seen)}, String(process.env.${CHILD_FLAG}))
module.exports = { secretName: 'team/app', region: 'eu-west-2', localDir: '.secrets' }`
    )
    run(LOAD, { cwd: root })
    expect(fs.readFileSync(seen, 'utf8')).toBe('1')
  })

  it('does nothing in its own child process', () => {
    process.env[CHILD_FLAG] = '1'
    try {
      expect(loadSync({ baseDir: makeTmp() })).toEqual({ reused: true })
    } finally {
      delete process.env[CHILD_FLAG]
    }
  })

  it('refuses a logger, because a function cannot reach the child', () => {
    expect(() => loadSync({ logger: console })).toThrow('The synchronous load cannot take a logger')
  })

  it('refuses options that are not an object', () => {
    expect(() => loadSync('team/app')).toThrow('The options must be an object')
  })
})
