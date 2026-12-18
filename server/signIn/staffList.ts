/** What a person can do. View: see the schemes. Change: the same, and change them and see who changed them */
export type Level = 'view' | 'change'

export interface StaffMember {
  /** A short reference that is logged instead of the address */
  ref: string
  email: string
  level: Level
}

const EMAIL = /^[^@\s]+@[^@\s.]+(\.[^@\s.]+)+$/
const REF = /^[a-z0-9][a-z0-9-]{0,29}$/

/** An email address as it is compared: without spaces around it, and in lower case */
export function normaliseEmail(email: string): string {
  return email.trim().toLowerCase()
}

export function isEmailAddress(email: string): boolean {
  return email.length <= 254 && EMAIL.test(email)
}

/**
 * The people who can sign in, from the STAFF_LIST setting. The website does not start if the setting cannot be read.
 * A message never quotes the setting, because it holds email addresses.
 */
export class StaffList {
  private readonly byEmail = new Map<string, StaffMember>()

  private readonly byRef = new Map<string, StaffMember>()

  constructor(setting: string) {
    let entries: unknown
    try {
      entries = JSON.parse(setting)
    } catch (error) {
      throw new Error(
        `STAFF_LIST is not valid JSON${StaffList.where(setting, error)}. See "Who can sign in" in README.md`,
      )
    }
    if (!Array.isArray(entries) || entries.length === 0) {
      throw new Error('STAFF_LIST must be a list with at least one person in it')
    }
    entries.forEach((entry: unknown, index) => {
      const member = StaffList.read(entry, index)
      if (this.byEmail.has(member.email) || this.byRef.has(member.ref)) {
        throw new Error(`STAFF_LIST entry ${index + 1} has the same email address or ref as an earlier one`)
      }
      this.byEmail.set(member.email, member)
      this.byRef.set(member.ref, member)
    })
  }

  /**
   * Where the JSON goes wrong, to help whoever set it. JSON.parse's own message is not used, because it can quote part of
   * the list. The line and column are given only when JSON.parse gives them. A character is named only if it is one of
   * the few that JSON is built from, or a curly quote, so nothing from an address can be shown
   */
  private static where(setting: string, error: unknown): string {
    const message = error instanceof Error ? error.message : ''
    if (/end of JSON input/i.test(message)) {
      return ': it ends too soon'
    }
    const place = /at position (\d+) \(line (\d+) column (\d+)\)$/.exec(message)
    const at = place ? Number(place[1]) : -1
    if (at >= setting.trimEnd().length) {
      return ': it ends too soon'
    }
    const character = at >= 0 ? setting[at] : /^Unexpected token '(.)'/u.exec(message)?.[1]
    const curly = character !== undefined && '\u2018\u2019\u201c\u201d'.includes(character)
    const named = character !== undefined && (curly || '{}[],:"'.includes(character))
    const parts = [
      place ? ` at line ${place[2]}, column ${place[3]}` : '',
      named ? `, where there is ${JSON.stringify(character)}` : '',
      character === '{' ? '. There may be a comma missing between two entries' : '',
      curly ? '. Use straight quotes, not curly ones' : '',
    ]
    return parts.join('')
  }

  private static read(entry: unknown, index: number): StaffMember {
    const { ref, email, level } = (typeof entry === 'object' && entry !== null ? entry : {}) as Record<string, unknown>
    const problem = (what: string) => new Error(`STAFF_LIST entry ${index + 1} ${what}`)
    if (typeof ref !== 'string' || !REF.test(ref)) {
      throw problem('needs a ref of up to 30 lower-case letters, numbers and hyphens')
    }
    if (typeof email !== 'string' || !isEmailAddress(normaliseEmail(email))) {
      throw problem('needs an email address')
    }
    if (level !== 'view' && level !== 'change') {
      throw problem('needs a level of "view" or "change"')
    }
    return { ref, email: normaliseEmail(email), level }
  }

  find(email: string): StaffMember | undefined {
    return this.byEmail.get(normaliseEmail(email))
  }

  findByRef(ref: string): StaffMember | undefined {
    return this.byRef.get(ref)
  }

  get size(): number {
    return this.byRef.size
  }
}
