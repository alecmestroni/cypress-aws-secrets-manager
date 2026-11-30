const assert = require('node:assert')
const { getSecrets } = require('mocha-aws-secrets-manager')

describe('the secret loaded by --require register', () => {
  it('is in process.env of the worker', () => {
    assert.strictEqual(process.env.E2E_USER, 'mocha-user')
    assert.strictEqual(process.env.E2E_TOKEN, 'mocha-fake-token')
  })

  it('is returned by getSecrets()', () => {
    assert.deepStrictEqual(getSecrets(), { E2E_USER: 'mocha-user', E2E_TOKEN: 'mocha-fake-token' })
  })
})
