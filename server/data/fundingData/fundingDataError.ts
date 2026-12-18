import LoggableError from '../../utils/loggableError'
import type { ProblemError } from './types'

/**
 * What went wrong:
 * - unavailable: the API could not be reached, did not answer in time, or failed. Try again later
 * - refused: the API did not accept the website's token. A setting is wrong
 * - problems: the API found problems with what was sent. `problems` lists them
 * - changed: a scheme has changed since it was read. Read it again. `problems` names each scheme
 * - exists: there is already a scheme with that ID
 * - not-found: there is no scheme with that ID
 * - unexpected: the API answered in a way the website does not expect. A mistake in the website
 */
export type FundingDataErrorKind =
  'unavailable' | 'refused' | 'problems' | 'changed' | 'exists' | 'not-found' | 'unexpected'

/** One problem the API found, in a form a page can show against a scheme or a field */
export interface Problem {
  /** The scheme it is about, in a set of changes */
  schemeId?: string
  /** Where it is in what was sent, such as 3 for the fourth scheme of a set */
  index?: number
  /** The field, such as "amount.min", if it is about one */
  field?: string
  /** The API's code for the problem, such as "required" */
  code: string
  /** What is wrong, as the API says it */
  message: string
}

const STATUS: Record<FundingDataErrorKind, number> = {
  unavailable: 503,
  refused: 500,
  problems: 400,
  changed: 409,
  exists: 409,
  'not-found': 404,
  unexpected: 500,
}

/** Turns the API's pointer, such as /changes/3/scheme/amount/min, into the scheme's place and the field */
export function problemFrom(error: ProblemError): Problem {
  const parts = (error.pointer ?? '').split('/').slice(1)
  const inSet = parts[0] === 'changes' && /^\d+$/.test(parts[1] ?? '')
  const fieldParts = inSet ? parts.slice(parts[2] === 'scheme' ? 3 : 2) : parts
  return {
    ...(error.schemeId ? { schemeId: error.schemeId } : {}),
    ...(inSet ? { index: Number(parts[1]) } : {}),
    ...(fieldParts.length > 0 ? { field: fieldParts.join('.') } : {}),
    code: error.code,
    message: typeof error.detail === 'string' ? error.detail : 'There is a problem',
  }
}

/**
 * Anything that goes wrong when calling the funding data API. Its message says what was called and the status, and
 * never holds the token or anything that was sent, so it can be logged. The problems are for the page, not the log.
 */
export default class FundingDataError extends LoggableError {
  readonly status: number

  constructor(
    readonly kind: FundingDataErrorKind,
    message: string,
    readonly problems: Problem[] = [],
  ) {
    super(message)
    this.name = 'FundingDataError'
    this.status = STATUS[kind]
  }
}
