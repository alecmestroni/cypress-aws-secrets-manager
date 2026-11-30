import 'playwright-aws-secrets-manager/register'
import { defineConfig } from '@playwright/test'

// The register ran first, so the config reads the secret. Playwright evaluates this file in the runner
// and again in each worker. No browser: the tests only read process.env, the config and the fixture.
if (process.env.E2E_USER !== 'pw-user') throw new Error('playwright.config.ts: the secret is not in process.env')

export default defineConfig({
  testDir: './tests',
  workers: 2,
  fullyParallel: true,
  reporter: 'list',
  metadata: { user: process.env.E2E_USER }
})
