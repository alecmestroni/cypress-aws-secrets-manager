const { test, expect } = require('@playwright/test')

// override: true, and a global setup that changes process.env after the load. 1.0.5 put the secret back in each worker.
test('a worker sees the value that the global setup gave after the load', () => {
  expect(process.env.E2E_USER).toBe('from-global-setup')
})

test('a key that the global setup removed stays out of the worker', () => {
  expect(process.env.E2E_TOKEN).toBeUndefined()
})
