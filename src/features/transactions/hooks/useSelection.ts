import { useCallback, useState } from 'react'
import { bulkFilterOf, type BulkSelection } from '../api/bulk'
import { canBePicked, type FilteredTotal, type Transaction, type TransactionFilters } from '../api/transactions'

/**
 * What is selected: transactions picked one by one, as they were when picked, or every one that passes the
 * filters of a view, written as `filtersKey` writes them, loaded or not, except the ones unselected since.
 */
type Selection = { rows: Transaction[] } | { allOf: string; except: LeftOut[] }

/**
 * A transaction unselected from all of them, by id, with where the list had it when it was unselected: its position
 * among the transactions loaded.
 */
type LeftOut = { id: string; listedAt: number }

const filtersKey = (view: TransactionFilters) => JSON.stringify(bulkFilterOf(view))

/** The list without the item if it has it, by `key`, or with it added last if not. */
function toggledIn<T>(list: T[], item: T, key: (item: T) => unknown = (each) => each): T[] {
  return list.some((each) => key(each) === key(item)) ? list.filter((each) => key(each) !== key(item)) : [...list, item]
}

/**
 * The transactions selected in the list of a view: picked one by one, or all that pass its filters but those
 * unselected since, so the count goes down by one for each and none of the others is dropped. Picked one by one,
 * they stay selected as they were where a filter now hides them, so an expense can be picked under one account's
 * filter and income under another's to mark as a transfer. All of them belong to the view they were selected in.
 *
 * @param saved The transactions of the view loaded so far that the API has, to follow what was picked as they are now.
 * @param total What the API says the view comes to: how many all of them are.
 * @param allLoaded Whether every page of the view is loaded.
 */
export function useSelection(view: TransactionFilters, saved: Transaction[], total: FilteredTotal | undefined, allLoaded: boolean) {
  const [selection, setSelection] = useState<Selection>({ rows: [] })
  // Every transaction that passes the filters, while the view is still the one they were selected under.
  const allSelected = 'allOf' in selection && selection.allOf === filtersKey(view)
  // Every one unselected is sent as left out, whatever it has become: one that still passes the filters must never
  // be acted on, and one that no longer does is not taken anyway.
  const except = allSelected ? selection.except.map(({ id }) => id) : []
  // Counted off all of them while it may still pass the filters: one the list has loaded past where it was, and
  // no longer has, no longer passes them, unless an edit or another sort moved it past the pages loaded, where the
  // count is one too high rather than lower than what the action takes. Where it was is a position, not the row
  // after it, so that row leaving the list as well cannot keep it counted off.
  const positionOf = new Map(saved.map((transaction, index) => [transaction.id, index]))
  const mayStillPass = ({ id, listedAt }: LeftOut) => positionOf.has(id) || !(allLoaded || saved.length > listedAt)
  const countedOff = allSelected ? selection.except.filter(mayStillPass).length : 0
  const totalCount = Number(total?.count ?? 0)
  const pickedRows = 'rows' in selection ? selection.rows : []
  // What is picked, as the list has it now where it shows it: one that has since become a leg or a refund is not.
  const picked = pickedRows.map((row) => saved[positionOf.get(row.id) ?? -1] ?? row)
  const clear = useCallback(() => setSelection({ rows: [] }), [])

  return {
    allSelected,
    // All of them but some left out since that are still counted off: once none is, all of them are selected.
    partlySelected: allSelected && countedOff > 0,
    pickedRows,
    picked,
    isSelected: (id: string) => (allSelected ? !except.includes(id) : pickedRows.some((row) => row.id === id)),
    toggle: (transaction: Transaction) =>
      setSelection((current) => {
        if ('allOf' in current && current.allOf === filtersKey(view)) {
          // Unselecting one of all of them leaves out that one only; unselecting the last clears the selection.
          const listedAt = positionOf.get(transaction.id) ?? saved.length
          const left = toggledIn(current.except, { id: transaction.id, listedAt }, (each) => each.id)
          return left.filter(mayStillPass).length >= totalCount ? { rows: [] } : { ...current, except: left }
        }
        return { rows: toggledIn('rows' in current ? current.rows : [], transaction, (row) => row.id) }
      }),
    // All of them but some selects every one again; all of them, none.
    toggleAll: () => setSelection(allSelected && countedOff === 0 ? { rows: [] } : { allOf: filtersKey(view), except: [] }),
    clear,
    // Marking as a transfer is offered while what was picked could become one: one or two income or expenses.
    marking: !allSelected && pickedRows.length > 0 && pickedRows.length <= 2 && pickedRows.every(canBePicked),
    count: allSelected ? Math.max(totalCount - countedOff, 0) : pickedRows.length,
    /** What is selected, as a bulk action sends it. */
    bulk: (allSelected
      ? { filter: bulkFilterOf(view), ...(except.length > 0 && { exceptTransactionIds: except }) }
      : { transactionIds: pickedRows.map((row) => row.id) }) satisfies BulkSelection,
  }
}
