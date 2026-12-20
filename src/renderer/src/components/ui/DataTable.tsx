import { memo, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  useReactTable,
  getCoreRowModel,
  getFilteredRowModel,
  getSortedRowModel,
  getPaginationRowModel,
  flexRender,
  type ColumnDef,
  type Row,
  type RowSelectionState,
  type SortingState,
  type VisibilityState
} from '@tanstack/react-table'
import { useVirtualizer } from '@tanstack/react-virtual'
import { useTranslation } from 'react-i18next'
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Columns3,
  Search,
  X
} from 'lucide-react'
import { Button } from './Button'
import { arabicCount } from '@renderer/lib/plural'
import { EmptyState, ErrorState, Skeleton } from './Feedback'
import { Icon } from './Icon'
import { Popover } from './Overlay'

const VIRTUALIZATION_THRESHOLD = 500

interface MemoRowProps<T> {
  row: Row<T>
  isSelected: boolean
}

function TableRowInner<T>({ row, isSelected }: MemoRowProps<T>) {
  return (
    <tr
      data-selected={isSelected || undefined}
      className={`h-[var(--row-h)] transition-colors duration-fast ${
        isSelected
          ? 'bg-primary-container/70'
          : 'bg-surface hover:bg-primary-container/35'
      }`}
    >
      {row.getVisibleCells().map((cell) => {
        const align = (cell.column.columnDef.meta as { align?: string } | undefined)?.align
        return (
          <td
            key={cell.id}
            className={`h-[var(--row-h)] py-0 px-[var(--cell-px)] text-[13px] ${
              align === 'numeric' ? 'text-left tabular-nums' : ''
            }`}
          >
            {flexRender(cell.column.columnDef.cell, cell.getContext())}
          </td>
        )
      })}
    </tr>
  )
}

const MemoTableRow = memo(TableRowInner, (prev, next) => {
  return (
    prev.row === next.row &&
    prev.isSelected === next.isSelected &&
    prev.row.original === next.row.original
  )
}) as typeof TableRowInner

export function DataTable<T>({
  data,
  columns,
  searchPlaceholder,
  hideSearch = false,
  toolbarSlot,
  toolbarExtra,
  exportSlot,
  loading = false,
  error,
  onRetry,
  enableRowSelection = false,
  onRowSelectionChange,
  footerTotals,
  virtualThreshold = VIRTUALIZATION_THRESHOLD,
  estimateRowSize = 40
}: {
  data: T[]
  columns: ColumnDef<T, unknown>[]
  searchPlaceholder?: string
  hideSearch?: boolean
  toolbarSlot?: ReactNode
  toolbarExtra?: ReactNode
  exportSlot?: ReactNode
  loading?: boolean
  error?: string | null
  onRetry?: () => void
  enableRowSelection?: boolean
  onRowSelectionChange?: (selectedRows: T[]) => void
  footerTotals?: Record<string, ReactNode>
  virtualThreshold?: number
  estimateRowSize?: number
}) {
  const { t } = useTranslation()
  const [globalFilter, setGlobalFilter] = useState('')
  const [sorting, setSorting] = useState<SortingState>([])
  const [columnVisibility, setColumnVisibility] = useState<VisibilityState>({})
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({})
  const scrollContainerRef = useRef<HTMLDivElement | null>(null)

  const selectionCol: ColumnDef<T, unknown> = {
    id: '__select__',
    header: ({ table }) => (
      <input
        type="checkbox"
        aria-label={t('common.selectAll')}
        checked={table.getIsAllPageRowsSelected()}
        onChange={table.getToggleAllPageRowsSelectedHandler()}
        className="w-4 h-4 rounded border-border-strong accent-primary"
      />
    ),
    cell: ({ row }) => (
      <input
        type="checkbox"
        aria-label={t('common.selectRow')}
        checked={row.getIsSelected()}
        onChange={row.getToggleSelectedHandler()}
        className="w-4 h-4 rounded border-border-strong accent-primary"
      />
    ),
    enableSorting: false,
    enableHiding: false
  }

  const allColumns = enableRowSelection ? [selectionCol, ...columns] : columns

  const table = useReactTable({
    data,
    columns: allColumns,
    state: { globalFilter, sorting, columnVisibility, rowSelection },
    enableRowSelection,
    onGlobalFilterChange: setGlobalFilter,
    onSortingChange: setSorting,
    onColumnVisibilityChange: setColumnVisibility,
    onRowSelectionChange: setRowSelection,
    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    initialState: { pagination: { pageSize: 15 } }
  })

  useEffect(() => {
    if (!enableRowSelection || !onRowSelectionChange) return
    const selected = table.getSelectedRowModel().rows.map((r) => r.original)
    onRowSelectionChange(selected)
  }, [rowSelection, enableRowSelection, onRowSelectionChange, table])

  const extra = toolbarSlot ?? toolbarExtra
  const hideableColumns = table.getAllLeafColumns().filter((c) => c.getCanHide())
  const allSortedRows = table.getSortedRowModel().rows
  const isVirtualized = allSortedRows.length > virtualThreshold
  const visibleRows = isVirtualized ? allSortedRows : table.getRowModel().rows

  const rowVirtualizer = useVirtualizer({
    count: isVirtualized ? visibleRows.length : 0,
    getScrollElement: () => scrollContainerRef.current,
    estimateSize: () => estimateRowSize,
    overscan: 12
  })

  const virtualItems = isVirtualized ? rowVirtualizer.getVirtualItems() : []
  const paddingTop =
    isVirtualized && virtualItems.length > 0 ? virtualItems[0]!.start : 0
  const paddingBottom =
    isVirtualized && virtualItems.length > 0
      ? rowVirtualizer.getTotalSize() - virtualItems[virtualItems.length - 1]!.end
      : 0

  const visibleColSpan = Math.max(1, table.getVisibleLeafColumns().length)

  return (
    <div className="sys-card overflow-hidden flex flex-col">
      {(!hideSearch || extra || exportSlot || hideableColumns.length > 0) && (
        <div className="no-print p-space-md border-b border-border flex flex-wrap items-center justify-between gap-space-sm bg-surface">
          <div className="flex flex-wrap items-center gap-space-sm flex-1 min-w-0">
            {!hideSearch && (
              <div className="relative w-72 max-w-full">
                <Icon
                  icon={Search}
                  size={15}
                  className="pointer-events-none absolute top-1/2 -translate-y-1/2 right-2.5 text-text-subtle"
                />
                <input
                  type="search"
                  value={globalFilter}
                  onChange={(e) => setGlobalFilter(e.target.value)}
                  placeholder={searchPlaceholder ?? t('common.search')}
                  aria-label={searchPlaceholder ?? t('common.search')}
                  className="h-[var(--control-h)] w-full pr-8 pl-8 rounded-full bg-surface-subtle/80 border border-transparent text-sm text-text placeholder:text-text-subtle outline-none transition-all duration-fast focus:bg-surface focus:border-primary focus:ring-2 focus:ring-primary/20"
                />
                {globalFilter && (
                  <button
                    type="button"
                    onClick={() => setGlobalFilter('')}
                    aria-label={t('common.close')}
                    className="absolute top-1/2 -translate-y-1/2 left-2 text-text-subtle hover:text-text p-0.5 rounded"
                  >
                    <Icon icon={X} size={14} />
                  </button>
                )}
              </div>
            )}
            {extra}
          </div>

          <div className="flex items-center gap-space-sm shrink-0">
            <span className="text-xs font-semibold text-text-subtle tabular-nums">
              {allSortedRows.length.toLocaleString('en-US')}{' '}
              {arabicCount(allSortedRows.length, {
                one: t('common.rowOne'),
                two: t('common.rowTwo'),
                few: t('common.rows'),
                many: t('common.rowMany')
              })}
            </span>

            {hideableColumns.length > 0 && (
              <Popover
                align="end"
                trigger={
                  <Button variant="outline" size="sm" type="button">
                    <Icon icon={Columns3} size={14} />
                    <span>{t('common.columns')}</span>
                  </Button>
                }
              >
                <div className="flex flex-col gap-1.5">
                  <div className="text-xs font-semibold text-text-muted pb-1 border-b border-border">
                    {t('common.toggleColumns')}
                  </div>
                  {hideableColumns.map((col) => (
                    <label
                      key={col.id}
                      className="flex items-center gap-2 text-xs text-text cursor-pointer py-0.5"
                    >
                      <input
                        type="checkbox"
                        checked={col.getIsVisible()}
                        onChange={col.getToggleVisibilityHandler()}
                        className="w-3.5 h-3.5 rounded accent-primary"
                      />
                      <span>
                        {typeof col.columnDef.header === 'string'
                          ? col.columnDef.header
                          : col.id}
                      </span>
                    </label>
                  ))}
                </div>
              </Popover>
            )}

            {exportSlot}
          </div>
        </div>
      )}

      {error ? (
        <div className="p-space-lg">
          <ErrorState description={error} onRetry={onRetry} />
        </div>
      ) : loading ? (
        <div className="p-space-md flex flex-col gap-2">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-9 w-full" />
          ))}
        </div>
      ) : allSortedRows.length === 0 ? (
        <div className="p-space-lg">
          <EmptyState title={t('common.noData')} />
        </div>
      ) : (
        <div ref={scrollContainerRef} className="overflow-auto max-h-[540px] w-full">
          <table className="w-full text-right border-collapse">
            <thead className="sticky top-0 z-sticky bg-surface/95 backdrop-blur-sm">
              {table.getHeaderGroups().map((hg) => (
                <tr
                  key={hg.id}
                  className="h-9 text-text-subtle text-[12px] font-medium border-b border-border"
                >
                  {hg.headers.map((header) => {
                    const sorted = header.column.getIsSorted()
                    const canSort = header.column.getCanSort()
                    const align = (
                      header.column.columnDef.meta as { align?: string } | undefined
                    )?.align
                    return (
                      <th
                        key={header.id}
                        aria-sort={
                          sorted === 'asc'
                            ? 'ascending'
                            : sorted === 'desc'
                              ? 'descending'
                              : undefined
                        }
                        onClick={
                          canSort ? header.column.getToggleSortingHandler() : undefined
                        }
                        className={`py-[var(--cell-py)] px-[var(--cell-px)] select-none whitespace-nowrap ${
                          canSort ? 'cursor-pointer hover:text-text' : ''
                        } ${align === 'numeric' ? 'text-left' : ''}`}
                      >
                        <span className="inline-flex items-center gap-1">
                          {flexRender(header.column.columnDef.header, header.getContext())}
                          {canSort && (
                            <span className="text-text-subtle">
                              {sorted === 'asc' ? (
                                <Icon icon={ArrowUp} size={13} className="text-primary" />
                              ) : sorted === 'desc' ? (
                                <Icon icon={ArrowDown} size={13} className="text-primary" />
                              ) : (
                                <Icon icon={ArrowUpDown} size={12} className="opacity-40" />
                              )}
                            </span>
                          )}
                        </span>
                      </th>
                    )
                  })}
                </tr>
              ))}
            </thead>
            <tbody className="text-table-data tabular-nums divide-y divide-border">
              {isVirtualized ? (
                <>
                  {paddingTop > 0 && (
                    <tr aria-hidden="true">
                      <td
                        colSpan={visibleColSpan}
                        style={{ height: `${paddingTop}px`, padding: 0, border: 0 }}
                      />
                    </tr>
                  )}
                  {virtualItems.map((virtualRow) => {
                    const row = visibleRows[virtualRow.index]!
                    return (
                      <MemoTableRow
                        key={row.id}
                        row={row}
                        isSelected={row.getIsSelected()}
                      />
                    )
                  })}
                  {paddingBottom > 0 && (
                    <tr aria-hidden="true">
                      <td
                        colSpan={visibleColSpan}
                        style={{ height: `${paddingBottom}px`, padding: 0, border: 0 }}
                      />
                    </tr>
                  )}
                </>
              ) : (
                visibleRows.map((row) => (
                  <MemoTableRow
                    key={row.id}
                    row={row}
                    isSelected={row.getIsSelected()}
                  />
                ))
              )}
            </tbody>
            {footerTotals && (
              <tfoot className="bg-surface-subtle border-t border-border-strong font-bold text-xs tabular-nums">
                <tr>
                  {table.getVisibleLeafColumns().map((col) => {
                    const align = (
                      col.columnDef.meta as { align?: string } | undefined
                    )?.align
                    return (
                      <td
                        key={col.id}
                        className={`py-[var(--cell-py)] px-[var(--cell-px)] ${
                          align === 'numeric' ? 'text-left' : ''
                        }`}
                      >
                        {footerTotals[col.id] ?? ''}
                      </td>
                    )
                  })}
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      )}

      {isVirtualized ? (
        <div className="no-print px-space-md py-space-sm bg-surface-subtle/60 flex items-center justify-between border-t border-border text-xs text-text-muted tabular-nums">
          <span>{t('common.virtualizedCount', { count: allSortedRows.length })}</span>
        </div>
      ) : (
        <div className="no-print px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-border">
          <div className="flex items-center gap-space-xs">
            <Button
              variant="outline"
              size="sm"
              type="button"
              disabled={!table.getCanPreviousPage()}
              onClick={() => table.previousPage()}
            >
              <Icon icon={ChevronRight} size={14} />
              <span>{t('common.prev')}</span>
            </Button>
            <Button
              variant="outline"
              size="sm"
              type="button"
              disabled={!table.getCanNextPage()}
              onClick={() => table.nextPage()}
            >
              <span>{t('common.next')}</span>
              <Icon icon={ChevronLeft} size={14} />
            </Button>
          </div>
          <div className="flex items-center gap-space-md">
            <select
              aria-label={t('common.rowsPerPage')}
              value={table.getState().pagination.pageSize}
              onChange={(e) => table.setPageSize(Number(e.target.value))}
              className="h-7 px-2 rounded-full bg-surface border border-border text-[12px] text-text tabular-nums outline-none focus:border-primary"
            >
              {[10, 15, 25, 50, 100].map((size) => (
                <option key={size} value={size}>
                  <span dir="ltr">{size}</span> / {t('common.rows')}
                </option>
              ))}
            </select>
            <span className="text-[12px] font-medium text-text-muted tabular-nums">
              <span dir="ltr">{table.getState().pagination.pageIndex + 1} / {Math.max(1, table.getPageCount())}</span>
            </span>
          </div>
        </div>
      )}
    </div>
  )
}
