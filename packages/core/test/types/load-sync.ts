// types.test.js compiles this file. Each line under @ts-expect-error must fail to compile.
import { loadSync, publishToEnv } from '../..'

loadSync()
loadSync({ secretName: 'team/app', region: 'eu-west-1', strategy: 'multi', localDir: '.secrets' })

// @ts-expect-error The secret loads in a child process, which a function cannot reach.
loadSync({ logger: console })

// The options of the configuration file hold the publishToEnv options too, with their types.
const reply = loadSync({ baseDir: '.' })
if (!reply.reused) {
  const override: boolean | undefined = reply.options.override
  const allowUnsafeKeys: string[] | undefined = reply.options.allowUnsafeKeys
  publishToEnv(reply.secrets, { source: reply.options, override, allowUnsafeKeys })
}
