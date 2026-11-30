const crypto = require('crypto')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { secretKeyOf, secretKeysOf } = require('./secret-key')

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
  lastWriteMs: 60_000,
  // How long the wait for the lock accepts Windows refusals (see busyOnWindows). After that, a refusal counts as a
  // real error: the update runs without the lock, as on a read-only temp folder.
  busyMs: 5_000,
  // How long one removal or read of the lock tries again while Windows refuses.
  retryMs: 500,
  pauseMs: 10
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// Windows refuses for milliseconds to create a folder that another process removes, and to remove or read a file
// that another process has open. The lock then tries again, as local-copy.js does. Elsewhere these are real errors.
const BUSY = new Set(['EPERM', 'EACCES', 'EBUSY', 'ENOTEMPTY'])
const busyOnWindows = (err) => process.platform === 'win32' && BUSY.has(err?.code)
const pause = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, settings.pauseMs)

// Runs fn, and again for a short time while Windows refuses. The release is sync code, so the pause blocks.
const retryBusy = (fn) => {
  const end = Date.now() + settings.retryMs
  for (;;) {
    try {
      return fn()
    } catch (err) {
      if (!busyOnWindows(err) || Date.now() >= end) throw err
      pause()
    }
  }
}

const hashOf = (text) => crypto.createHash('sha256').update(text).digest('hex').slice(0, 24)

// The hash keeps the name out of the temp folder.
const lockPathOf = (key) => path.join(os.tmpdir(), `aws-secrets-manager-core-${hashOf(JSON.stringify(key))}.lock`)
const lockPathFor = (options) => lockPathOf(secretKeyOf(options))
// Every lock of an update: a name, a full ARN and a partial ARN of one secret share at least one of them.
// The fixed order keeps two processes from holding one lock each while each waits for the other.
const lockPathsFor = (options) => [...new Set(secretKeysOf(options).map(lockPathOf))].sort()

// The record names the secret by a hash of its ARN: the ARN holds the account ID, and the temp folder is shared.
const secretIdOf = (arn) => (typeof arn === 'string' ? hashOf(arn) : undefined)

const ownerFile = (lockPath) => path.join(lockPath, 'owner')

const readOwner = (lockPath) => {
  try {
    return retryBusy(() => fs.readFileSync(ownerFile(lockPath), 'utf8'))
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

const removeFolder = (folder) => retryBusy(() => fs.rmSync(folder, { recursive: true, force: true }))

const removeQuietly = (folder) => {
  try {
    removeFolder(folder)
  } catch {}
}

// Waiters can find one stale lock at the same time. Only the waiter that creates the claim removes it, and only
// when it did not change: else it could remove the new lock of another waiter. { error }: the lock cannot be
// removed now, such as the lock of another user in a shared temp folder.
const removeStale = (lockPath, stale) => {
  const id = crypto.createHash('sha256').update(`${stale.folder} ${stale.owner}`).digest('hex').slice(0, 16)
  const claim = `${lockPath}-${id}.claim`
  try {
    fs.mkdirSync(claim)
  } catch (err) {
    if (err.code !== 'EEXIST') return { error: err }
    try {
      if (Date.now() - fs.statSync(claim).mtimeMs > settings.claimMs) removeQuietly(claim)
    } catch {}
    return 'claimed'
  }
  try {
    if (isSameLock(lockPath, stale)) removeFolder(lockPath)
    return 'removed'
  } catch (err) {
    return { error: err }
  } finally {
    removeQuietly(claim)
  }
}

// mkdir creates the folder or fails, in one step, on every system. Returns the release function, or
// undefined when the system gives no lock, such as a read-only temp folder: the update then runs as before.
async function acquire(lockPath) {
  const deadline = Date.now() + settings.waitMs
  // The start of the current run of Windows refusals. A run longer than busyMs counts as a real error.
  let busySince
  for (;;) {
    let error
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
        removeQuietly(lockPath)
      }
    } catch (err) {
      if (err.code !== 'EEXIST') error = err
    }
    if (!error) {
      const stale = findStale(lockPath)
      const removal = stale && removeStale(lockPath, stale)
      if (removal === 'removed') continue
      error = removal?.error
    }
    if (error && !busyOnWindows(error)) return undefined
    busySince = error ? (busySince ?? Date.now()) : undefined
    if (busySince !== undefined && Date.now() - busySince > settings.busyMs) return undefined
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

const recordsOf = (lockPath) => {
  let fromFile
  try {
    fromFile = JSON.parse(fs.readFileSync(recordPathFor(lockPath), 'utf8'))
    // A record of 1.0.3 holds the ARN itself.
    if (fromFile?.secret === undefined && fromFile?.arn !== undefined) fromFile = { ...fromFile, secret: secretIdOf(fromFile.arn), arn: undefined }
  } catch {}
  return [fromFile, records.get(lockPath)]
}

// The newest record of the secret of arn in these locks. A lock can also hold the record of another secret: the
// same name in another account, or a name that an ARN without its suffix gives. That record does not count.
const lastRecord = (lockPaths, arn) => {
  const id = secretIdOf(arn)
  const newest = lockPaths
    .flatMap(recordsOf)
    .filter((record) => typeof record?.savedAt === 'number' && typeof record.versionId === 'string')
    .filter((record) => record.secret === undefined || id === undefined || record.secret === id)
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

// Runs fn when no other update of the same secret runs, then returns what fn returns. fn gets last(arn), the version
// that the last update of that secret on this machine wrote, and saves the version that it writes.
async function withSecretLock(options, fn) {
  const lockPaths = lockPathsFor(options)
  // Each update waits for the updates that came before it in any of its queues, so the queues cannot deadlock.
  const previous = Promise.all(lockPaths.map((lockPath) => queues.get(lockPath)))
  let done
  const turn = new Promise((resolve) => {
    done = resolve
  })
  const tail = previous.then(() => turn)
  for (const lockPath of lockPaths) queues.set(lockPath, tail)
  await previous
  const releases = []
  try {
    for (const lockPath of lockPaths) releases.push(await acquire(lockPath))
    return await fn({
      last: (arn) => lastRecord(lockPaths, arn),
      save: (version) => version?.versionId && lockPaths.forEach((lockPath) => saveRecord(lockPath, version))
    })
  } finally {
    for (const release of releases.reverse()) release?.()
    done()
    for (const lockPath of lockPaths) if (queues.get(lockPath) === tail) queues.delete(lockPath)
  }
}

module.exports = { withSecretLock, lockPathFor, lockPathsFor, recordPathFor, secretIdOf, settings }
