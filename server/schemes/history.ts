import type { components } from '../data/fundingData/apiTypes'
import type { Lists, SchemeHistory } from '../data/fundingData/types'
import { dateTimeShown, differences, schemeRows, type Difference, type Row } from './display'

type Version = components['schemas']['SchemeVersion']

/** The services that change schemes, by the name in their token */
const SERVICES: Record<string, string> = {
  'funding-admin': 'Funding admin',
  'find-funding': 'Find funding',
}

const CHANGES: Record<Version['change'], string> = {
  loaded: 'Loaded into the database',
  added: 'Added',
  changed: 'Changed',
  closed: 'Closed',
}

const NOT_RECORDED = 'Not recorded'

/** One version of a scheme, as the history page shows it */
export interface VersionShown {
  version: number
  change: string
  when: string
  service: string
  person: string
  inASet: boolean
  /** What changed from the version before, as it is shown. Not given for the first version */
  differences?: Difference[]
  /** The whole scheme after the change */
  rows: Row[]
}

/** The scheme's values, with how it was found, which the API holds but does not publish */
const valuesOf = (version: Version) =>
  ({ ...version.scheme, sourceType: version.sourceType }) as Record<string, unknown>

/**
 * What changed between two versions, as a person sees it. A value held in a different way that is shown the same, such
 * as an empty list and none, is not a change
 */
function changesBetween(older: Version, newer: Version, lists: Lists): Difference[] {
  const before = valuesOf(older)
  const after = valuesOf(newer)
  const properties = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(property => property !== 'id')
  return differences(before, after, properties, lists).filter(
    difference => JSON.stringify(difference.before) !== JSON.stringify(difference.after),
  )
}

function versionShown(version: Version, older: Version | undefined, lists: Lists): VersionShown {
  return {
    version: version.version,
    change: CHANGES[version.change] ?? version.change,
    when: dateTimeShown(version.changedAt),
    service: version.service ? (SERVICES[version.service] ?? version.service) : NOT_RECORDED,
    person: version.person ?? NOT_RECORDED,
    inASet: Boolean(version.changeSetId),
    differences: older ? changesBetween(older, version, lists) : undefined,
    rows: schemeRows(version.scheme, lists),
  }
}

/**
 * Each version of a scheme, newest first, as the API gives them. Each is compared with the one before it in time, which
 * is the next one in the list. Who checked the scheme is never shown
 */
export function historyShown(history: SchemeHistory, lists: Lists): VersionShown[] {
  return history.versions.map((version, place) => versionShown(version, history.versions[place + 1], lists))
}
