// types.test.js compiles this file. Each line under @ts-expect-error must fail to compile.
import { loadSync } from '../..'

loadSync()
loadSync({ secretName: 'team/app', region: 'eu-west-1', strategy: 'multi', localDir: '.secrets' })

// @ts-expect-error The secret loads in a child process, which a function cannot reach.
loadSync({ logger: console })
