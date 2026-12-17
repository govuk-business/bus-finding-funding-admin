import type { Application } from 'express'
import createApp from '../../app'
import type { ApplicationInfo } from '../../applicationInfo'
import config from '../../config'

const applicationInfo: ApplicationInfo = {
  applicationName: 'bus-finding-funding-admin',
  buildNumber: '123',
  gitRef: 'abc123',
  branchName: 'main',
  productId: 'finding-funding',
}

const originalConfig = { ...config }

/** The whole website, with the settings given. Call `resetConfig` after each test */
export function appWithAllRoutes(settings: Partial<typeof config> = {}): Application {
  Object.assign(config, originalConfig, settings)
  return createApp({ applicationInfo })
}

export function resetConfig(): void {
  Object.assign(config, originalConfig)
}
