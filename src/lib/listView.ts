// What a paginated list shows. Lists that filter rows after paginating (blocks, deleted
// accounts) can get a page with nothing left while more pages follow, so "empty" waits
// for the last page: until then the list keeps loading and its load-more sentinel stays.
import type { PaginatedStatus } from './convex/paginated'

export type ListView = 'loading' | 'empty' | 'list'

export function listView(status: PaginatedStatus, count: number): ListView {
  if (count > 0) return 'list'
  return status === 'exhausted' ? 'empty' : 'loading'
}
