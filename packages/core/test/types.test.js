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

// Compiles the fixtures of the four packages as one project, without the Node types and without skipLibCheck.
const compileProject = (fixtures, exactOptionalPropertyTypes) => {
  const packages = path.join(__dirname, '..', '..')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'casm-types-'))
  const tsconfig = path.join(dir, 'tsconfig.json')
  const compilerOptions = { strict: true, exactOptionalPropertyTypes, noEmit: true, types: [], skipLibCheck: false, target: 'es2022', module: 'commonjs' }
  fs.writeFileSync(tsconfig, JSON.stringify({ compilerOptions, files: fixtures.map((fixture) => path.join(packages, fixture)) }))
  try {
    return spawnSync(process.execPath, [tsc, '-p', tsconfig], { encoding: 'utf8' })
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

// Review of 1.0.3: false turns an option off, and a logger can have log in place of info, as at run time. A project
// with exactOptionalPropertyTypes compiles the declarations too.
it.each([false, true])('the declarations take false and a log-only logger (exactOptionalPropertyTypes: %s)', (exactOptionalPropertyTypes) => {
  const fixtures = ['core/test/types/review-1.0.3.ts', 'mocha/test/types/review-1.0.3.ts', 'playwright/test/types/review-1.0.3.ts', 'cypress/test/types/review-3.0.3.ts']
  const result = compileProject(fixtures, exactOptionalPropertyTypes)
  expect(result.stdout + result.stderr).toBe('')
  expect(result.status).toBe(0)
})

// Review of 1.0.4: a value that an interface types, a readonly list of key names, and an option that can be undefined.
// A text value and a list of numbers stay refused.
it.each([false, true])('the declarations take an interface value, a readonly list and an undefined option (exactOptionalPropertyTypes: %s)', (exactOptionalPropertyTypes) => {
  const fixtures = ['core/test/types/review-1.0.4.ts', 'mocha/test/types/review-1.0.4.ts', 'playwright/test/types/review-1.0.4.ts', 'cypress/test/types/review-3.0.4.ts']
  const result = compileProject(fixtures, exactOptionalPropertyTypes)
  expect(result.stdout + result.stderr).toBe('')
  expect(result.status).toBe(0)
})

it('the result of updateSecret fits the AWS SDK type both ways, with exactOptionalPropertyTypes', () => {
  const fixture = path.join(__dirname, 'types', 'sdk-output.ts')
  const result = spawnSync(process.execPath, [tsc, '--noEmit', '--strict', '--exactOptionalPropertyTypes', '--skipLibCheck', fixture], { encoding: 'utf8' })
  expect(result.stdout + result.stderr).toBe('')
  expect(result.status).toBe(0)
})
