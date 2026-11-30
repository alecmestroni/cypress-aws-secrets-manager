// A test compiles this file. The result of updateSecret() is typed, as in the core.
import { updateSecret } from '../..'

export async function update(): Promise<string | undefined> {
  const result = await updateSecret({ TOKEN: 'new' })
  return result.VersionId
}
