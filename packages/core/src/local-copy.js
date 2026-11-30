const crypto = require('crypto')
const fs = require('fs')
const path = require('path')
const { isPlainObject, stripBom } = require('./validate')
const { parseArn } = require('./secret-key')

// Windows refuses a rename or a read while another process renames the file, holds it open or scans
// it. That lasts milliseconds, so the rename and the read try again for a short time.
const BUSY = new Set(['EPERM', 'EACCES', 'EBUSY'])
const busyOnWindows = (err) => process.platform === 'win32' && BUSY.has(err?.code)
const settings = { renameRetryMs: 2000, readRetryMs: 500, pauseMs: 10 }
const pause = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, settings.pauseMs)

const renameOver = (from, to) => {
  const end = Date.now() + settings.renameRetryMs
  for (;;) {
    try {
      return fs.renameSync(from, to)
    } catch (err) {
      if (!busyOnWindows(err) || Date.now() >= end) throw err
      pause()
    }
  }
}

// An ARN gives the file of the text after "secret:". A full ARN keeps its random suffix there, so a secret of the
// same name in another account has its own file. An update keeps the other copies of its secret up to date.
const createFilePath = (directory, secretName) => {
  const filePath = path.join(directory, (parseArn(secretName)?.resource ?? secretName) + '.json')
  const relative = path.relative(directory, filePath)
  if (relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
    throw new Error(`The secret name "${secretName}" resolves outside the local secrets directory`)
  }
  return filePath
}

// The local copy holds the secrets in clear text: only the owner may read it. A copy that an older
// version wrote can be readable by every user, so it is restricted before the new values go in.
const writeSecretsToFile = (jsonFilePath, secrets) => {
  const directory = path.dirname(jsonFilePath)
  if (!fs.existsSync(directory)) {
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 })
  }
  if (fs.existsSync(jsonFilePath)) fs.chmodSync(jsonFilePath, 0o600)
  const text = JSON.stringify(secrets, null, 1)
  // A new file, then a rename: a process that reads the copy meanwhile gets the old file or the new one.
  const temp = path.join(directory, `.${path.basename(jsonFilePath)}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`)
  try {
    fs.writeFileSync(temp, text, { mode: 0o600 })
    renameOver(temp, jsonFilePath)
  } catch {
    // Windows can refuse the rename for longer than the retries: write in place, as before.
    fs.rmSync(temp, { force: true })
    fs.writeFileSync(jsonFilePath, text, { mode: 0o600 })
  }
  fs.chmodSync(jsonFilePath, 0o600)
}

// A copy that an older version wrote can be readable by every user. A read is the first chance to fix it.
// It fails without harm on a file of another user or on a read-only disk. Windows has no such mode bits.
const restrictToOwner = (jsonFilePath) => {
  if (process.platform === 'win32') return
  try {
    if ((fs.statSync(jsonFilePath).mode & 0o077) !== 0) fs.chmodSync(jsonFilePath, 0o600)
  } catch {}
}

// A JSON.parse error quotes its input, so the messages never pass it on.
const readOnce = (jsonFilePath) => {
  let jsonData
  try {
    jsonData = fs.readFileSync(jsonFilePath, 'utf8')
  } catch (err) {
    return { retry: busyOnWindows(err), error: new Error(`Cannot read the local copy "${jsonFilePath}": ${err.message}`) }
  }
  let secrets
  try {
    secrets = JSON.parse(stripBom(jsonData))
  } catch {
    return { retry: true, error: new Error(`The local copy "${jsonFilePath}" is not valid JSON`) }
  }
  if (!isPlainObject(secrets)) {
    return { error: new Error(`The local copy "${jsonFilePath}" must hold a JSON object of key/value pairs`) }
  }
  return { secrets }
}

// A file that does not parse can be a write in progress: an older version, or the fallback above,
// writes in place. So the read tries again for a short time before it fails.
const getLocalSecrets = (jsonFilePath) => {
  restrictToOwner(jsonFilePath)
  const end = Date.now() + settings.readRetryMs
  for (;;) {
    const { secrets, error, retry } = readOnce(jsonFilePath)
    if (!error) return secrets
    if (!retry || Date.now() >= end) throw error
    pause()
  }
}

module.exports = { createFilePath, writeSecretsToFile, getLocalSecrets, settings }
