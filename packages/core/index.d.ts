/**
 * The result of updateSecret: the response of UpdateSecret in the AWS SDK. Declared here, so a project needs neither
 * the AWS SDK types nor the Node types, which the SDK types need. It copies the SDK type field by field, so the two
 * fit both ways, also with exactOptionalPropertyTypes.
 */
export interface UpdateSecretCommandOutput {
  ARN?: string | undefined
  Name?: string | undefined
  VersionId?: string | undefined
  $metadata: {
    httpStatusCode?: number
    requestId?: string
    extendedRequestId?: string
    cfId?: string
    attempts?: number
    totalRetryDelay?: number
  }
}

/** 'multi' tries profile, default, unset, then credentials. */
export type Strategy = 'profile' | 'default' | 'unset' | 'credentials' | 'multi'

/**
 * A logger needs warn, error, and info or log. The progress lines go to info, else to log. The status lines go to
 * log, else to info. console, pino and winston fit.
 */
export type Logger = {
  warn(...args: unknown[]): void
  error(...args: unknown[]): void
} & ({ info(...args: unknown[]): void; log?(...args: unknown[]): void } | { log(...args: unknown[]): void; info?(...args: unknown[]): void })

export interface CoreOptions {
  /** Secret name or ARN. */
  secretName: string
  /** AWS region name, such as eu-west-1. An ARN uses the region in the ARN. */
  region: string
  /** Default 'multi'. */
  strategy?: Strategy | undefined
  /** AWS SSO profile, for the 'profile' strategy. false: not set. */
  profile?: string | false | undefined
  /** Credentials JSON or JS file, relative to baseDir or absolute. For the 'credentials' strategy. false: not set. */
  pathToCredentials?: string | false | undefined
  /** Sent with updateSecret only. false: not set. */
  kmsKeyId?: string | false | undefined
  /** Folder of the local copy, relative to baseDir or absolute. The local copy wins over AWS. false: no local copy. */
  localDir?: string | false | undefined
  /** Where the search for the configuration file starts, and the base of relative paths. Default process.cwd(). */
  baseDir?: string | false | undefined
  /** Hides the progress lines. Status lines, warnings and errors still print. */
  silent?: boolean | undefined
  /** Default: every line goes to stderr. */
  logger?: Logger | undefined
}

export type Secrets = Record<string, unknown>

/** Each option optional. undefined counts as not set, as at run time: the value of the file or the environment stays. */
export type OptionalOptions<T> = { [K in keyof T]?: T[K] | undefined }

/** Loads the secret, from the local copy when there is one. Writes the local copy after a fetch. */
export function loadSecrets(options: CoreOptions): Promise<Secrets>

/**
 * Merges values into the stored secret, and into the local copy when localDir is set. values is a plain object, also
 * one that an interface types. At run time, a list or the object of a class is refused.
 */
export function updateSecret(options: CoreOptions, values: object): Promise<UpdateSecretCommandOutput>

export interface CoreLogger {
  log(...args: unknown[]): void
  info(...args: unknown[]): void
  warn(...args: unknown[]): void
  error(...args: unknown[]): void
}

export function createLogger(options?: { logger?: Logger | undefined; silent?: boolean | undefined }): CoreLogger

/** Throws when a key is missing. The log names the keys only, never a value. */
export function checkOnMandatoryKeys(object: object | undefined, mandatoryKeys: readonly string[], log?: CoreLogger): void

export function isPlainObject(value: unknown): value is Record<string, unknown>

export const separator: string

export const STRATEGIES: readonly Strategy[]

/** The names of the configuration files, in the order they are tried. */
export const CONFIG_FILES: readonly string[]

/** Environment variable name -> option name. */
export const ENV_OPTIONS: Readonly<Record<string, keyof CoreOptions>>

/** The variable that holds the whole secret as JSON, for the child processes. */
export const JSON_VARIABLE: 'AWS_SECRETS_JSON'

/** The variable that names the secret in AWS_SECRETS_JSON: its region, its name and the ARN that AWS gave, never a value. */
export const SOURCE_VARIABLE: 'AWS_SECRETS_SOURCE'

/** The variable that names the keys that the last publish skipped and that override or allowUnsafeKeys can let in, never a value. */
export const SKIPPED_VARIABLE: 'AWS_SECRETS_SKIPPED'

export interface ResolveEnvironment {
  /** Default process.env. */
  env?: Record<string, string | undefined>
}

/**
 * Merges the configuration file, the options passed in code and the environment, in that order.
 * The file is the first one found in baseDir, then in each parent folder up to the repository root (the folder
 * with .git). Outside a repository, the search stops at the nearest folder with package.json, else at baseDir.
 * A relative path in a file of a parent folder starts from that folder.
 * Validates secretName, region and strategy, and the type of each option. baseDir becomes absolute.
 */
export function resolveOptions(options?: ResolveOptionsInput, environment?: ResolveEnvironment): Promise<ResolvedOptions>

/** What resolveOptions takes: each option of ResolvedOptions, optional. The list of unsafe keys can be readonly. */
export type ResolveOptionsInput = OptionalOptions<Omit<ResolvedOptions, 'allowUnsafeKeys'>> & {
  allowUnsafeKeys?: readonly string[] | undefined
}

/** The options of resolveOptions: also the publishToEnv options of the same configuration file. */
export interface ResolvedOptions extends CoreOptions {
  /** For publishToEnv. The Mocha and Playwright wrappers read it from the configuration file. */
  override?: boolean | undefined
  /** For publishToEnv. The Mocha and Playwright wrappers read it from the configuration file. */
  allowUnsafeKeys?: string[] | undefined
}

/** Why publishToEnv skips a key: an invalid or reserved name or a value with a NUL character, an unsafe name, or a variable of another value. */
export type SkipReason = 'invalid' | 'unsafe' | 'set'

export interface PublishOptions extends ResolveEnvironment {
  /** Replace variables that someone else set. Default false. */
  override?: boolean | undefined
  /**
   * Called for each skipped key, with the reason, before publishToEnv returns. Only 'set' yields to override.
   * A null value is no skip: it stays out of the environment without a call.
   */
  onSkip?: ((key: string, reason: SkipReason) => void) | null | undefined
  /** The options that named the secret. Without it, AWS_SECRETS_SOURCE is removed, and no child process reuses the secret. */
  source?: Pick<CoreOptions, 'secretName' | 'region'> | undefined
  /** Unsafe key names to put in the environment all the same, such as ['NODE_OPTIONS']. See isUnsafeEnvName. */
  allowUnsafeKeys?: readonly string[] | undefined
  /**
   * For a reuse: try again only the keys that the last publish skipped, as AWS_SECRETS_SKIPPED names them. Every
   * other key keeps the value that the process gave it since the load. Default false.
   */
  onlySkipped?: boolean | undefined
}

/**
 * Puts each value in the environment as text, and the whole secret in AWS_SECRETS_JSON.
 * A number or a boolean gives its text, an object or an array its JSON. A null value stays out.
 * A variable that still holds the value published last, also by a parent process, is refreshed.
 * Returns the names of the skipped keys: invalid names, unsafe names that allowUnsafeKeys does not list,
 * and variables that someone else set to another value. A skipped key stays in AWS_SECRETS_JSON.
 * AWS_SECRETS_SKIPPED names the skipped keys that override or allowUnsafeKeys can let in.
 */
export function publishToEnv(secrets: object, options?: PublishOptions): string[]

/**
 * True for a name that makes Node, npm, bash and sh, git or the system loader run code that the value names:
 * NODE_OPTIONS, NODE_PATH, BASH_ENV, SHELLOPTS, BASHOPTS, PS4, GIT_SSH, GIT_SSH_COMMAND, GIT_PROXY_COMMAND,
 * GIT_EXTERNAL_DIFF, GIT_ASKPASS, GIT_EXEC_PATH, GIT_TEMPLATE_DIR, GIT_EDITOR, GIT_SEQUENCE_EDITOR, GIT_PAGER, EDITOR,
 * VISUAL, PAGER, SSH_ASKPASS, PATH, LD_PRELOAD, LD_LIBRARY_PATH, LD_AUDIT, and every name that starts with
 * NPM_CONFIG_, DYLD_, BASH_FUNC_ or GIT_CONFIG, in any case.
 * Other programs read other names: the list cannot be complete.
 */
export function isUnsafeEnvName(name: string): boolean

/**
 * True when this process or a parent process published the same secret. Two names are the same in the same region.
 * An ARN is the same only as the ARN that AWS gave for the other call: a name can be a secret of another account.
 */
export function hasSecretsFor(source: OptionalOptions<Pick<CoreOptions, 'secretName' | 'region'>> | undefined, environment?: ResolveEnvironment): boolean

export type LoadSyncResult =
  | { reused: true; options?: Omit<ResolvedOptions, 'logger'> & Record<string, unknown> }
  | { reused: false; secrets: Secrets; options: Omit<ResolvedOptions, 'logger'> & Record<string, unknown> }

/**
 * Resolves the options and loads the secret in a child Node process, and waits for it.
 * reused is true when this process or a parent process already published the same secret: see hasSecretsFor.
 * A reuse also gives the resolved options, so the caller can publish the secret again with its own override and
 * allowUnsafeKeys. Inside its own child process, loadSync resolves nothing and gives no options.
 * The options cannot hold a logger. Publishing stays with the caller.
 */
export function loadSync(options?: Omit<OptionalOptions<CoreOptions>, 'logger'> & { logger?: never } & Record<string, unknown>): LoadSyncResult

/** The secrets of this process, else the parsed AWS_SECRETS_JSON, else undefined. */
export function readSecrets(environment?: ResolveEnvironment): Secrets | undefined

export function hasSecrets(environment?: ResolveEnvironment): boolean

/** Test helper: forgets the memory and the ARNs that AWS gave, as a new process would. */
export function resetEnvState(): void
