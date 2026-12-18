import applicationInfoSupplier from '../applicationInfo'
import config from '../config'
import FakeNotify from '../signIn/fakeNotify'
import { NotifyApi, type Notify } from '../signIn/notify'
import { StaffList } from '../signIn/staffList'

function notify(): Notify {
  const { apiKey, signInTemplateId } = config.notify
  // A deployed website does not start without a key (see config.ts), so a code is only ever logged on a laptop
  return apiKey ? new NotifyApi(apiKey, signInTemplateId) : new FakeNotify(true)
}

export const services = () => {
  return {
    applicationInfo: applicationInfoSupplier(),
    // Read when the website starts, which stops it starting if the list is missing or cannot be read
    staffList: new StaffList(config.signIn.staffList),
    notify: notify(),
  }
}

export type Services = ReturnType<typeof services>
