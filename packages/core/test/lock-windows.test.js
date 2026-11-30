// The update lock when Windows refuses a folder for an instant: while another process removes it, or has a file in
// it open. On the main CI of 1.0.4, two of ten processes on one stale lock updated at once. Each test injects one
// such refusal, with process.platform set to win32, and checks that the update keeps its lock.
const fs = require('fs')
const path = require('path')
const { spawnSync } = require('child_process')
const { withSecretLock, lockPathFor, settings } = require('../src/lock')

const defaults = { ...settings }
const used = []

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
// A process ID that no process has: the process ended.
const deadPid = () => spawnSync(process.execPath, ['-e', '']).pid
const ownLock = () => {
  const options = { secretName: `lock-windows/${process.pid}-${Math.random().toString(36).slice(2)}`, region: 'eu-west-2' }
  used.push(lockPathFor(options))
  return { options, lockPath: lockPathFor(options) }
}
// The lock that a killed update leaves: its owner process ended.
const staleLock = (lockPath) => {
  fs.mkdirSync(lockPath)
  fs.writeFileSync(path.join(lockPath, 'owner'), `${deadPid()} 0123456789abcdef`)
}
const ownerDuring = async (options, lockPath) => {
  let owner
  await withSecretLock(options, async () => {
    owner = fs.readFileSync(path.join(lockPath, 'owner'), 'utf8')
  })
  return owner
}

// Makes fs[method] fail with code for the targets that match accepts: once, or on every call.
const refuse = (method, match, code, { always = false } = {}) => {
  const original = fs[method]
  let armed = true
  return jest.spyOn(fs, method).mockImplementation(function (target, ...rest) {
    if (armed && match(String(target))) {
      armed = always
      throw Object.assign(new Error(`${code}: operation not permitted, ${method} '${target}'`), { code })
    }
    return original.call(this, target, ...rest)
  })
}

// Runs fn as on another platform: only the code that reads process.platform changes.
const onPlatform = async (platform, fn) => {
  const descriptor = Object.getOwnPropertyDescriptor(process, 'platform')
  Object.defineProperty(process, 'platform', { value: platform, configurable: true, enumerable: true })
  try {
    return await fn()
  } finally {
    Object.defineProperty(process, 'platform', descriptor)
  }
}

afterEach(() => {
  jest.restoreAllMocks()
  Object.assign(settings, defaults)
  for (const lockPath of used.splice(0)) {
    fs.rmSync(lockPath, { recursive: true, force: true })
    fs.rmSync(lockPath.replace(/\.lock$/, '.version'), { force: true })
  }
})

describe('the update lock, when Windows refuses a folder for an instant', () => {
  it('waits for the holder when the lock folder cannot be created: two updates are never inside at once', async () => {
    // A second copy of the module has its own queue, as a second process has.
    let other
    jest.isolateModules(() => {
      other = require('../src/lock')
    })
    const { options, lockPath } = ownLock()
    let inside = 0
    let most = 0
    const enter = () => {
      inside++
      most = Math.max(most, inside)
    }

    await onPlatform('win32', async () => {
      let held
      const holding = new Promise((resolve) => {
        held = resolve
      })
      const first = withSecretLock(options, async () => {
        enter()
        held()
        await sleep(300)
        inside--
      })
      await holding
      refuse('mkdirSync', (target) => target === lockPath, 'EPERM')
      await other.withSecretLock(options, async () => {
        enter()
        inside--
      })
      await first
    })

    expect(most).toBe(1)
  })

  it('takes a stale lock when its claim cannot be created', async () => {
    const { options, lockPath } = ownLock()
    staleLock(lockPath)
    refuse('mkdirSync', (target) => target.endsWith('.claim'), 'EPERM')

    const owner = await onPlatform('win32', () => ownerDuring(options, lockPath))

    expect(owner.startsWith(`${process.pid} `)).toBe(true)
  })

  it('takes a stale lock when its removal is refused', async () => {
    const { options, lockPath } = ownLock()
    staleLock(lockPath)
    refuse('rmSync', (target) => target === lockPath, 'EBUSY')

    const owner = await onPlatform('win32', () => ownerDuring(options, lockPath))

    expect(owner.startsWith(`${process.pid} `)).toBe(true)
  })

  it.each([
    ['the removal of the lock', 'rmSync', (lockPath) => lockPath],
    ['the read of its owner', 'readFileSync', (lockPath) => path.join(lockPath, 'owner')]
  ])('releases the lock when Windows refuses %s: the next update of the process runs', async (_, method, targetOf) => {
    settings.waitMs = 1000
    const { options, lockPath } = ownLock()

    await onPlatform('win32', async () => {
      await withSecretLock(options, async () => {
        refuse(method, (target) => target === targetOf(lockPath), 'EBUSY')
      })
      await expect(withSecretLock(options, async () => 'ran')).resolves.toBe('ran')
    })

    expect(fs.existsSync(lockPath)).toBe(false)
  })

  it('runs the update without the lock when Windows refuses it for longer than busyMs', async () => {
    settings.busyMs = 100
    const { options, lockPath } = ownLock()
    refuse('mkdirSync', (target) => target === lockPath, 'EACCES', { always: true })

    await expect(onPlatform('win32', () => withSecretLock(options, async () => 'ran'))).resolves.toBe('ran')
  })

  it('takes the same codes as real errors on Linux: the update runs at once, without the lock', async () => {
    const { options, lockPath } = ownLock()
    const mkdir = refuse('mkdirSync', (target) => target === lockPath, 'EPERM', { always: true })

    await expect(onPlatform('linux', () => withSecretLock(options, async () => 'ran'))).resolves.toBe('ran')

    expect(mkdir.mock.calls.filter(([target]) => String(target) === lockPath)).toHaveLength(1)
  })
})
