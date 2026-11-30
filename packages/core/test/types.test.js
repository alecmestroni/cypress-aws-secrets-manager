// The type declarations, checked with the TypeScript compiler: a call that fails at run time must not compile.
const path = require('path')
const { spawnSync } = require('child_process')

const tsc = require.resolve('typescript/bin/tsc')

it('loadSync() refuses a logger at compile time, as it does at run time', () => {
  const fixture = path.join(__dirname, 'types', 'load-sync.ts')
  const result = spawnSync(process.execPath, [tsc, '--noEmit', '--strict', '--skipLibCheck', fixture], { encoding: 'utf8' })
  expect(result.stdout + result.stderr).toBe('')
  expect(result.status).toBe(0)
})

it('resolveOptions() takes and returns override and allowUnsafeKeys, which the configuration file can hold', () => {
  const fixture = path.join(__dirname, 'types', 'resolve-options.ts')
  const result = spawnSync(process.execPath, [tsc, '--noEmit', '--strict', '--skipLibCheck', fixture], { encoding: 'utf8' })
  expect(result.stdout + result.stderr).toBe('')
  expect(result.status).toBe(0)
})
