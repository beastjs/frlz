import { getFunctionName, type FunctionReference } from 'convex/server'
import {
  createObjectContainer, createObjectDriver, createUniversalRoot, flushUniversalAct as act,
  type ObjectHostInstance, type UniversalComponent,
} from 'octane/universal'
import { afterEach, expect, test, vi } from 'vitest'
import ProfilePage from '@/views/ProfilePage.btsx'
import ReelsPage from '@/views/ReelsPage.btsx'
import MediaTile from '@/components/posts/MediaTile.btsx'
import ProfileMedia from '@/components/profile/ProfileMedia.btsx'
import { createSession, type MeResult } from '@/stores/sessionCore'
import { saveVisit } from '@/lib/reels/visit'
import type { Id } from '../../../convex/_generated/dataModel'
import { followViewer } from '@/stores/viewer'

vi.mock('octane', () => import('octane/universal'))
vi.mock('@/lib/router', () => ({ useRoute: () => ({ params: { username: 'ana' } }), currentEntry: () => String(entry), buildPath: () => '/p/test', navigate: vi.fn() }))
vi.mock('@/lib/icons/Icon.btsx', async () => {
  const { defineUniversalComponent } = await import('octane/universal')
  return { default: defineUniversalComponent('object', () => null) }
})
vi.mock('@/components/ui/Button.btsx', async () => {
  const { defineUniversalComponent, universalPlan, universalValue } = await import('octane/universal')
  const button = universalPlan('object', { kind: 'host', type: 'button', bindings: [['onClick', 0]] })
  return { default: defineUniversalComponent('object', ({ onClick }: { onClick: () => void }) => universalValue(button, [onClick])) }
})
vi.mock('@/lib/pageScroll', () => ({ usePageSmoothScroll: () => {} }))
vi.mock('@/lib/pageTitle', () => ({ setPageTitle: () => {} }))
vi.mock('@/lib/toast', () => ({ toast: {} }))
vi.mock('@/lib/posts/openComposer', () => ({ requestComposer: () => {} }))
vi.mock('@/components/profile/ProfileHeader.btsx', () => import('@/lib/icons/Icon.btsx'))
vi.mock('@/components/profile/ProfileSkeleton.btsx', () => import('@/lib/icons/Icon.btsx'))
vi.mock('@/components/profile/ProfileTabs.btsx', () => import('@/components/profile/ProfileMedia.btsx'))
vi.mock('@/components/reels/ReelsSwitch.btsx', () => import('@/lib/icons/Icon.btsx'))
vi.mock('@/components/reels/ReelPlayer.btsx', () => import('@/components/ui/Button.btsx'))
vi.mock('@/components/reels/ReelActions.btsx', () => import('@/lib/icons/Icon.btsx'))
vi.mock('@/components/reels/ReelCaption.btsx', () => import('@/lib/icons/Icon.btsx'))
vi.mock('@/stores/session', async () => {
  const { useSyncExternalStore } = await import('octane/universal')
  return {
    get viewerStore() { return viewer },
    useViewer: () => useSyncExternalStore(viewer.subscribe, viewer.getState),
  }
})
vi.mock('./client', () => ({
  convex: {
    client: { localQueryResult: () => cache() },
    onUpdate: (...args: Parameters<typeof subscribe>) => subscribe(...args),
    action: () => token(),
  },
}))

let entry = 0
const cache = vi.fn()
let authChanged = () => {}
let uid: string | null = null
let answerMe = (_me: MeResult) => {}
const session = createSession({
  subscribeToAuthState: (listener) => { authChanged = listener; return () => {} },
  currentUid: () => uid,
  connect: () => {}, disconnect: () => {}, ensureCurrent: async () => null,
  watchMe: (answer) => { answerMe = answer; return () => {} },
  signOut: async () => {}, onError: () => {}, log: () => {},
})
const viewer = followViewer(session.store)
session.start()
const signIn = async (name: string) => {
  uid = name
  act(authChanged)
  await Promise.resolve()
  act(() => answerMe({ user: { _id: name, firebaseUid: name }, profile: {} } as MeResult))
}

type Subscription = {
  name: string
  args: { requestId?: number; paginationOpts?: { id: number; cursor: string | null } }
  answer: (value: unknown) => void
  fail: (error: Error) => void
  stopped: boolean
}
const subscriptions: Subscription[] = []
const token = vi.fn()
function subscribe(query: FunctionReference<'query'>, args: Subscription['args'], answer: Subscription['answer'], fail: Subscription['fail']) {
  const sub = { name: getFunctionName(query), args, answer, fail, stopped: false }
  subscriptions.push(sub)
  return () => { sub.stopped = true }
}
function latest(name: string) {
  const sub = [...subscriptions].reverse().find((s) => s.name === name && !s.stopped)
  if (!sub) throw new Error('No subscription to ' + name)
  return sub
}

function nodes(children: ObjectHostInstance[]): ObjectHostInstance[] {
  return children.flatMap((node) => [node, ...nodes(node.children)])
}
const scroller = new EventTarget()
const focus = vi.fn()
const host = createObjectContainer()
const driver = createObjectDriver()
const instance = driver.getPublicInstance
driver.getPublicInstance = (container, id) => {
  const node = instance(container, id)!
  return Object.assign(node, {
    contains: (child: ObjectHostInstance) => nodes(node.children).includes(child),
    addEventListener: scroller.addEventListener.bind(scroller),
    removeEventListener: scroller.removeEventListener.bind(scroller),
    scrollTo: ({ top }: { top: number }) => Object.assign(node, { scrollTop: top }),
    clientHeight: 100,
    querySelector: (type: string) => {
      const found = nodes(node.children).find((el) => el.type === type)
      return found && { focus: () => focus(found) }
    },
  })
}
let root = createUniversalRoot(host, driver)
const all = (type: string) => nodes(host.children).filter((el) => el.type === type)
const images = () => all('img').map((el) => el.props.src)
const mount = (component: unknown, props: object) => act(() => root.render(component as UniversalComponent, props))
const media = { userId: 'ana', username: 'ana', isSelf: true, showShared: true, onShowShared: vi.fn() }
const photo = (postId: string) => ({ postId, type: 'image', imageUrl: postId, createdAt: 1, sharedBy: 'ben' })
const page = (...items: unknown[]) => ({ page: items, isDone: true, continueCursor: 'done' })

afterEach(() => {
  act(() => root.unmount())
  root = createUniversalRoot(host, driver)
  uid = null
  act(authChanged)
  subscriptions.length = 0
  entry++
  cache.mockReset()
  focus.mockReset()
  token.mockReset()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

test('sign-out removes private photos and an uncovered share before any anonymous answer', async () => {
  await signIn('ana')
  mount(ProfileMedia, media)
  const own = latest('posts:listMediaByAuthor')
  const shared = latest('postShares:listMedia')
  act(() => {
    own.answer(page(photo('private')))
    shared.answer(page(photo('secret')))
  })
  expect(images()).toEqual(['private'])
  const open = all('button').find((el) => el.props['aria-label'] === 'Show photo shared by @ben')!
  act(() => host.dispatchEvent(open, 'click', {}))
  expect(images()).toEqual(['secret', 'private'])
  uid = null
  act(authChanged)
  expect(images()).toEqual([])
  expect(all('button')).toHaveLength(0)
  expect(shared.stopped && own.stopped).toBe(true)
  expect(latest('posts:listMediaByAuthor').args.paginationOpts!.id).not.toBe(own.args.paginationOpts!.id)
  act(() => {
    shared.answer(page(photo('late')))
    own.answer(page(photo('late')))
  })
  expect(images()).toEqual([])
  await signIn('ana')
  act(() => latest('postShares:listMedia').answer(page(photo('secret'))))
  expect(images()).toEqual([])
})

test('profile and relationship wait for fresh answers on sign-out, including a remount offline', async () => {
  await signIn('ana')
  const profile = { userId: 'ana', username: 'ana', isSelf: true }
  cache.mockReturnValue(profile)
  mount(ProfilePage, {})
  const lookup = latest('users:getByUsername')
  act(() => lookup.answer(profile))
  const access = latest('follows:relationship')
  act(() => access.answer({ state: 'self', canViewContent: true }))
  act(() => latest('posts:listMediaByAuthor').answer(page(photo('private'))))
  expect(images()).toEqual(['private'])
  uid = null
  act(authChanged)
  expect(images()).toEqual([])
  act(() => root.unmount())
  root = createUniversalRoot(host, driver)
  mount(ProfilePage, {})
  const anonymous = latest('users:getByUsername')
  expect(anonymous.args.requestId).not.toBe(lookup.args.requestId)
  act(() => {
    lookup.answer(profile)
    access.answer({ state: 'self', canViewContent: true })
  })
  expect(subscriptions.filter((s) => !s.stopped)).toEqual([anonymous])
  act(() => anonymous.answer({ ...profile, isSelf: false }))
  expect(latest('follows:relationship').args.requestId).not.toBe(access.args.requestId)
  expect(images()).toEqual([])
  expect(cache).not.toHaveBeenCalled()
})

test('an account switch drops the grid before me answers and ignores a mismatched account', async () => {
  await signIn('ana')
  mount(ProfileMedia, media)
  const own = latest('posts:listMediaByAuthor')
  act(() => own.answer(page(photo('private'))))
  uid = 'ben'
  act(authChanged)
  expect(images()).toEqual([])
  await Promise.resolve()
  act(() => answerMe({ user: { _id: 'ana', firebaseUid: 'ana' }, profile: {} } as MeResult))
  expect(subscriptions.every((sub) => sub.stopped)).toBe(true)
  act(() => answerMe({ user: { _id: 'ben', firebaseUid: 'ben' }, profile: {} } as MeResult))
  expect(all('button')).toHaveLength(0)
  act(() => own.answer(page(photo('late'))))
  expect(images()).toEqual([])
})

test('without IntersectionObserver a thumbnail makes one request and three retries, then stops', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('IntersectionObserver', undefined)
  token.mockRejectedValue(new Error('offline'))
  mount(MediaTile, { tile: { ...photo('clip'), type: 'video' } })
  await vi.advanceTimersByTimeAsync(600_000)
  expect(token).toHaveBeenCalledTimes(4)
})

function reelEnvironment() {
  vi.stubGlobal('window', Object.assign(new EventTarget(), {
    matchMedia: () => ({ matches: true }), location: { pathname: '/reels' },
  }))
  vi.stubGlobal('document', { activeElement: null, querySelector: () => null })
  vi.stubGlobal('HTMLElement', class {})
  vi.stubGlobal('ResizeObserver', class {
    constructor(private resize: () => void) {}
    observe() { this.resize() }
    disconnect() {}
  })
  vi.stubGlobal('sessionStorage', { getItem: () => 'left', removeItem: () => {} })
}

test('sign-in return uses one fresh check, hides cached and errored results and restores Retry focus', async () => {
  reelEnvironment()
  await signIn('ana')
  const post = { postId: 'left', author: { username: 'ana' } }
  cache.mockReturnValue(post)
  mount(ReelsPage, {})
  const answer = latest('reels:get')
  expect(subscriptions.filter((s) => s.name === 'reels:get')).toHaveLength(1)
  expect(answer.args.requestId).toEqual(expect.any(Number))
  expect(cache).not.toHaveBeenCalled()
  const label = () => all('article')[0]?.props['aria-label']
  act(() => latest('reels:feed').answer(page(post)))
  expect(label()).toBe('Video')
  act(() => answer.answer(post))
  expect(label()).toBe('Video by @ana')
  act(() => answer.fail(new Error('offline')))
  expect(label()).toBe('Video')
  const retry = all('button').at(-1)!
  act(() => host.dispatchEvent(retry, 'click', {}))
  const again = latest('reels:get')
  expect(again.args.requestId).not.toBe(answer.args.requestId)
  act(() => answer.answer(post))
  expect(label()).toBe('Video')
  act(() => again.answer(post))
  expect(label()).toBe('Video by @ana')
  expect(focus).toHaveBeenCalledWith(all('button').at(-1))
})

test('ArrowDown transfers focus only once controls on the restored destination arrive', async () => {
  reelEnvironment()
  await signIn('ana')
  const order = ['one', 'two'] as Id<'posts'>[]
  saveVisit(String(entry), 'ana' as Id<'users'>, { order, activeId: order[0] })
  mount(ReelsPage, {})
  const [one, two] = subscriptions.filter((sub) => sub.name === 'reels:get')
  act(() => one.answer({ postId: 'one', author: { username: 'ana' } }))
  const [first, second] = all('article')
  const control = nodes(first.children).find((node) => node.type === 'button')!
  Object.assign(second, { offsetTop: 100 })
  Object.assign(document, { activeElement: control })
  act(() => window.dispatchEvent(Object.assign(new Event('keydown'), { key: 'ArrowDown' })))
  act(() => scroller.dispatchEvent(new Event('scroll')))
  act(() => scroller.dispatchEvent(new Event('scrollend')))
  expect(second.props.inert).toBe(false)
  expect(focus).not.toHaveBeenCalled()
  act(() => two.answer({ postId: 'two', author: { username: 'ben' } }))
  expect(focus).toHaveBeenCalledTimes(1)
  expect(focus).toHaveBeenCalledWith(nodes(second.children).find((node) => node.type === 'button'))
})

test('Back restores two shared pages only for this viewer and covers opened media again', async () => {
  await signIn('ana')
  mount(ProfileMedia, media)
  const first = { page: [photo('first')], isDone: false, continueCursor: 'next' }
  act(() => latest('postShares:listMedia').answer(first))
  act(() => host.dispatchEvent(all('button').at(-1)!, 'click', {}))
  act(() => latest('postShares:listMedia').answer(page(photo('second'))))
  const open = () => all('button').filter((el) => el.props['aria-label'] === 'Show photo shared by @ben')
  act(() => host.dispatchEvent(open()[1], 'click', {}))
  expect(images()).toEqual(['second'])
  act(() => root.unmount())
  root = createUniversalRoot(host, driver)
  mount(ProfileMedia, media)
  act(() => latest('postShares:listMedia').answer(first))
  expect(latest('postShares:listMedia').args.paginationOpts?.cursor).toBe('next')
  act(() => latest('postShares:listMedia').answer(page(photo('second'))))
  expect(open()).toHaveLength(2)
  expect(images()).toEqual([])
  uid = null
  act(authChanged)
  await signIn('ana')
  act(() => latest('postShares:listMedia').answer(first))
  expect(latest('postShares:listMedia').args.paginationOpts?.cursor).toBeNull()
})

test('leaving the observer margin stops thumbnail requests and late tokens cannot populate the tile', async () => {
  vi.useFakeTimers()
  let report = (_entries: { isIntersecting: boolean }[]) => {}
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: typeof report) { report = callback }
    observe() {}
    disconnect() {}
  })
  let resolve = (_result: unknown) => {}
  token.mockRejectedValueOnce(new Error('offline')).mockImplementation(() => new Promise((done) => { resolve = done }))
  mount(MediaTile, { tile: { ...photo('clip'), type: 'video' } })
  const near = (isIntersecting: boolean) => act(() => report([{ isIntersecting }]))
  near(true)
  await vi.advanceTimersByTimeAsync(1)
  near(false)
  await vi.advanceTimersByTimeAsync(60_000)
  expect(token).toHaveBeenCalledTimes(1)
  near(true)
  near(false)
  resolve({ playbackId: 'stale', tokens: { thumbnail: 'late' }, expiresAt: Date.now() + 600_000 })
  await vi.advanceTimersByTimeAsync(600_000)
  expect(token).toHaveBeenCalledTimes(2)
  expect(images()).toEqual([])
})

test('sign-out discards both reel subscriptions and a delayed feed cannot restore the old viewer', async () => {
  reelEnvironment()
  await signIn('ana')
  mount(ReelsPage, {})
  const feed = latest('reels:feed')
  const get = latest('reels:get')
  const post = { postId: 'left', author: { username: 'ana' } }
  act(() => get.answer(post))
  expect(all('article')[0].props['aria-label']).toBe('Video by @ana')
  uid = null
  act(authChanged)
  expect(all('article')).toHaveLength(0)
  const anonymous = latest('reels:feed')
  expect(anonymous.args.paginationOpts!.id).not.toBe(feed.args.paginationOpts!.id)
  act(() => {
    feed.answer(page(post))
    get.answer(post)
  })
  expect(all('article')).toHaveLength(0)
  act(() => anonymous.answer(page({ postId: 'new', author: { username: 'ben' } })))
  expect(all('article')[0].props['aria-label']).toBe('Video by @ben')
})

test('a late signed thumbnail cannot follow the same video into another session', async () => {
  await signIn('ana')
  let resolve = (_result: unknown) => {}
  token.mockImplementationOnce(() => new Promise((done) => { resolve = done }))
  token.mockImplementation(() => new Promise(() => {}))
  mount(ProfileMedia, media)
  const video = page({ ...photo('same'), type: 'video' })
  act(() => latest('posts:listMediaByAuthor').answer(video))
  expect(token).toHaveBeenCalledTimes(1)
  uid = null
  act(authChanged)
  act(() => latest('posts:listMediaByAuthor').answer(video))
  expect(token).toHaveBeenCalledTimes(2)
  resolve({ playbackId: 'stale', tokens: { thumbnail: 'late' }, expiresAt: Date.now() + 600_000 })
  await Promise.resolve()
  act(() => {})
  expect(images()).toEqual([])
})
