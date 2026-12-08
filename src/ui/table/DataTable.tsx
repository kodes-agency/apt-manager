// Admin lists. A real <table> on wide containers; when its container is narrow (a phone), each row becomes a card
// with the column names beside the values. Explicit roles keep it a table for screen readers in both layouts
// (Safari drops table semantics when CSS changes the display of table parts).
import type { ReactNode } from 'react'
import { cx } from '../class-names'

export interface Column<TRow> {
  readonly id: string
  readonly header: ReactNode
  readonly cell: (row: TRow) => ReactNode
  readonly align?: 'start' | 'end'
  /** The cell that names the row (the guest, the stay). One per table; it becomes the card's title on phones. */
  readonly isRowHeader?: boolean
}

export interface DataTableProps<TRow> {
  readonly caption: ReactNode
  /** The caption is still read out, but not shown (when a heading right above says the same). */
  readonly isCaptionHidden?: boolean
  readonly columns: ReadonlyArray<Column<TRow>>
  readonly rows: ReadonlyArray<TRow>
  readonly getRowKey: (row: TRow) => string
  /** Shown instead of the table when there are no rows, e.g. an <EmptyState />. */
  readonly empty?: ReactNode
}

export function DataTable<TRow>({
  caption,
  isCaptionHidden = false,
  columns,
  rows,
  getRowKey,
  empty,
}: DataTableProps<TRow>) {
  if (rows.length === 0 && empty) return <>{empty}</>
  return (
    <div className="ui-table-frame">
      <table className="ui-table" role="table">
        <caption
          className={cx(
            'ui-table__caption',
            isCaptionHidden && 'ui-visually-hidden',
          )}
        >
          {caption}
        </caption>
        <thead className="ui-table__head" role="rowgroup">
          <tr role="row">
            {columns.map((column) => (
              <th
                key={column.id}
                scope="col"
                role="columnheader"
                className={cx(column.align === 'end' && 'ui-table__cell--end')}
              >
                {column.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody role="rowgroup">
          {rows.map((row) => (
            <tr key={getRowKey(row)} role="row" className="ui-table__row">
              {columns.map((column) =>
                column.isRowHeader ? (
                  <th
                    key={column.id}
                    scope="row"
                    role="rowheader"
                    className="ui-table__cell ui-table__cell--title"
                  >
                    {column.cell(row)}
                  </th>
                ) : (
                  <td
                    key={column.id}
                    role="cell"
                    className={cx(
                      'ui-table__cell',
                      column.align === 'end' && 'ui-table__cell--end',
                    )}
                  >
                    <span className="ui-table__label" aria-hidden="true">
                      {column.header}
                    </span>
                    <span className="ui-table__value">{column.cell(row)}</span>
                  </td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
