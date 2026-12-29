import type { Request } from 'express'

/** What the GOV.UK pagination component is given */
export interface Pagination {
  landmarkLabel: string
  previous?: { href: string }
  next?: { href: string }
  items: Array<{ ellipsis: true } | { number: number; href: string; current: boolean }>
}

/**
 * The links to the pages of a list: the first, the last, and those next to this one, with "…" where two or more are left out.
 * Undefined if there is only one page, which needs none.
 *
 * @param what what is listed, for people who use a screen reader, such as "Checks"
 * @param page the page shown, from 1 to `pages`
 * @param hrefFor the address of a page of the list
 */
export default function pagination(
  what: string,
  page: number,
  pages: number,
  hrefFor: (page: number) => string,
): Pagination | undefined {
  if (pages <= 1) return undefined
  const numbers = [...new Set([1, page - 1, page, page + 1, pages])].filter(number => number >= 1 && number <= pages)
  return {
    landmarkLabel: `${what}: pages`,
    previous: page > 1 ? { href: hrefFor(page - 1) } : undefined,
    next: page < pages ? { href: hrefFor(page + 1) } : undefined,
    items: numbers.flatMap((number, index) => {
      const linkTo = (to: number) => ({ number: to, href: hrefFor(to), current: to === page })
      const leftOut = index > 0 ? number - numbers[index - 1]! - 1 : 0
      // "…" would take as much room as the one link it stands for
      if (leftOut === 1) return [linkTo(number - 1), linkTo(number)]
      return leftOut > 1 ? [{ ellipsis: true as const }, linkTo(number)] : [linkTo(number)]
    }),
  }
}

/** The longest search that is taken. Written in an address it can be nine times as long, and a server takes only so much */
const LONGEST_SEARCH = 500

/** What is searched for in a list, and which page of it. Anything that is not a page number is the first */
export function listWanted(req: Request): { search: string; page: number } {
  const { q, page } = req.query
  // The validator refuses the character with code 0, which is in no text
  const search = typeof q === 'string' ? q.replaceAll('\0', '').trim().slice(0, LONGEST_SEARCH) : ''
  return { search, page: typeof page === 'string' && /^[1-9]\d{0,5}$/.test(page) ? Number(page) : 1 }
}

/** The address of a page of the list at `path`, which keeps the search */
export function listAddress(path: string, search: string, page: number): string {
  const query = new URLSearchParams({ ...(search && { q: search }), ...(page > 1 && { page: String(page) }) })
  return query.size ? `${path}?${query}` : path
}
