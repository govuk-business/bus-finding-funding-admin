import type { Lists } from '../data/fundingData/types'
import { LABELS } from '../schemes/display'
import { errorsByField, forPage, PREMISES_TENURES, type FieldError, type FormValues } from '../schemes/form'

/** What the form for a scheme needs, on the pages that change one and add one */
export interface FormPageValues {
  lists: Lists
  values: FormValues
  errors?: FieldError[]
  /** Problems the API found that are about no field on the form */
  others?: string[]
}

/** The values the form's template is given */
export function formPage({ lists, values, errors = [], others = [] }: FormPageValues) {
  return {
    lists,
    values: forPage(values),
    errors,
    errorList: [...errors, ...others.map(text => ({ text }))],
    errorFor: errorsByField(errors),
    labels: LABELS,
    premisesTenures: PREMISES_TENURES,
    areaNames: {
      countries: lists.areas.filter(area => area.level === 'country').map(area => area.name),
      regions: lists.areas.filter(area => area.level === 'region').map(area => area.name),
    },
  }
}

/** What the person entered, without the form's token */
export function sentValues(body: Record<string, unknown>): FormValues {
  const values: FormValues = {}
  Object.entries(body ?? {}).forEach(([name, value]) => {
    if (name === '_csrf') return
    if (typeof value === 'string') values[name] = value
    else if (Array.isArray(value)) values[name] = value.filter((item): item is string => typeof item === 'string')
  })
  return values
}

/** What the form was given when it was opened, which it sends back, or undefined if that cannot be read */
export function givenIn(values: FormValues, field = 'given'): FormValues | undefined {
  try {
    const given: unknown = JSON.parse(String(values[field]))
    return given && typeof given === 'object' ? sentValues(given as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}

export const ALREADY_USED = 'There is already a scheme with this ID, or there was one. Find it, or choose another ID'
