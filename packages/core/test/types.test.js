// The type declarations, checked with the TypeScript compiler: a call that fails at run time must not compile.
const fs = require('fs')
const os = require('os')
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

// TypeScript 7 includes no @types package by default, and a project can list its own. So the declarations of
// every package must compile without the Node types, and without skipLibCheck, which hides errors in them.
it('the declarations of the four packages compile without the Node types and without skipLibCheck', () => {
  const packages = path.join(__dirname, '..', '..')
  const fixtures = ['core/test/types/load-sync.ts', 'core/test/types/resolve-options.ts', 'mocha/test/types/update-secret.ts', 'playwright/test/types/update-secret.ts', 'cypress/test/types/tasks.ts']
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'casm-types-'))
  const tsconfig = path.join(dir, 'tsconfig.json')
  const compilerOptions = { strict: true, noEmit: true, types: [], skipLibCheck: false, target: 'es2022', module: 'commonjs' }
  fs.writeFileSync(tsconfig, JSON.stringify({ compilerOptions, files: fixtures.map((fixture) => path.join(packages, fixture)) }))
  try {
    const result = spawnSync(process.execPath, [tsc, '-p', tsconfig], { encoding: 'utf8' })
    expect(result.stdout + result.stderr).toBe('')
    expect(result.status).toBe(0)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
