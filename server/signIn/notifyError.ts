import LoggableError from '../utils/loggableError'

/**
 * Notify turned the email down, for example because it is in trial mode and the address is not on its list. Its
 * message holds only the status and Notify's error codes, such as BadRequestError, and not Notify's messages, which can
 * quote what was sent. So it can be logged.
 */
export default class NotifyError extends LoggableError {
  constructor(
    readonly status: number,
    readonly codes: string[],
  ) {
    super(`GOV.UK Notify returned ${status}${codes.length > 0 ? `: ${codes.join(', ')}` : ''}`)
    this.name = 'NotifyError'
  }
}
