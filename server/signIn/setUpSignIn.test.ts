import request from 'supertest'
import logger from '../../logger'
import {
  appWithAllRoutes,
  askForCode,
  csrfTokenIn,
  enterCode,
  resetConfig,
  signedInAs,
  signOut,
  testStaff,
} from '../routes/testutils/appSetup'
import FakeNotify from './fakeNotify'
import { StaffList } from './staffList'
import * as requestContext from '../utils/requestContext'

const MINUTE = 60 * 1000
const notOnTheList = 'someone.else@example.com'

let logged: jest.SpyInstance[]

beforeEach(() => {
  logged = (['info', 'warn', 'error'] as const).map(level => jest.spyOn(logger, level).mockImplementation())
})

afterEach(() => {
  jest.restoreAllMocks()
  resetConfig()
})

function browser(notify = new FakeNotify(), staffList?: StaffList) {
  const app = appWithAllRoutes({}, { notify, staffList })
  return { app, agent: request.agent(app), notify }
}

function laterBy(ms: number) {
  const now = Date.now()
  jest.spyOn(Date, 'now').mockReturnValue(now + ms)
}

describe('signing in', () => {
  it('lets a person on the list sign in with a code sent to their address', async () => {
    const { agent, notify } = browser()
    await agent.get('/').expect(302).expect('Location', '/sign-in')

    const code = await askForCode(agent, notify, ' Change.Person@Example.com ')
    expect(notify.sent).toEqual([{ emailAddress: testStaff.change.email, code: expect.stringMatching(/^\d{6}$/) }])

    await enterCode(agent, code!).then(res => expect(res.headers.location).toBe('/'))
    await agent.get('/').expect(200)
  })

  it('goes back to the page that was asked for', async () => {
    const { agent, notify } = browser()
    const asked = await agent.get('/unknown?a=1&b=2').expect(302)

    const code = await askForCode(agent, notify, testStaff.view.email, asked.headers.location)
    const res = await enterCode(agent, code!)

    expect(res.headers.location).toBe('/unknown?a=1&b=2')
  })

  it.each(['//evil.example', '/\\evil.example', 'https://evil.example', '/a\u0000b', '/a\tb', 'a'])(
    'never goes to %j after signing in',
    async returnUrl => {
      const { agent, notify } = browser()
      const code = await askForCode(
        agent,
        notify,
        testStaff.view.email,
        `/sign-in?returnUrl=${encodeURIComponent(returnUrl)}`,
      )
      const res = await enterCode(agent, code!)

      expect(res.headers.location).toBe('/')
    },
  )

  it('does not give a session to a visitor who has not seen a form', async () => {
    const res = await request(appWithAllRoutes()).get('/schemes?name=a').expect(302)

    expect(res.headers.location).toBe('/sign-in?returnUrl=%2Fschemes%3Fname%3Da')
    expect(res.get('Set-Cookie')).toBeUndefined()
  })

  it('gives a new session when a person signs in', async () => {
    const { agent, notify } = browser()
    const first = (await agent.get('/sign-in')).get('Set-Cookie')?.[0]?.split(';')[0]
    const code = await askForCode(agent, notify, testStaff.view.email)
    const signedIn = (await enterCode(agent, code!)).get('Set-Cookie')?.[0] ?? ''

    expect(signedIn.split(';')[0]).not.toBe(first)
    expect(signedIn).toContain('HttpOnly')
    expect(signedIn).toContain('SameSite=Lax')
  })

  it('only sends the cookie over HTTPS when the website is deployed', async () => {
    const res = await request(appWithAllRoutes({ httpsOnly: true }))
      .get('/sign-in')
      .set('X-Forwarded-Proto', 'https')
      .expect(200)

    expect(res.get('Set-Cookie')?.[0]).toContain('Secure')
  })

  it('does not let a person who is not on the list sign in, or say why', async () => {
    const onList = browser()
    const offList = browser(onList.notify)
    await askForCode(onList.agent, onList.notify, testStaff.view.email)
    const page = await offList.agent.get('/sign-in')
    const res = await offList.agent
      .post('/sign-in')
      .type('form')
      .send({ _csrf: csrfTokenIn(page.text), email: notOnTheList })

    expect(res.status).toBe(302)
    expect(res.headers.location).toBe('/sign-in/code')
    expect(onList.notify.sent).toHaveLength(1)
    const codePage = await offList.agent.get('/sign-in/code').expect(200)
    expect(codePage.text).toContain(`If ${notOnTheList} can use this website`)

    // Not even with a code sent to someone else
    const tried = await enterCode(offList.agent, onList.notify.lastCode())
    expect(tried.status).toBe(400)
    await offList.agent.get('/').expect(302).expect('Location', '/sign-in')
  })

  it('answers at once, without waiting for the email to be sent', async () => {
    const notify = new FakeNotify()
    jest.spyOn(notify, 'sendSignInCode').mockImplementation(
      () =>
        new Promise<void>(() => {
          // Never sent
        }),
    )
    const { agent } = browser(notify)
    const page = await agent.get('/sign-in')

    await agent
      .post('/sign-in')
      .type('form')
      .send({ _csrf: csrfTokenIn(page.text), email: testStaff.view.email })
      .expect(302)
  })

  it('logs when an email cannot be sent, without the address', async () => {
    const notify = new FakeNotify()
    jest.spyOn(notify, 'sendSignInCode').mockRejectedValue(new Error('GOV.UK Notify returned 400: BadRequestError'))
    const { agent } = browser(notify)
    await askForCode(agent, notify, testStaff.view.email)
    await new Promise(resolve => {
      setTimeout(resolve, 10)
    })

    expect(logger.error).toHaveBeenCalledWith(
      { err: expect.any(Error), 'user.id': testStaff.view.ref },
      'The sign-in code could not be sent',
    )
  })

  it('asks again for an address that is not one', async () => {
    const { agent } = browser()
    const page = await agent.get('/sign-in')
    const res = await agent
      .post('/sign-in')
      .type('form')
      .send({ _csrf: csrfTokenIn(page.text), email: 'not an address' })
      .expect(400)

    expect(res.text).toContain('Enter your work email address')
  })
})

describe('a code', () => {
  it('works once', async () => {
    const { agent, notify } = browser()
    const code = await askForCode(agent, notify, testStaff.view.email)
    await enterCode(agent, code!).then(res => expect(res.status).toBe(302))
    await signOut(agent).then(res => expect(res.status).toBe(302))

    await agent.get('/sign-in/code').expect(302).expect('Location', '/sign-in')
    await agent.get('/').expect(302).expect('Location', '/sign-in')
  })

  it('only works in the browser that asked for it', async () => {
    const asked = browser()
    const other = browser(asked.notify)
    const code = await askForCode(asked.agent, asked.notify, testStaff.view.email)
    const page = await other.agent.get('/sign-in')

    await other.agent
      .post('/sign-in/code')
      .type('form')
      .send({ _csrf: csrfTokenIn(page.text), code })
      .expect(302)
      .expect('Location', '/sign-in')
    await other.agent.get('/').expect(302).expect('Location', '/sign-in')
  })

  it('stops working when a new one is asked for', async () => {
    const { agent, notify } = browser()
    const old = await askForCode(agent, notify, testStaff.view.email)
    let latest = await askForCode(agent, notify, testStaff.view.email)
    while (latest === old) {
      // eslint-disable-next-line no-await-in-loop
      latest = await askForCode(agent, notify, testStaff.change.email)
    }

    expect((await enterCode(agent, old!)).status).toBe(400)
  })

  it('stops working after 10 minutes', async () => {
    const { agent, notify } = browser()
    const code = await askForCode(agent, notify, testStaff.view.email)
    const page = await agent.get('/sign-in/code')
    laterBy(10 * MINUTE + 1000)

    const res = await agent
      .post('/sign-in/code')
      .type('form')
      .send({ _csrf: csrfTokenIn(page.text), code })
      .expect(400)
    expect(res.text).toContain('That code has stopped working')
  })

  it('stops working after five wrong tries', async () => {
    const { agent, notify } = browser()
    const code = await askForCode(agent, notify, testStaff.view.email)
    const wrong = code === '000000' ? '111111' : '000000'
    for (let i = 0; i < 4; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      expect((await enterCode(agent, wrong)).text).toContain('The code is not right')
    }

    const fifth = await enterCode(agent, wrong)
    expect(fifth.status).toBe(400)
    expect(fifth.text).toContain('That code has stopped working')
    await agent.get('/sign-in/code').expect(302).expect('Location', '/sign-in')
  })

  it('cannot be tried more than five times by sending tries at the same moment', async () => {
    const { agent, notify } = browser()
    const code = await askForCode(agent, notify, testStaff.view.email)
    const page = await agent.get('/sign-in/code')
    const send = (tried: string) =>
      agent
        .post('/sign-in/code')
        .type('form')
        .send({ _csrf: csrfTokenIn(page.text), code: tried })
    const wrong = code === '000000' ? '111111' : '000000'

    await Promise.all(Array.from({ length: 10 }, () => send(wrong)))

    expect((await send(code!)).headers.location).toBe('/sign-in')
    await agent.get('/').expect(302)
  })

  it('cannot be used twice by sending it twice at the same moment', async () => {
    const { agent, notify } = browser()
    const code = await askForCode(agent, notify, testStaff.view.email)
    const page = await agent.get('/sign-in/code')
    const send = () =>
      agent
        .post('/sign-in/code')
        .type('form')
        .send({ _csrf: csrfTokenIn(page.text), code })

    const answers = await Promise.all([send(), send(), send()])

    // The first signs in. The others find no code, or no session at all, because the first replaced it
    const signedIn = answers.filter(res => res.status === 302 && res.headers.location === '/')
    expect(signedIn).toHaveLength(1)
    const others = answers.filter(res => res !== signedIn[0]).map(res => `${res.status} ${res.headers.location}`)
    expect(others).toHaveLength(2)
    others.forEach(answer => expect(answer).toMatch(/^(302 \/sign-in|403 undefined)$/))
  })

  it('cannot be asked for too often for one address', async () => {
    const { agent, notify } = browser()
    for (let i = 0; i < 3; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await askForCode(agent, notify, testStaff.view.email)
    }
    const page = await agent.get('/sign-in')

    await agent
      .post('/sign-in')
      .type('form')
      .send({ _csrf: csrfTokenIn(page.text), email: testStaff.view.email })
      .expect(429)
    expect(notify.sent).toHaveLength(3)
  })

  it('cannot be asked for too often by one visitor', async () => {
    const { agent, notify } = browser()
    for (let i = 0; i < 10; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await askForCode(agent, notify, `person.${i}@example.com`)
    }
    const page = await agent.get('/sign-in')

    await agent
      .post('/sign-in')
      .type('form')
      .send({ _csrf: csrfTokenIn(page.text), email: testStaff.view.email })
      .expect(429)
  })
})

describe('a sign-in', () => {
  it('ends when the person signs out', async () => {
    const { agent } = await signedInAs('change')
    await agent.get('/').expect(200)

    const res = await signOut(agent)
    expect(res.headers.location).toBe('/sign-in?signedOut=true')
    expect(res.get('Set-Cookie')?.[0]).toMatch(/^funding-admin\.session=;.*HttpOnly.*SameSite=Lax/)
    await agent.get('/').expect(302).expect('Location', '/sign-in')
  })

  it('cannot be ended by a link, or by another website', async () => {
    const { agent } = await signedInAs('view')

    await agent.get('/sign-out').expect(404)
    await agent.post('/sign-out').type('form').send({}).expect(403)
    await agent.get('/').expect(200)
  })

  it('ends eight hours after signing in, however busy the person is', async () => {
    const { agent } = await signedInAs('view')
    laterBy(4 * 60 * MINUTE)
    await agent.get('/').expect(200)
    jest.mocked(Date.now).mockRestore()
    laterBy(8 * 60 * MINUTE + 1000)

    await agent.get('/').expect(302).expect('Location', '/sign-in')
    expect(logger.info).toHaveBeenCalledWith(
      { 'user.id': testStaff.view.ref },
      'A sign-in ended, because it was too old or the person is not on the list',
    )
  })

  it('ends when the person is taken off the list', async () => {
    const staffList = new StaffList(JSON.stringify(Object.values(testStaff)))
    const { agent } = await signedInAs('view', {}, { staffList })
    jest.spyOn(staffList, 'findByRef').mockReturnValue(undefined)

    await agent.get('/').expect(302).expect('Location', '/sign-in')
  })
})

describe('the person signed in', () => {
  it('is passed to the funding data API module, and not to the pages', async () => {
    const { agent } = await signedInAs('change')
    const setChangedBy = jest.spyOn(requestContext, 'setChangedBy')
    const page = await agent.get('/').expect(200)

    expect(setChangedBy).toHaveBeenCalledWith(testStaff.change.email)
    expect(page.text).not.toContain(testStaff.change.email)
  })
})

describe('pages', () => {
  it.each(['/', '/unknown', '/schemes?name=a'])('need someone signed in: %s', async path => {
    await request(appWithAllRoutes())
      .get(path)
      .expect(302)
      .expect('Location', /^\/sign-in(\?returnUrl=|$)/)
  })

  it.each(['/health', '/info', '/ping', '/robots.txt', '/sign-in', '/assets/images/favicon.ico'])(
    'are open to everyone: %s',
    async path => {
      await request(appWithAllRoutes()).get(path).expect(200)
    },
  )

  it('refuse a form sent without the token from the page', async () => {
    const { agent } = await signedInAs('change')

    await agent.post('/').type('form').send({ name: 'a' }).expect(403)
    await request(appWithAllRoutes()).post('/sign-in').type('form').send({ email: testStaff.view.email }).expect(403)
  })
})

describe('the logs', () => {
  it('have the reference of each person, but never their address or a code', async () => {
    const notify = new FakeNotify()
    const { agent } = await signedInAs('view', {}, { notify })
    const wrong = await askForCode(agent, notify, testStaff.view.email)
    await enterCode(agent, wrong === '000000' ? '111111' : '000000')
    await agent.get('/sign-in/code')
    await signedInAs('view', {}, { notify }).then(({ agent: other }) => signOut(other))
    await askForCode(agent, notify, notOnTheList)

    const lines = JSON.stringify(logged.map(spy => spy.mock.calls))
    expect(lines).toContain(testStaff.view.ref)
    expect(lines).toContain('A wrong sign-in code was entered')
    expect(lines).toContain('Signed out')
    expect(lines).not.toMatch(/@example\.com/)
    notify.sent.forEach(({ code }) => expect(lines).not.toContain(code))
  })
})
