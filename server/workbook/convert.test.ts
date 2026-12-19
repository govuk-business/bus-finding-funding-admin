import fs from 'node:fs'
import path from 'node:path'
import { exampleLists } from '../data/fundingData/exampleData'
import { allowedFrom, convertWorkbook, problemsReport } from './convert'
import { BUSINESS_STAGES, GOALS, SECTORS, SPEND_TYPES, STATUSES, SUPPORT_SPEEDS, UK_WIDE_AREAS } from './mapping'
import { readWorkbook, type Cell, type Workbook } from './readWorkbook'

// Carried over from the old TypeScript funding data API (test/tpx.test.ts). The allowed values now come from the API,
// and a scheme is in the API's format: areas by name and district, and lists left out when they are open to all.
//
// testdata/example-workbook.xlsx has made-up schemes in the columns of TPX's One Platform schema workbook (version
// 1.3): three that can be loaded, a loan that appears twice, and a grant with problems.
const WORKBOOK = fs.readFileSync(path.join(__dirname, 'testdata', 'example-workbook.xlsx'))
const lists = exampleLists()

const DERBYSHIRE_DISTRICTS = [
  'E07000032',
  'E07000033',
  'E07000034',
  'E07000035',
  'E07000036',
  'E07000037',
  'E07000038',
  'E07000039',
]

/** A workbook with one row, for testing one value at a time */
function oneRow(sheet: string, values: Record<string, Cell>): Workbook {
  const row = {
    scheme_id: 'test_scheme',
    scheme_name: 'Test scheme',
    help_type: { Loans: 'LOAN', Grants: 'GRANT', Equities: 'EQUITY' }[sheet] ?? null,
    provider_name: 'Test provider',
    summary_what: 'A scheme for tests.',
    summary_criteria: 'Any business',
    source_url: 'https://www.example.com/test',
    status: 'open',
    verified_date: new Date('2026-09-09'),
    support_goals: 'GROWTH',
    area_level: 'national',
    area_codes: 'K02000001',
    ...values,
  }
  return { rows: [{ sheet, row: 2, values: row }], columns: { [sheet]: Object.keys(row) } }
}

const problems = (sheet: string, values: Record<string, Cell>): string[] =>
  convertWorkbook(oneRow(sheet, values), lists).rejected[0]?.problems ?? []

describe('converting the funding workbook', () => {
  it('reads the sheets, with the headings tidied', async () => {
    const { rows, columns } = await readWorkbook(WORKBOOK)

    expect(rows.map(row => `${row.sheet} ${row.row} ${String(row.values.scheme_id)}`)).toEqual([
      'Loans 2 example_start_up_loan',
      'Loans 3 example_duplicated_loan',
      'Loans 4 example_duplicated_loan',
      'Grants 2 example_county_grant',
      'Grants 3 example_broken_grant',
      'Equities 2 example_regional_equity',
    ])
    expect(columns.Loans).toContain('premises_tenure') // the heading with a non-breaking space is tidied
    expect(columns.Loans).toContain('speed_to_support') // headings are read in lower case
    expect(rows[0].values.verified_date).toBeInstanceOf(Date)
  })

  it('maps schemes to the API format and its lists', async () => {
    const { ready } = convertWorkbook(await readWorkbook(WORKBOOK), lists)
    const byId = Object.fromEntries(ready.map(({ scheme }) => [scheme.id, scheme]))

    expect(Object.keys(byId)).toEqual(['example_start_up_loan', 'example_county_grant', 'example_regional_equity'])
    expect(ready.map(({ sheet, row }) => `${sheet} ${row}`)).toEqual(['Loans 2', 'Grants 2', 'Equities 2'])

    const loan = byId.example_start_up_loan
    expect(loan).toMatchObject({
      type: 'loan',
      status: 'open',
      sourceType: 'flagship-national',
      purposes: ['start-business', 'grow-sales', 'cash-flow'],
      businessStages: ['pre-start', 'first-year'],
      legalStructures: ['limited-company', 'sole-trader'],
      eligibility: ['Based in the UK', 'Aged 18 or over', 'Can afford repayments'],
      supportSpeed: 'less-than-1-month',
      checkedOn: '2026-09-09',
      interestRate: 'Fixed at 7.5% a year',
      repaymentTerm: '1 to 5 years',
      fees: 'None',
    })
    expect(loan).not.toHaveProperty('sectors') // any sector
    expect(loan).not.toHaveProperty('areas') // the whole UK
    expect(loan).not.toHaveProperty('contribution') // a grant's details are not sent for a loan

    const grant = byId.example_county_grant
    expect(grant.purposes).toEqual(['equipment', 'premises', 'energy']) // social impact has no purpose, so is left out
    expect(grant).toMatchObject({
      spendTypes: ['capital', 'revenue'],
      sectors: ['manufacturing', 'technology'],
      areas: { localAuthorities: DERBYSHIRE_DISTRICTS }, // a county is sent as its districts
      supportSpeed: '4-to-6-months',
      closesOn: '2026-11-30',
      matchFundingPercent: 50,
      paidInArrears: true,
      amount: { min: 1000, max: 10000 },
    })
    expect(grant).not.toHaveProperty('interestRate')

    const equity = byId.example_regional_equity
    expect(equity).toMatchObject({
      investmentType: 'Venture capital',
      followOnInvestmentAvailable: true,
      areas: { regions: ['North East', 'North West'] },
      legalStructures: ['limited-company'],
    })
  })

  it('does not load a scheme with problems, and lists every problem', async () => {
    const conversion = convertWorkbook(await readWorkbook(WORKBOOK), lists)

    expect(conversion.rejected).toEqual([
      { id: 'example_duplicated_loan', sheet: 'Loans', row: 3, problems: ['scheme_id is also used on Loans row 4'] },
      { id: 'example_duplicated_loan', sheet: 'Loans', row: 4, problems: ['scheme_id is also used on Loans row 3'] },
      {
        id: 'example_broken_grant',
        sheet: 'Grants',
        row: 3,
        problems: [
          'source_url must be a web address starting https://, not http://www.example.com/broken',
          'closing_date must be a date or ROLLING, not "Opens late 2026"',
          'sectors "Space Tourism" is not on our list and has no mapping',
          'support_goals "HERITAGE" has no mapping',
          'area_codes mixes UK-wide codes with other areas: E12000001, K02000001',
        ],
      },
    ])
    expect(conversion.ignoredColumns).toEqual(['colour_code'])
    expect(conversion.rowCount).toBe(6)

    expect(problemsReport('example-workbook.xlsx', conversion)).toBe(
      [
        'example-workbook.xlsx: 6 rows, 3 can be loaded, 3 cannot.',
        '',
        'example_duplicated_loan (Loans sheet, row 3)',
        '- scheme_id is also used on Loans row 4',
        '',
        'example_duplicated_loan (Loans sheet, row 4)',
        '- scheme_id is also used on Loans row 3',
        '',
        'example_broken_grant (Grants sheet, row 3)',
        '- source_url must be a web address starting https://, not http://www.example.com/broken',
        '- closing_date must be a date or ROLLING, not "Opens late 2026"',
        '- sectors "Space Tourism" is not on our list and has no mapping',
        '- support_goals "HERITAGE" has no mapping',
        '- area_codes mixes UK-wide codes with other areas: E12000001, K02000001',
        '',
        'Columns that are not read: colour_code',
        '',
      ].join('\n'),
    )
  })

  it('does not send who checked a scheme in the list of problems', async () => {
    const report = problemsReport('example-workbook.xlsx', convertWorkbook(await readWorkbook(WORKBOOK), lists))
    expect(report).not.toContain('Tester')
  })

  it('lists other problems in a row', () => {
    expect(problems('Loans', {})).toEqual([])
    expect(problems('Loans', { help_type: 'GRANT' })).toEqual([
      'help_type is GRANT, but the scheme is on the Loans sheet',
    ])
    expect(problems('Loans', { verified_date: null, status: null })).toEqual([
      'status is missing',
      'verified_date is missing',
    ])
    expect(problems('Loans', { status: 'closed' })).toEqual(['status "closed" is not on our list and has no mapping'])
    expect(problems('Loans', { min_amount: 500, max_amount: 100 })).toEqual([
      'min_amount 500 is more than max_amount 100',
    ])
    expect(problems('Loans', { review_by_date: new Date('2026-01-01') })).toEqual([
      'review_by_date 2026-01-01 is before verified_date 2026-09-09',
    ])
    expect(problems('Loans', { support_goals: 'SOCIAL_IMPACT' })).toEqual([
      'support_goals SOCIAL_IMPACT have no matching purposes, so the scheme would look open to every purpose',
    ])
    expect(problems('Loans', { stage: 'early_stage' })).toEqual([
      'stage "early_stage" is not on our list and has no mapping',
    ])
    expect(problems('Loans', { sectors: 'any | Manufacturing' })).toEqual(['sectors lists "any" with other values'])
    expect(problems('Loans', { area_level: 'regional', area_codes: null })).toEqual([
      'area_codes is empty for a regional',
    ])
    // Cumbria County Council, replaced in 2023
    expect(problems('Loans', { area_level: 'local', area_codes: 'E10000006' })).toEqual([
      'area_codes E10000006 is not a current ONS country, region, county or local authority code',
    ])
    expect(problems('Grants', { match_funding_required: 'Conditional' })).toEqual([
      'match_funding_required must be Yes or No, not "Conditional"',
    ])
    expect(problems('Grants', { match_funding_percentage: 120 })).toEqual([
      'match_funding_percentage must be a whole number from 0 to 100, not "120"',
    ])
    expect(problems('Loans', { successor_id: 'no_such_scheme' })).toEqual([
      'successor_id no_such_scheme is not a scheme that can be loaded',
    ])
    expect(problems('Loans', { scheme_id: 'Test Scheme' })).toEqual([
      'scheme_id must use lower case letters and numbers, joined by underscores',
    ])
  })

  it('lists the problems the API would find with a value', () => {
    expect(problems('Loans', { scheme_id: 'a'.repeat(101) })).toEqual(['scheme_id must be 100 characters or fewer'])
    expect(problems('Loans', { source_url: 'https://localhost/scheme' })).toEqual([
      'source_url must be a web address starting https://, not https://localhost/scheme',
    ])
    expect(problems('Loans', { max_amount: 3000000000 })).toEqual([
      'max_amount must be a whole number from 0 to 2147483647, not "3000000000"',
    ])
    expect(problems('Loans', { speed_to_support: 'Next week' })).toEqual([
      'speed_to_support "Next week" is not on our list and has no mapping',
    ])
    expect(problems('Loans', { source_type: 'rumour' })).toEqual([
      'source_type "rumour" is not on our list and has no mapping',
    ])
    expect(
      problems('Loans', { summary_criteria: Array.from({ length: 101 }, (_, i) => `Rule ${i}`).join(' | ') }),
    ).toEqual(['summary_criteria has more than 100 statements'])
  })

  it('refuses a day that does not exist', () => {
    expect(problems('Loans', { verified_date: '2026-02-30' })).toEqual([
      'verified_date must be a date, not "2026-02-30"',
    ])
    expect(problems('Loans', { closing_date: '2026-04-31' })).toEqual([
      'closing_date must be a date or ROLLING, not "2026-04-31"',
    ])
  })

  it('reports a formula that went wrong, rather than reading it as empty', () => {
    expect(problems('Loans', { sectors: '#REF!' })).toEqual(['sectors has a formula that gives #REF!'])
  })

  it('does not take a value as a mapping because of its name', () => {
    expect(problems('Grants', { paid_in_arrears: 'constructor' })).toEqual([
      'paid_in_arrears must be Yes or No, not "constructor"',
    ])
    expect(problems('Loans', { sectors: 'constructor' })).toEqual([
      'sectors "constructor" is not on our list and has no mapping',
    ])
    expect(problems('Loans', { support_goals: 'toString' })).toEqual(['support_goals "toString" has no mapping'])
    expect(problems('Loans', { area_codes: 'constructor' })).toEqual([
      'area_codes CONSTRUCTOR is not a current ONS country, region, county or local authority code',
    ])
  })

  it('reports a sector mapping that uses a value no longer on the list', () => {
    const withoutTechnology = { ...lists, sectors: lists.sectors?.filter(sector => sector.code !== 'technology') }
    const { rejected } = convertWorkbook(oneRow('Loans', { sectors: 'Digital' }), withoutTechnology)

    expect(rejected[0].problems).toEqual(['the mapping for sectors uses technology, which is not on our list'])
  })

  it('does not quietly change where a scheme is available', () => {
    expect(problems('Loans', { area_codes: 'K02000001 | K03000001' })).toEqual([
      'area_codes has more than one UK-wide code: K02000001, K03000001',
    ])
    const countyWithNoDistricts = {
      ...lists,
      areas: lists.areas?.map(area => (area.code === 'E10000007' ? { ...area, districts: [] } : area)),
    }
    const { rejected } = convertWorkbook(
      oneRow('Loans', { area_level: 'local', area_codes: 'E10000007' }),
      countyWithNoDistricts,
    )
    expect(rejected[0].problems).toEqual(['area_codes E10000007 is a county with no districts on our list'])
  })

  it('sends each eligibility statement once', () => {
    const { ready } = convertWorkbook(oneRow('Loans', { summary_criteria: 'In the UK | Trading | In the UK' }), lists)

    expect(ready[0].scheme.eligibility).toEqual(['In the UK', 'Trading'])
  })

  it('clears how the scheme was found, and who checked it, when they are blank', () => {
    const { ready } = convertWorkbook(oneRow('Loans', {}), lists)

    expect(ready[0].scheme).toMatchObject({ sourceType: null, checkedBy: null })
    expect(ready[0].scheme).not.toHaveProperty('whoCanApply')
  })

  it('keeps who checked the scheme only when asked to, because it is a person', () => {
    const workbook = oneRow('Loans', { verified_by: 'A Person' })

    expect(convertWorkbook(workbook, lists).ready[0].scheme.checkedBy).toBe('A Person')
    expect(convertWorkbook(workbook, lists, { keepWhoChecked: false }).ready[0].scheme.checkedBy).toBeNull()
  })

  it('does not load a scheme replaced by itself, or by a scheme that is replaced by one that cannot be loaded', () => {
    const row = (sheetRow: number, id: string, successor: string | null, values: Record<string, Cell> = {}) =>
      oneRow('Loans', { scheme_id: id, successor_id: successor, ...values }).rows.map(r => ({ ...r, row: sheetRow }))
    const workbook: Workbook = {
      rows: [
        ...row(2, 'scheme_a', 'scheme_b'),
        ...row(3, 'scheme_b', 'scheme_c'),
        ...row(4, 'scheme_c', null, { status: null }),
        ...row(5, 'scheme_d', 'scheme_d'),
      ],
      columns: oneRow('Loans', { successor_id: null }).columns,
    }

    const { ready, rejected } = convertWorkbook(workbook, lists)

    expect(ready).toEqual([])
    expect(Object.fromEntries(rejected.map(({ id, problems: found }) => [id, found]))).toEqual({
      scheme_a: ['successor_id scheme_b is not a scheme that can be loaded'],
      scheme_b: ['successor_id scheme_c is not a scheme that can be loaded'],
      scheme_c: ['status is missing'],
      scheme_d: ['successor_id is the scheme itself'],
    })
  })

  it('reports a successor that cannot be loaded on a row with other problems too', () => {
    expect(problems('Loans', { status: null, successor_id: 'no_such_scheme' })).toEqual([
      'status is missing',
      'successor_id no_such_scheme is not a scheme that can be loaded',
    ])
  })

  it('sends Great Britain, and England and Wales, as their countries, and a local authority by its code', () => {
    const areas = (codes: string) =>
      convertWorkbook(oneRow('Loans', { area_level: 'local', area_codes: codes }), lists).ready[0].scheme.areas

    expect(areas('K03000001')).toEqual({ countries: ['England', 'Scotland', 'Wales'] })
    expect(areas('K04000001')).toEqual({ countries: ['England', 'Wales'] })
    expect(areas('E07000032 | E10000007')).toEqual({ localAuthorities: DERBYSHIRE_DISTRICTS })
  })

  it('uses only values on the API lists in its mappings', () => {
    const allowed = allowedFrom(lists)
    const missing = (values: string[], on: Set<string>) => values.filter(value => !on.has(value))

    expect(missing(Object.values(GOALS).flat(), allowed.purposes)).toEqual([])
    expect(missing(Object.values(SECTORS).flat(), new Set(allowed.sectors.values()))).toEqual([])
    expect(missing(Object.values(BUSINESS_STAGES), allowed.businessStages)).toEqual([])
    expect(missing(Object.values(STATUSES), allowed.statuses)).toEqual([])
    expect(missing(Object.values(SPEND_TYPES).flat(), allowed.spendTypes)).toEqual([])
    expect(missing(Object.values(UK_WIDE_AREAS).flat(), new Set(allowed.areas.keys()))).toEqual([])
    expect(missing(Object.values(SUPPORT_SPEEDS), allowed.supportSpeeds)).toEqual([])
  })
})
