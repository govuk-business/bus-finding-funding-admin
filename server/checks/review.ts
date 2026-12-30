import type { Lists } from '../data/fundingData/types'
import type { Answers, Draft, DraftItem } from '../data/validator/types'
import {
  amountEntered,
  CHOOSE_TYPE,
  downTheForm,
  enteredFor,
  fieldsOf,
  idProblem,
  isChoice,
  isAsGiven,
  isNeeded,
  isSame,
  PROPERTIES,
  typeWith,
  valuesForEveryField,
  type FieldError,
  type FormValues,
} from '../schemes/form'
import { LABELS } from '../schemes/display'
import { answerShown, suggestedByAi } from './display'

/**
 * A person's review of a draft, on the same form that adds a scheme. A value the validator read clearly is filled in,
 * and stays as it was read unless the person changes it. Anything else they enter is an answer, kept by the validator
 * with the draft.
 *
 * In a published scheme some blanks say something: no closing date is no deadline, and no sectors is open to all. So
 * those are never assumed. The person gives a value, or ticks what the blank means. The same goes for anything the
 * validator marked unclear, which is never filled in: what the pages say is shown beside the question.
 *
 * What the validator's AI reader suggests is only ever shown beside the question. The validator never marks it clear,
 * and this never fills it in whatever its mark, so a draft cannot be approved until a person has answered for it.
 */

/** The blanks that say something in a published scheme, by the name of their tick box, with what each says */
const MEANINGS: Record<string, string> = {
  sectors: 'Open to every sector',
  purposes: 'Can be used for any purpose',
  businessStages: 'Open to businesses at any stage',
  legalStructures: 'Open to every type of organisation',
  areas: 'The whole of the UK',
  amountMin: 'No smallest amount',
  amountMax: 'No largest amount',
  closesOn: 'No deadline',
}

/** What a blank says anywhere else. Asked only where the validator found something unclear */
const NOT_KNOWN = 'Not known'

/** `sourceType` is not a data item the validator has */
const REVIEWED = PROPERTIES.filter(property => property !== 'sourceType')

type Amount = { min?: number | null; max?: number | null }
const ENDS = [
  { end: 'min', name: 'amountMin' },
  { end: 'max', name: 'amountMax' },
] as const

const isEmpty = (value: unknown) =>
  value === null || value === undefined || value === '' || (Array.isArray(value) && value.length === 0)

/** The value the validator's code read from the pages, or null unless it is clear. Never what its AI reader suggested */
const readValue = (item: DraftItem | undefined): unknown =>
  item?.mark === 'clear' ? (item.values.find(found => !suggestedByAi(found))?.value ?? null) : null

/** The day in the UK, as the API writes a date */
const dayInUk = (time: Date) => time.toLocaleDateString('en-CA', { timeZone: 'Europe/London' })

/**
 * What the form is given for a data item before anyone answers: what was read clearly, or else the suggested ID, or
 * today as the date the details were checked, because the person is checking them now. Once the draft is approved, it is the
 * day it was approved, however long it takes to publish. None of it is kept as an answer unless the person changes it, so it follows the pages, and the day
 */
function givenValue(draft: Draft, name: string): unknown {
  const read = readValue(draft.items[name])
  if (!isEmpty(read)) return read
  if (name === 'id') return draft.suggestedId ?? null
  if (name !== 'checkedOn') return null
  return dayInUk(draft.decision ? new Date(draft.decision.decidedAt) : new Date())
}

/** The value as it stands: the person's answer, or else what the form is given */
const currentValue = (draft: Draft, name: string): unknown =>
  draft.items[name]?.answered ? draft.items[name].correction : givenValue(draft, name)

const valuesOf = (draft: Draft, value: (draft: Draft, name: string) => unknown): Record<string, unknown> =>
  Object.fromEntries(['id', 'type', 'amount', ...REVIEWED].map(name => [name, value(draft, name)]))

/** The blanks a person has to confirm, by the name of the question, with what each says */
function blanksToConfirm(draft: Draft): Record<string, string> {
  const unclear = REVIEWED.filter(property => draft.items[property]?.mark === 'unclear' && !isNeeded(property))
  return { ...Object.fromEntries(unclear.map(property => [property, NOT_KNOWN])), ...MEANINGS }
}

/** The tick boxes to show for blanks, by the name of the question. A question with choices has "Not known" as one */
export function blankBoxes(draft: Draft): Record<string, { text: string; label: string }> {
  const labels: Record<string, string> = { amountMin: 'Smallest amount', amountMax: 'Largest amount' }
  return Object.fromEntries(
    Object.entries(blanksToConfirm(draft))
      .filter(([name]) => !isChoice(name))
      .map(([name, text]) => [name, { text, label: labels[name] ?? labelOf(name) }]),
  )
}

/** The questions to look at first, down the form */
export function unclearQuestions(draft: Draft): Array<{ href: string; text: string }> {
  const type = String(currentValue(draft, 'type') ?? '')
  return ['type', ...REVIEWED, 'amount']
    .filter(property => draft.items[property]?.mark === 'unclear' && (!type || isForType(property, type)))
    .map(property => ({ href: property === 'amount' ? '#amountMin' : hrefOf(property), text: labelOf(property) }))
    .sort(downTheForm)
}

/** The answers saved with the draft that are not what the person entered, such as someone else's */
export function savedDifferently(
  draft: Draft,
  answers: Answers,
  lists: Lists,
): Array<{ label: string; lines: string[] }> {
  return ['id', 'type', ...REVIEWED, 'amount']
    .filter(property => draft.items[property]?.answered)
    .map(property => ({
      label: labelOf(property),
      lines: answerShown(property, draft.items[property].correction, lists),
      entered: property in answers ? answerShown(property, answers[property], lists) : undefined,
    }))
    .filter(({ lines, entered }) => lines.join('\n') !== entered?.join('\n'))
    .map(({ label, lines }) => ({ label, lines }))
}

const isForType = (property: string, type: string) => !typeWith(property) || typeWith(property) === type

export const hrefOf = (property: string) => {
  if (property === 'areas') return '#countries'
  return ['statusCheckedOn', 'checkedOn', 'reviewBy', 'closesOn'].includes(property)
    ? `#${property}-day`
    : `#${property}`
}

const labelOf = (property: string) => (property === 'id' ? 'ID' : (LABELS[property] ?? property))

/** The form as it stands for a draft, with `blank` holding the boxes that are ticked */
export function reviewValues(draft: Draft, lists: Lists): FormValues {
  const amount = draft.items.amount?.answered ? (draft.items.amount.correction as Amount | null) : undefined
  const toConfirm = Object.keys(blanksToConfirm(draft))
  const leftBlank = (name: string) => Boolean(draft.items[name]?.answered && isEmpty(draft.items[name].correction))
  const form: FormValues = {
    ...valuesForEveryField(valuesOf(draft, currentValue), lists),
    blank: [
      ...toConfirm.filter(leftBlank),
      ...ENDS.filter(({ end }) => amount === null || amount?.[end] === null).map(({ name }) => name),
    ],
  }
  // "Not known" is not chosen for a person where what was found is unclear
  toConfirm
    .filter(name => isChoice(name) && !draft.items[name]?.answered)
    .forEach(name => {
      delete form[name]
    })
  return form
}

export interface FromReview {
  answers: Answers
  errors: FieldError[]
}

const listOf = (value: string | string[] | undefined) => (Array.isArray(value) ? value : [value ?? '']).filter(Boolean)
const textOf = (value: string | string[] | undefined) =>
  (Array.isArray(value) ? (value[0] ?? '') : (value ?? '')).trim()

/**
 * The person's answers so far, from the form. What is still to be answered is not an error, so that a review can be left
 * part way: see `stillNeeded`. What cannot be kept is: a date that is not one, or a value and its blank together
 */
export function answersFrom(sent: FormValues, draft: Draft, lists: Lists): FromReview {
  const errors: FieldError[] = []
  const answers: Answers = {}
  // Without any answers, to tell what the person has changed
  const given = valuesForEveryField(valuesOf(draft, givenValue), lists)
  // "Not known" is a tick box, or one of the choices
  const ticked = new Set([
    ...listOf(sent.blank),
    ...REVIEWED.filter(property => isChoice(property) && sent[property] === ''),
  ])
  const offered = blanksToConfirm(draft)

  const both = (name: string, label: string, href: string) =>
    errors.push({ href, text: `${label}: give a value or tick “${offered[name]}”, not both` })
  const taken = (name: string, label: string, href: string) =>
    errors.push({ href, text: `${label}: give a value, or tick “${offered[name]}”` })

  const id = textOf(sent.id)
  if (id) {
    const problem = idProblem(id)
    if (problem) errors.push({ href: '#id', text: problem })
    else if (id !== givenValue(draft, 'id')) answers.id = id
  }
  const type = textOf(sent.type)
  if (type && !lists.fundingTypes.some(item => item.code === type)) {
    errors.push({ href: '#type', text: CHOOSE_TYPE })
  } else if (type && type !== readValue(draft.items.type)) {
    answers.type = type
  }

  // Details for another type of scheme are not kept
  REVIEWED.filter(property => !type || isForType(property, type)).forEach(property => {
    const { value, error } = enteredFor(property, sent, lists)
    const wasGiven = !isEmpty(givenValue(draft, property))
    if (error) {
      errors.push(error)
    } else if (!isEmpty(value)) {
      if (ticked.has(property) && offered[property]) both(property, labelOf(property), hrefOf(property))
      else if (!wasGiven || !isAsGiven(property, sent, given)) answers[property] = value
    } else if (ticked.has(property) && offered[property]) {
      answers[property] = null
    } else if (wasGiven && offered[property]) {
      taken(property, labelOf(property), hrefOf(property))
    } else if (wasGiven) {
      // Taken away. If every scheme needs it, it is still to be answered
      answers[property] = null
    }
  })

  const entered = amountEntered(sent)
  const read = (readValue(draft.items.amount) ?? {}) as Amount
  const amount: Amount = {}
  errors.push(...entered.errors)
  if (!entered.errors.length) {
    ENDS.forEach(({ end, name }) => {
      const label = end === 'min' ? 'Smallest amount' : 'Largest amount'
      if (entered[end] !== null && ticked.has(name)) both(name, label, `#${name}`)
      else if (entered[end] !== null) amount[end] = entered[end]
      else if (ticked.has(name)) amount[end] = null
      else if (read[end] != null) taken(name, label, `#${name}`)
    })
    // A blank that was ticked is always an answer, as what was read never says that there is no limit
    const asRead = ENDS.every(({ end }) =>
      amount[end] === undefined ? read[end] == null : amount[end] !== null && amount[end] === read[end],
    )
    if (Object.keys(amount).length && !asRead) answers.amount = amount
  }
  return { answers, errors: errors.sort(downTheForm) }
}

/**
 * The form for a draft that changed while the person was working on it. Each question they changed stays as they left it.
 * The others are as the draft has them now, so that a page that was added, or someone else's answers, are not undone by
 * a question nobody touched.
 *
 * @param given what the form was given when it was opened. Without it, everything entered is kept
 */
export function formForLatest(
  sent: FormValues,
  given: FormValues | undefined,
  latest: Draft,
  lists: Lists,
): FormValues {
  if (!given) return sent
  const now = reviewValues(latest, lists)
  const form: FormValues = {}
  const blank: string[] = []
  const take = (name: string, fields: string[]) => {
    const ticked = (values: FormValues) => listOf(values.blank).includes(name)
    // "Not known" and no choice at all are different. A question that every scheme needs has no "Not known"
    const chosen = isChoice(name) && !isNeeded(name) && sent[name] !== given[name]
    const changed = chosen || ticked(sent) !== ticked(given) || !isSame(sent, given, fields)
    const from = changed ? sent : now
    fields
      .filter(field => from[field] !== undefined)
      .forEach(field => {
        form[field] = from[field]
      })
    if (ticked(from)) blank.push(name)
  }
  ;['id', 'type', 'amountMin', 'amountMax'].forEach(name => take(name, [name]))
  REVIEWED.forEach(property => take(property, fieldsOf(property)))
  return { ...form, blank }
}

export interface Needed extends FieldError {
  /** The data item, as the API names it */
  property: string
}

/** What must still be answered before the draft can be approved, unclear ones first, then down the form */
export function stillNeeded(draft: Draft, lists: Lists): Needed[] {
  const needed: Array<Needed & { unclear: boolean }> = []
  const add = (property: string, href: string, text: string) =>
    needed.push({ property, href, text, unclear: draft.items[property]?.mark === 'unclear' })
  const offered = blanksToConfirm(draft)

  const id = currentValue(draft, 'id')
  const problem = idProblem(typeof id === 'string' ? id : '')
  if (problem) add('id', '#id', problem)
  const type = currentValue(draft, 'type')
  if (isEmpty(type)) add('type', '#type', CHOOSE_TYPE)

  REVIEWED.filter(property => isForType(property, String(type ?? ''))).forEach(property => {
    const item = draft.items[property]
    if (!isEmpty(currentValue(draft, property))) return
    if (isNeeded(property)) add(property, hrefOf(property), enteredFor(property, {}, lists, true).error!.text)
    else if (offered[property] && !item?.answered) {
      const how = isChoice(property) ? 'choose one, or' : 'give a value, or tick'
      add(property, hrefOf(property), `${labelOf(property)}: ${how} “${offered[property]}”`)
    }
  })

  const amount = currentValue(draft, 'amount') as Amount | null
  const answered = Boolean(draft.items.amount?.answered)
  ENDS.forEach(({ end, name }) => {
    // Answered with nothing at all, neither end has a limit
    const settled = amount?.[end] != null || (answered && (amount === null || amount[end] === null))
    const label = end === 'min' ? 'Smallest amount' : 'Largest amount'
    if (!settled) add('amount', `#${name}`, `${label}: give a value, or tick “${offered[name]}”`)
  })

  return needed
    .sort((a, b) => Number(b.unclear) - Number(a.unclear) || downTheForm(a, b))
    .map(({ property, href, text }) => ({ property, href, text }))
}

/** The scheme as it stands, in the funding data API's format, with only what the form asks about */
export function schemeFrom(draft: Draft): Record<string, unknown> {
  const type = String(currentValue(draft, 'type') ?? '')
  const scheme: Record<string, unknown> = { id: currentValue(draft, 'id'), type }
  REVIEWED.filter(property => isForType(property, type)).forEach(property => {
    const value = currentValue(draft, property)
    if (!isEmpty(value)) scheme[property] = value
  })
  const amount = currentValue(draft, 'amount') as Amount | null
  const ends = ENDS.filter(({ end }) => amount?.[end] != null).map(({ end }) => [end, amount![end]])
  if (ends.length) scheme.amount = Object.fromEntries(ends)
  return scheme
}
