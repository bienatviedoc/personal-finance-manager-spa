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
 * among the transactions loaded, or `null` once the list has loaded past there without it, after which only the list
 * having it again counts it off.
 */
type LeftOut = { id: string; listedAt: number | null }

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
  const exceptIds = allSelected ? selection.except.map(({ id }) => id) : []
  // Counted off all of them while it may still pass the filters: one the list has loaded past where it was, and
  // no longer has, no longer passes them, unless an edit or another sort moved it past the pages loaded, where the
  // count is one too high rather than lower than what the action takes, and "Select all", which goes by what is sent,
  // still shows that some are left out. Where it was is a position, not the row after it, so that row leaving the
  // list as well cannot keep it counted off.
  const positionOf = new Map(saved.map((transaction, index) => [transaction.id, index]))
  const loadedPast = (listedAt: number) => allLoaded || saved.length > listedAt
  const mayStillPass = ({ id, listedAt }: LeftOut) => positionOf.has(id) || (listedAt !== null && !loadedPast(listedAt))
  // Once loaded past, it stays so: a list loaded again from its first page, sorted another way, say, has not reached
  // where it was, and counting it off again would leave the count lower than what the action takes.
  const passedOver = (leftOut: LeftOut) => leftOut.listedAt !== null && !mayStillPass(leftOut)
  if (allSelected && selection.except.some(passedOver))
    setSelection({ ...selection, except: selection.except.map((leftOut) => (passedOver(leftOut) ? { ...leftOut, listedAt: null } : leftOut)) })
  const countedOff = allSelected ? selection.except.filter(mayStillPass).length : 0
  const totalCount = total === undefined ? undefined : Number(total.count)
  const pickedRows = 'rows' in selection ? selection.rows : []
  // What is picked, as the list has it now where it shows it: one that has since become a leg or a refund is not.
  const picked = pickedRows.map((row) => saved[positionOf.get(row.id) ?? -1] ?? row)
  const clear = useCallback(() => setSelection({ rows: [] }), [])

  return {
    allSelected,
    // All of them but some left out since, counted off or not: as long as one is sent as left out.
    partlySelected: allSelected && exceptIds.length > 0,
    pickedRows,
    picked,
    isSelected: (id: string) => (allSelected ? !exceptIds.includes(id) : pickedRows.some((row) => row.id === id)),
    toggle: (transaction: Transaction) =>
      setSelection((current) => {
        if ('allOf' in current && current.allOf === filtersKey(view)) {
          // Unselecting one of all of them leaves out that one only; unselecting the last clears the selection,
          // which waits for the total to be known.
          const listedAt = positionOf.get(transaction.id) ?? saved.length
          const leftOut = toggledIn(current.except, { id: transaction.id, listedAt }, (each) => each.id)
          const unselectedAll = totalCount !== undefined && leftOut.filter(mayStillPass).length >= totalCount
          return unselectedAll ? { rows: [] } : { ...current, except: leftOut }
        }
        return { rows: toggledIn('rows' in current ? current.rows : [], transaction, (row) => row.id) }
      }),
    // All of them but some selects every one again; all of them, none.
    toggleAll: () => setSelection(allSelected && exceptIds.length === 0 ? { rows: [] } : { allOf: filtersKey(view), except: [] }),
    clear,
    // Marking as a transfer is offered while what was picked could become one: one or two income or expenses.
    marking: !allSelected && pickedRows.length > 0 && pickedRows.length <= 2 && pickedRows.every(canBePicked),
    count: allSelected ? Math.max((totalCount ?? 0) - countedOff, 0) : pickedRows.length,
    /** What is selected, as a bulk action sends it. */
    bulk: (allSelected
      ? { filter: bulkFilterOf(view), ...(exceptIds.length > 0 && { exceptTransactionIds: exceptIds }) }
      : { transactionIds: pickedRows.map((row) => row.id) }) satisfies BulkSelection,
  }
}
