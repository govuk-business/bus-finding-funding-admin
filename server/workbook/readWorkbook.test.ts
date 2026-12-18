import { zipSync } from 'fflate'
import makeWorkbook from './testutils/makeWorkbook'
import { checkSpan, readWorkbook, unzipNeededParts, WorkbookError } from './readWorkbook'

const empty = { Loans: [['scheme_id']], Grants: [['scheme_id']], Equities: [['scheme_id']] }

/** The file with the size that the zip file's own header gives for one part changed, as an attacker could */
function withClaimedSize(file: Buffer, part: string, size: number): Buffer {
  const copy = Buffer.from(file)
  const name = copy.indexOf(Buffer.from(part))
  // A part's local header is 30 bytes, then its name. The size once unzipped is 22 bytes into the header
  if (name < 30 || copy.readUInt32LE(name - 30) !== 0x04034b50) throw new Error(`No local header for ${part}`)
  copy.writeUInt32LE(size, name - 30 + 22)
  return copy
}

describe('reading a workbook', () => {
  it('reads the value a formula last gave, not the formula', async () => {
    const file = makeWorkbook({
      ...empty,
      Loans: [
        ['scheme_id', 'max_amount'],
        ['a', { formula: 'SUM(1000,500)', value: 1500 }],
      ],
    })

    const { rows } = await readWorkbook(file)

    expect(rows).toEqual([{ sheet: 'Loans', row: 2, values: { scheme_id: 'a', max_amount: 1500 } }])
  })

  it('reads a formula that went wrong as its error, so that it can be reported', async () => {
    const file = makeWorkbook({
      ...empty,
      Loans: [
        ['scheme_id', 'sectors'],
        ['a', { formulaError: '#REF!' }],
      ],
    })

    const { rows } = await readWorkbook(file)

    expect(rows[0].values.sectors).toBe('#REF!')
  })

  it('leaves out empty rows, and counts rows as the spreadsheet does', async () => {
    const file = makeWorkbook({ ...empty, Grants: [['scheme_id'], [null], ['b']] })

    const { rows } = await readWorkbook(file)

    expect(rows).toEqual([{ sheet: 'Grants', row: 3, values: { scheme_id: 'b' } }])
  })

  it('does not unzip comments, who wrote them, or the document properties', () => {
    const file = makeWorkbook(empty, {
      'xl/comments1.xml': '<comments><authors><author>A Person</author></authors></comments>',
      'xl/persons/person.xml': '<personList><person displayName="A Person"/></personList>',
      'docProps/core.xml': '<cp:coreProperties><dc:creator>A Person</dc:creator></cp:coreProperties>',
    })

    expect(Object.keys(unzipNeededParts(file)).sort()).toEqual([
      '[Content_Types].xml',
      '_rels/.rels',
      'xl/_rels/workbook.xml.rels',
      'xl/workbook.xml',
      'xl/worksheets/sheet1.xml',
      'xl/worksheets/sheet2.xml',
      'xl/worksheets/sheet3.xml',
    ])
  })

  it('refuses a file that is not a workbook', async () => {
    await expect(readWorkbook(Buffer.from('scheme_id,scheme_name\n'))).rejects.toThrow(
      new WorkbookError('The file is not an Excel workbook (.xlsx)'),
    )
  })

  it('refuses a damaged workbook', async () => {
    const damaged = makeWorkbook(empty).subarray(0, 200)

    await expect(readWorkbook(damaged)).rejects.toThrow(
      new WorkbookError('The file is not an Excel workbook (.xlsx), or it is damaged'),
    )
  })

  it('refuses a zip file that is not a workbook', async () => {
    const zip = Buffer.from(zipSync({ 'notes.txt': new TextEncoder().encode('Not a workbook') }))

    await expect(readWorkbook(zip)).rejects.toThrow(WorkbookError)
  })

  it('says which sheets are missing', async () => {
    const file = makeWorkbook({ Loans: [['scheme_id']] })

    await expect(readWorkbook(file)).rejects.toThrow(
      new WorkbookError(
        'The workbook has no Grants or Equities sheet. It must have sheets called Loans, Grants, Equities',
      ),
    )
  })

  it('stops unzipping a file that would be too large once unzipped', () => {
    // 50 MB of zeros, which zips to about 50 KB
    const zip = Buffer.from(zipSync({ 'xl/worksheets/sheet1.xml': new Uint8Array(50_000_000) }))

    expect(() => unzipNeededParts(zip, 1000)).toThrow(new WorkbookError('The workbook is too large to check'))
    expect(unzipNeededParts(zip)['xl/worksheets/sheet1.xml']).toHaveLength(50_000_000)
  })

  it('refuses a workbook that would be too large once unzipped', async () => {
    await expect(readWorkbook(makeWorkbook(empty), 1000)).rejects.toThrow(
      new WorkbookError('The workbook is too large to check'),
    )
  })

  it('does not trust the sizes the file gives for its parts', async () => {
    const file = withClaimedSize(makeWorkbook(empty), 'xl/worksheets/sheet1.xml', 500_000_000)
    const before = process.memoryUsage().arrayBuffers

    const { columns } = await readWorkbook(file)

    expect(columns.Loans).toEqual(['scheme_id'])
    expect(process.memoryUsage().arrayBuffers - before).toBeLessThan(100_000_000)
  })

  it('refuses a sheet with a value so far from the rest that reading it would fill the memory', async () => {
    const file = makeWorkbook({ ...empty, Loans: [['scheme_id'], ['a', { at: 'XFD2000', text: 'stray' }]] })

    await expect(readWorkbook(file)).rejects.toThrow(
      new WorkbookError(
        'A sheet in the workbook has something in cell XFD2000, far from the rest. Delete the rows and columns after the data, then upload it again',
      ),
    )
  })

  it('reads a sheet with an empty, formatted cell far from the rest, because empty cells are not read', async () => {
    const file = makeWorkbook({ ...empty, Loans: [['scheme_id'], ['a', { emptyAt: 'XFD2000' }]] })

    const { rows } = await readWorkbook(file)

    expect(rows).toEqual([{ sheet: 'Loans', row: 2, values: { scheme_id: 'a' } }])
  })

  it.each([
    ['a column with four letters', '<row r="200"><c r="AAAA200"><v>1</v></c></row>', 'has something in cell AAAA200'],
    [
      'a row with eight digits',
      '<row r="10000000"><c r="A10000000"><v>1</v></c></row>',
      'has something in cell A10000000',
    ],
    ['a row whose cells do not say where they are', '<row r="1000001"><c><v>1</v></c></row>', 'goes on to row 1000001'],
    ['an empty row far down', '<row r="10000000"/>', 'goes on to row 10000000'],
  ])('refuses a sheet that goes too far in %s', (_, rows, where) => {
    expect(() => checkSpan(`<worksheet><sheetData>${rows}</sheetData></worksheet>`)).toThrow(
      new WorkbookError(
        `A sheet in the workbook ${where}, far from the rest. Delete the rows and columns after the data, then upload it again`,
      ),
    )
  })

  it('allows an empty, formatted row far down', () => {
    expect(() =>
      checkSpan('<worksheet><sheetData><row r="2000"><c r="XFD2000" s="1"/></row></sheetData></worksheet>'),
    ).not.toThrow()
  })

  it('reads sheet names and text with quotation marks and other XML characters', async () => {
    const file = makeWorkbook({ ...empty, 'Notes "<&>\'': [['a']], Loans: [['scheme_id'], ['Tom\'s "loan" <&>']] })

    const { rows } = await readWorkbook(file)

    expect(rows).toEqual([{ sheet: 'Loans', row: 2, values: { scheme_id: 'Tom\'s "loan" <&>' } }])
  })
})
