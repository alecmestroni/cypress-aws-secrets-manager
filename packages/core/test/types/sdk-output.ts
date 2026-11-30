// A test compiles this file with exactOptionalPropertyTypes: the result type fits the AWS SDK type both ways.
import type { UpdateSecretCommandOutput as SdkOutput } from '@aws-sdk/client-secrets-manager'
import type { UpdateSecretCommandOutput } from '../..'

declare const sdk: SdkOutput
declare const core: UpdateSecretCommandOutput
export const fromSdk: UpdateSecretCommandOutput = sdk
export const fromCore: SdkOutput = core
