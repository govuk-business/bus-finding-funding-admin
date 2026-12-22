import isSecureAddress from '../../checks/addresses'
import type { Validator } from './validator'
import ValidatorError from './validatorError'
import type { Check, CheckList, Draft } from './types'

/**
 * A made-up funding validator for the tests. It keeps the checks asked for, newest first, and the drafts it is given.
 * `failWith` makes every call fail.
 */
export default class FakeValidator implements Validator {
  readonly checks: Check[] = []

  readonly drafts = new Map<string, Draft>()

  failWith?: ValidatorError

  private next = 1

  async askForCheck(address: string, requestedBy: string): Promise<Check> {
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
    this.checks.unshift(check)
    return check
  }

  async listChecks(): Promise<CheckList> {
    this.failIfAsked()
    return { checks: [...this.checks] }
  }

  async getCheck(id: string): Promise<Check | undefined> {
    this.failIfAsked()
    return this.checks.find(check => check.id === id)
  }

  async getDraft(id: string): Promise<Draft | undefined> {
    this.failIfAsked()
    return this.drafts.get(id)
  }

  private failIfAsked() {
    if (this.failWith) {
      throw this.failWith
    }
  }
}
