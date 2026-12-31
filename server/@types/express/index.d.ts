import type { ChangedScheme, NewScheme } from '../../data/fundingData/types'
import type { FormValues } from '../../schemes/form'
import type { Level } from '../../signIn/staffList'

declare module 'express-session' {
  interface SessionData {
    /**
     * Who is signed in, and when they signed in: their reference in the list, and a fingerprint of their address, so that
     * the session stops working if the reference is given to someone else. The address is never held in a session. The
     * level is read from the list on every request
     */
    signedIn: { ref: string; address: string; at: number }
    /** A change to one scheme, between the check page and saving it. See server/routes/schemeChanges.ts */
    schemeChange?: {
      id: string
      /** The version the change was made to */
      version: number
      /** What the person entered, to show again if the API finds a problem */
      sent: FormValues
      scheme: ChangedScheme
      /** The page it was made on */
      from: 'change' | 'close'
      /** New for each change, so that a check page for an earlier change, in another tab, cannot save this one */
      checkId: string
    }
    /** A new scheme, between the check page and adding it. See server/routes/schemeAdding.ts */
    schemeAdd?: {
      /** What the person entered, to show again */
      sent: FormValues
      scheme: NewScheme
      /** New for each scheme, so that an earlier check page cannot add this one */
      checkId: string
    }
    /** A proposed change, between its review and its approval. See server/routes/proposedChanges.ts */
    proposedChange?: {
      id: string
      /** The versions of the proposed change and of the scheme that the person was shown */
      version: number
      schemeVersion: number
      /** What the person entered, what the form was given, and what was published then, to show again */
      sent: FormValues
      given: FormValues
      published: FormValues
      scheme: ChangedScheme
      /** New for each review, so that an earlier check page cannot approve this one */
      checkId: string
      /** What the person entered on the page about closing the scheme, to go back to it */
      closing?: Record<string, string>
      /** Whether the page has changed too, and what changed has not been reviewed yet. It cannot be approved until then */
      toReview?: boolean
    }
    /** The approval of a proposed change that was published but could not be recorded, for its page to offer it again */
    proposedChangeNotRecorded?: { id: string; version: number; schemeId: string }
    /** The scheme whose change was just saved, for its page to say so once */
    schemeSaved?: string
    /** What the person has just deleted from the checks, to be said once on the list */
    justDeleted?: 'check' | 'draft'
    /** The scheme that was just added, for its page to say so once */
    schemeAdded?: string
    /** The draft whose answers were just saved, for its review page to say so once */
    draftSaved?: string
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
