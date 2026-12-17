import fs from 'node:fs'
import path from 'node:path'
import type express from 'express'
import nunjucks from 'nunjucks'
import logger from '../../logger'
import config from '../config'

export default function nunjucksSetup(app: express.Express): void {
  app.set('view engine', 'njk')

  Object.assign(app.locals, {
    asset_path: '/assets/',
    applicationName: 'Funding admin',
    environmentName: config.environmentName,
  })

  let assetManifest: Record<string, string> = {}

  try {
    const assetMetadataPath = path.resolve(__dirname, '../../assets/asset-manifest.json')
    assetManifest = JSON.parse(fs.readFileSync(assetMetadataPath, 'utf8'))
  } catch (err) {
    if (process.env.NODE_ENV !== 'test') {
      logger.error({ err }, 'Could not read asset manifest file')
    }
  }

  const njkEnv = nunjucks.configure(
    [
      path.join(__dirname, '../../server/views'),
      'node_modules/govuk-frontend/dist/',
      'node_modules/@ministryofjustice/frontend/',
    ],
    {
      autoescape: true,
      express: app,
      noCache: !config.production,
    },
  )

  njkEnv.addFilter('assetMap', (url: string) => assetManifest[url] || url)
}
