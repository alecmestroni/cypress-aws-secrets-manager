// One test per bug that the reviews of the published 1.0.5 found in the core. The environment is a plain object,
// except in the child process case.
const { spawnSync } = require('child_process')
const path = require('path')
const { publishToEnv, resetEnvState, SKIPPED_VARIABLE, JSON_VARIABLE } = require('..')

const SENTINEL = 'S3NTINEL-do-not-print'
const SECRET = { API_KEY: 'k-111', BASE_URL: 'http://from-secret', NODE_OPTIONS: '--max-old-space-size=4096', 'BAD=NAME': 'x' }
const skippedIn = (env) => (env[SKIPPED_VARIABLE] === undefined ? undefined : JSON.parse(env[SKIPPED_VARIABLE]))
let env

beforeEach(() => {
  resetEnvState()
  env = {}
})

describe('playwright F1: a reuse tries again only the keys that the load skipped', () => {
  it('names the keys skipped as set and unsafe, never invalid, and never a value', () => {
    env.BASE_URL = 'http://stale'
    publishToEnv({ ...SECRET, PAGER: SENTINEL }, { env })
    expect(env[SKIPPED_VARIABLE]).toBe(JSON.stringify(['BASE_URL', 'NODE_OPTIONS', 'PAGER']))
    expect(env[SKIPPED_VARIABLE]).not.toContain(SENTINEL)
  })

  it('removes the variable when a publish skips no key that an option can let in', () => {
    env[SKIPPED_VARIABLE] = JSON.stringify(['OLD'])
    publishToEnv({ API_KEY: 'k-111', 'BAD=NAME': 'x' }, { env })
    expect(env).not.toHaveProperty(SKIPPED_VARIABLE)
  })

  it('with override in both calls, a value that the process gave after the load stays', () => {
    publishToEnv(SECRET, { env, override: true })
    env.BASE_URL = 'http://127.0.0.1:4321'
    delete env.API_KEY
    resetEnvState()
    publishToEnv(SECRET, { env, override: true, onlySkipped: true })
    expect(env.BASE_URL).toBe('http://127.0.0.1:4321')
    expect(env).not.toHaveProperty('API_KEY')
    expect(env).not.toHaveProperty('NODE_OPTIONS')
  })

  it('with the same allowUnsafeKeys in both calls, a key that the process removed stays out', () => {
    publishToEnv(SECRET, { env, allowUnsafeKeys: ['PAGER'] })
    delete env.API_KEY
    resetEnvState()
    publishToEnv(SECRET, { env, allowUnsafeKeys: ['PAGER'], onlySkipped: true })
    expect(env).not.toHaveProperty('API_KEY')
  })

  it('a reuse that asks for more places the skipped keys that it lets in, and keeps the rest in the list', () => {
    env.BASE_URL = 'http://stale'
    publishToEnv(SECRET, { env })
    env.API_KEY = 'changed-after-the-load'
    expect(publishToEnv(SECRET, { env, override: true, onlySkipped: true })).toEqual(['NODE_OPTIONS'])
    expect(env.BASE_URL).toBe('http://from-secret')
    expect(env.API_KEY).toBe('changed-after-the-load')
    expect(skippedIn(env)).toEqual(['NODE_OPTIONS'])
    publishToEnv(SECRET, { env, allowUnsafeKeys: ['NODE_OPTIONS'], onlySkipped: true })
    expect(env.NODE_OPTIONS).toBe(SECRET.NODE_OPTIONS)
    expect(env).not.toHaveProperty(SKIPPED_VARIABLE)
  })

  it('an unsafe key that the reuse lets in still yields to a variable of another value without override', () => {
    publishToEnv(SECRET, { env })
    env.NODE_OPTIONS = '--mine'
    publishToEnv(SECRET, { env, allowUnsafeKeys: ['NODE_OPTIONS'], onlySkipped: true })
    expect(env.NODE_OPTIONS).toBe('--mine')
    expect(skippedIn(env)).toEqual(['NODE_OPTIONS'])
  })

  it.each([
    ['no variable', undefined],
    ['text that is not JSON', 'not json'],
    ['JSON that is not a list', '{"BASE_URL":true}']
  ])('with %s, a reuse places nothing', (_, text) => {
    env.BASE_URL = 'http://127.0.0.1:4321'
    env[JSON_VARIABLE] = JSON.stringify(SECRET)
    if (text !== undefined) env[SKIPPED_VARIABLE] = text
    publishToEnv(SECRET, { env, override: true, onlySkipped: true })
    expect(env.BASE_URL).toBe('http://127.0.0.1:4321')
    expect(env).not.toHaveProperty('API_KEY')
  })

  it('a secret key of the same name, in any case, stays out as a reserved name', () => {
    const reasons = []
    publishToEnv({ AWS_SECRETS_SKIPPED: '["API_KEY"]', aws_secrets_skipped: 'x' }, { env, onSkip: (key, reason) => reasons.push([key, reason]) })
    expect(reasons).toEqual([
      ['AWS_SECRETS_SKIPPED', 'invalid'],
      ['aws_secrets_skipped', 'invalid']
    ])
    expect(env).not.toHaveProperty(SKIPPED_VARIABLE)
    expect(env).not.toHaveProperty('aws_secrets_skipped')
  })

  it('a child process inherits the list: its reuse with override places only the skipped key', () => {
    env.BASE_URL = 'http://stale'
    env.API_KEY = 'k-111'
    publishToEnv(SECRET, { env })
    env.API_KEY = 'changed-after-the-load'
    const core = JSON.stringify(path.join(__dirname, '..'))
    const script = `const core = require(${core}); core.publishToEnv(core.readSecrets(), { override: true, onlySkipped: true });
console.log(JSON.stringify({ BASE_URL: process.env.BASE_URL, API_KEY: process.env.API_KEY }))`
    const result = spawnSync(process.execPath, ['-e', script], { encoding: 'utf8', env: { PATH: process.env.PATH, ...env } })
    expect(result.stderr).toBe('')
    expect(JSON.parse(result.stdout)).toEqual({ BASE_URL: 'http://from-secret', API_KEY: 'changed-after-the-load' })
  })
})
