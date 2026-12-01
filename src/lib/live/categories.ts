import { buildPath } from '../router'

export const CATEGORY_ROUTE = '/c/:slug'

export function categoryPath(slug: string): string {
  return buildPath(CATEGORY_ROUTE, { slug })
}
