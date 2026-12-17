import config from './config'

export type ApplicationInfo = {
  applicationName: string
  buildNumber: string
  gitRef: string
  branchName: string
  productId: string
}

export default (): ApplicationInfo => {
  const { buildNumber, gitRef, branchName } = config
  return { applicationName: 'bus-finding-funding-admin', buildNumber, gitRef, branchName, productId: 'finding-funding' }
}
