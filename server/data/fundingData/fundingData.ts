import type {
  ChangedScheme,
  ChangeSet,
  ChangeSetResult,
  Lists,
  NewScheme,
  OriginFilters,
  Scheme,
  SchemeFilters,
  SchemeHistory,
  SchemeList,
  SchemeOrigins,
  VersionedScheme,
} from './types'

/**
 * Everything the website can ask of the funding data API. Pages reach the API only through this, so that the token,
 * the person who made a change and the handling of errors are in one place. FundingDataApi is the real API, and
 * FakeFundingData is a made-up one for the tests and for a laptop.
 *
 * A failure is a FundingDataError, whose `kind` says what went wrong.
 */
export interface FundingData {
  listSchemes(filters?: SchemeFilters): Promise<SchemeList>
  /** The scheme and its version, or undefined if there is none with that ID */
  getScheme(id: string): Promise<VersionedScheme | undefined>
  /** The scheme's history, or undefined if there is none with that ID */
  getSchemeHistory(id: string): Promise<SchemeHistory | undefined>
  listSchemeOrigins(filters?: OriginFilters): Promise<SchemeOrigins>
  /** The allowed values, such as the sectors and the types of funding */
  getLists(): Promise<Lists>
  addScheme(scheme: NewScheme): Promise<VersionedScheme>
  /**
   * Changes or closes a scheme. `version` is the one it had when it was read. The API does not give the new version, so
   * read the scheme again before changing it again
   */
  changeScheme(id: string, scheme: ChangedScheme, version: number): Promise<Scheme>
  /** Checks a set of changes, or saves it in full or not at all, depending on its `mode` */
  sendChangeSet(changeSet: ChangeSet): Promise<ChangeSetResult>
}
