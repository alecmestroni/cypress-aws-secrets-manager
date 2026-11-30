// The config that Cypress passes to setupNodeEvents fits registerTasks, and the folder is a path.
import registerTasks = require('../../tasks')

declare const on: (action: 'task', tasks: Record<string, (arg: any) => unknown>) => void
declare const config: { env: Record<string, unknown>; projectRoot: string; configFile: string; browsers: unknown[] }

registerTasks(on, config)
registerTasks(on, config, '/project/e2e')
// @ts-expect-error The folder is a path.
registerTasks(on, config, 1)
