const assert = require('node:assert')

// override: true, and a global setup that changes process.env after the load. 1.0.5 put the secret back in each worker.
describe('a global setup that changes process.env after the load', () => {
  it('gives the worker its own value', () => {
    assert.strictEqual(process.env.E2E_USER, 'from-global-setup')
  })

  it('keeps the key that it removed out of the worker', () => {
    assert.strictEqual(process.env.E2E_TOKEN, undefined)
  })
})
