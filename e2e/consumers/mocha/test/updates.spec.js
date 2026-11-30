const assert = require('node:assert')
const { getSecrets, updateSecret } = require('mocha-aws-secrets-manager')

describe('updateSecret in a parallel worker', () => {
  it('sends the merged value, and refreshes process.env and getSecrets()', async () => {
    // The bug this guards against exists only in a worker, which starts without the memory of the main process.
    assert.notStrictEqual(process.env.MOCHA_WORKER_ID, undefined, 'the test must run in a parallel worker')
    assert.strictEqual(process.env.E2E_TOKEN, 'mocha-fake-token')
    const result = await updateSecret({ E2E_TOKEN: 'mocha-rotated-token', ROTATED: 'rotated-mocha' })
    assert.strictEqual(typeof result.VersionId, 'string')
    // The main process wrote E2E_TOKEN, so the worker refreshes it.
    assert.strictEqual(process.env.E2E_TOKEN, 'mocha-rotated-token')
    assert.strictEqual(getSecrets().ROTATED, 'rotated-mocha')
    assert.strictEqual(getSecrets().E2E_USER, 'mocha-user')
  })
})
