import type { FundingData } from './fundingData'
import FundingDataError from './fundingDataError'

const missing = async (): Promise<never> => {
  throw new FundingDataError('unavailable', 'FUNDING_API_URL is not set, so the funding data API cannot be called')
}

/**
 * Used when the website is deployed without FUNDING_API_URL, until it has its token. Every call fails as if the API
 * could not be reached, so a page says to try again later, and the log says why.
 */
const missingFundingData: FundingData = {
  listSchemes: missing,
  getScheme: missing,
  getSchemeHistory: missing,
  listSchemeOrigins: missing,
  getLists: missing,
  addScheme: missing,
  changeScheme: missing,
  sendChangeSet: missing,
}

export default missingFundingData
