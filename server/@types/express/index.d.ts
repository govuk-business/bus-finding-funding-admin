declare namespace Express {
  interface Request {
    id: string
  }

  interface Locals {
    cspNonce: string
  }
}
