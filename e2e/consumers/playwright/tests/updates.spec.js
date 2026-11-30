const { test, expect } = require('playwright-aws-secrets-manager/test')
const { updateSecret } = require('playwright-aws-secrets-manager')

test('updateSecret sends the merged value, and refreshes process.env in a worker', async () => {
  expect(process.env.TEST_WORKER_INDEX).toBeDefined()
  expect(process.env.E2E_TOKEN).toBe('pw-fake-token')
  const result = await updateSecret({ E2E_TOKEN: 'pw-rotated-token', ROTATED: 'rotated-pw' })
  expect(typeof result.VersionId).toBe('string')
  // The global setup wrote E2E_TOKEN in the main process, so the worker refreshes it.
  expect(process.env.E2E_TOKEN).toBe('pw-rotated-token')
  expect(process.env.ROTATED).toBe('rotated-pw')
})
