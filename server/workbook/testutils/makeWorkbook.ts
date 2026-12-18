import { strToU8, zipSync } from 'fflate'

/**
 * A cell for makeWorkbook: text, a number, a formula with the value the spreadsheet last worked out for it, a formula
 * that went wrong, or text or an empty formatted cell at a place of its own choosing, such as XFD2000
 */
export type TestCell =
  | string
  | number
  | null
  | { formula: string; value: number }
  | { formulaError: string }
  | { at: string; text: string }
  | { emptyAt: string }

/** Text made safe for XML, both between tags and in an attribute */
const escape = (text: string) =>
  text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')

function cellXml(cell: TestCell, reference: string): string {
  if (cell === null) return ''
  if (typeof cell === 'number') return `<c r="${reference}"><v>${cell}</v></c>`
  if (typeof cell === 'string') return `<c r="${reference}" t="inlineStr"><is><t>${escape(cell)}</t></is></c>`
  if ('formulaError' in cell) return `<c r="${reference}" t="e"><f>1/0</f><v>${escape(cell.formulaError)}</v></c>`
  if ('emptyAt' in cell) return `<c r="${cell.emptyAt}" s="1"/>`
  if ('at' in cell) return `<c r="${cell.at}" t="inlineStr"><is><t>${escape(cell.text)}</t></is></c>`
  return `<c r="${reference}"><f>${escape(cell.formula)}</f><v>${cell.value}</v></c>`
}

function sheetXml(rows: TestCell[][]): string {
  const xmlRows = rows.map((cells, index) => {
    const xmlCells = cells.map((cell, column) => cellXml(cell, `${String.fromCharCode(65 + column)}${index + 1}`))
    return `<row r="${index + 1}">${xmlCells.join('')}</row>`
  })
  return `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${xmlRows.join('')}</sheetData></worksheet>`
}

/** A small .xlsx file with these sheets, and any other parts given, for tests. Up to 26 columns */
export default function makeWorkbook(
  sheets: Record<string, TestCell[][]>,
  otherParts: Record<string, string> = {},
): Buffer {
  const names = Object.keys(sheets)
  const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
  const relationships = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${names.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`,
    ),
    '_rels/.rels': strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${relationships}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    ),
    'xl/workbook.xml': strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="${main}" xmlns:r="${relationships}"><sheets>${names.map((name, i) => `<sheet name="${escape(name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`,
    ),
    'xl/_rels/workbook.xml.rels': strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${relationships}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>`,
    ),
  }
  names.forEach((name, i) => {
    files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(sheetXml(sheets[name]))
  })
  Object.entries(otherParts).forEach(([name, content]) => {
    files[name] = strToU8(content)
  })
  return Buffer.from(zipSync(files))
}
