// The document type of the data model from the first MRZ document code.

export type DocumentTypeCode = '' | 'PAS' | 'ICA'
export type DocumentTypeWarning = 'residencePermit' | 'notPassportOrCard'

export function documentTypeOf(documentCode: string | null | undefined): {
  readonly code: DocumentTypeCode
  readonly warning: DocumentTypeWarning | null
} {
  const code = String(documentCode ?? '')
  if (code.startsWith('P')) return { code: 'PAS', warning: null }
  // A residence permit (IR, AR, CR) has the same layout as an ID card; the owner decides how ЕСТИ should record it.
  if (/^[IAC]R/.test(code)) return { code: 'ICA', warning: 'residencePermit' }
  if (/^[IAC]/.test(code)) return { code: 'ICA', warning: null }
  return { code: '', warning: 'notPassportOrCard' }
}
