/**
 * Registers the `updateSecret` task. Call it in setupNodeEvents, after getSecretFromAWS.
 * Paths in the config resolve from `directory`. By default it is the folder of the config file, the
 * `__dirname` that the README passes to getSecretFromAWS. Pass the same folder as getSecretFromAWS.
 */
declare function registerTasks(
  on: (action: 'task', tasks: Record<string, (arg: any) => unknown>) => void,
  config: { env: Record<string, unknown>; projectRoot?: string; configFile?: string | false },
  directory?: string
): void

export = registerTasks
