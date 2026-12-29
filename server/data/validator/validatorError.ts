import LoggableError from '../../utils/loggableError'

/**
 * What went wrong:
 * - unavailable: the validator could not be reached, did not answer in time, or failed. Try again later
 * - refused: the validator did not accept the website's token. A setting is wrong
 * - not-allowed: the validator would not take what was sent, for the reason in `detail`, such as an address that is not a
 *   secure web address, or a scheme ID that another draft has
 * - changed: the draft has changed since the person read it, or has been decided, so nothing was saved
 * - not-found: there is no such check or draft, for example because someone has just deleted it
 * - too-many: the person has asked for too many checks in the last hour. `retryAfterSeconds` says how long to wait
 * - unexpected: the validator answered in a way the website does not expect. A mistake in the website
 */
export type ValidatorErrorKind =
  'unavailable' | 'refused' | 'not-allowed' | 'changed' | 'not-found' | 'too-many' | 'unexpected'

const STATUS: Record<ValidatorErrorKind, number> = {
  unavailable: 503,
  refused: 500,
  'not-allowed': 400,
  changed: 409,
  'not-found': 404,
  'too-many': 429,
  unexpected: 500,
}

/**
 * Anything that goes wrong when calling the funding validator. Its message says what was called and the status, and
 * never holds the token or the address of a page, so it can be logged. `detail` is for the page, not the log.
 */
export default class ValidatorError extends LoggableError {
  readonly status: number

  constructor(
    readonly kind: ValidatorErrorKind,
    message: string,
    readonly detail?: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(message)
    this.name = 'ValidatorError'
    this.status = STATUS[kind]
  }
}
