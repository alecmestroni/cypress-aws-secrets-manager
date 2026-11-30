const fs = require('fs')
const os = require('os')
const path = require('path')

const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'pw-aws-secrets-'))

const writeFile = (dir, name, content) => {
  fs.writeFileSync(path.join(dir, name), content)
}

// A logger that records every line, so a test can search it for a secret value.
const recordingLogger = () => {
  const lines = []
  const push = (...args) => lines.push(args.map(String).join(' '))
  return { lines, info: push, warn: push, error: push }
}

const ENV_NAMES = [
  'AWS_SECRETS_NAME',
  'AWS_SECRETS_REGION',
  'AWS_SECRETS_PROFILE',
  'AWS_SSO_STRATEGY',
  'AWS_SECRETS_LOCAL_DIR',
  'ENV_LOG_MODE',
  'AWS_SECRETS_JSON',
  'AWS_SECRETS_SOURCE',
  'AWS_SECRETS_SKIPPED'
]

const clearEnv = (extra = []) => {
  for (const name of [...ENV_NAMES, ...extra]) delete process.env[name]
}

module.exports = { tempDir, writeFile, recordingLogger, clearEnv }
