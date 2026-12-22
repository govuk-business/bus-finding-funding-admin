import config from '../config'
import FakeFundingData from '../data/fundingData/fakeFundingData'
import FundingDataApi from '../data/fundingData/fundingDataApi'
import missingFundingData from '../data/fundingData/missingFundingData'
import ValidatorApi from '../data/validator/validatorApi'
import logger from '../../logger'
import { services } from '.'

const original = structuredClone(config)

beforeEach(() => {
  jest.spyOn(logger, 'info').mockImplementation()
  jest.spyOn(logger, 'warn').mockImplementation()
})

afterEach(() => {
  Object.assign(config, structuredClone(original))
  jest.restoreAllMocks()
})

function withSettings(production: boolean, url: string, token: string) {
  Object.assign(config, { production, fundingApi: { url, token, recordWhoMadeChanges: false } })
  return services
}

describe('the funding data API the website uses', () => {
  it('is the real one when its address and token are set', () => {
    expect(withSettings(true, 'https://api.test', 'token')().fundingData).toBeInstanceOf(FundingDataApi)
  })

  it('is made up on a laptop without an address', () => {
    expect(withSettings(false, '', '')().fundingData).toBeInstanceOf(FakeFundingData)
  })

  it('is missing when deployed without an address, so pages say to try again later', async () => {
    const { fundingData } = withSettings(true, '', '')()

    expect(fundingData).toBe(missingFundingData)
    await expect(fundingData.getLists()).rejects.toMatchObject({ kind: 'unavailable' })
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('FUNDING_API_URL is not set'))
  })

  it('stops the website starting with an address but no token', () => {
    expect(withSettings(true, 'https://api.test', '')).toThrow('FUNDING_API_TOKEN is needed too')
  })
})

describe('the funding validator the website uses', () => {
  const withValidator = (url: string, token: string) => {
    Object.assign(config, { validator: { url, token } })
    return services
  }

  it('is the real one when its address and token are set', () => {
    expect(withValidator('https://validator.test', 'token')().validator).toBeInstanceOf(ValidatorApi)
  })

  it('is none without an address, so no checks are offered', () => {
    expect(withValidator('', '')().validator).toBeUndefined()
  })

  it('stops the website starting with an address but no token', () => {
    expect(withValidator('https://validator.test', '')).toThrow(
      'FUNDING_VALIDATOR_URL is set, so FUNDING_VALIDATOR_TOKEN is needed too',
    )
  })
})

describe('who checked each scheme in a workbook', () => {
  it('is kept only when the API records who made each change', () => {
    Object.assign(config, { fundingApi: { url: '', token: '', recordWhoMadeChanges: true } })
    expect(services().keepWhoChecked).toBe(true)
    Object.assign(config, { fundingApi: { url: '', token: '', recordWhoMadeChanges: false } })
    expect(services().keepWhoChecked).toBe(false)
  })
})

describe('where sessions and checked workbooks are kept', () => {
  it('is memory on a laptop without REDIS_URL, and nothing else is checked for health', () => {
    Object.assign(config, { redis: { url: '', checkCertificates: true } })
    const made = services()

    expect(made.redis).toBeUndefined()
    expect(made.healthComponents).toEqual([])
    expect(logger.info).toHaveBeenCalledWith(expect.stringContaining('REDIS_URL is not set'))
  })
})
