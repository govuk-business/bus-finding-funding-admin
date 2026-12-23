import type { Lists } from '../data/fundingData/types'
import { areasTyped } from './areas'

type Area = Lists['areas'][number]
const area = (code: string, name: string, level: Area['level'] = 'local-authority', districts?: string[]) =>
  ({ code, name, level, ...(districts ? { districts } : {}) }) as Area

const lists = {
  areas: [
    area('E92000001', 'England', 'country'),
    area('E12000005', 'West Midlands', 'region'),
    area('E12000007', 'London', 'region'),
    area('E10000007', 'Derbyshire', 'county', ['E07000032', 'E07000033']),
    area('E07000032', 'Amber Valley'),
    area('E07000033', 'Bolsover'),
    area('E06000015', 'Derby'),
    area('E06000052', 'Cornwall'),
    area('E07000008', 'Cambridge'),
    area('W06000013', 'Bridgend'),
    area('W06000011', 'Swansea'),
    area('E10000099', 'Emptyshire', 'county', []),
    area('E06000047', 'County Durham'),
    area('E08000025', 'Birmingham'),
    area('E08000035', 'Leeds'),
    area('E08000038', 'Barnsley'),
    area('E08000039', 'Sheffield'),
    area('E09000001', 'City of London'),
    area('E09000007', 'Camden'),
    area('E06000065', 'North Yorkshire'),
    area('E06000023', 'Bristol, City of'),
    area('E06000058', 'Bournemouth, Christchurch and Poole'),
    area('E06000010', 'Kingston upon Hull, City of'),
    area('E08000013', 'St. Helens'),
    area('E07000146', "King's Lynn and West Norfolk"),
    area('E08000021', 'Newcastle upon Tyne'),
    area('E07000195', 'Newcastle-under-Lyme'),
    area('S12000033', 'Aberdeen City'),
    area('S12000034', 'Aberdeenshire'),
    area('S12000036', 'City of Edinburgh'),
  ],
} as Lists

const typed = (text: string) => areasTyped(text, lists)
const codes = (text: string) => {
  const { localAuthorities, problems } = typed(text)
  return problems.length ? problems : localAuthorities
}

describe('the areas typed on a form', () => {
  it.each([
    ['Sheffield', 'E08000039'],
    ['Sheffield City Council', 'E08000039'],
    ['sheffield council', 'E08000039'],
    ['Metropolitan Borough of Barnsley', 'E08000038'],
    ['Barnsley Metropolitan Borough Council', 'E08000038'],
    ['London Borough of Camden', 'E09000007'],
    ['Bristol', 'E06000023'],
    ['Bristol, City of', 'E06000023'],
    ['Bristol City Council', 'E06000023'],
    ['Kingston upon Hull', 'E06000010'],
    ['Durham County Council', 'E06000047'],
    ['St Helens', 'E08000013'],
    ['Kings Lynn & West Norfolk', 'E07000146'],
    ['King’s Lynn and West Norfolk Borough Council', 'E07000146'],
    ['Newcastle under Lyme', 'E07000195'],
    ['Aberdeen', 'S12000033'],
    ['Cornwall County Council', 'E06000052'],
    ['Bridgend County Borough Council', 'W06000013'],
    ['City and County of Swansea', 'W06000011'],
    ['City and County of Swansea Council', 'W06000011'],
    ['"E08000025"', 'E08000025'],
    ['• E08000025', 'E08000025'],
    ['E08000025 — Birmingham', 'E08000025'],
    ['City of Edinburgh Council', 'S12000036'],
    ['E08000025', 'E08000025'],
    [' e08000025 ', 'E08000025'],
    ['E08000025\u200b', 'E08000025'],
    ['E08000025 Birmingham', 'E08000025'],
    ['Birmingham (E08000025)', 'E08000025'],
    ['Birmingham City Council - E08000025', 'E08000025'],
    ['E08000025\tBirmingham', 'E08000025'],
    ['E06000023 Bristol, City of', 'E06000023'],
    ['Bournemouth, Christchurch and Poole (E06000058)', 'E06000058'],
    ['E06000023, Bristol, City of', 'E06000023'],
    ['E08000019', 'E08000039'],
    ['E08000019 Sheffield', 'E08000039'],
    ['E08000016', 'E08000038'],
  ])('finds the council in %j', (text, code) => {
    expect(codes(text)).toEqual([code])
  })

  it.each([
    ['one to a line', 'Leeds\r\nE08000025\r\n'],
    ['with commas', 'Leeds, E08000025,'],
    ['with semicolons', 'Leeds; Birmingham'],
    ['with only spaces between codes', 'E08000035 E08000025'],
    ['with a slash between codes', 'E08000035 / E08000025'],
    ['more than once', 'Leeds, E08000035, Birmingham'],
  ])('takes several: %s', (_, text) => {
    expect(codes(text)).toEqual(['E08000035', 'E08000025'])
  })

  it('keeps a name with a comma in it whole, among others with commas', () => {
    expect(codes('Leeds, Bristol, City of, Bournemouth, Christchurch and Poole, Derby')).toEqual([
      'E08000035',
      'E06000023',
      'E06000058',
      'E06000015',
    ])
  })

  it('takes a county as its districts, and does not take it for a city with a name like it', () => {
    expect(codes('Derbyshire County Council')).toEqual(['E07000032', 'E07000033'])
    expect(codes('Derby City Council')).toEqual(['E06000015'])
  })

  it.each(['E12000005', 'West Midlands', 'west midlands', 'E12000005 West Midlands'])(
    'takes %j as the region',
    text => {
      expect(typed(text)).toEqual({
        countries: [],
        regions: ['West Midlands'],
        localAuthorities: [],
        problems: [],
        moreProblems: 0,
      })
    },
  )

  it('takes a country, a region and a council together', () => {
    expect(typed('England\nE12000005\nE08000025')).toEqual({
      countries: ['England'],
      regions: ['West Midlands'],
      localAuthorities: ['E08000025'],
      problems: [],
      moreProblems: 0,
    })
  })

  it('never takes London for the City of London, or the other way round', () => {
    expect(typed('London')).toMatchObject({ regions: ['London'], localAuthorities: [], problems: [], moreProblems: 0 })
    expect(typed('City of London')).toMatchObject({
      regions: [],
      localAuthorities: ['E09000001'],
      problems: [],
      moreProblems: 0,
    })
    expect(typed('London Council').problems).toHaveLength(1)
  })

  it.each([
    ['Sheffeild', 'Sheffeild is not on the list. Did you mean Sheffield?'],
    ['Newcastle', 'Newcastle is not on the list. Did you mean Newcastle upon Tyne or Newcastle-under-Lyme?'],
    ['Hull', 'Hull is not on the list. Did you mean Kingston upon Hull, City of?'],
    ['South Yorkshire', 'South Yorkshire is not on the list. Check the spelling, or use its code'],
    [
      'West Midlands Combined Authority',
      'West Midlands Combined Authority is not on the list. Check the spelling, or use its code',
    ],
    ['E47000002', 'E47000002 is not the code of a current local authority, county, region or country'],
    ['E0800025', 'E0800025 is not a code: a code is a letter and 8 numbers'],
    ['E08000025 Leeds', 'E08000025 is Birmingham, not Leeds'],
    ['E08000025\tLeeds', 'E08000025 is Birmingham, not Leeds'],
    ['E09000001\tLondon', 'E09000001 is City of London, not London'],
    ['Derby County Council', 'Derby County Council is not on the list. Did you mean Derby or Derbyshire?'],
    ['The County of Derby', 'The County of Derby is not on the list. Did you mean Derby or Derbyshire?'],
    ['County of Derby', 'County of Derby is not on the list. Did you mean Derby or Derbyshire?'],
    ['Cambridge County Council', 'Cambridge County Council is not on the list. Did you mean Cambridge?'],
    ['E10000099', 'E10000099 is not the code of a current local authority, county, region or country'],
    ['x'.repeat(100), `${'x'.repeat(60)}… is not on the list. Check the spelling, or use its code`],
    [
      'E08000025 E08000035 Leeds',
      'E08000025 E08000035 Leeds has more than one code and a name. Put each on a line of its own',
    ],
  ])('says why %j cannot be used', (text, problem) => {
    expect(typed(text).problems).toEqual([problem])
  })

  it.each([
    ['many names', 'Zz,'.repeat(30_000)],
    ['one long name', `s${'x'.repeat(100_000)}`],
    ['a long gap beside a code', `a${' '.repeat(99_000)} E08000025 b, c, d`],
    ['a long gap after a name', `Leeds${' '.repeat(99_000)}x`],
    ['many commas', ','.repeat(100_000)],
    ['many codes on a line', 'E08000025 '.repeat(10_000)],
  ])('is quick with %s', (_, text) => {
    const start = Date.now()
    typed(text)
    expect(Date.now() - start).toBeLessThan(1000)
  })

  it('counts the problems it does not show', () => {
    expect(typed('Zz,'.repeat(5000))).toMatchObject({ problems: { length: 3 }, moreProblems: 4997 })
  })

  it('is nothing when nothing is typed', () => {
    expect(typed(' \r\n , \n')).toEqual({
      countries: [],
      regions: [],
      localAuthorities: [],
      problems: [],
      moreProblems: 0,
    })
  })
})
