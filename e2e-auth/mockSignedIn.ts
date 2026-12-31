// A dedicated browser-test build entry, NEVER imported by the application build.
// Reuse the real shell and route outlet with deterministic session/query answers.
// Production credentials and provider requests are not involved.
import '@fontsource-variable/manrope'
import 'lenis/dist/lenis.css'
import { getFunctionName, type FunctionReference } from 'convex/server'
import { createElement, createRoot } from 'octane'
import type { Id } from '../convex/_generated/dataModel'
import App from '../src/App.btsx'
import { convex } from '../src/lib/convex/client'
import { QueryStateProvider } from '../src/lib/queryState'
import { registerRoutes, startScrollMemory } from '../src/lib/router'
import { routes } from '../src/routes'
import { sessionStore } from '../src/stores/session'
import '../src/style.css'

const userId = 'browser-fixture-user' as Id<'users'>
const firebaseUid = 'browser-fixture-firebase-user'
const emptyPage = { page: [], isDone: true, continueCursor: '' }

const answers: Record<string, unknown> = {
  'bookmarks:list': emptyPage,
  'reactions:listLikedPosts': emptyPage,
  'feed:following': emptyPage,
  'messages:listInbox': emptyPage,
  'notifications:list': emptyPage,
  'notifications:unreadCount': 0,
  'hashtags:trending': [],
  'news:featured': [],
  'news:headlines': [],
  'discovery:trendingLive': [],
  'discovery:recommendedCreators': [],
  'feed:discover': emptyPage,
}

Object.defineProperty(convex, 'onUpdate', {
  value: (query: FunctionReference<'query'>, _args: unknown, callback: (result: unknown) => void) => {
    const name = getFunctionName(query)
    let active = true
    queueMicrotask(() => {
      if (active) callback(answers[name] ?? null)
    })
    return () => { active = false }
  },
})

Object.defineProperty(convex, 'mutation', {
  value: async (mutation: FunctionReference<'mutation'>) => {
    if (getFunctionName(mutation) === 'notifications:markAllRead') return { markedAt: Date.now() }
    throw new Error('The empty-state fixture cannot mutate accounts or posts.')
  },
})

sessionStore.setState({
  status: 'ready',
  uid: firebaseUid,
  me: {
    user: { _id: userId, _creationTime: 0, tokenIdentifier: 'browser-fixture', firebaseUid, role: 'user', status: 'active', verified: false, createdAt: 0 },
    profile: { userId, username: 'browserfixture', displayName: 'Browser Fixture', avatarUrl: null, coverUrl: null, isPrivate: false, verified: false, isSelf: true },
  },
})

registerRoutes(routes)
startScrollMemory()
const container = document.getElementById('app')
if (container === null) throw new Error('Missing #app container.')
createRoot(container).render(QueryStateProvider, { children: createElement(App, {}) })
