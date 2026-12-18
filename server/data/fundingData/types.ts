import type { components, operations } from './apiTypes'

/**
 * Names for the funding data API's types. They come from apiTypes.ts, which is made from the API's own description,
 * openapi.json. See "The funding data API" in README.md for how to make it again when the API changes.
 */
type Schemas = components['schemas']

export type Scheme = Schemas['Scheme']
export type SchemeList = Schemas['SchemeList']
export type NewScheme = Schemas['NewScheme']
/**
 * openapi-typescript makes `origin` lose its `kind`, because the API's description joins a scheme and a choice of
 * origins with allOf. So it is put back here
 */
export type ChangedScheme = Omit<Schemas['ChangedScheme'], 'origin'> & { origin?: Schemas['Origin'] | null }
export type ChangeSet = Schemas['ChangeSet']
export type SchemeInSet = Schemas['SchemeInSet']
export type ChangeSetResult = Schemas['ChangeSetResult']
export type SchemeHistory = Schemas['SchemeHistory']
export type SchemeOrigins = Schemas['SchemeOrigins']
export type Lists = Schemas['Lists']
export type ProblemError = Schemas['ProblemError']

export type SchemeFilters = NonNullable<operations['listSchemes']['parameters']['query']>
export type OriginFilters = NonNullable<operations['listSchemeOrigins']['parameters']['query']>

/** A scheme with its version, which must be sent back to change it */
export interface VersionedScheme {
  scheme: Scheme
  version: number
}
