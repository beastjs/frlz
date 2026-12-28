import '@fontsource-variable/manrope'
import 'lenis/dist/lenis.css'
import { createElement, createRoot } from 'octane'
import App from './App.btsx'
import { QueryStateProvider } from './lib/queryState'
import { registerRoutes, resolveRoute, startScrollMemory } from './lib/router'
import { watchUnsaved } from './lib/staleRelease'
import { routes } from './routes'
import { startSession } from './stores/session'
import './style.css'

const container = document.getElementById('app')
if (container === null) throw new Error('Missing #app container.')

registerRoutes(routes)
startScrollMemory()
watchUnsaved()
const initialRoute = resolveRoute(routes, window.location.pathname).route
if (initialRoute?.auth === 'optional') initialRoute.page.preload()
startSession()
createRoot(container).render(QueryStateProvider, { children: createElement(App, {}) })
