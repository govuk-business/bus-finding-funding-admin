import { suggestedByAi } from '../checks/display'
import type { Lists, Scheme } from '../data/fundingData/types'
import type { ProposedChange, ProposedItem } from '../data/validator/types'
import { fieldsFor, toForm, type FormValues } from '../schemes/form'

/**
 * A person's review of a proposed change, on the same form that changes a scheme. The form has the scheme as it is
 * published, with each value that the validator read clearly from the page put in its place. Nothing else is filled in:
 * what is unclear, or that the page no longer gives, is shown beside its question and stays as it is published. A blank
 * can say something in a published scheme, such as no deadline, so a page that has stopped saying it is not enough.
 */

/** The one clear value that code read from the page, or undefined. Never what an AI reader suggested */
function clearValue({ mark, values, problems }: ProposedItem): unknown {
  if (mark !== 'clear' || values.length !== 1 || problems.length || suggestedByAi(values[0])) return undefined
  return values[0].value ?? undefined
}

/** The published amount with the ends that the page gives. An end it does not give stays as it is published */
function amountWith(published: Scheme['amount'], read: unknown): Scheme['amount'] | undefined {
  const ends = Object.entries(read as object).filter(([, end]) => end !== null && end !== undefined)
  return ends.length ? { ...published, ...Object.fromEntries(ends) } : undefined
}

/** Whether the review asks about it. Not the type, which cannot change, nor when it was checked: that is today */
export const isAsked = (name: string, scheme: Scheme) =>
  name !== 'checkedOn' &&
  name !== 'sourceType' &&
  (name === 'areas' || name === 'amount' || fieldsFor(scheme.type).some(field => field.property === name))

/** The data items that are filled in from the page, with their values */
function filledIn(change: ProposedChange, scheme: Scheme): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(change.items ?? {})
      .filter(([name]) => isAsked(name, scheme))
      .map(([name, item]) => {
        const value = clearValue(item)
        return [name, name === 'amount' && value ? amountWith(scheme.amount, value) : value]
      })
      .filter(([, value]) => value !== undefined),
  )
}

export const isFilledIn = (change: ProposedChange, scheme: Scheme, name: string) => name in filledIn(change, scheme)

function dateIn(name: string, day: string): FormValues {
  const [year, month, date] = day.split('-')
  return { [`${name}-year`]: year, [`${name}-month`]: String(Number(month)), [`${name}-day`]: String(Number(date)) }
}

/** When its details were checked is not a question: it is the day the person decides */
export const checkedOn = (day: string) => dateIn('checkedOn', day)

export const statusCheckedOn = (day: string) => dateIn('statusCheckedOn', day)

/** What the form is given. How the scheme was found is not asked, so it is left out and the API keeps it */
export function reviewForm(change: ProposedChange, scheme: Scheme, lists: Lists, today: string): FormValues {
  const values = filledIn(change, scheme)
  if (values.status) values.statusCheckedOn = today
  return { ...toForm({ ...scheme, ...values } as Scheme, null, lists), ...checkedOn(today) }
}
