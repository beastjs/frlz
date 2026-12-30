// Local fixture entry only. Renders the real application, with all account and
// encoder calls replaced by deterministic in-memory values. Never shipped.
import '@fontsource-variable/manrope'
import 'lenis/dist/lenis.css'
import { createElement, createRoot } from 'octane'
import { getFunctionName } from 'convex/server'
import type { Id } from '../../convex/_generated/dataModel'
import type { BroadcastConfig, SessionView } from '../../convex/live/types'
import App from '../../src/App.btsx'
import { QueryStateProvider } from '../../src/lib/queryState'
import { convex } from '../../src/lib/convex/client'
import { registerRoutes, startScrollMemory } from '../../src/lib/router'
import { routes } from '../../src/routes'
import { sessionStore } from '../../src/stores/session'
import '../../src/style.css'

const userId = 'fixture-user' as Id<'users'>
const createdAt = Date.now()
const config: BroadcastConfig = {
  rtmpUrl: 'rtmps://fixture.invalid/app',
  streamingConfigured: true,
  channelExists: true,
  streamId: 'fixture-channel' as Id<'live_streams'>,
  ingestPaused: false,
  reopensAt: null,
  ingestHeld: false,
  activeSession: null,
  lastSession: null,
}
const category = { _id: 'fixture-category', name: 'Gaming' }
const thumbnailAssetId = 'fixture-thumbnail' as Id<'media_assets'>
const listeners = new Set<(value: BroadcastConfig) => void>()
const refresh = () => {
  for (const listener of listeners) listener({ ...config })
}
const session = (args: Partial<SessionView>): SessionView => ({
  sessionId: 'fixture-session' as Id<'live_stream_sessions'>,
  title: 'Fixture stream',
  description: null,
  visibility: 'public',
  status: 'waiting',
  encoderDropped: false,
  thumbnailAssetId: null,
  thumbnailUrl: null,
  chatMode: 'open',
  slowModeSeconds: 0,
  startedAt: null,
  endedAt: null,
  endedReason: null,
  replayStatus: null,
  viewerCount: 0,
  peakViewerCount: 0,
  createdAt,
  ...args,
})

if (new URLSearchParams(location.search).get('fixture') === 'live') {
  config.activeSession = session({ status: 'live', startedAt: Date.now() - 20_000 })
}

convex.onUpdate = ((fn, _args, callback) => {
  const name = getFunctionName(fn)
  const read = () => {
    switch (name) {
      case 'live:getBroadcastConfig': return { ...config }
      case 'configuration:liveDefaults': return { visibility: 'public', categoryId: category._id }
      case 'categories:list': return [category]
      case 'chat:listRecent': return null
      case 'notifications:unreadCount': return 0
      default: return []
    }
  }
  let active = true
  queueMicrotask(() => { if (active) callback(read()) })
  if (name === 'live:getBroadcastConfig') listeners.add(callback)
  return () => { active = false; listeners.delete(callback) }
}) as typeof convex.onUpdate
convex.mutation = (async (fn, args) => {
  const name = getFunctionName(fn)
  if (name === 'live:prepareSession') {
    document.documentElement.dataset.fixturePrepared = JSON.stringify(args)
    config.activeSession = session(args as Partial<SessionView>)
    refresh()
    return { sessionId: config.activeSession.sessionId }
  }
  if (name === 'media:createImageUploadUrl') return { assetId: thumbnailAssetId, uploadUrl: '/fixture-upload' }
  if (name === 'media:confirmImageUpload') return { assetId: thumbnailAssetId }
  throw new Error(`Unhandled fixture mutation: ${name}`)
}) as typeof convex.mutation
convex.action = (async (fn) => {
  switch (getFunctionName(fn)) {
    case 'live:getStreamKey': return { streamKey: 'fixture-stream-secret' }
    case 'live:resetStreamKey': return { streamKey: 'fixture-reset-secret' }
    case 'live:endSession':
      config.lastSession = config.activeSession && { ...config.activeSession, status: 'ended', endedAt: Date.now() }
      config.activeSession = null
      refresh()
      return null
    default: throw new Error('Unhandled fixture action')
  }
}) as typeof convex.action
sessionStore.setState({
  status: 'ready',
  uid: 'fixture-uid',
  me: {
    user: {
      _id: userId, _creationTime: createdAt,
      tokenIdentifier: 'fixture-token', firebaseUid: 'fixture-uid',
      email: 'fixture@example.invalid', role: 'user', status: 'active',
      verified: false, createdAt,
    },
    profile: {
      userId, username: 'fixture', displayName: 'Fixture',
      avatarUrl: null, coverUrl: null, isPrivate: false, verified: false, isSelf: true,
    },
  },
})
registerRoutes(routes)
startScrollMemory()
createRoot(document.getElementById('app')!).render(QueryStateProvider, { children: createElement(App, {}) })
