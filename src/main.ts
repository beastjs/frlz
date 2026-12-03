import '@fontsource-variable/manrope'
import 'lenis/dist/lenis.css'
import { createRoot } from 'octane'
import App from './App.btsx'
import { registerRoutes, resolveRoute } from './lib/router'
import { routes } from './routes'
import { startSession } from './stores/session'
import './style.css'

const container = document.getElementById('app')
if (container === null) throw new Error('Missing #app container.')

registerRoutes(routes)
const initialRoute = resolveRoute(routes, window.location.pathname).route
if (initialRoute?.auth === 'optional') initialRoute.page.preload()
startSession()
createRoot(container).render(App, {})
