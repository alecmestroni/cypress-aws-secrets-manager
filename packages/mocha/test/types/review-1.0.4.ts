// A test compiles this file, also with exactOptionalPropertyTypes. A value typed by an interface and a readonly list
// of key names fit, as at run time. The README form for one key inside a stored object compiles.
import { getSecrets, loadSecrets, loadSecretsSync, updateSecret } from '../..'

interface ApiKeys { apiKey: string; port: number }
declare const keys: ApiKeys
const allow = ['NODE_OPTIONS'] as const
const readonlyAllow: readonly string[] = ['NODE_OPTIONS']

export async function calls(): Promise<void> {
  await updateSecret(keys)
  loadSecretsSync({ allowUnsafeKeys: allow })
  await loadSecrets({ allowUnsafeKeys: readonlyAllow })
  await updateSecret({ db: { ...(getSecrets().db as object), host: 'new-host' } })
}

// @ts-expect-error A text is no object of keys.
export const text = updateSecret('text')
