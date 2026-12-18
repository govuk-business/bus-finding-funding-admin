import { strFromU8, strToU8, Unzip, UnzipInflate, zipSync } from 'fflate'
import readXlsxFile from 'read-excel-file/node'

/**
 * Reads the schemes from TPX's One Platform schema workbook: one sheet each for loans, grants and equity, with the
 * column headings in the first row.
 *
 * Only the values in cells are read. A cell with a formula gives the value the spreadsheet last worked out for it, not
 * the formula. Comments, the names of the people who wrote them, and the document's properties are not read. The file
 * is read in memory and not kept.
 *
 * The file is unzipped once, here, under a limit, and read-excel-file is given a copy that holds only what was
 * unzipped, uncompressed. So a file made to unzip to gigabytes, or to look different to two different unzippers, is
 * refused before it can fill the website's memory.
 */

export type Cell = string | number | boolean | Date | null

export interface WorkbookRow {
  sheet: string
  /** The row number in the sheet, counting the headings as row 1 */
  row: number
  values: Record<string, Cell>
}

export interface Workbook {
  rows: WorkbookRow[]
  /** The columns in each sheet, so that the columns that are not read can be listed */
  columns: Record<string, string[]>
}

/** The sheets that hold schemes, and the type of funding on each */
export const SHEETS: Record<string, 'loan' | 'grant' | 'equity'> = {
  Loans: 'loan',
  Grants: 'grant',
  Equities: 'equity',
}

/** A workbook takes up much more room once it is unzipped. This is far more than the funding workbook needs */
export const MOST_UNZIPPED_BYTES = 50 * 1024 * 1024

/**
 * The most cells a sheet can span, from A1 to its last cell with a value. A sheet is read as a table of that size, so
 * one value far from the rest, such as in cell XFD10000, would fill the website's memory. The funding workbook spans
 * about 50 columns and a few hundred rows
 */
export const MOST_CELLS_IN_A_SHEET = 1_000_000

/** A formula that went wrong gives one of these. They are read as text, so that they can be reported */
export const FORMULA_ERROR =
  /^#(NULL!|DIV\/0!|VALUE!|REF!|NAME\?|NUM!|N\/A|GETTING_DATA|SPILL!|CALC!|FIELD!|BLOCKED!|UNKNOWN!|CONNECT!|BUSY!|PYTHON!)$/

/**
 * The parts of the file that are read: its list of parts, the workbook and its links to the sheets, the shared text,
 * the styles (which say which numbers are dates), and the sheets. Comments, who wrote them, and the document's
 * properties are not
 */
const NEEDED_PART =
  /^(\[Content_Types\]\.xml|_rels\/\.rels|xl\/workbook\.xml|xl\/_rels\/workbook\.xml\.rels|xl\/sharedStrings\.xml|xl\/styles\.xml|xl\/worksheets\/[^/]+\.xml)$/

const SHEET_PART = /^xl\/worksheets\/[^/]+\.xml$/

/** A file that cannot be read as the funding workbook. Its message says why, to show to the person who sent it */
export class WorkbookError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'WorkbookError'
  }
}

const NOT_A_WORKBOOK = 'The file is not an Excel workbook (.xlsx), or it is damaged'
const TOO_LARGE = 'The workbook is too large to check'

/**
 * Unzips the parts that are read, a small piece of the file at a time, and stops once they come to more than `most`
 * bytes. Each piece of 4KB can unzip to about 4MB at most, so no more than `most` and 4MB is ever held.
 */
export function unzipNeededParts(file: Buffer, most = MOST_UNZIPPED_BYTES): Record<string, Uint8Array> {
  const PIECE = 4 * 1024
  const parts: Record<string, Uint8Array[]> = {}
  let total = 0

  const unzip = new Unzip(entry => {
    if (!NEEDED_PART.test(entry.name)) return
    // Two parts with one name could be read differently by another unzipper
    if (parts[entry.name]) throw new WorkbookError(NOT_A_WORKBOOK)
    const chunks: Uint8Array[] = []
    parts[entry.name] = chunks
    // eslint-disable-next-line no-param-reassign
    entry.ondata = (error, chunk) => {
      if (error) throw error
      total += chunk.length
      chunks.push(chunk)
    }
    entry.start()
  })
  unzip.register(UnzipInflate)

  const bytes = new Uint8Array(file.buffer, file.byteOffset, file.byteLength)
  for (let start = 0; start < bytes.length; start += PIECE) {
    unzip.push(bytes.subarray(start, start + PIECE), start + PIECE >= bytes.length)
    if (total > most) throw new WorkbookError(TOO_LARGE)
  }

  return Object.fromEntries(Object.entries(parts).map(([name, chunks]) => [name, Buffer.concat(chunks)]))
}

/** The column's number, counting A as 1 */
function columnNumber(letters: string): number {
  return [...letters].reduce((number, letter) => number * 26 + letter.charCodeAt(0) - 64, 0)
}

/**
 * Refuses a sheet whose last value is so far from A1 that reading it as a table would fill the website's memory. Only
 * cells with something in them count: an empty cell, written `<c .../>`, is not read. Every row counts, because a row
 * is read even when its cells do not say where they are
 */
export function checkSpan(xml: string): void {
  let rows = 0
  let columns = 0
  let furthest = ''
  for (const [, row] of xml.matchAll(/<row\b[^>]*?\br=["'](\d+)["']/g)) {
    rows = Math.max(rows, Number(row))
  }
  for (const [, attributes] of xml.matchAll(/<c\b([^>]*?)(?<!\/)>/g)) {
    const reference = /\br=["']([A-Z]+)(\d+)["']/.exec(attributes)
    if (reference) {
      const column = columnNumber(reference[1])
      const row = Number(reference[2])
      if (column > columns || row > rows) furthest = reference[1] + reference[2]
      columns = Math.max(columns, column)
      rows = Math.max(rows, row)
    }
  }
  if (rows * Math.max(columns, 1) > MOST_CELLS_IN_A_SHEET) {
    const where = furthest ? `has something in cell ${furthest}` : `goes on to row ${rows}`
    throw new WorkbookError(
      `A sheet in the workbook ${where}, far from the rest. Delete the rows and columns after the data, then upload it again`,
    )
  }
}

/** A formula that went wrong is read as its error, such as #REF!, so that it is reported, not taken as empty */
function keepFormulaErrors(xml: string): string {
  return xml.replace(/(<c\b[^>]*?\bt=)(["'])e\2/g, '$1$2str$2')
}

/** The workbook again, holding only the parts that were unzipped, uncompressed, for read-excel-file to read */
function cleanCopy(parts: Record<string, Uint8Array>): Buffer {
  const copy: Record<string, Uint8Array> = {}
  for (const [name, content] of Object.entries(parts)) {
    if (SHEET_PART.test(name)) {
      const xml = strFromU8(content)
      checkSpan(xml)
      copy[name] = strToU8(keepFormulaErrors(xml))
    } else {
      copy[name] = content
    }
  }
  return Buffer.from(zipSync(copy, { level: 0 }))
}

/** Headings are matched in lower case, without the spaces and non-breaking spaces (both are `\s`) that some end with */
function heading(value: unknown): string {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

function isEmpty(cell: Cell): boolean {
  return cell === null || cell === ''
}

export async function readWorkbook(file: Buffer, most = MOST_UNZIPPED_BYTES): Promise<Workbook> {
  // Every .xlsx file is a zip file, which starts with these four bytes
  if (file.length < 4 || file.readUInt32BE(0) !== 0x504b0304) {
    throw new WorkbookError('The file is not an Excel workbook (.xlsx)')
  }

  let copy: Buffer
  try {
    copy = cleanCopy(unzipNeededParts(file, most))
  } catch (error) {
    throw error instanceof WorkbookError ? error : new WorkbookError(NOT_A_WORKBOOK)
  }

  let sheets: Awaited<ReturnType<typeof readXlsxFile>>
  try {
    sheets = await readXlsxFile(copy)
  } catch {
    throw new WorkbookError(NOT_A_WORKBOOK)
  }

  const missing = Object.keys(SHEETS).filter(name => !sheets.some(sheet => sheet.sheet === name))
  if (missing.length) {
    throw new WorkbookError(
      `The workbook has no ${missing.join(' or ')} sheet. It must have sheets called ${Object.keys(SHEETS).join(', ')}`,
    )
  }

  const rows: WorkbookRow[] = []
  const columns: Record<string, string[]> = {}

  for (const name of Object.keys(SHEETS)) {
    const sheet = sheets.find(candidate => candidate.sheet === name)
    const [headings = [], ...data] = (sheet?.data ?? []) as Cell[][]
    const names = headings.map(heading)
    columns[name] = names.filter(Boolean)

    data.forEach((cells, index) => {
      if (cells.every(isEmpty)) return
      const values: Record<string, Cell> = {}
      names.forEach((column, position) => {
        if (column) values[column] = cells[position] ?? null
      })
      rows.push({ sheet: name, row: index + 2, values })
    })
  }

  return { rows, columns }
}
