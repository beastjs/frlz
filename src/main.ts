import '@fontsource-variable/inter'
import { createRoot } from 'octane'
import App from './App.btsx'
import { registerRoutes } from './lib/router'
import { routes } from './routes'
import './style.css'

const container = document.getElementById('app')
if (container === null) throw new Error('Missing #app container.')

registerRoutes(routes)
createRoot(container).render(App, {})
