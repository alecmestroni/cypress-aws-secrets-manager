const crypto = require('crypto')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { secretKeyOf } = require('./secret-key')

// An update reads the whole secret, merges and writes it back. Two updates at once lose one merge,
// so updates of one secret run one at a time: in this process, and on this machine.
const settings = {
  waitMs: 120_000,
  // A running update takes seconds. An older lock belongs to no running update.
  staleMs: 10 * 60_000,
  // The owner writes its file just after mkdir. A lock without it for this long is left over.
  ownerlessMs: 30_000,
  // A waiter holds its claim for an instant. An older claim belongs to a waiter that stopped.
  claimMs: 10_000,
  // A read can return an older version for some seconds after a write. After this time, the record does not count.
  lastWriteMs: 60_000
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const hashOf = (text) => crypto.createHash('sha256').update(text).digest('hex').slice(0, 24)

// The hash keeps the name out of the temp folder.
const lockPathFor = (options) => path.join(os.tmpdir(), `aws-secrets-manager-core-${hashOf(JSON.stringify(secretKeyOf(options)))}.lock`)

// The record names the secret by a hash of its ARN: the ARN holds the account ID, and the temp folder is shared.
const secretIdOf = (arn) => (typeof arn === 'string' ? hashOf(arn) : undefined)

const ownerFile = (lockPath) => path.join(lockPath, 'owner')

const readOwner = (lockPath) => {
  try {
    return fs.readFileSync(ownerFile(lockPath), 'utf8')
  } catch {
    return undefined
  }
}

// EPERM: the process exists, but another user owns it.
const isAlive = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return err.code === 'EPERM'
  }
}

// The system can give the inode of a removed folder to the next one, so the creation time is part of the id.
const folderId = (stat) => `${stat.ino}:${stat.birthtimeMs}`

// Returns the owner text and the folder of a lock that no running update holds, so the removal can check
// that it did not change.
const findStale = (lockPath) => {
  let stat
  try {
    stat = fs.statSync(lockPath)
  } catch {
    return undefined
  }
  const age = Date.now() - stat.mtimeMs
  const owner = readOwner(lockPath)
  const stale = { owner, folder: folderId(stat) }
  if (age > settings.staleMs) return stale
  if (owner === undefined) return age > settings.ownerlessMs ? stale : undefined
  const pid = Number(owner.split(' ')[0])
  return Number.isInteger(pid) && pid > 0 && !isAlive(pid) ? stale : undefined
}

const isSameLock = (lockPath, stale) => {
  try {
    return folderId(fs.statSync(lockPath)) === stale.folder && readOwner(lockPath) === stale.owner
  } catch {
    return false
  }
}

const removeQuietly = (folder) => {
  try {
    fs.rmSync(folder, { recursive: true, force: true })
  } catch {}
}

// Waiters can find one stale lock at the same time. Only the waiter that creates the claim removes it, and only
// when it did not change: else it could remove the new lock of another waiter. 'failed': the lock cannot be
// removed, such as the lock of another user in a shared temp folder.
const removeStale = (lockPath, stale) => {
  const id = crypto.createHash('sha256').update(`${stale.folder} ${stale.owner}`).digest('hex').slice(0, 16)
  const claim = `${lockPath}-${id}.claim`
  try {
    fs.mkdirSync(claim)
  } catch (err) {
    if (err.code !== 'EEXIST') return 'failed'
    try {
      if (Date.now() - fs.statSync(claim).mtimeMs > settings.claimMs) removeQuietly(claim)
    } catch {}
    return 'claimed'
  }
  try {
    if (isSameLock(lockPath, stale)) fs.rmSync(lockPath, { recursive: true, force: true })
    return 'removed'
  } catch {
    return 'failed'
  } finally {
    removeQuietly(claim)
  }
}

// mkdir creates the folder or fails, in one step, on every system. Returns the release function, or
// undefined when the system gives no lock, such as a read-only temp folder: the update then runs as before.
async function acquire(lockPath) {
  const deadline = Date.now() + settings.waitMs
  for (;;) {
    try {
      fs.mkdirSync(lockPath)
      const token = `${process.pid} ${crypto.randomBytes(8).toString('hex')}`
      let written = true
      try {
        fs.writeFileSync(ownerFile(lockPath), token)
      } catch {
        written = false
      }
      // A slow owner can lose its lock as stale. It then removes nothing that another process holds.
      return () => {
        if (written && readOwner(lockPath) !== token) return
        try {
          fs.rmSync(lockPath, { recursive: true, force: true })
        } catch {}
      }
    } catch (err) {
      if (err.code !== 'EEXIST') return undefined
    }
    const stale = findStale(lockPath)
    const removal = stale && removeStale(lockPath, stale)
    if (removal === 'removed') continue
    if (removal === 'failed') return undefined
    if (Date.now() > deadline) {
      throw new Error(
        `Another process has been updating this secret for more than ${settings.waitMs / 1000} seconds. ` +
          `If no update runs, delete the folder "${lockPath}".`
      )
    }
    await sleep(25 + Math.random() * 75)
  }
}

// The version that the last update on this machine wrote. A read that returns an older version comes from a
// server that does not have that write yet. The file next to the lock gives the record to the other processes.
const records = new Map()
const recordPathFor = (lockPath) => lockPath.replace(/\.lock$/, '.version')

const readRecord = (lockPath) => {
  let fromFile
  try {
    fromFile = JSON.parse(fs.readFileSync(recordPathFor(lockPath), 'utf8'))
    // A record of 1.0.3 holds the ARN itself.
    if (fromFile?.secret === undefined && fromFile?.arn !== undefined) fromFile = { ...fromFile, secret: secretIdOf(fromFile.arn), arn: undefined }
  } catch {}
  const newest = [fromFile, records.get(lockPath)]
    .filter((record) => typeof record?.savedAt === 'number' && typeof record.versionId === 'string')
    .sort((a, b) => b.savedAt - a.savedAt)[0]
  return newest && Date.now() - newest.savedAt < settings.lastWriteMs ? newest : undefined
}

const saveRecord = (lockPath, version) => {
  const { versionId, createdDate, previousId, arn } = version
  const record = { versionId, createdDate, previousId, secret: secretIdOf(arn), savedAt: Date.now() }
  records.set(lockPath, record)
  try {
    fs.writeFileSync(recordPathFor(lockPath), JSON.stringify(record), { mode: 0o600 })
  } catch {}
}

// The tail of the queue of each secret in this process.
const queues = new Map()

// Runs fn when no other update of the same secret runs, then returns what fn returns. fn gets the version that
// the last update on this machine wrote, and saves the version that it writes.
async function withSecretLock(options, fn) {
  const lockPath = lockPathFor(options)
  const previous = queues.get(lockPath) ?? Promise.resolve()
  let done
  const turn = new Promise((resolve) => {
    done = resolve
  })
  const tail = previous.then(() => turn)
  queues.set(lockPath, tail)
  await previous
  try {
    const release = await acquire(lockPath)
    try {
      return await fn({ last: readRecord(lockPath), save: (version) => version?.versionId && saveRecord(lockPath, version) })
    } finally {
      release?.()
    }
  } finally {
    done()
    if (queues.get(lockPath) === tail) queues.delete(lockPath)
  }
}

module.exports = { withSecretLock, lockPathFor, recordPathFor, secretIdOf, settings }
