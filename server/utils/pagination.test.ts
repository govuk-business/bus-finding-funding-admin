import pagination from './pagination'

const linksFor = (page: number, pages: number) =>
  pagination('Checks', page, pages, number => `/list?page=${number}`)?.items.map(item => {
    if ('ellipsis' in item) return '…'
    return item.current ? `[${item.number}]` : `${item.number}`
  })

describe('the links to the pages of a list', () => {
  it.each([
    [1, 2, '[1] 2'],
    [2, 3, '1 [2] 3'],
    [1, 4, '[1] 2 3 4'],
    [4, 7, '1 2 3 [4] 5 6 7'],
    [1, 9, '[1] 2 … 9'],
    [3, 9, '1 2 [3] 4 … 9'],
    [4, 9, '1 2 3 [4] 5 … 9'],
    [5, 9, '1 … 4 [5] 6 … 9'],
    [9, 9, '1 … 8 [9]'],
  ])('on page %s of %s', (page, pages, links) => {
    expect(linksFor(page, pages)?.join(' ')).toBe(links)
  })

  it.each([0, 1])('are not needed for %s pages', pages => {
    expect(linksFor(1, pages)).toBeUndefined()
  })

  it('go back and forward, except past either end', () => {
    const ends = (page: number) => {
      const { previous, next } = pagination('Checks', page, 3, number => `/list?page=${number}`)!
      return [previous?.href, next?.href]
    }

    expect(ends(1)).toEqual([undefined, '/list?page=2'])
    expect(ends(2)).toEqual(['/list?page=1', '/list?page=3'])
    expect(ends(3)).toEqual(['/list?page=2', undefined])
  })
})
