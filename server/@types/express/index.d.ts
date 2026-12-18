import type { Level } from '../../signIn/staffList'

declare module 'express-session' {
  interface SessionData {
    /** Who is signed in, and when they signed in. The level is read from the list on every request */
    signedIn: { ref: string; email: string; at: number }
    /** The list of problems from the last workbook checked, to download. See server/routes/workbook.ts */
    workbookProblems?: string
  }
}

declare global {
  namespace Express {
    interface Request {
      id: string
    }

    interface Locals {
      cspNonce: string
      csrfToken?: string
      /** The person signed in. Pages need only this. See server/signIn/setUpSignIn.ts */
      user?: { ref: string; level: Level }
      /** A file sent to the page was too large, so it was not read. See server/middleware/uploads.ts */
      uploadTooLarge?: boolean
    }
  }
}

export {}
