// nuqs (useQueryState) on the app's own router: it reads the query from useRoute and writes
// through navigate, so both always agree on the address. Mounted once, in main.ts.
import { unstable_createAdapterProvider, type unstable_AdapterInterface, type unstable_UpdateUrlFunction } from '@octanejs/nuqs/adapters/custom'
import { useCallback, useMemo } from 'octane'
import { jumpPageTo } from './pageScroll'
import { navigate, queryLocation, useRoute } from './router'

function useRouterAdapter(): unstable_AdapterInterface {
  const { path, search } = useRoute()
  const searchParams = useMemo(() => new URLSearchParams(search), [search])
  const updateUrl = useCallback<unstable_UpdateUrlFunction>(
    (next, { history, scroll }) => {
      const target = queryLocation(window.location, path, next)
      if (target === null) return
      navigate(target, { replace: history === 'replace' })
      if (scroll) jumpPageTo(0)
    },
    [path],
  )
  return { searchParams, pathname: path, updateUrl }
}

export const QueryStateProvider = unstable_createAdapterProvider(useRouterAdapter)
