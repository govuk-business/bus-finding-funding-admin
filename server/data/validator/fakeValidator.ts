import isSecureAddress from '../../checks/addresses'
import { draftName } from '../../checks/display'
import type { Validator } from './validator'
import ValidatorError from './validatorError'
import type {
  Answers,
  Check,
  CheckGroup,
  CheckGroupList,
  Draft,
  ProposedChange,
  ProposedChangeState,
  ProposedChangeSummary,
} from './types'

/** The most groups on one page of the list, as in the validator */
export const PAGE_SIZE = 25

/**
 * A made-up funding validator for the tests. It keeps the checks asked for, newest first, and the drafts it is given.
 * `failWith` makes every call fail.
 */
export default class FakeValidator implements Validator {
  readonly checks: Check[] = []

  readonly drafts = new Map<string, Draft>()

  readonly proposedChanges = new Map<string, ProposedChange>()

  failWith?: ValidatorError

  private next = 1

  /** What was recorded about drafts, in order, such as "approve" */
  readonly decisions: string[] = []

  async askForCheck(address: string, requestedBy: string, draftId?: string): Promise<Check> {
    this.failIfAsked()
    if (!isSecureAddress(address)) {
      throw new ValidatorError(
        'not-allowed',
        'The funding validator returned 400',
        'The address must start with https://',
      )
    }
    const underWay = this.checks.find(
      check => check.address === address && (check.state === 'waiting' || check.state === 'being-checked'),
    )
    if (underWay) {
      return underWay
    }
    const id = `00000000-0000-4000-8000-${String(this.next).padStart(12, '0')}`
    this.next += 1
    const check: Check = { id, address, state: 'waiting', requestedBy, requestedAt: new Date().toISOString() }
    if (draftId) check.draftId = draftId
    this.checks.unshift(check)
    return check
  }

  async listChecksByDraft(search: string, page: number): Promise<CheckGroupList> {
    this.failIfAsked()
    if (!(page >= 1) || search.includes('\0')) {
      throw new ValidatorError('not-allowed', 'The funding validator returned 400')
    }
    const wanted = search.toLowerCase()
    const groups = new Map<string, CheckGroup>()
    this.checks
      .map(check => this.withDraft(check))
      .forEach(check => {
        const { draftId, draftState, schemeName } = check
        const group = groups.get(draftId ?? check.id) ?? { draftId, draftState, schemeName, checks: [] }
        // They are kept newest first, and are oldest first in a group
        group.checks.unshift(check)
        groups.set(draftId ?? check.id, group)
      })
    const found = [...groups.values()].filter(({ schemeName, checks }) =>
      [schemeName, ...checks.map(check => check.address)].some(text => text?.toLowerCase().includes(wanted)),
    )
    return {
      groups: found.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
      total: found.length,
      pages: Math.ceil(found.length / PAGE_SIZE),
    }
  }

  async getCheck(id: string): Promise<Check | undefined> {
    this.failIfAsked()
    const found = this.checks.find(check => check.id === id)
    return found && this.withDraft(found)
  }

  private withDraft(check: Check): Check {
    const draft = check.draftId ? this.drafts.get(check.draftId) : undefined
    return draft ? { ...check, draftState: draft.state, schemeName: draftName(draft) } : check
  }

  async getDraft(id: string): Promise<Draft | undefined> {
    this.failIfAsked()
    return this.drafts.get(id)
  }

  async saveAnswers(id: string, version: number, answers: Answers): Promise<void> {
    const draft = this.draftToChange(id, 'waiting-for-review', version)
    const items = Object.entries(draft.items).map(([name, item]) => [
      name,
      { ...item, answered: name in answers, correction: answers[name] ?? null },
    ])
    this.drafts.set(id, { ...draft, version: version + 1, items: Object.fromEntries(items) })
  }

  async approveDraft(id: string, version: number, schemeId: string, decidedBy: string): Promise<number> {
    const draft = this.draftToChange(id, 'waiting-for-review', version)
    if ([...this.drafts.values()].some(other => other.decision?.schemeId === schemeId)) {
      const detail = 'Another draft has been approved with this ID. Choose another ID'
      throw new ValidatorError('not-allowed', 'The funding validator returned 400', detail)
    }
    this.decide(draft, 'approve', 'being-published', { decidedBy, decidedAt: '2026-12-23T10:00:00Z', schemeId })
    return version + 1
  }

  async draftPublished(id: string, version: number): Promise<void> {
    this.failIfAsked()
    if (this.drafts.get(id)?.state === 'approved') return
    const draft = this.draftToChange(id, 'being-published', version)
    this.decide(draft, 'published', 'approved', draft.decision!)
  }

  async draftNotPublished(id: string, version: number): Promise<void> {
    this.decide(this.draftToChange(id, 'being-published', version), 'not-published', 'waiting-for-review', null)
  }

  async rejectDraft(id: string, version: number, reason: string, decidedBy: string): Promise<void> {
    const draft = this.draftToChange(id, 'waiting-for-review', version)
    this.decide(draft, 'reject', 'rejected', { decidedBy, decidedAt: '2026-12-23T10:00:00Z', reason })
  }

  async deleteCheck(id: string): Promise<boolean> {
    this.failIfAsked()
    const check = this.checks.find(one => one.id === id)
    if (check && check.state !== 'could-not-be-checked') {
      const detail = 'Only a check whose page could not be read can be deleted'
      throw new ValidatorError('not-allowed', 'The funding validator returned 409', detail)
    }
    this.removeChecks(one => one.id === id)
    return check !== undefined
  }

  async deleteDraft(id: string): Promise<boolean> {
    this.failIfAsked()
    if (['being-published', 'approved'].includes(this.drafts.get(id)?.state ?? '')) {
      const detail = 'A draft that has been approved cannot be deleted'
      throw new ValidatorError('not-allowed', 'The funding validator returned 409', detail)
    }
    if (this.checks.some(check => check.draftId === id && ['waiting', 'being-checked'].includes(check.state))) {
      const detail = 'A page is still being checked for the draft'
      throw new ValidatorError('not-allowed', 'The funding validator returned 409', detail)
    }
    this.removeChecks(check => check.draftId === id)
    return this.drafts.delete(id)
  }

  async listProposedChanges(): Promise<ProposedChangeSummary[]> {
    this.failIfAsked()
    return [...this.proposedChanges.values()]
      .filter(change => change.state === 'waiting-for-review')
      .map(({ id, schemeId, schemeName, address, reasons, closingDatePassed, items, ...rest }) => ({
        ...{ id, schemeId, schemeName, address, reasons, closingDatePassed },
        ...{ foundAt: rest.foundAt, updatedAt: rest.updatedAt, outOfDate: rest.outOfDate },
        items: Object.keys(items ?? {}),
      }))
  }

  async getProposedChange(id: string): Promise<ProposedChange | undefined> {
    this.failIfAsked()
    return this.proposedChanges.get(id)
  }

  async approveProposedChange(id: string, version: number, decidedBy: string): Promise<void> {
    this.failIfAsked()
    if (this.proposedChanges.get(id)?.state === 'approved') return
    this.decideProposedChange(id, version, 'approved', { decidedBy, decidedAt: '2026-12-30T10:00:00Z', reason: null })
  }

  async rejectProposedChange(id: string, version: number, reason: string, decidedBy: string): Promise<void> {
    this.failIfAsked()
    this.decideProposedChange(id, version, 'rejected', { decidedBy, decidedAt: '2026-12-30T10:00:00Z', reason })
  }

  private decideProposedChange(
    id: string,
    version: number,
    state: ProposedChangeState,
    decision: ProposedChange['decision'],
  ) {
    const change = this.proposedChanges.get(id)
    if (!change) {
      throw new ValidatorError('not-found', 'The funding validator returned 404')
    }
    if (change.state !== 'waiting-for-review' || change.version !== version) {
      throw new ValidatorError('changed', 'The funding validator returned 409')
    }
    this.proposedChanges.set(id, { ...change, version: version + 1, state, decision, outOfDate: null })
  }

  private removeChecks(gone: (check: Check) => boolean) {
    const kept = this.checks.filter(check => !gone(check))
    this.checks.splice(0, this.checks.length, ...kept)
  }

  private draftToChange(id: string, state: Draft['state'], version: number): Draft {
    this.failIfAsked()
    const draft = this.drafts.get(id)
    if (!draft) {
      throw new ValidatorError('not-found', 'The funding validator returned 404')
    }
    if (draft.state !== state || draft.version !== version) {
      throw new ValidatorError('changed', 'The funding validator returned 409')
    }
    return draft
  }

  private decide(draft: Draft, what: string, state: Draft['state'], decision: Draft['decision']) {
    this.decisions.push(what)
    // Like the validator, with nothing more to compare once a person has decided
    const compared = decision ? { likelyMatches: null, rejectedBefore: null } : {}
    this.drafts.set(draft.id, { ...draft, ...compared, version: draft.version + 1, state, decision })
  }

  private failIfAsked() {
    if (this.failWith) {
      throw this.failWith
    }
  }
}
