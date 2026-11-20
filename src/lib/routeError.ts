// Copy for the route outlet's error boundary (src/components/app/RouteError.btsx).
import { errorCodeOf, errorMessage } from './errors'

/** One friendly line for whatever a page threw while rendering (usually a query error). */
export function routeErrorMessage(error: unknown): string {
  return errorMessage(errorCodeOf(error))
}
