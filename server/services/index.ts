import logger from '../../logger'
import applicationInfoSupplier from '../applicationInfo'
import config from '../config'
import FakeFundingData from '../data/fundingData/fakeFundingData'
import type { FundingData } from '../data/fundingData/fundingData'
import FundingDataApi from '../data/fundingData/fundingDataApi'
import missingFundingData from '../data/fundingData/missingFundingData'
import FakeNotify from '../signIn/fakeNotify'
import { NotifyApi, type Notify } from '../signIn/notify'
import { StaffList } from '../signIn/staffList'

function notify(): Notify {
  const { apiKey, signInTemplateId } = config.notify
  // A deployed website does not start without a key (see config.ts), so a code is only ever logged on a laptop
  return apiKey ? new NotifyApi(apiKey, signInTemplateId) : new FakeNotify(true)
}

function fundingData(): FundingData {
  const { url, token, recordWhoMadeChanges } = config.fundingApi
  if (url && !token) {
    throw new Error('FUNDING_API_URL is set, so FUNDING_API_TOKEN is needed too')
  }
  if (url) {
    return new FundingDataApi({ url, token, recordWhoMadeChanges })
  }
  if (config.production) {
    logger.warn('FUNDING_API_URL is not set, so pages that need the funding data API will say to try again later')
    return missingFundingData
  }
  logger.info('FUNDING_API_URL is not set, so made-up schemes are used')
  return new FakeFundingData()
}

export const services = () => {
  return {
    applicationInfo: applicationInfoSupplier(),
    // Read when the website starts, which stops it starting if the list is missing or cannot be read
    staffList: new StaffList(config.signIn.staffList),
    notify: notify(),
    fundingData: fundingData(),
  }
}

export type Services = ReturnType<typeof services>
