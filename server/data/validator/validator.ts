import type { Answers, Check, CheckGroupList, Draft, ProposedChange, ProposedChangeSummary } from './types'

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
   * checked, that check is given instead. With a draft, the page is added to it
   */
  askForCheck(address: string, requestedBy: string, draftId?: string): Promise<Check>
  /**
   * One page of the checks, with those for one draft together. The group last asked for a check is first, and the first
   * page is 1. A search finds the whole group by part of any of its addresses or of its scheme's name, and an empty one
   * finds every group
   */
  listChecksByDraft(search: string, page: number): Promise<CheckGroupList>
  /** The check, or undefined if there is none with that ID */
  getCheck(id: string): Promise<Check | undefined>
  /** The draft, or undefined if there is none with that ID */
  getDraft(id: string): Promise<Draft | undefined>
  /**
   * Keeps everything a person has answered about a draft so far, in place of any earlier answers. Fails with `changed` if
   * the draft is no longer at this version, or is not waiting for review
   */
  saveAnswers(id: string, version: number, answers: Answers): Promise<void>
  /**
   * Records that the person with this staff reference has approved a draft, to be published with this scheme ID. It comes
   * before the scheme is sent to the funding data API, and nothing about the draft can change after it. Fails with
   * `changed` as saveAnswers does, and with `not-allowed` if another draft has the ID. Gives the draft's new version, which
   * says which approval it is
   */
  approveDraft(id: string, version: number, schemeId: string, decidedBy: string): Promise<number>
  /**
   * Records that the funding data API has the scheme. Saying so again changes nothing. `version` is the draft's since it
   * was approved
   */
  draftPublished(id: string, version: number): Promise<void>
  /**
   * Records that the funding data API refused the scheme, so that the draft is waiting for review again. Only for when it
   * is known not to have it. `version` is the draft's since it was approved. Fails with `changed` if the draft is not being
   * published, or has been approved again since
   */
  draftNotPublished(id: string, version: number): Promise<void>
  /** Records that the person with this staff reference has rejected a draft, and why. Fails as saveAnswers does */
  rejectDraft(id: string, version: number, reason: string, decidedBy: string): Promise<void>
  /**
   * Deletes a check whose page could not be read. It cannot be undone. Says whether this deleted it: false if it was
   * already gone. Fails with `not-allowed` if the check has not ended or its page was read
   */
  deleteCheck(id: string): Promise<boolean>
  /**
   * Deletes a draft, with its checks and the copies of its pages. It cannot be undone. Says whether this deleted it, as
   * deleteCheck does. Fails with `not-allowed` if it has been approved, or a page is still being checked for it
   */
  deleteDraft(id: string): Promise<boolean>
  /** The changes to published schemes that are waiting for review, the one found first at the top */
  listProposedChanges(): Promise<ProposedChangeSummary[]>
  /** The proposed change, or undefined if there is none with that ID */
  getProposedChange(id: string): Promise<ProposedChange | undefined>
  /**
   * Records that the person with this staff reference has approved a proposed change, once the scheme is changed in the
   * funding data API. Saying so again changes nothing. Fails with `changed` if the proposal is no longer at this version,
   * or is not waiting for review
   */
  approveProposedChange(id: string, version: number, decidedBy: string): Promise<void>
  /** Records that the person with this staff reference has rejected a proposed change, and why. Fails in the same way */
  rejectProposedChange(id: string, version: number, reason: string, decidedBy: string): Promise<void>
}
