// The child process of loadSync(). The options come on stdin. The reply goes on file descriptor 3,
// because it holds the secret: stdout and stderr carry the logs, which a CI job keeps.
const fs = require('fs')
const { resolveOptions } = require('./options')
const { hasSecretsFor } = require('./env')
const { resolvedArnOf } = require('./secret-key')

const writeAll = (fd, text) => {
  const buffer = Buffer.from(text)
  let offset = 0
  while (offset < buffer.length) {
    try {
      offset += fs.writeSync(fd, buffer, offset)
    } catch (err) {
      if (err.code !== 'EAGAIN') throw err
    }
  }
}

async function load() {
  const options = await resolveOptions(JSON.parse(fs.readFileSync(0, 'utf8') || '{}'))
  // A function cannot cross the process boundary, and the parent has its own console. A reuse sends the options
  // too: the parent can then publish the secret again with its own override and allowUnsafeKeys.
  const { logger, ...plain } = options
  if (hasSecretsFor(options)) return { ok: true, reused: true, options: plain }
  const secrets = await require('./aws').loadSecrets(options)
  // The ARN that AWS gave tells the parent which secret a name is, so a later update by ARN refreshes it.
  return { ok: true, reused: false, secrets, options: plain, arn: resolvedArnOf(options) }
}

async function main() {
  let reply
  try {
    reply = await load()
  } catch (err) {
    reply = { ok: false, message: err?.message ?? String(err) }
  }
  writeAll(3, JSON.stringify(reply))
  process.exitCode = reply.ok ? 0 : 1
  // A socket or a timer that the AWS SDK leaves open must not keep the parent waiting.
  setTimeout(() => process.exit(), 2000).unref()
}

main()
