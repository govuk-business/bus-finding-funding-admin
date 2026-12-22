import type { Check, CheckList, Draft } from './types'

/**
 * Everything the website can ask of the funding validator. Pages reach it only through this. ValidatorApi is the real
 * validator, and FakeValidator a made-up one for the tests. Where the website has not been told where the validator is,
 * there is none, and the website offers no checks.
 *
 * A failure is a ValidatorError, whose `kind` says what went wrong.
 */
export interface Validator {
  /**
   * Asks for a page to be checked, for the person with this staff reference. If the address is already waiting or being
   * checked, that check is given instead
   */
  askForCheck(address: string, requestedBy: string): Promise<Check>
  /** The latest checks, newest first */
  listChecks(): Promise<CheckList>
  /** The check, or undefined if there is none with that ID */
  getCheck(id: string): Promise<Check | undefined>
  /** The draft, or undefined if there is none with that ID */
  getDraft(id: string): Promise<Draft | undefined>
}
