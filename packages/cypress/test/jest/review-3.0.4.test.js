// One test per bug that the review of the published 3.0.4 found in this plugin. The secret comes from a local copy,
// so AWS is never called.
const fs = require('fs')
const os = require('os')
const path = require('path')
const { getSecretFromAWS } = require('../../src/index')

// The chalk of the plugin and the core: the test folder has its own copy, for the Cypress project.
const chalk = require(require.resolve('chalk', { paths: [path.join(__dirname, '..', '..', 'src')] }))

const CODES = /\u001b\[/
let dir
let levels
let output

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cypress-asm-'))
  fs.mkdirSync(path.join(dir, '.secrets', 'team'), { recursive: true })
  fs.writeFileSync(path.join(dir, '.secrets', 'team', 'app.json'), JSON.stringify({ USER: 'u1' }), { mode: 0o600 })
  levels = { stdout: chalk.level, stderr: chalk.stderr.level }
  output = { log: [], warn: [], error: [] }
  for (const method of Object.keys(output)) jest.spyOn(console, method).mockImplementation((...args) => output[method].push(args.join(' ')))
})

afterEach(() => {
  chalk.level = levels.stdout
  chalk.stderr.level = levels.stderr
  jest.restoreAllMocks()
  fs.rmSync(dir, { recursive: true, force: true })
})

const env = { AWS_SSO_STRATEGY: 'unset', AWS_SECRETS_LOCAL_DIR: '.secrets', AWS_SECRET_MANAGER_CONFIG: { secretName: 'team/app', region: 'eu-west-1' } }

describe('cypress F4: false counts as not set, also for AWS_SSO_STRATEGY', () => {
  it('AWS_SSO_STRATEGY: false runs the default strategy', async () => {
    await expect(getSecretFromAWS({ ...env, AWS_SSO_STRATEGY: false }, dir)).resolves.toMatchObject({ USER: 'u1' })
    expect(output.log.join('\n')).toContain('Secret loaded correctly')
  })

  it('a strategy that does not exist still stops', async () => {
    await expect(getSecretFromAWS({ ...env, AWS_SSO_STRATEGY: 'nope' }, dir)).rejects.toThrow('Invalid strategy "nope"')
  })
})

describe('cypress F3: the colors follow the stream that a line goes to', () => {
  it('a stdout without colors, such as a file, gets no color codes when stderr takes them', async () => {
    chalk.level = 0
    chalk.stderr.level = 1
    await expect(getSecretFromAWS(env, dir)).resolves.toMatchObject({ USER: 'u1' })
    expect(output.log.join('\n')).toContain('Secret loaded correctly')
    expect(output.log.filter((line) => CODES.test(line))).toEqual([])
  })

  it('a terminal on both streams keeps the colors', async () => {
    chalk.level = 1
    chalk.stderr.level = 1
    await getSecretFromAWS(env, dir)
    expect(output.log.some((line) => CODES.test(line))).toBe(true)
  })
})
