import crypto from 'node:crypto'
import NotifyError from './notifyError'

/**
 * Sends the sign-in code by GOV.UK Notify: https://docs.notifications.service.gov.uk/rest-api.html. The same as Find
 * funding's, with the code in place of a link.
 */
export interface Notify {
  sendSignInCode(emailAddress: string, code: string): Promise<void>
}

const TIMEOUT_MS = 5000

function base64url(value: object): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url')
}

export class NotifyApi implements Notify {
  private readonly serviceId: string

  private readonly secret: string

  constructor(
    apiKey: string,
    private readonly templateId: string,
    private readonly baseUrl = 'https://api.notifications.service.gov.uk',
    private readonly fetchFn: typeof fetch = fetch,
  ) {
    // A key is its name, the service ID and a secret, joined by hyphens. Both IDs are 36 characters long
    if (apiKey.length < 74) {
      throw new Error('NOTIFY_API_KEY is not a GOV.UK Notify API key')
    }
    this.serviceId = apiKey.slice(-73, -37)
    this.secret = apiKey.slice(-36)
  }

  /** Notify takes a token signed with the key's secret, and only one made in the last 30 seconds */
  token(now = Date.now()): string {
    const unsigned = `${base64url({ typ: 'JWT', alg: 'HS256' })}.${base64url({ iss: this.serviceId, iat: Math.floor(now / 1000) })}`
    return `${unsigned}.${crypto.createHmac('sha256', this.secret).update(unsigned).digest('base64url')}`
  }

  async sendSignInCode(emailAddress: string, code: string): Promise<void> {
    const res = await this.fetchFn(`${this.baseUrl}/v2/notifications/email`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.token()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ template_id: this.templateId, email_address: emailAddress, personalisation: { code } }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (res.ok) {
      return
    }
    const body = (await res.json().catch(() => ({}))) as { errors?: Array<{ error?: unknown }> }
    const codes = (body.errors ?? []).map(e =>
      typeof e.error === 'string' && /^\w{1,40}$/.test(e.error) ? e.error : 'error',
    )
    throw new NotifyError(res.status, codes)
  }
}
