import logger from '../../logger'
import type { Notify } from './notify'

/**
 * Keeps the codes instead of sending them: in the tests, and when running locally without a key, when it can also
 * write the code to the log so that it can be tried. Never used when the website is deployed, which does not start
 * without a key.
 */
export default class FakeNotify implements Notify {
  readonly sent: Array<{ emailAddress: string; code: string }> = []

  constructor(private readonly logCodes = false) {}

  async sendSignInCode(emailAddress: string, code: string): Promise<void> {
    this.sent.push({ emailAddress, code })
    if (this.logCodes) {
      logger.info(`NOTIFY_API_KEY is not set, so the sign-in code was not sent. It is ${code}`)
    }
  }

  /** The last code sent, for the tests */
  lastCode(): string {
    const last = this.sent.at(-1)
    if (!last) {
      throw new Error('No code has been sent')
    }
    return last.code
  }
}
