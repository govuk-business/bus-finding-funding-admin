import { exampleLists } from '../data/fundingData/exampleData'
import { dateTimeShown, originShown, schemeRows, shown } from './display'

const lists = exampleLists()

describe('showing a value', () => {
  it.each([
    ['name', 'A name', ['A name']],
    ['nextRound', undefined, ['None']],
    ['nextRound', null, ['None']],
    ['sectors', [], ['Any']],
    ['businessStages', null, ['Any']],
    ['areas', null, ['The whole of the UK']],
    ['closesOn', null, ['No deadline']],
    ['closesOn', '2027-03-31', ['31 March 2027']],
    ['checkedOn', 'not a date', ['not a date']],
    ['paidInArrears', true, ['Yes']],
    ['premisesRequired', false, ['No']],
    ['status', 'closed-cyclical', ['Closed until the next round']],
    ['sectors', ['manufacturing', 'not-a-sector'], ['Manufacturing, not-a-sector']],
    ['amount', { min: 1000, max: 25000 }, ['£1,000 to £25,000']],
    ['amount', { max: 25000 }, ['Up to £25,000']],
    ['amount', { min: 1000, max: null }, ['From £1,000']],
    ['amount', {}, ['No limit']],
    ['eligibility', ['Based in England', 'Trading'], ['Based in England', 'Trading']],
    ['checkedBy', 'A Person', ['Not shown']],
    ['checkedBy', null, ['None']],
    [
      'areas',
      { countries: ['England'], regions: ['North West'], localAuthorities: ['E07000032', 'X1'] },
      ['Countries: England', 'Regions: North West', 'Local authorities: Amber Valley, X1'],
    ],
  ])('shows %s %j as %j', (property, value, lines) => {
    expect(shown(property, value, lists)).toEqual(lines)
  })
})

describe('the rows for a scheme', () => {
  const scheme = {
    id: 'a_loan',
    type: 'loan',
    name: 'A loan',
    status: 'open',
    interestRate: '5%',
    contribution: 'Half',
    checkedBy: 'A Person',
  }

  it('shows the details for its own type of scheme only', () => {
    const labels = schemeRows(scheme, lists).map(row => row.label)
    expect(labels).toContain('Interest rate')
    expect(labels).not.toContain('Contribution')
    expect(labels).not.toContain('Investment type')
  })

  it('leaves out what is not published, such as who checked it', () => {
    const labels = schemeRows(scheme, lists).map(row => row.label)
    expect(labels).not.toContain('Who checked it')
    expect(labels).not.toContain('How it was found')
  })

  it('names the codes', () => {
    expect(schemeRows(scheme, lists).find(row => row.label === 'Status')?.lines).toEqual(['Open'])
  })
})

describe('showing where a scheme came from', () => {
  it.each([
    [{ kind: 'workbook', reference: 'one-platform-workbook' }, 'Loaded from a workbook (one-platform-workbook)'],
    [
      { kind: 'validator', reference: 'https://www.example.org/a' },
      'Found by the validator at https://www.example.org/a',
    ],
    [{ kind: 'entered-by-hand' }, 'Entered by hand'],
    [undefined, 'Not known'],
  ])('shows %j as %s', (origin, words) => {
    expect(originShown(origin)).toBe(words)
  })
})

describe('showing a moment', () => {
  it('gives the date and time in the UK', () => {
    expect(dateTimeShown('2026-07-01T12:04:00Z')).toBe('1 July 2026 at 1:04pm')
    expect(dateTimeShown('2026-12-18T09:30:00Z')).toBe('18 December 2026 at 9:30am')
  })
})
