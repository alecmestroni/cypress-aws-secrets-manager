const base = require('@playwright/test')
const { getSecrets } = require('./index')

// A worker fixture runs once per worker. The setup already put the secrets in the env the worker inherited.
const test = base.test.extend({
  secrets: [
    async ({}, use) => {
      await use(getSecrets())
    },
    { scope: 'worker' }
  ]
})

module.exports = { test, expect: base.expect }
