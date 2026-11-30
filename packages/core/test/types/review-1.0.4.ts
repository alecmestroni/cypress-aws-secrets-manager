// A test compiles this file, also with exactOptionalPropertyTypes. A value typed by an interface, a readonly list
// of key names and an option that can be undefined all fit, as at run time.
import { hasSecretsFor, loadSync, publishToEnv, resolveOptions, updateSecret, type CoreOptions } from '../..'

interface ApiKeys { apiKey: string; port: number }
declare const keys: ApiKeys
declare const options: CoreOptions
// The type of process.env.SECRET_NAME, without the Node types.
declare const fromEnv: string | undefined
const allow = ['NODE_OPTIONS'] as const
const readonlyAllow: readonly string[] = ['NODE_OPTIONS']

export async function calls(): Promise<void> {
  await updateSecret(options, keys)
  publishToEnv(keys, { allowUnsafeKeys: allow })
  publishToEnv({ a: '1' }, { allowUnsafeKeys: readonlyAllow })
  const resolved = await resolveOptions({ secretName: fromEnv, region: fromEnv, allowUnsafeKeys: allow })
  // The resolved list stays a mutable list, as in 1.0.4.
  const list: string[] | undefined = resolved.allowUnsafeKeys
  loadSync({ secretName: fromEnv, region: fromEnv })
  hasSecretsFor({ secretName: fromEnv, region: 'eu-west-1' })
  void list
}

// @ts-expect-error A text is no object of keys.
export const text = updateSecret(options, 'text')
// @ts-expect-error A list of numbers is no list of key names.
export const numbers = publishToEnv({}, { allowUnsafeKeys: [1] })
