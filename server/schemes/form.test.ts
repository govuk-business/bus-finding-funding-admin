import { exampleLists, exampleSchemes } from '../data/fundingData/exampleData'
import {
  differing,
  errorsByField,
  fieldErrors,
  fromForm,
  newSchemeFrom,
  onLatest,
  toForm,
  type FormValues,
} from './form'

const lists = exampleLists()
const [loan, grant] = exampleSchemes()

/** The form sent back with the changes given */
const sentWith = (scheme = loan, changes: FormValues = {}) => ({ ...toForm(scheme, null, lists), ...changes })
const changed = (changes: FormValues, scheme = loan) =>
  fromForm(sentWith(scheme, changes), scheme, toForm(scheme, null, lists), lists)

describe('the form for a scheme', () => {
  it.each(exampleSchemes().map(scheme => [scheme.id, scheme]))(
    'gives back %s unchanged when nothing is changed',
    (_, scheme) => {
      expect(changed({}, scheme)).toEqual({ scheme, errors: [] })
    },
  )

  it('shows only the details for the scheme’s own type', () => {
    expect(toForm(loan, null, lists)).toHaveProperty('interestRate')
    expect(toForm(loan, null, lists)).not.toHaveProperty('contribution')
    expect(toForm(grant, null, lists)).toHaveProperty('contribution')
  })

  it('turns empty fields into no value, which the API takes as none or any', () => {
    const { scheme } = changed({ purposes: [], amountMin: '', amountMax: '', supportSpeed: '' })
    expect(scheme).toMatchObject({ purposes: null, amount: null, supportSpeed: null })
  })

  it('reads dates, amounts, answers and lines as the API holds them', () => {
    const { scheme } = changed({
      'closesOn-day': '3',
      'closesOn-month': '4',
      'closesOn-year': '2027',
      amountMin: '£1,000',
      amountMax: '20000',
      matchFundingRequired: 'yes',
      premisesRequired: 'no',
      matchFundingPercent: '50',
      eligibility: ' Based in England \r\n\r\nTrading\n',
    })
    expect(scheme).toMatchObject({
      closesOn: '2027-04-03',
      amount: { min: 1000, max: 20000 },
      matchFundingRequired: true,
      premisesRequired: false,
      matchFundingPercent: 50,
      eligibility: ['Based in England', 'Trading'],
    })
  })

  it('sends how the scheme was found only when it changes, and none to clear it', () => {
    expect(changed({})).not.toHaveProperty('scheme.sourceType')
    const given = toForm(loan, 'council-signpost', lists)
    expect(fromForm({ ...given, sourceType: '' }, loan, given, lists).scheme?.sourceType).toBeNull()
  })

  it('puts several problems into one message', () => {
    const { errors } = changed({ localAuthorities: 'Bolsovr\nAa?.b\nCc3\nDd4' })
    expect(errors[0].text).toBe(
      'Bolsovr is not on the list. Did you mean Bolsover? ' +
        'Aa?.b is not on the list. Check the spelling, or use its code. ' +
        'Cc3 is not on the list. Check the spelling, or use its code. There is 1 more problem like this',
    )
  })

  it('takes a region or country typed among the local authorities as ticked, once', () => {
    const { scheme } = changed({
      countries: [],
      regions: ['North West'],
      localAuthorities: 'E12000005\nNorth West, Wales',
    })
    expect(scheme?.areas).toEqual({ countries: ['Wales'], regions: ['North West', 'West Midlands'] })
  })

  it('says what is wrong with the first three areas it cannot use, and how many more there are', () => {
    const { errors } = changed({ localAuthorities: 'Aa1\nBb2\nCc3\nDd4\nEe5' })
    expect(errors).toHaveLength(1)
    expect(errors[0].text).toContain('Cc3 is not on the list')
    expect(errors[0].text).not.toContain('Dd4')
    expect(errors[0].text).toContain('There are 2 more problems like this')
  })

  it('takes local authorities by name or code, in any case, and a county as its districts', () => {
    const { scheme } = changed({ regions: 'North West', localAuthorities: 'derbyshire\nE07000032' })
    expect(scheme?.areas).toEqual({
      regions: ['North West'],
      localAuthorities: [
        'E07000032',
        'E07000033',
        'E07000034',
        'E07000035',
        'E07000036',
        'E07000037',
        'E07000038',
        'E07000039',
      ],
    })
  })

  it.each([
    [{ name: '' }, '#name', 'Enter the name'],
    [{ eligibility: '\n' }, '#eligibility', 'Enter at least one eligibility statement'],
    [
      { 'checkedOn-day': '', 'checkedOn-month': '', 'checkedOn-year': '' },
      '#checkedOn-day',
      'Enter the date its details were last checked',
    ],
    [
      { 'reviewBy-day': '30', 'reviewBy-month': '2', 'reviewBy-year': '2027' },
      '#reviewBy-day',
      'Check again by must be a real date, such as 27 3 2026',
    ],
    [{ amountMin: '10', amountMax: '5' }, '#amountMin', 'The smallest amount must not be more than the largest'],
    [{ amountMax: '12.50' }, '#amountMax', 'The largest amount must be a whole number from 0 to 2,147,483,647'],
    [
      { matchFundingPercent: '101' },
      '#matchFundingPercent',
      'Match funding percentage must be a whole number from 0 to 100',
    ],
    [{ sectors: ['not-a-sector'] }, '#sectors', 'Choose sectors from the list'],
    [{ countries: ['Atlantis'] }, '#countries', 'Choose the countries from the list'],
    [{ status: '' }, '#status', 'Choose the status'],
  ])('refuses %j', (changes, href, text) => {
    expect(changed(changes as FormValues)).toEqual({ errors: [{ href, text }] })
  })

  it('sends the councils in a combined authority, and not the authority', () => {
    const { scheme, errors } = changed({ localAuthorities: 'East Midlands Combined County Authority' })
    expect(errors).toEqual([])
    expect(scheme?.areas?.localAuthorities).toHaveLength(8)
    expect(scheme?.areas?.localAuthorities).not.toContain('E47000013')
  })

  it('lists the errors in the order of the form', () => {
    const { errors } = changed({ eligibility: '', name: '' })
    expect(errors.map(error => error.href)).toEqual(['#name', '#eligibility'])
  })
})

describe('a scheme that changed while a person was working on its form', () => {
  const given: FormValues = { name: 'A', summary: 'S', purposes: ['x', 'y'], amountMin: '1', amountMax: '9' }

  it('keeps what they changed, with what they cleared or unticked, and takes the rest as it is now', () => {
    const sent = { ...given, summary: '', purposes: 'x', amountMin: '2' }
    const latest = { ...given, name: 'B', summary: 'T', purposes: ['x', 'y', 'z'], amountMax: '10' }

    expect(onLatest(sent, given, latest, 'loan')).toMatchObject({
      name: 'B',
      summary: '',
      purposes: 'x',
      amountMin: '2',
      amountMax: '10',
    })
  })

  it('keeps everything they entered if it is not known what the form was given', () => {
    expect(onLatest({ name: '' }, undefined, given, 'loan')).toEqual({ name: '' })
  })

  it('says which answers differ, with the amount once', () => {
    expect(differing(given, { ...given, purposes: ['y', 'x'] }, 'loan')).toEqual([])
    expect(differing(given, { ...given, name: 'B', amountMin: '2', amountMax: '3' }, 'loan')).toEqual([
      'name',
      'amount',
    ])
  })
})

describe('the API’s problems on the form', () => {
  it('puts each problem against the field it is about, and gives the rest without one', () => {
    const { errors, others } = fieldErrors([
      { field: 'amount.min', code: 'range', message: 'is too large' },
      { field: 'areas.localAuthorities.3', code: 'unknown', message: 'is not a district' },
      { field: 'checkedOn', code: 'format', message: 'is not a date' },
      { field: 'replacedBy', code: 'not-found', message: 'is not a scheme' },
      { field: 'origin', code: 'other', message: 'cannot change' },
      { code: 'whole', message: 'Something else' },
    ])
    expect(errors).toEqual([
      { href: '#amountMin', text: 'Amount: is too large' },
      { href: '#localAuthorities', text: 'Areas: is not a district' },
      { href: '#checkedOn-day', text: 'Checked on: is not a date' },
      { href: '#replacedBy', text: 'Replaced by: is not a scheme' },
    ])
    expect(others).toEqual(['origin: cannot change', 'Something else'])
    expect(fieldErrors([{ field: 'id', code: 'pattern', message: 'is not allowed' }]).others).toEqual([
      'id: is not allowed',
    ])
    expect(fieldErrors([{ field: 'id', code: 'pattern', message: 'is not allowed' }], true).errors).toEqual([
      { href: '#id', text: 'ID: is not allowed' },
    ])
    expect(fieldErrors([{ field: 'type', code: 'list', message: 'is not a type' }], true).errors).toEqual([
      { href: '#type', text: 'Type: is not a type' },
    ])
    expect(errorsByField(errors)).toMatchObject({
      checkedOn: 'Checked on: is not a date',
      amountMin: 'Amount: is too large',
    })
  })
})

describe('the form that adds a scheme', () => {
  it('takes a region typed among the local authorities', () => {
    const { scheme } = newSchemeFrom({ ...needed, localAuthorities: 'West Midlands' }, lists)
    expect(scheme?.areas).toEqual({ regions: ['West Midlands'] })
  })

  const needed = {
    id: 'a_new_loan',
    type: 'loan',
    name: 'A new loan',
    provider: 'A lender',
    summary: 'Money to borrow.',
    url: 'https://www.example.com/loan',
    status: 'open',
    'checkedOn-day': '1',
    'checkedOn-month': '12',
    'checkedOn-year': '2026',
    eligibility: 'Trading',
  }

  it('builds a scheme entered by hand, with only the details for its type', () => {
    const { scheme, errors } = newSchemeFrom({ ...needed, interestRate: '5%', contribution: 'Half' }, lists)
    expect(errors).toEqual([])
    expect(scheme).toMatchObject({
      id: 'a_new_loan',
      type: 'loan',
      name: 'A new loan',
      checkedOn: '2026-12-01',
      eligibility: ['Trading'],
      interestRate: '5%',
      origin: { kind: 'entered-by-hand' },
    })
    expect(scheme).not.toHaveProperty('contribution')
  })

  it('checks every field, not only those changed', () => {
    const { errors } = newSchemeFrom({}, lists)
    expect(errors.map(error => error.href)).toEqual([
      '#id',
      '#type',
      '#name',
      '#provider',
      '#summary',
      '#url',
      '#status',
      '#checkedOn-day',
      '#eligibility',
    ])
  })

  it.each(['Upper_Case', 'two__underscores', '-starts-with-a-hyphen', 'has space', 'a'.repeat(101), 'new'])(
    'refuses the ID %s',
    id => {
      expect(newSchemeFrom({ ...needed, id }, lists).errors.map(error => error.href)).toEqual(['#id'])
    },
  )
})
