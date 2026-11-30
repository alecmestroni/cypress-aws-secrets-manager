// A test compiles this file, also with exactOptionalPropertyTypes. A value typed by an interface fits, as at run time.
import { updateSecret, type SecretsEnv } from '../..'

interface ApiKeys { apiKey: string; apiSecret: string }
declare const keys: ApiKeys
declare const env: SecretsEnv

export async function calls(): Promise<void> {
  await updateSecret(env, keys, '/project')
}

// @ts-expect-error A text is no object of keys.
export const text = updateSecret(env, 'text')

// false counts as not set: the default strategy runs.
declare const isCI: boolean
export const strategyOff: SecretsEnv = { AWS_SSO_STRATEGY: isCI && 'unset' }
// @ts-expect-error true is no strategy.
export const strategyTrue: SecretsEnv = { AWS_SSO_STRATEGY: true }
