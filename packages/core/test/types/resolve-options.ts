// types.test.js compiles this file. resolveOptions() returns the options of the publishToEnv step too.
import { resolveOptions, ResolvedOptions } from '../..'

export async function resolve(): Promise<[boolean | undefined, string[] | undefined]> {
  const options: ResolvedOptions = await resolveOptions({ secretName: 'team/app', region: 'eu-west-1', override: true, allowUnsafeKeys: ['NODE_OPTIONS'] })
  return [options.override, options.allowUnsafeKeys]
}
