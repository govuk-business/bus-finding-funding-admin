import { StaffList } from './staffList'

const person = { ref: 'p-1', email: 'First.Person@example.com', level: 'change' }

describe('the list of staff', () => {
  it('finds a person by address, whatever the case and spaces', () => {
    const list = new StaffList(JSON.stringify([person, { ref: 'p-2', email: 'second@example.com', level: 'view' }]))

    expect(list.find(' first.person@EXAMPLE.com ')).toEqual({ ...person, email: 'first.person@example.com' })
    expect(list.findByRef('p-2')?.level).toBe('view')
    expect(list.find('third@example.com')).toBeUndefined()
    expect(list.size).toBe(2)
  })

  it.each([
    ['', 'not valid JSON'],
    ['{}', 'at least one person'],
    ['[]', 'at least one person'],
    [JSON.stringify([{ ...person, ref: 'Has Spaces' }]), 'needs a ref'],
    [JSON.stringify([{ ...person, email: 'not-an-address' }]), 'needs an email address'],
    [JSON.stringify([{ ...person, level: 'admin' }]), 'needs a level'],
    [JSON.stringify([person, { ...person, ref: 'p-2' }]), 'the same email address or ref'],
    [JSON.stringify([person, { ...person, email: 'other@example.com' }]), 'the same email address or ref'],
  ])('stops the website starting if the setting is %s', (setting, problem) => {
    expect(() => new StaffList(setting)).toThrow(problem)
  })

  it.each([
    [
      `[${JSON.stringify(person)}${JSON.stringify(person)}]`,
      ' at line 1, column 67, where there is "{". There may be a comma missing between two entries.',
    ],
    [
      `[\n  ${JSON.stringify(person)},\n  ${JSON.stringify(person)}\n  ${JSON.stringify(person)}\n]`,
      ' at line 4, column 3, where there is "{". There may be a comma missing',
    ],
    ['[{\u201cref\u201d: "p-1"}]', ', where there is "\u201c". Use straight quotes, not curly ones.'],
    ['[{"ref": "p-1", "email": first.person@example.com}]', 'STAFF_LIST is not valid JSON. See'],
    [`[{"ref": "p-1", "email": "o'brien@example.com"},, {}]`, ', where there is ",".'],
    ['[{"ref": "p-1"', 'it ends too soon'],
    ['[', 'it ends too soon'],
  ])('says where the JSON goes wrong in %s, without quoting it', (setting, where) => {
    expect(() => new StaffList(setting)).toThrow(where)
    expect(() => new StaffList(setting)).toThrow(
      expect.objectContaining({ message: expect.not.stringMatching(/@|first|brien|'/) }),
    )
  })

  it('never quotes an address in a message', () => {
    const bad = JSON.stringify([person, { ...person, level: 'admin', ref: 'p-2' }])

    expect(() => new StaffList(bad)).toThrow(expect.objectContaining({ message: expect.not.stringContaining('@') }))
  })
})
