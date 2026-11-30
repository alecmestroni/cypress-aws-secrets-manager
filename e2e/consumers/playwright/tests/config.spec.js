const { test, expect } = require('@playwright/test')

// The worker evaluated playwright.config.ts again, with the secret it inherited from the runner.
test('the config read the secret in the worker too', () => {
  expect(test.info().config.metadata.user).toBe('pw-user')
})
