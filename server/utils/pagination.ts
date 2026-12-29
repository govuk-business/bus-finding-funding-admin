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
