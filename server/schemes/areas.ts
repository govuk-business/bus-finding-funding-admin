import type { Lists } from '../data/fundingData/types'

type Area = Lists['areas'][number]

export interface AreasTyped {
  countries: string[]
  regions: string[]
  /** By code. A county is its districts */
  localAuthorities: string[]
  /** The first few that could not be used, each with why, ready to show */
  problems: string[]
  /** How many more could not be used */
  moreProblems: number
}

/** Codes that were replaced by one new code for the same council, in April 2025. They are still in lists people use */
const REPLACED: Record<string, string> = {
  E08000016: 'E08000038', // Barnsley
  E08000019: 'E08000039', // Sheffield
}

const CODE = /\b[A-Z]\d{8}\b/gi
const MOST_SUGGESTED = 3
const MOST_PROBLEMS = 3
/** The most parts between commas that are tried as one: a code, and a name with a comma in it. No name has two */
const MOST_PARTS = 3

/** A name without its case, accents or punctuation: "St. Helens" and "st helens" are the same */
const plain = (name: string) =>
  name
    .normalize('NFKD')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’.\p{M}\p{Cf}]/gu, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()

const KINDS = 'metropolitan borough|metropolitan district|london borough|royal borough|county borough|city and county'
const KIND_BEFORE = new RegExp(`^(${KINDS}|borough|city|county) of `)
const KIND_AFTER = new RegExp(` (${KINDS}|borough|district|city|county)$`)

/** A plain name without the words for the kind of council: "sheffield city council" and "sheffield" are the same */
const withoutKind = (name: string) =>
  name
    .replace(/^the /, '')
    .replace(KIND_BEFORE, '')
    .replace(/^county /, '')
    .replace(/ council$/, '')
    .replace(/ (city|county) of$/, '')
    .replace(KIND_AFTER, '')

/** Whether a plain name says that it is a county: "derby county council" is not the city of Derby */
const saysCounty = (name: string) =>
  /^(the )?county | county( council| of)?$/.test(name) && !/\bcity and county( of |( council)?$)/.test(name)

/** How many letters must be added, taken out or changed to turn one word into the other */
function lettersApart(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, index) => index)
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i]
    for (let j = 1; j <= b.length; j += 1) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    }
    row = next
  }
  return row[b.length]
}

/** Finds areas by code, by name, or by the name people use for a council */
class AreaFinder {
  private readonly byCode: Map<string, Area>

  private readonly byName: Map<string, Area>

  /** Only councils and counties, and only where the short name means one area: "London" is the region, not the City */
  private readonly byShortName = new Map<string, Area>()

  private readonly known: Array<{ area: Area; short: string }>

  constructor(lists: Lists) {
    // A county with no districts would be sent as no area at all, which means the whole of the UK
    const areas = lists.areas.filter(({ level, districts }) => level !== 'county' || districts?.length)
    this.known = areas.map(area => ({ area, short: withoutKind(plain(area.name)) }))
    this.byCode = new Map(areas.map(area => [area.code, area]))
    this.byName = new Map(areas.map(area => [plain(area.name), area]))
    const councils = this.known.filter(({ area }) => area.level === 'local-authority' || area.level === 'county')
    const shortNames = councils.map(({ short }) => short)
    councils.forEach(({ area, short }) => {
      const other = this.byName.get(short)
      if ((!other || other === area) && shortNames.indexOf(short) === shortNames.lastIndexOf(short)) {
        this.byShortName.set(short, area)
      }
    })
  }

  withCode(code: string): Area | undefined {
    const given = code.toUpperCase()
    return this.byCode.get(REPLACED[given] ?? given)
  }

  named(name: string): Area | undefined {
    const given = plain(name)
    const exact = this.byName.get(given)
    if (exact) return exact
    const area = this.byShortName.get(withoutKind(given))
    return area && saysCounty(given) && !this.canBeCounty(area) ? undefined : area
  }

  /**
   * Whether a council may be called a county council: a county, or a council that does the work of one, such as Cornwall
   * or County Durham. Not a city with a county named after it, such as Derby
   */
  private canBeCounty(area: Area): boolean {
    if (area.level === 'county') return true
    const shire = `${withoutKind(plain(area.name))}shire`
    return /^[EW]06/.test(area.code) && !this.known.some(({ short }) => short.split(' ').includes(shire))
  }

  /**
   * The names most like one that was not found. A misspelt name must start with the same letter, so that "South" never
   * suggests "North"
   */
  like(name: string): string[] {
    const given = withoutKind(plain(name))
    if (given.length < 3) return []
    const limit = Math.min(2, given.length / 4)
    return this.known
      .map(({ area, short }) => {
        if (` ${short} `.includes(` ${given} `)) return { area, apart: 0 }
        if (given.length > 3 && short.startsWith(given)) return { area, apart: 0.5 }
        // Comparing the letters takes time, so only where the lengths are close enough
        const worthIt = short[0] === given[0] && Math.abs(short.length - given.length) <= limit
        return { area, apart: worthIt ? lettersApart(short, given) : Infinity }
      })
      .filter(({ apart }) => apart <= limit)
      .sort((a, b) => a.apart - b.apart)
      .slice(0, MOST_SUGGESTED)
      .map(({ area }) => area.name)
  }
}

/** From the first letter or number to the last. It looks at each character once, however long the text is */
function trimmed(text: string): string {
  const start = text.search(/[\p{L}\p{N}]/u)
  if (start < 0) return ''
  let end = text.length
  while (end > start && !/[\p{L}\p{N}]/u.test(text[end - 1])) end -= 1
  return text.slice(start, end)
}

const LONGEST_SHOWN = 60
const shortened = (text: string) => (text.length > LONGEST_SHOWN ? `${text.slice(0, LONGEST_SHOWN)}…` : text)

/** What was found, or why nothing was. The reason is worked out only if it is shown, as suggesting names takes time */
interface Found {
  areas: Area[]
  problem?: () => string
}

/** One name or code, or a code with its name beside it */
function find(text: string, finder: AreaFinder): Found {
  const named = finder.named(text)
  if (named) return { areas: [named] }

  const codes = text.match(CODE) ?? []
  if (!codes.length) {
    return {
      areas: [],
      problem: () => {
        const shown = shortened(text)
        if (/^[a-z]\d+$/i.test(text)) return `${shown} is not a code: a code is a letter and 8 numbers`
        const like = finder.like(text)
        return like.length
          ? `${shown} is not on the list. Did you mean ${like.join(' or ')}?`
          : `${shown} is not on the list. Check the spelling, or use its code`
      },
    }
  }

  const unknown = codes.find(code => !finder.withCode(code))
  if (unknown) {
    return {
      areas: [],
      problem: () => `${unknown} is not the code of a current local authority, county, region or country`,
    }
  }
  const areas = codes.flatMap(code => finder.withCode(code) ?? [])
  const beside = trimmed(text.replace(CODE, ' '))
  if (!beside || (areas.length === 1 && finder.named(beside) === areas[0])) return { areas }
  return {
    areas: [],
    problem: () =>
      areas.length === 1
        ? `${codes[0]} is ${areas[0].name}, not ${shortened(beside)}`
        : `${shortened(text)} has more than one code and a name. Put each on a line of its own`,
  }
}

/**
 * The areas typed on the form, by name or code, on lines of their own or with commas between them. Some names have a
 * comma in them, such as "Bristol, City of", so a few parts are tried together first
 */
export function areasTyped(text: string, lists: Lists): AreasTyped {
  const finder = new AreaFinder(lists)
  const found: Area[] = []
  const problems: (() => string)[] = []

  text.split(/[\r\n;]+/).forEach(line => {
    const parts = line
      .split(',')
      .map(part => part.replace(/\p{Cf}/gu, '').trim())
      .filter(Boolean)
    let next = 0
    while (next < parts.length) {
      let end = Math.min(next + MOST_PARTS, parts.length)
      let result = find(parts.slice(next, end).join(', '), finder)
      while (end > next + 1 && result.problem) {
        end -= 1
        result = find(parts.slice(next, end).join(', '), finder)
      }
      found.push(...result.areas)
      if (result.problem) problems.push(result.problem)
      next = end
    }
  })

  const names = (level: string) => [...new Set(found.filter(area => area.level === level).map(area => area.name))]
  return {
    countries: names('country'),
    regions: names('region'),
    localAuthorities: [
      ...new Set(
        found.flatMap(area => {
          if (area.level === 'county') return area.districts ?? []
          return area.level === 'local-authority' ? [area.code] : []
        }),
      ),
    ],
    problems: problems.slice(0, MOST_PROBLEMS).map(problem => problem()),
    moreProblems: Math.max(0, problems.length - MOST_PROBLEMS),
  }
}
