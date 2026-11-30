const { test, expect } = require('playwright-aws-secrets-manager/test')

test('the secret is in process.env of the worker', () => {
  expect(process.env.E2E_USER).toBe('pw-user')
  expect(process.env.E2E_TOKEN).toBe('pw-fake-token')
})

test('the secrets fixture returns the same secret', ({ secrets }) => {
  expect(secrets).toEqual({ E2E_USER: 'pw-user', E2E_TOKEN: 'pw-fake-token' })
})
