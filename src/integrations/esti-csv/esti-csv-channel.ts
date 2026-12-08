// RegistrationChannel that writes the ЕСТИ upload file: semicolons, UTF-8, header row, one line per guest.
import { sofiaDateOf } from '#/shared/sofia-time'
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'
import { looksLikeFormula } from '#/modules/registration'
import type {
  ChannelError,
  DeliveredFile,
  EstiRow,
  RegistrationBatchInput,
  RegistrationChannel,
} from '#/modules/registration'
import { ESTI_CSV_COLUMNS } from './columns'
import { joinRecord } from './csv-escape'

/**
 * Start the file with a UTF-8 byte order mark. The ЕСТИ docs say "UTF-8 or Unicode" and the portal is a .NET
 * system. A reader that sniffs the BOM then always decodes Cyrillic right, while a file with no BOM that is read as
 * the old Windows code page would turn the register's names into garbage without any error. A reader that ignores
 * BOMs fails loudly on the first header instead. If P0.5 shows the portal rejects the BOM, set this to false.
 */
export const WRITE_UTF8_BOM = true

/** Windows line breaks: the portal and its Excel template are Windows-made. No break after the last line. */
const LINE_BREAK = '\r\n'
const BOM = '﻿'
const BATCH_ID_TAIL_LENGTH = 12

export const ESTI_CSV_HEADER: string = joinRecord(
  ESTI_CSV_COLUMNS.map((column) => column.header),
)

function recordOf(row: EstiRow): string {
  return joinRecord(ESTI_CSV_COLUMNS.map((column) => column.value(row)))
}

/**
 * esti-A10-2027-01-10-<end of batch id>.csv: no Cyrillic or spaces, so any browser and portal accepts it. The tail
 * of the id is used because ids start with a timestamp and the end is what differs.
 */
export function estiCsvFilename(
  apartmentCode: string,
  generatedAt: Date,
  batchId: string,
): string {
  const code = apartmentCode.replaceAll(/[^A-Za-z0-9]+/g, '-')
  const tail = batchId
    .replaceAll(/[^A-Za-z0-9]/g, '')
    .slice(-BATCH_ID_TAIL_LENGTH)
  return `esti-${code}-${sofiaDateOf(generatedAt)}-${tail}.csv`
}

/**
 * The first cell a spreadsheet could run as a formula (security H1, D10): a formula sign first, or after leading
 * blanks or invisible characters, or a full-width sign (looksLikeFormula). Such a cell is refused, never altered:
 * a prefixed apostrophe would reach the register. The detail names the row and column, never the value. The
 * content builder already blocks such a guest on its own, so this only catches data that bypassed it.
 */
function formulaCell(rows: readonly EstiRow[]): ChannelError | null {
  const found = rows
    .flatMap((row, index) =>
      ESTI_CSV_COLUMNS.map((column) => ({ index, column, row })),
    )
    .find(({ column, row }) => looksLikeFormula(column.value(row)))
  return found
    ? {
        kind: 'invalid_batch',
        detail: `Row ${found.index + 1}, column ${found.column.header}: the value starts like a spreadsheet formula`,
      }
    : null
}

function checkBatch(batch: RegistrationBatchInput): ChannelError | null {
  if (batch.rows.length === 0)
    return { kind: 'empty_batch', detail: 'The batch has no rows' }
  if (Number.isNaN(batch.generatedAt.getTime())) {
    return {
      kind: 'invalid_batch',
      detail: 'The generation time is not a valid date',
    }
  }
  if (batch.rows.some((row) => row.content.placeUin !== batch.placeUin)) {
    return {
      kind: 'place_mismatch',
      detail: 'A row belongs to another place than the batch',
    }
  }
  return formulaCell(batch.rows)
}

function render(
  batch: RegistrationBatchInput,
  writeBom: boolean,
): Result<DeliveredFile, ChannelError> {
  const problem = checkBatch(batch)
  if (problem) return err(problem)
  const filename = estiCsvFilename(
    batch.apartmentCode,
    batch.generatedAt,
    batch.batchId,
  )
  const text = [ESTI_CSV_HEADER, ...batch.rows.map(recordOf)].join(LINE_BREAK)
  return ok({ filename, body: writeBom ? `${BOM}${text}` : text })
}

export interface EstiCsvOptions {
  /** Tests and the P0.5 proof can switch the BOM off without touching the constant. */
  readonly writeBom?: boolean
}

export function createEstiCsvChannel(
  options: EstiCsvOptions = {},
): RegistrationChannel {
  const writeBom = options.writeBom ?? WRITE_UTF8_BOM
  return {
    mode: 'manual_file',
    deliver: (batch) => Promise.resolve(render(batch, writeBom)),
  }
}
