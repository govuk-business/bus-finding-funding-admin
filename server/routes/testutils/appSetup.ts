import type { Application } from 'express'
import request from 'supertest'
import createApp from '../../app'
import type { ApplicationInfo } from '../../applicationInfo'
import config from '../../config'
import FakeFundingData from '../../data/fundingData/fakeFundingData'
import type FakeValidator from '../../data/validator/fakeValidator'
import { redisHealth } from '../../data/redisClient'
import type { Stores } from '../../services'
import FakeNotify from '../../signIn/fakeNotify'
import SessionStore from '../../signIn/sessionStore'
import { StaffList, type Level, type StaffMember } from '../../signIn/staffList'
import MemoryPendingUploads from '../../workbook/memoryPendingUploads'
import type { Upload } from '../../workbook/upload'

const applicationInfo: ApplicationInfo = {
  applicationName: 'bus-finding-funding-admin',
  buildNumber: '123',
  gitRef: 'abc123',
  branchName: 'main',
  productId: 'finding-funding',
}

/** Made-up people. Never put a real address in a test */
export const testStaff: Record<Level, StaffMember> = {
  change: { ref: 'test-change', email: 'change.person@example.com', level: 'change' },
  view: { ref: 'test-view', email: 'view.person@example.com', level: 'view' },
}

const originalConfig = structuredClone(config)

export interface TestServices {
  staffList?: StaffList
  notify?: FakeNotify
  fundingData?: FakeFundingData
  /** None unless given, as when the website has not been told where the validator is */
  validator?: FakeValidator
  /** Where sessions and checked workbooks are kept. New ones in memory unless given, as on a laptop */
  stores?: Stores
  /** As the API on Heroku, unless given */
  keepWhoChecked?: boolean
}

/** New, empty stores in memory */
export function memoryStores(): Stores {
  return { sessionStore: new SessionStore(), pendingUploads: new MemoryPendingUploads<Upload>() }
}

/** The whole website, with the settings given. Call `resetConfig` after each test */
export function appWithAllRoutes(settings: Partial<typeof config> = {}, services: TestServices = {}): Application {
  Object.assign(config, structuredClone(originalConfig), settings)
  const { sessionStore, pendingUploads, redis } = services.stores ?? memoryStores()
  return createApp({
    applicationInfo,
    staffList: services.staffList ?? new StaffList(JSON.stringify(Object.values(testStaff))),
    notify: services.notify ?? new FakeNotify(),
    fundingData: services.fundingData ?? new FakeFundingData(),
    validator: services.validator,
    sessionStore,
    pendingUploads,
    redis,
    healthComponents: redis ? [redisHealth(redis)] : [],
    keepWhoChecked: services.keepWhoChecked ?? false,
  })
}

export function resetConfig(): void {
  Object.assign(config, structuredClone(originalConfig))
}

/** The token a form on the page must send back */
export function csrfTokenIn(html: string): string {
  const token = /name="_csrf" value="([^"]+)"/.exec(html)?.[1]
  if (!token) {
    throw new Error('The page has no form token')
  }
  return token
}

/** Asks for a code for the address, in the browser given. Returns the code sent, if one was */
export async function askForCode(
  agent: ReturnType<typeof request.agent>,
  notify: FakeNotify,
  email: string,
  signInPage = '/sign-in',
) {
  const page = await agent.get(signInPage).expect(200)
  const returnUrl = /name="returnUrl" value="([^"]*)"/.exec(page.text)?.[1]?.replace(/&amp;/g, '&')
  const before = notify.sent.length
  await agent
    .post('/sign-in')
    .type('form')
    .send({ _csrf: csrfTokenIn(page.text), email, returnUrl })
    .expect(302)
    .expect('Location', '/sign-in/code')
  return notify.sent.length > before ? notify.lastCode() : undefined
}

/** Sends the code from the code page, in the browser given */
export async function enterCode(agent: ReturnType<typeof request.agent>, code: string) {
  const page = await agent.get('/sign-in/code').expect(200)
  return agent
    .post('/sign-in/code')
    .type('form')
    .send({ _csrf: csrfTokenIn(page.text), code })
}

/** Signs out with the button in the header of the page given */
export async function signOut(agent: ReturnType<typeof request.agent>, from = '/') {
  const page = await agent.get(from).expect(200)
  return agent
    .post('/sign-out')
    .type('form')
    .send({ _csrf: csrfTokenIn(page.text) })
}

/** A browser signed in as a made-up person with the level given, and the website it is signed in to */
export async function signedInAs(level: Level, settings: Partial<typeof config> = {}, services: TestServices = {}) {
  const notify = services.notify ?? new FakeNotify()
  const app = appWithAllRoutes(settings, { ...services, notify })
  const agent = request.agent(app)
  const code = await askForCode(agent, notify, testStaff[level].email)
  const res = await enterCode(agent, code!)
  if (res.status !== 302) {
    throw new Error(`Signing in gave ${res.status}`)
  }
  return { app, agent, notify }
}
