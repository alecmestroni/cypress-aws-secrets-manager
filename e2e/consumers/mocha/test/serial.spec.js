const assert = require('node:assert')

// Read at the top level. In serial mode Mocha loads this file before any global setup could run.
const atLoad = { user: process.env.E2E_USER, token: process.env.E2E_TOKEN }

describe('a spec file that reads the secret at its top level', () => {
  const inDescribe = process.env.E2E_USER

  it('saw the secret at load time and in the describe body', () => {
    assert.deepStrictEqual(atLoad, { user: 'mocha-user', token: 'mocha-fake-token' })
    assert.strictEqual(inDescribe, 'mocha-user')
  })

  it('runs in the main process, not in a worker', () => {
    assert.strictEqual(process.env.MOCHA_WORKER_ID, undefined)
  })
})
