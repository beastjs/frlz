import '@fontsource-variable/inter'
import 'lenis/dist/lenis.css'
import { createRoot } from 'octane'
import App from './App.btsx'
import { registerRoutes } from './lib/router'
import { routes } from './routes'
import { startSession } from './stores/session'
import './style.css'

const container = document.getElementById('app')
if (container === null) throw new Error('Missing #app container.')

registerRoutes(routes)
startSession()
createRoot(container).render(App, {})
