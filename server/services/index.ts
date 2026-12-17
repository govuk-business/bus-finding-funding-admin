import applicationInfoSupplier from '../applicationInfo'

export const services = () => {
  return {
    applicationInfo: applicationInfoSupplier(),
  }
}

export type Services = ReturnType<typeof services>
