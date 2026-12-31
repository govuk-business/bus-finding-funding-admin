/** How long a press is remembered. One sent before the first finished can still carry the change in its session */
const REMEMBERED_FOR = 10 * 60 * 1000

/**
 * Tells a second press of a save button from the first, by the check ID on the page. It is told before anything else is
 * done, so that two presses at the same moment do not both send the change
 */
export default class PressedOnce {
  private readonly pressed = new Map<string, number>()

  has(checkId: string): boolean {
    return this.pressed.has(checkId)
  }

  add(checkId: string): void {
    const before = Date.now() - REMEMBERED_FOR
    this.pressed.forEach((at, held) => {
      if (at < before) this.pressed.delete(held)
    })
    this.pressed.set(checkId, Date.now())
  }

  /** Nothing was saved, so the button can be pressed again */
  forget(checkId: string): void {
    this.pressed.delete(checkId)
  }
}
