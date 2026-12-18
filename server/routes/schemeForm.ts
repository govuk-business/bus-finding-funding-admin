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
