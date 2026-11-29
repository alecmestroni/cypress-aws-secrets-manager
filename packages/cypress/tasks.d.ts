/**
 * Registers the `updateSecret` task. Call it in setupNodeEvents, after getSecretFromAWS.
 * Paths in the config resolve from `config.projectRoot`, the folder of cypress.config.js.
 */
declare function registerTasks(
  on: (action: 'task', tasks: Record<string, (arg: any) => unknown>) => void,
  config: { env: Record<string, unknown>; projectRoot?: string }
): void

export = registerTasks
