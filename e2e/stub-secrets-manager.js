#!/usr/bin/env node
// A Secrets Manager stand-in for the offline e2e: JSON 1.1 protocol, no dependencies.
// Usage: node stub-secrets-manager.js --seed seed.json --log calls.log --state state.json --port-file port
//        [--pid-file pid] [--watch-pid <runner pid>]
// The call log holds the target, the secret id and the key names. It never holds a value.
const http = require('node:http')
const fs = require('node:fs')
const { randomUUID } = require('node:crypto')

const args = {}
for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].replace(/^--/, '')] = process.argv[i + 1]
for (const key of ['seed', 'log', 'port-file']) {
  if (!args[key]) {
    console.error(`stub-secrets-manager: missing --${key}`)
    process.exit(2)
  }
}

// Each write makes a version, as in Secrets Manager: an id, and a creation date in seconds on the wire.
const versions = new Map()
const addVersion = (name, text) => {
  const version = { id: randomUUID(), text, created: Date.now() / 1000 }
  versions.set(name, [...(versions.get(name) ?? []), version])
  return version
}
for (const [name, value] of Object.entries(JSON.parse(fs.readFileSync(args.seed, 'utf8')))) addVersion(name, typeof value === 'string' ? value : JSON.stringify(value))
const currentOf = (name) => versions.get(name).at(-1)
const arnOf = (name) => `arn:aws:secretsmanager:eu-west-2:000000000000:secret:${name}-AbCdEf`
// The id may be a name or a full ARN.
const nameOf = (id) => [...versions.keys()].find((name) => name === id || arnOf(name) === id)

const keysOf = (text) => {
  try {
    const parsed = JSON.parse(text)
    return parsed && typeof parsed === 'object' ? Object.keys(parsed) : []
  } catch {
    return []
  }
}

const reply = (res, status, body) => {
  res.writeHead(status, { 'Content-Type': 'application/x-amz-json-1.1', 'x-amzn-RequestId': randomUUID() })
  res.end(JSON.stringify(body))
}

// A handler returns undefined for a version that does not exist.
const handlers = {
  'secretsmanager.GetSecretValue': (name, body) => {
    const version = body.VersionId ? versions.get(name).find(({ id }) => id === body.VersionId) : currentOf(name)
    if (!version) return undefined
    const stages = version === currentOf(name) ? ['AWSCURRENT'] : []
    return { ARN: arnOf(name), Name: name, SecretString: version.text, VersionId: version.id, VersionStages: stages, CreatedDate: version.created }
  },
  'secretsmanager.UpdateSecret': (name, body) => {
    const version = addVersion(name, body.SecretString)
    // The state file lets the runner check the merged value. It holds fake data only.
    if (args.state) fs.writeFileSync(args.state, JSON.stringify(Object.fromEntries([...versions.keys()].map((key) => [key, currentOf(key).text]))))
    return { ARN: arnOf(name), Name: name, VersionId: version.id }
  }
}

const server = http.createServer(async (req, res) => {
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  const target = req.headers['x-amz-target']
  let body = {}
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
  } catch {}
  const name = nameOf(body.SecretId)
  const entry = { target, secretId: body.SecretId, found: Boolean(name) }
  // A read by version id is the update that waits for its own write.
  if (body.VersionId) entry.version = true
  if (body.SecretString !== undefined) entry.keys = keysOf(body.SecretString)
  fs.appendFileSync(args.log, `${JSON.stringify(entry)}\n`)
  const handler = handlers[target]
  if (!handler) return reply(res, 400, { __type: 'UnknownOperationException', message: `The stub does not implement ${target}.` })
  if (!name) return reply(res, 400, { __type: 'ResourceNotFoundException', message: `Secrets Manager can't find the specified secret.` })
  const result = handler(name, body)
  if (!result) return reply(res, 400, { __type: 'ResourceNotFoundException', message: `Secrets Manager can't find the specified secret value for VersionId: ${body.VersionId}` })
  return reply(res, 200, result)
})

// The runner kills this PID: a node shim such as volta's does not pass a signal on to its child.
if (args['pid-file']) fs.writeFileSync(args['pid-file'], String(process.pid))

// Exits with the runner, also when the runner dies before its cleanup runs.
const watched = Number(args['watch-pid'])
if (watched) {
  setInterval(() => {
    try {
      process.kill(watched, 0)
    } catch {
      process.exit(0)
    }
  }, 500).unref()
}

// Port 0 asks the system for a free port. The port file tells the runner the stub is ready.
server.listen(0, '127.0.0.1', () => fs.writeFileSync(args['port-file'], String(server.address().port)))
