import { NotifyApi } from './notify'
import NotifyError from './notifyError'
import { errorSerializer } from '../utils/loggableError'

const serviceId = '26785a09-ab16-4eb0-8407-a37497a57506'
const secret = '3d844edf-8d35-48ac-975b-e847b4f122b0'
const apiKey = `test-key-${serviceId}-${secret}`

function fakeFetch(status: number, body: object = {}) {
  return jest.fn().mockResolvedValue({ ok: status < 300, status, json: async () => body })
}

describe('GOV.UK Notify', () => {
  it('sends the code with the template', async () => {
    const fetchFn = fakeFetch(201)
    await new NotifyApi(apiKey, 'template-1', 'https://notify.test', fetchFn).sendSignInCode('a@example.com', '123456')

    const [url, init] = fetchFn.mock.calls[0]
    expect(url).toBe('https://notify.test/v2/notifications/email')
    expect(JSON.parse(init.body)).toEqual({
      template_id: 'template-1',
      email_address: 'a@example.com',
      personalisation: { code: '123456' },
    })
    expect(init.headers.Authorization).toMatch(/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/)
  })

  it('signs a token for the service, made now', () => {
    const token = new NotifyApi(apiKey, 'template-1').token(1_700_000_000_000)
    const claims = JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString())

    expect(claims).toEqual({ iss: serviceId, iat: 1_700_000_000 })
    expect(token).not.toContain(secret)
  })

  it('says what went wrong without quoting what was sent', async () => {
    const fetchFn = fakeFetch(400, { errors: [{ error: 'BadRequestError', message: 'Can’t send to a@example.com' }] })
    const sending = new NotifyApi(apiKey, 't', 'https://notify.test', fetchFn).sendSignInCode('a@example.com', '1')

    await expect(sending).rejects.toThrow(new NotifyError(400, ['BadRequestError']))
    await expect(sending).rejects.toThrow(expect.objectContaining({ message: expect.not.stringContaining('@') }))
  })

  it('does not start with something that is not a key', () => {
    expect(() => new NotifyApi('short', 't')).toThrow('NOTIFY_API_KEY is not a GOV.UK Notify API key')
  })

  it('can be logged with its status and codes, and nothing else', () => {
    expect(errorSerializer(new NotifyError(403, ['AuthError']))).toMatchObject({
      type: 'NotifyError',
      message: 'GOV.UK Notify returned 403: AuthError',
    })
  })
})
