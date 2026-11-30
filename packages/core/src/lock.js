const crypto = require('crypto')
const fs = require('fs')
const os = require('os')
const path = require('path')

// An update reads the whole secret, merges and writes it back. Two updates at once lose one merge,
// so updates of one secret run one at a time: in this process, and on this machine.
const settings = {
  waitMs: 120_000,
  // A running update takes seconds. An older lock belongs to no running update.
  staleMs: 10 * 60_000,
  // The owner writes its file just after mkdir. A lock without it for this long is left over.
  ownerlessMs: 30_000
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// A secret name is unique in its region only. The hash keeps the name out of the temp folder.
const lockPathFor = ({ secretName, region }) => {
  const id = crypto.createHash('sha256').update(JSON.stringify([region, secretName])).digest('hex').slice(0, 24)
  return path.join(os.tmpdir(), `aws-secrets-manager-core-${id}.lock`)
}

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

// Returns the owner text of a lock that no running update holds, so the removal can check that it did not change.
const findStale = (lockPath) => {
  let stat
  try {
    stat = fs.statSync(lockPath)
  } catch {
    return undefined
  }
  const age = Date.now() - stat.mtimeMs
  const owner = readOwner(lockPath)
  if (age > settings.staleMs) return { owner }
  if (owner === undefined) return age > settings.ownerlessMs ? { owner } : undefined
  const pid = Number(owner.split(' ')[0])
  return Number.isInteger(pid) && pid > 0 && !isAlive(pid) ? { owner } : undefined
}

// False when the lock cannot be removed, such as the lock of another user in a shared temp folder.
const removeStale = (lockPath, stale) => {
  if (readOwner(lockPath) !== stale.owner) return true
  try {
    fs.rmSync(lockPath, { recursive: true, force: true })
    return true
  } catch {
    return false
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
    if (stale) {
      if (removeStale(lockPath, stale)) continue
      return undefined
    }
    if (Date.now() > deadline) {
      throw new Error(
        `Another process has been updating this secret for more than ${settings.waitMs / 1000} seconds. ` +
          `If no update runs, delete the folder "${lockPath}".`
      )
    }
    await sleep(25 + Math.random() * 75)
  }
}

// The tail of the queue of each secret in this process.
const queues = new Map()

// Runs fn when no other update of the same secret runs, then returns what fn returns.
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
      return await fn()
    } finally {
      release?.()
    }
  } finally {
    done()
    if (queues.get(lockPath) === tail) queues.delete(lockPath)
  }
}

module.exports = { withSecretLock, lockPathFor, settings }
