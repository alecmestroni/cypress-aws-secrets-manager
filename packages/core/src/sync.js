const { spawnSync } = require('child_process')
const path = require('path')
const { isPlainObject } = require('./validate')
const { rememberArn } = require('./secret-key')

const CHILD_SCRIPT = path.join(__dirname, 'child.js')
// Set for the child only. A register that NODE_OPTIONS preloads there must not start one more child.
const CHILD_FLAG = 'AWS_SECRETS_MANAGER_CHILD'
const TIMEOUT_MS = 120000

const parseReply = (buffer) => {
  try {
    const reply = JSON.parse(buffer?.toString() ?? '')
    return isPlainObject(reply) ? reply : undefined
  } catch {
    return undefined
  }
}

// Resolves the options and loads the secret in a child process, and waits for it. A config file can then
// read the secret on its next line, as with dotenv. The child writes its logs to the same stdout and stderr.
function loadSync(options = {}) {
  if (!isPlainObject(options)) throw new Error('The options must be an object')
  if (options.logger !== undefined) {
    throw new Error(
      'The synchronous load cannot take a logger, because the secret loads in a child process. ' +
        'Set the logger in aws-secrets.config.js, or use loadSecrets().'
    )
  }
  if (process.env[CHILD_FLAG]) return { reused: true }
  const result = spawnSync(process.execPath, [CHILD_SCRIPT], {
    input: JSON.stringify(options),
    stdio: ['pipe', 'inherit', 'inherit', 'pipe'],
    env: { ...process.env, [CHILD_FLAG]: '1' },
    timeout: TIMEOUT_MS
  })
  if (result.error?.code === 'ETIMEDOUT') throw new Error(`The secret did not load within ${TIMEOUT_MS / 1000} seconds.`)
  if (result.error) throw result.error
  const reply = parseReply(result.output[3])
  if (!reply) {
    const end = result.signal ? `signal ${result.signal}` : `exit code ${result.status}`
    throw new Error(`The secret did not load: the child process stopped with ${end}. Its output is above.`)
  }
  if (!reply.ok) throw new Error(reply.message)
  if (reply.reused) return isPlainObject(reply.options) ? { reused: true, options: reply.options } : { reused: true }
  rememberArn(reply.options, reply.arn)
  return { reused: false, secrets: reply.secrets, options: reply.options }
}

module.exports = { loadSync, CHILD_FLAG }
