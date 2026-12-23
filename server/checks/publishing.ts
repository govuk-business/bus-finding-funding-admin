import logger from '../../logger'
import type { FundingData } from '../data/fundingData/fundingData'
import FundingDataError, { type Problem } from '../data/fundingData/fundingDataError'
import type { NewScheme } from '../data/fundingData/types'
import type { Draft } from '../data/validator/types'
import type { Validator } from '../data/validator/validator'
import ValidatorError from '../data/validator/validatorError'
import { schemeFrom } from './review'

/**
 * What came of publishing a draft:
 * - published: the funding data API has the scheme, and the validator has recorded it
 * - refused: the API did not take the scheme. The draft is waiting for review again
 * - id-used: the API has another scheme with the ID. The draft is waiting for review again
 * - not-known: it could not be finished, and the scheme may or may not be published. The draft stays as it is, being
 *   published, for a person to finish
 */
export type Outcome =
  { kind: 'published' } | { kind: 'refused'; problems: Problem[] } | { kind: 'id-used' } | { kind: 'not-known' }

/** A draft that a person has approved */
export interface Approved {
  draft: Draft
  /** The ID it was approved with */
  schemeId: string
  /** The draft's version since it was approved, which says which approval it is */
  version: number
}

/** The longest reference the funding data API takes for where a scheme came from */
const LONGEST_REFERENCE = 500

/** Where a draft's scheme came from: the validator, with the address of its first page */
const originOf = (draft: Draft) => ({
  kind: 'validator' as const,
  reference: draft.pages[0].address.slice(0, LONGEST_REFERENCE),
})

/** Whether the scheme the API has with this ID is this draft's, from an earlier try. No two drafts share an ID */
async function isThisDrafts(draft: Draft, id: string, fundingData: FundingData): Promise<boolean> {
  const { schemes } = await fundingData.listSchemeOrigins({ id })
  const { kind, reference } = originOf(draft)
  return schemes.some(({ origin }) => origin.kind === kind && 'reference' in origin && origin.reference === reference)
}

/** The draft is waiting for review again. If someone else has just put it back, there is nothing to do */
async function putBack({ draft, version }: Approved, validator: Validator): Promise<void> {
  try {
    await validator.draftNotPublished(draft.id, version)
  } catch (error) {
    if (!(error instanceof ValidatorError && error.kind === 'changed')) throw error
  }
}

async function send(approved: Approved, validator: Validator, fundingData: FundingData): Promise<Outcome> {
  const { draft, schemeId: id, version } = approved
  const scheme = { ...schemeFrom(draft), id, origin: originOf(draft) } as unknown as NewScheme
  try {
    await fundingData.addScheme(scheme)
  } catch (error) {
    if (!(error instanceof FundingDataError)) throw error
    if (error.kind !== 'problems' && error.kind !== 'exists') throw error
    // An earlier try may have saved it. The API lists problems before it says that it has the ID, and what it allows can
    // have changed since, so either answer can come for a scheme that is already published
    if (!(await isThisDrafts(draft, id, fundingData))) {
      await putBack(approved, validator)
      return error.kind === 'problems' ? { kind: 'refused', problems: error.problems } : { kind: 'id-used' }
    }
  }
  await validator.draftPublished(draft.id, version)
  return { kind: 'published' }
}

/**
 * Publishes a draft that a person has approved, and records what came of it in the validator. The validator already holds
 * the approval and the ID, and nothing about the draft can change until this ends. So it can be tried again after any
 * failure, and never makes a second scheme: it sends the same ID, which the API takes once.
 */
export default async function publish(
  approved: Approved,
  validator: Validator,
  fundingData: FundingData,
): Promise<Outcome> {
  try {
    const outcome = await send(approved, validator, fundingData)
    logger.info(`Publishing a draft: ${outcome.kind}`)
    return outcome
  } catch (error) {
    // Known errors only. Their messages hold nothing that was sent
    if (!(error instanceof FundingDataError || error instanceof ValidatorError)) throw error
    logger.error({ err: error }, 'Publishing a draft could not be finished')
    return { kind: 'not-known' }
  }
}
