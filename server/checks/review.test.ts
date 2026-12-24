import { exampleLists } from '../data/fundingData/exampleData'
import type { Answers, Draft, DraftItem, Mark } from '../data/validator/types'
import type { FormValues } from '../schemes/form'
import {
  answersFrom,
  blankBoxes,
  formForLatest,
  reviewValues,
  savedDifferently,
  schemeFrom,
  stillNeeded,
  unclearQuestions,
} from './review'

const lists = exampleLists()

const item = (mark: Mark, value?: unknown): DraftItem => ({
  mark,
  values: value === undefined ? [] : [{ value, asRead: String(value), evidence: [] }],
  problems: [],
  correction: null,
  answered: false,
})
const undecided = item('for-person-to-decide')
const notSaid = item('page-does-not-say')

/** A draft of a grant with everything a scheme needs read clearly, but for the changes given */
function aDraft(changes: Record<string, DraftItem> = {}, answers: Answers = {}): Draft {
  const items: Record<string, DraftItem> = {
    id: undecided,
    type: item('clear', 'grant'),
    name: item('clear', 'Growth Grant'),
    provider: item('clear', 'Example Council'),
    summary: item('clear', 'Money to grow'),
    url: item('clear', 'https://www.example.org/growth-grant'),
    status: item('clear', 'open'),
    checkedOn: undecided,
    eligibility: item('clear', ['Based in Derbyshire']),
    sectors: undecided,
    purposes: undecided,
    businessStages: undecided,
    legalStructures: undecided,
    spendTypes: undecided,
    areas: notSaid,
    amount: notSaid,
    closesOn: notSaid,
    replacedBy: undecided,
    premisesRequired: undecided,
    supportSpeed: undecided,
    interestRate: notSaid,
    contribution: notSaid,
    ...changes,
  }
  Object.entries(answers).forEach(([name, answer]) => {
    items[name] = { ...items[name], answered: true, correction: answer }
  })
  return {
    id: 'draft',
    version: 1,
    state: 'waiting-for-review',
    pages: [],
    builtAt: '2026-12-22T10:00:00Z',
    items,
    parts: [],
    suggestedId: 'example-council-growth-grant',
    missing: [],
  }
}

/** The form as it was given for the draft, with these changes, as a browser sends it */
const sentFor = (draft: Draft, changes: FormValues = {}): FormValues => ({ ...reviewValues(draft, lists), ...changes })
const from = (draft: Draft, changes: FormValues = {}) => answersFrom(sentFor(draft, changes), draft, lists)

const EVERY_BLANK = [
  'sectors',
  'purposes',
  'businessStages',
  'legalStructures',
  'areas',
  'amountMin',
  'amountMax',
  'closesOn',
]

beforeEach(() => {
  jest.useFakeTimers({ now: new Date('2026-12-22T12:00:00Z') })
})
afterEach(() => {
  jest.useRealTimers()
})

describe('the form for a review', () => {
  it('is filled in with what was read clearly, the suggested ID and today', () => {
    const values = reviewValues(aDraft(), lists)

    expect(values).toMatchObject({
      id: 'example-council-growth-grant',
      type: 'grant',
      name: 'Growth Grant',
      'checkedOn-day': '22',
      'checkedOn-month': '12',
      'checkedOn-year': '2026',
      blank: [],
    })
  })

  it('never fills in something unclear, or chooses "Not known" for it', () => {
    const draft = aDraft({ closesOn: item('unclear', '2027-03-31'), supportSpeed: item('unclear', 'fast') })
    const values = reviewValues(draft, lists)

    expect(values['closesOn-year']).toBe('')
    expect(values).not.toHaveProperty('supportSpeed')
    expect(values.premisesRequired).toBe('')
    expect(unclearQuestions(draft).map(({ href }) => href)).toEqual(['#closesOn-day', '#supportSpeed'])
  })

  it('shows the answers saved before, in place of what was read, with the blanks that were meant', () => {
    const draft = aDraft({}, { name: 'Better name', closesOn: null, amount: { min: 1000, max: null } })
    const values = reviewValues(draft, lists)

    expect(values).toMatchObject({ name: 'Better name', amountMin: '1000', amountMax: '' })
    expect(values.blank).toEqual(['closesOn', 'amountMax'])
  })

  it('offers a box for each blank that says something, and for anything else unclear', () => {
    const boxes = blankBoxes(
      aDraft({
        contribution: item('unclear', 'Half'),
        supportSpeed: item('unclear', 'fast'),
        name: item('unclear', 'A name'),
      }),
    )

    // A choice has "Not known" already, and a scheme always has a name
    expect(Object.keys(boxes).sort()).toEqual([...EVERY_BLANK, 'contribution'].sort())
    expect(boxes.closesOn).toEqual({ text: 'No deadline', label: 'Closes on' })
    expect(boxes.contribution!.text).toBe('Not known')
  })

  it('leaves details for another type of scheme out of what to look at first', () => {
    expect(unclearQuestions(aDraft({ interestRate: item('unclear', '6%') }))).toEqual([])
  })
})

describe('the answers from a review', () => {
  it('are none if the person changes nothing, so that the suggested ID and the date are not fixed too soon', () => {
    expect(from(aDraft())).toEqual({ answers: {}, errors: [] })
  })

  it('hold an ID or a date that is not the one suggested', () => {
    expect(from(aDraft(), { id: 'my-grant', 'checkedOn-day': '21' }).answers).toEqual({
      id: 'my-grant',
      checkedOn: '2026-12-21',
    })
  })

  it('are the same again when saved answers are sent back as they were', () => {
    const answers = {
      id: 'my-grant',
      type: 'loan',
      name: 'Better name',
      checkedOn: '2026-12-21',
      sectors: ['technology'],
      closesOn: null,
      amount: { min: 1000, max: null },
      premisesRequired: false,
      areas: { countries: ['Wales'] },
    }

    expect(from(aDraft({}, answers))).toEqual({ answers, errors: [] })
  })

  it('hold a region that was typed among the local authorities with those that were ticked', () => {
    expect(from(aDraft(), { regions: 'North West', localAuthorities: 'E12000005\r\nE07000032' }).answers).toEqual({
      areas: { regions: ['North West', 'West Midlands'], localAuthorities: ['E07000032'] },
    })
  })

  it('are kept for something the draft does not hold yet, as the funding data API may have added it since', () => {
    const changes = { 'reviewBy-day': '1', 'reviewBy-month': '2', 'reviewBy-year': '2027' }

    expect(from(aDraft(), changes).answers.reviewBy).toBe('2027-02-01')
  })

  it('go back to what was read when the person puts it back', () => {
    const draft = aDraft({}, { name: 'Better name' })

    expect(from(draft, { name: 'Growth Grant' }).answers).not.toHaveProperty('name')
  })

  it('hold a blank only where the person ticked it', () => {
    expect(from(aDraft(), { blank: EVERY_BLANK }).answers).toMatchObject({
      sectors: null,
      purposes: null,
      businessStages: null,
      legalStructures: null,
      areas: null,
      closesOn: null,
      amount: { min: null, max: null },
    })
  })

  it('hold one end of the amount without the other', () => {
    expect(from(aDraft(), { amountMax: '£5,000' }).answers.amount).toEqual({ max: 5000 })
    const read = aDraft({ amount: item('clear', { min: 1000 }) })
    expect(from(read).answers).not.toHaveProperty('amount')
    expect(from(read, { blank: 'amountMax' }).answers.amount).toEqual({ min: 1000, max: null })
  })

  it.each([
    [{ min: 1000, max: null }, 'amountMax', { min: 1000, max: null }],
    [{ min: null, max: 5000 }, 'amountMin', { min: null, max: 5000 }],
  ])('hold the blank that was ticked even when %j was read', (read, blank, amount) => {
    const draft = aDraft({ amount: item('clear', read) })

    expect(from(draft).answers).not.toHaveProperty('amount')
    expect(from(draft, { blank }).answers.amount).toEqual(amount)
  })

  it('hold "Not known" for a choice that was unclear, and for a value that was taken away', () => {
    const draft = aDraft({ supportSpeed: item('unclear', 'fast'), contribution: item('clear', 'Half') })

    expect(from(draft).answers).not.toHaveProperty('supportSpeed')
    expect(from(draft, { supportSpeed: '', contribution: '' }).answers).toMatchObject({
      supportSpeed: null,
      contribution: null,
    })
  })

  it('leave out details for another type of scheme', () => {
    expect(from(aDraft(), { interestRate: '6%' }).answers).not.toHaveProperty('interestRate')
    expect(from(aDraft(), { interestRate: '6%', type: 'loan' }).answers).toMatchObject({ interestRate: '6%' })
  })

  it.each([
    [
      'a value with its blank',
      { 'closesOn-day': '1', 'closesOn-month': '2', 'closesOn-year': '2027', blank: 'closesOn' },
      '#closesOn-day',
    ],
    ['an amount with its blank', { amountMin: '5', blank: ['amountMin'] }, '#amountMin'],
    ['areas with their blank', { countries: ['Wales'], blank: 'areas' }, '#countries'],
    ['a region that is typed, with its blank', { localAuthorities: 'E12000005', blank: 'areas' }, '#countries'],
    ['an area that is not on the list', { localAuthorities: 'Nowhere' }, '#localAuthorities'],
    [
      'a date that is not one',
      { 'reviewBy-day': '31', 'reviewBy-month': '2', 'reviewBy-year': '2027' },
      '#reviewBy-day',
    ],
    ['an ID the API would refuse', { id: 'Not An ID' }, '#id'],
    ['a type that does not exist', { type: 'gift' }, '#type'],
  ])('are refused with %s', (_what, changes, href) => {
    const { errors } = from(aDraft(), changes as FormValues)

    expect(errors.map(error => error.href)).toEqual([href])
  })

  it('are refused when a clear date is taken away without saying that there is no deadline', () => {
    const draft = aDraft({ closesOn: item('clear', '2027-03-31'), amount: item('clear', { min: 1, max: 5 }) })
    const { errors } = from(draft, { 'closesOn-day': '', 'closesOn-month': '', 'closesOn-year': '', amountMax: '' })

    expect(errors.map(error => error.text)).toEqual([
      'Closes on: give a value, or tick “No deadline”',
      'Largest amount: give a value, or tick “No largest amount”',
    ])
  })
})

describe('what is still needed', () => {
  const needed = (draft: Draft) => stillNeeded(draft, lists).map(({ href }) => href)
  const proposed = { id: 'my-grant', checkedOn: '2026-12-22' }

  it('is every blank that says something, but not one that only means it is not known', () => {
    expect(needed(aDraft({}, proposed))).toEqual([
      '#closesOn-day',
      '#sectors',
      '#purposes',
      '#businessStages',
      '#legalStructures',
      '#countries',
      '#amountMin',
      '#amountMax',
    ])
  })

  it('is nothing once each has a value or was left blank on purpose', () => {
    const draft = aDraft()
    const { answers } = from(draft, { blank: EVERY_BLANK })

    expect(needed(aDraft({}, answers))).toEqual([])
  })

  it('starts with what is unclear, and has what every scheme needs', () => {
    const blanks = from(aDraft(), { blank: EVERY_BLANK }).answers
    const draft = aDraft(
      { url: item('unclear', null), contribution: item('unclear', 'Half'), interestRate: item('unclear', '6%') },
      { ...blanks, name: null },
    )

    expect(stillNeeded(draft, lists).map(({ text }) => text)).toEqual([
      'Enter the web page',
      'Contribution: give a value, or tick “Not known”',
      'Enter the name',
    ])
  })

  it('has the type and the ID when there is neither', () => {
    const draft = { ...aDraft({ type: undecided }), suggestedId: null }

    expect(needed(draft).slice(0, 2)).toEqual(['#id', '#type'])
  })

  it('has the other end when only one end of the amount is answered', () => {
    expect(needed(aDraft({}, { ...proposed, amount: { max: 5000 } }))).toContain('#amountMin')
    expect(needed(aDraft({}, { ...proposed, amount: { max: 5000 } }))).not.toContain('#amountMax')
  })
})

describe('what the AI reader suggested', () => {
  const needed = (draft: Draft) => stillNeeded(draft, lists).map(({ href }) => href)
  const suggested = (mark: Mark, ...values: unknown[]): DraftItem => ({
    ...item(mark),
    values: values.map(value => ({
      value,
      asRead: null,
      evidence: [
        { address: 'https://www.example.org', text: 'A sentence', readBy: 'ai', fetchedAt: '2026-12-22T10:00:00Z' },
      ],
    })),
  })
  /** As the validator marks them: never clear */
  const asMarked = {
    sectors: suggested('for-person-to-decide', ['manufacturing'], ['technology']),
    areas: suggested('unclear', { countries: ['Wales'] }),
    amount: suggested('unclear', { min: 2000, max: 25000 }),
  }
  /** As the validator must never mark them */
  const markedClear = {
    sectors: suggested('clear', ['manufacturing']),
    areas: suggested('clear', { countries: ['Wales'] }),
    amount: suggested('clear', { min: 2000, max: 25000 }),
  }
  const QUESTIONS = ['#sectors', '#countries', '#amountMin', '#amountMax']

  it.each([
    ['as the validator marks it', asMarked],
    ['even if the validator were to mark it clear', markedClear],
  ])('is never filled in or ticked, %s', (_, items) => {
    const values = reviewValues(aDraft(items), lists)

    expect(values).toMatchObject({ sectors: [], countries: [], amountMin: '', amountMax: '', blank: [] })
  })

  it.each([
    ['as the validator marks it', asMarked],
    ['even if the validator were to mark it clear', markedClear],
  ])('must be answered before the draft can be approved, %s', (_, items) => {
    const proposed = { id: 'my-grant', checkedOn: '2026-12-22' }
    const others = { blank: ['closesOn', 'purposes', 'businessStages', 'legalStructures'] }
    const used = { sectors: ['manufacturing'], countries: ['Wales'], amountMin: '2000', amountMax: '25000' }
    const blank = [...others.blank, 'sectors', 'areas', 'amountMin', 'amountMax']
    const draft = aDraft(items, proposed)

    expect(needed(draft)).toEqual(expect.arrayContaining(QUESTIONS))
    // In any order: what is unclear comes first
    expect(needed(aDraft(items, { ...proposed, ...from(draft, others).answers })).sort()).toEqual([...QUESTIONS].sort())
    expect(needed(aDraft(items, { ...proposed, ...from(draft, { ...others, ...used }).answers }))).toEqual([])
    expect(needed(aDraft(items, { ...proposed, ...from(draft, { blank }).answers }))).toEqual([])
  })

  it('is not in the scheme until a person gives it as their answer', () => {
    const used = from(aDraft(markedClear), { sectors: ['manufacturing'], amountMin: '2000', amountMax: '25000' })

    expect(schemeFrom(aDraft(markedClear))).not.toHaveProperty('sectors')
    expect(schemeFrom(aDraft(markedClear))).not.toHaveProperty('areas')
    expect(schemeFrom(aDraft(markedClear))).not.toHaveProperty('amount')
    expect(used.answers).toMatchObject({ sectors: ['manufacturing'], amount: { min: 2000, max: 25000 } })
    expect(schemeFrom(aDraft(markedClear, used.answers))).toMatchObject({
      sectors: ['manufacturing'],
      amount: { min: 2000, max: 25000 },
    })
  })

  it('does not stand in the way of a value that code read clearly', () => {
    const byCode = {
      value: ['technology'],
      asRead: 'Technology',
      evidence: [
        {
          address: 'https://www.example.org',
          text: 'For technology firms',
          readBy: 'code',
          fetchedAt: '2026-12-22T10:00:00Z',
        },
      ],
    }
    const both: DraftItem = {
      ...item('clear'),
      values: [...suggested('clear', ['manufacturing']).values, byCode],
    }

    expect(reviewValues(aDraft({ sectors: both }), lists).sectors).toEqual(['technology'])
  })
})

describe('the scheme as it stands', () => {
  it('has the answers and what was read clearly, but nothing blank, unclear or for another type', () => {
    const draft = aDraft(
      { interestRate: item('clear', '6%'), contribution: item('unclear', 'Half') },
      { id: 'my-grant', closesOn: null, amount: { min: 1000, max: null }, name: 'Better name' },
    )

    expect(schemeFrom(draft)).toEqual({
      id: 'my-grant',
      type: 'grant',
      name: 'Better name',
      provider: 'Example Council',
      summary: 'Money to grow',
      url: 'https://www.example.org/growth-grant',
      status: 'open',
      checkedOn: '2026-12-22',
      eligibility: ['Based in Derbyshire'],
      amount: { min: 1000 },
    })
  })
})

describe('answers saved by someone else', () => {
  it('are listed where they are not what the person entered', () => {
    // The database gives the ends of an amount in an order of its own
    const draft = aDraft({}, { name: 'Their name', closesOn: null, amount: { max: 5, min: 1 }, summary: 'Same' })

    expect(savedDifferently(draft, { name: 'My name', amount: { min: 1, max: 5 }, summary: 'Same' }, lists)).toEqual([
      { label: 'Name', lines: ['Their name'] },
      { label: 'Closes on', lines: ['No deadline'] },
    ])
  })

  it('are listed for the ID, and for one end of the amount', () => {
    const draft = aDraft({}, { id: 'their-id', amount: { min: 1000, max: null } })

    expect(savedDifferently(draft, { id: 'my-id', amount: { min: 1000 } }, lists)).toEqual([
      { label: 'ID', lines: ['their-id'] },
      { label: 'Amount', lines: ['Smallest amount: £1,000', 'No largest amount'] },
    ])
  })
})

describe('a draft that changed while its form was open', () => {
  const opened = aDraft({ supportSpeed: notSaid, provider: item('clear', 'Example Council') })
  /** The answers that would be saved from the form shown for the latest draft */
  const saved = (latest: Draft, changes: FormValues = {}) => {
    const given = reviewValues(opened, lists)
    const form = formForLatest({ ...given, ...changes }, given, latest, lists)
    return { form, answers: answersFrom(form, latest, lists).answers }
  }

  it('fills in what a new page says, where the person changed nothing', () => {
    const latest = aDraft({ closesOn: item('clear', '2027-03-31'), provider: item('clear', 'Another Council') })
    const { form, answers } = saved(latest, { name: 'My name' })

    expect(form).toMatchObject({ name: 'My name', provider: 'Another Council', 'closesOn-year': '2027' })
    expect(answers).toEqual({ name: 'My name' })
  })

  it('leaves what is now unclear for the person to answer, and never answers "Not known" for them', () => {
    const latest = aDraft({ supportSpeed: item('unclear', 'fast'), provider: item('unclear', 'Another Council') })
    const { form, answers } = saved(latest)

    expect(form).not.toHaveProperty('supportSpeed')
    expect(form.provider).toBe('')
    expect(answers).toEqual({})
  })

  it('keeps every kind of change the person made', () => {
    const latest = aDraft({}, { sectors: ['technology'], closesOn: '2027-01-01', amount: { min: 1, max: 2 } })
    const changes = { blank: ['closesOn', 'amountMin'], amountMax: '500', countries: ['Wales'], premisesRequired: 'no' }

    // Someone else's answer about the sectors stays, as this person did not touch it
    expect(saved(latest, changes).answers).toEqual({
      sectors: ['technology'],
      closesOn: null,
      amount: { min: null, max: 500 },
      areas: { countries: ['Wales'] },
      premisesRequired: false,
    })
  })

  it('keeps a "Not known" that the person chose, and a blank they took away', () => {
    const before = aDraft({ supportSpeed: item('unclear', 'fast') }, { closesOn: null })
    const given = reviewValues(before, lists)
    const form = formForLatest({ ...given, supportSpeed: '', blank: [] }, given, before, lists)

    expect(form).toMatchObject({ supportSpeed: '', blank: [] })
  })

  it('keeps everything entered if it is not known what the form was given', () => {
    const sent = { name: 'My name', provider: 'Example Council' }

    expect(formForLatest(sent, undefined, aDraft(), lists)).toEqual(sent)
  })
})
