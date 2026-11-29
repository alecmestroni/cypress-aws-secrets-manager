import type { UpdateSecretCommandOutput } from '@aws-sdk/client-secrets-manager'

export type { UpdateSecretCommandOutput }

/** 'multi' tries profile, default, unset, then credentials. */
export type Strategy = 'profile' | 'default' | 'unset' | 'credentials' | 'multi'

export interface Logger {
  info(...args: unknown[]): void
  warn(...args: unknown[]): void
  error(...args: unknown[]): void
  /** Used for the status lines when present. Otherwise info prints them. */
  log?(...args: unknown[]): void
}

export interface CoreOptions {
  /** Secret name or full ARN. */
  secretName: string
  region: string
  /** Default 'multi'. */
  strategy?: Strategy
  /** AWS SSO profile, for the 'profile' strategy. */
  profile?: string
  /** Credentials JSON or JS file, relative to baseDir or absolute. For the 'credentials' strategy. */
  pathToCredentials?: string
  /** Sent with updateSecret only. */
  kmsKeyId?: string
  /** Folder of the local copy, relative to baseDir or absolute. The local copy wins over AWS. */
  localDir?: string
  /** Base of the relative paths. Default process.cwd(). */
  baseDir?: string
  /** Hides the progress lines. Status lines, warnings and errors still print. */
  silent?: boolean
  /** Default console. */
  logger?: Logger
}

export type Secrets = Record<string, unknown>

/** Loads the secret, from the local copy when there is one. Writes the local copy after a fetch. */
export function loadSecrets(options: CoreOptions): Promise<Secrets>

/** Merges values into the stored secret, and into the local copy when localDir is set. */
export function updateSecret(options: CoreOptions, values: Secrets): Promise<UpdateSecretCommandOutput>

export interface CoreLogger {
  log(...args: unknown[]): void
  info(...args: unknown[]): void
  warn(...args: unknown[]): void
  error(...args: unknown[]): void
}

export function createLogger(options?: { logger?: Logger; silent?: boolean }): CoreLogger

/** Throws when a key is missing. The log names the keys only, never a value. */
export function checkOnMandatoryKeys(object: object | undefined, mandatoryKeys: string[], log?: CoreLogger): void

export function isPlainObject(value: unknown): value is Record<string, unknown>

export const separator: string

export const STRATEGIES: readonly Strategy[]
