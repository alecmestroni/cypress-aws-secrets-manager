const fs = require('fs')
const os = require('os')
const path = require('path')

const ENV_KEYS = [
  'AWS_SECRETS_NAME', 'AWS_SECRETS_REGION', 'AWS_SECRETS_PROFILE', 'AWS_SSO_STRATEGY',
  'AWS_SECRETS_LOCAL_DIR', 'ENV_LOG_MODE', 'AWS_SECRETS_JSON', 'AWS_SECRETS_SOURCE',
  'AWS_SECRETS_SKIPPED',
]

const makeDir = (files = {}) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mocha-asm-'))
  for (const [name, content] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), content)
  return dir
}

const silentLogger = () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn() })

// Saves and clears every variable the package reads, and restores them after the test.
const isolateEnv = (extra = []) => {
  const keys = [...ENV_KEYS, ...extra]
  let saved
  beforeEach(() => {
    saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]))
    for (const key of keys) delete process.env[key]
    jest.resetModules()
  })
  afterEach(() => {
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key]
      else process.env[key] = saved[key]
    }
  })
}

module.exports = { makeDir, silentLogger, isolateEnv }
