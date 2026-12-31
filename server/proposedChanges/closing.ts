import type { Scheme, Lists } from '../data/fundingData/types'
import isSecureAddress from '../checks/addresses'
import type { ProposedChange } from '../data/validator/types'
import { enteredFor, type FieldError, type FormValues } from '../schemes/form'

/**
 * A person's decision about a scheme whose page has gone or whose closing date has passed: that it has closed, or that it
 * is still open. Nothing is chosen for them.
 */

const CLOSED = ['closed-cyclical', 'closed-permanent']

export const isClosed = ({ status }: Scheme) => CLOSED.includes(status)

export const isToClose = ({ reasons }: Pick<ProposedChange, 'reasons'>) =>
  reasons.includes('page-gone') || reasons.includes('closing-date-passed')

/** The questions that "still open" asks, for the reasons there are */
export const asksDate = ({ reasons }: ProposedChange) => reasons.includes('closing-date-passed')
export const asksPage = ({ reasons }: ProposedChange) => reasons.includes('page-gone')

const DATE = ['closesOn-day', 'closesOn-month', 'closesOn-year']

const textOf = (value: unknown) => (typeof value === 'string' ? value.trim() : '')

/** What the person entered, whether or not it is asked */
export const decisionIn = (body: Record<string, unknown>): Record<string, string> =>
  Object.fromEntries(['decision', 'url', ...DATE].map(name => [name, textOf(body[name])]))

/** Whether two addresses are for the same page. The part after a # is a place on the page */
function isSamePage(one: string, other: string) {
  if (!URL.canParse(one) || !URL.canParse(other)) return one === other
  const [first, second] = [new URL(one), new URL(other)]
  first.hash = ''
  second.hash = ''
  return first.href === second.href
}

/** What is wrong with the decision, for the page to show */
export function decisionErrors(change: ProposedChange, entered: FormValues, lists: Lists, today: string): FieldError[] {
  if (CLOSED.includes(entered.decision as string)) return []
  if (entered.decision !== 'open') return [{ href: '#decision', text: 'Choose whether the scheme has closed' }]
  const errors: FieldError[] = []
  if (asksDate(change)) {
    const { value, error } = enteredFor('closesOn', entered, lists)
    if (error)
      errors.push({ href: '#closesOn-day', text: 'The new closing date must be a real date, such as 27 3 2027' })
    else if (typeof value === 'string' && value < today) {
      errors.push({ href: '#closesOn-day', text: 'The new closing date must be today or later' })
    }
  }
  if (asksPage(change)) {
    const url = entered.url as string
    if (!url) errors.push({ href: '#url', text: 'Enter the address of the scheme’s new web page' })
    else if (!isSecureAddress(url)) errors.push({ href: '#url', text: 'The new web page must start with https://' })
    else if (isSamePage(url, change.address)) {
      errors.push({
        href: '#url',
        text: 'This is the page that has gone. Enter a new one. If the page is working again, reject the change instead',
      })
    }
  }
  return errors
}

/**
 * The review's form with the decision in it. The status was checked today, whichever it is. If the scheme is still open,
 * the status stays as it is published, whatever the page says
 */
export function withDecision(
  change: ProposedChange,
  scheme: Scheme,
  form: FormValues,
  entered: Record<string, string>,
  checked: FormValues,
): FormValues {
  const values = { ...form, ...checked }
  if (entered.decision !== 'open') return { ...values, status: entered.decision }
  const date = Object.fromEntries(DATE.map(name => [name, entered[name]]))
  return {
    ...values,
    status: scheme.status,
    ...(asksDate(change) ? date : {}),
    ...(asksPage(change) ? { url: entered.url } : {}),
  }
}

/** A closing date that the page now gives, for the new one if the scheme is still open */
export const dateFrom = (form: FormValues): Record<string, string> =>
  Object.fromEntries(DATE.map(name => [name, textOf(form[name])]))
