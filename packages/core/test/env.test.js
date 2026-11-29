// publishToEnv and readSecrets. The environment is a plain object, so nothing touches process.env but the default-env cases.
const path = require('path')
const { spawnSync } = require('child_process')
const { publishToEnv, readSecrets, hasSecrets, resetEnvState, JSON_VARIABLE } = require('..')

const SENTINEL = 'S3NTINEL-do-not-print'
const catchError = (fn) => {
  try {
    fn()
  } catch (err) {
    return err
  }
  return undefined
}
let env

beforeEach(() => {
  resetEnvState()
  env = {}
})

describe('publishToEnv', () => {
  it('exposes the variable name', () => {
    expect(JSON_VARIABLE).toBe('AWS_SECRETS_JSON')
  })

  it('puts string values in the environment, and only those', () => {
    publishToEnv({ A: 'one', N: 3, O: { a: 1 }, B: true, Z: null }, { env })
    expect(env.A).toBe('one')
    expect(Object.keys(env).sort()).toEqual(['A', JSON_VARIABLE])
  })

  it('puts the whole secret in AWS_SECRETS_JSON, non-strings too', () => {
    const secrets = { A: 'one', N: 3, O: { a: [1, 2] } }
    publishToEnv(secrets, { env })
    expect(JSON.parse(env[JSON_VARIABLE])).toEqual(secrets)
  })

  it('returns an empty list when nothing is skipped', () => {
    expect(publishToEnv({ A: 'x' }, { env })).toEqual([])
  })

  it('never replaces a variable someone else set, and returns its name only', () => {
    env.A = 'keep-me'
    const skipped = publishToEnv({ A: SENTINEL, B: 'new' }, { env })
    expect(skipped).toEqual(['A'])
    expect(env.A).toBe('keep-me')
    expect(env.B).toBe('new')
    expect(JSON.stringify(skipped)).not.toContain(SENTINEL)
  })

  it('treats an empty string set by someone else as set', () => {
    env.A = ''
    expect(publishToEnv({ A: 'x' }, { env })).toEqual(['A'])
    expect(env.A).toBe('')
  })

  it('replaces a variable someone else set with override: true', () => {
    env.A = 'old'
    expect(publishToEnv({ A: 'new' }, { env, override: true })).toEqual([])
    expect(env.A).toBe('new')
  })

  it('refreshes a value it wrote earlier', () => {
    publishToEnv({ A: 'v1' }, { env })
    expect(publishToEnv({ A: 'v2' }, { env })).toEqual([])
    expect(env.A).toBe('v2')
  })

  // resetEnvState() stands for a new worker process: no memory, and the environment it inherited.
  it('in a worker, refreshes a variable that the parent process wrote', () => {
    publishToEnv({ A: 'v1', B: 'b' }, { env })
    resetEnvState()
    expect(publishToEnv({ A: 'v2', B: 'b' }, { env })).toEqual([])
    expect(env.A).toBe('v2')
  })

  it('in a worker, keeps a variable that the parent process skipped', () => {
    env.A = 'set-by-someone-else'
    expect(publishToEnv({ A: 'v1' }, { env })).toEqual(['A'])
    resetEnvState()
    expect(publishToEnv({ A: 'v2' }, { env })).toEqual(['A'])
    expect(env.A).toBe('set-by-someone-else')
  })

  it('in a worker, keeps a variable that someone changed after the parent wrote it', () => {
    publishToEnv({ A: 'v1' }, { env })
    resetEnvState()
    env.A = 'by-hand'
    expect(publishToEnv({ A: 'v2' }, { env })).toEqual(['A'])
    expect(env.A).toBe('by-hand')
  })

  it('treats a broken AWS_SECRETS_JSON as no publish, and replaces it', () => {
    env.A = 'x'
    env[JSON_VARIABLE] = '{broken'
    expect(publishToEnv({ A: 'v' }, { env })).toEqual(['A'])
    expect(JSON.parse(env[JSON_VARIABLE])).toEqual({ A: 'v' })
  })

  it('never takes a non-string published value as ours', () => {
    env.N = '3'
    env[JSON_VARIABLE] = JSON.stringify({ N: 3 })
    expect(publishToEnv({ N: '4' }, { env })).toEqual(['N'])
    expect(env.N).toBe('3')
  })

  it('does not refresh a value that someone changed after the first write', () => {
    publishToEnv({ A: 'v1' }, { env })
    env.A = 'by-hand'
    expect(publishToEnv({ A: 'v2' }, { env })).toEqual(['A'])
    expect(env.A).toBe('by-hand')
  })

  it.each([[''], ['A=B'], ['NUL\0KEY']])('skips the invalid name %j', (name) => {
    const skipped = publishToEnv({ [name]: 'x', OK: 'y' }, { env })
    expect(skipped).toEqual([name])
    expect(Object.keys(env)).not.toContain(name)
    expect(env.OK).toBe('y')
  })

  it('skips an invalid name even with override: true', () => {
    expect(publishToEnv({ 'A=B': 'x' }, { env, override: true })).toEqual(['A=B'])
  })

  it('keeps the invalid name in AWS_SECRETS_JSON', () => {
    publishToEnv({ 'A=B': 'x' }, { env })
    expect(JSON.parse(env[JSON_VARIABLE])).toEqual({ 'A=B': 'x' })
  })

  it('refuses secrets that are not an object, and writes nothing', () => {
    for (const bad of [undefined, null, 'x', ['a'], 3]) {
      expect(catchError(() => publishToEnv(bad, { env })).message).toMatch(/must be an object/)
    }
    expect(env).toEqual({})
    expect(hasSecrets({ env })).toBe(false)
  })

  it('writes to process.env by default', () => {
    try {
      expect(publishToEnv({ CORE_ENV_TEST_KEY: 'v' })).toEqual([])
      expect(process.env.CORE_ENV_TEST_KEY).toBe('v')
    } finally {
      delete process.env.CORE_ENV_TEST_KEY
      delete process.env[JSON_VARIABLE]
    }
  })
})

describe('readSecrets', () => {
  it('returns undefined when there is nothing', () => {
    expect(readSecrets({ env })).toBeUndefined()
    expect(hasSecrets({ env })).toBe(false)
  })

  it('returns the memory first', () => {
    const secrets = { A: 'one', N: 3 }
    publishToEnv(secrets, { env })
    delete env[JSON_VARIABLE]
    expect(readSecrets({ env })).toBe(secrets)
    expect(hasSecrets({ env })).toBe(true)
  })

  it('parses AWS_SECRETS_JSON when nothing is in memory', () => {
    env[JSON_VARIABLE] = JSON.stringify({ N: 9 })
    expect(readSecrets({ env })).toEqual({ N: 9 })
    expect(hasSecrets({ env })).toBe(true)
  })

  it('treats an empty variable as nothing', () => {
    env[JSON_VARIABLE] = ''
    expect(readSecrets({ env })).toBeUndefined()
    expect(hasSecrets({ env })).toBe(false)
  })

  it('does not quote a broken AWS_SECRETS_JSON', () => {
    env[JSON_VARIABLE] = `{"A":"${SENTINEL}", `
    const error = catchError(() => readSecrets({ env }))
    expect(error.message).toMatch(/not valid JSON/)
    expect(error.message).not.toContain(SENTINEL)
  })

  it.each([['["a"]'], ['"text"'], ['42'], ['null']])('refuses %s: the variable must hold an object', (raw) => {
    env[JSON_VARIABLE] = raw
    expect(catchError(() => readSecrets({ env })).message).toMatch(/must hold a JSON object/)
  })

  it('does not quote a variable that holds an array of secrets', () => {
    env[JSON_VARIABLE] = JSON.stringify([SENTINEL])
    expect(catchError(() => readSecrets({ env })).message).not.toContain(SENTINEL)
  })

  it('resetEnvState forgets the memory, as a new process would', () => {
    publishToEnv({ A: 'v1' }, { env })
    resetEnvState()
    expect(readSecrets({ env: {} })).toBeUndefined()
  })

  it('works in a child process that inherits the variable, non-strings included', () => {
    const secrets = { A: 'v1', N: 3, O: { a: 1 } }
    publishToEnv(secrets, { env })
    const core = JSON.stringify(path.join(__dirname, '..'))
    const script = `process.stdout.write(JSON.stringify(require(${core}).readSecrets()))`
    const result = spawnSync(process.execPath, ['-e', script], { encoding: 'utf8', env: { PATH: process.env.PATH, [JSON_VARIABLE]: env[JSON_VARIABLE] } })
    expect(result.stderr).toBe('')
    expect(JSON.parse(result.stdout)).toEqual(secrets)
  })
})
