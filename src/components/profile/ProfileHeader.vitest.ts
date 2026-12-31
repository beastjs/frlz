import { afterEach, expect, test, vi } from 'vitest'
import { createObjectContainer, createObjectDriver, createUniversalRoot, flushUniversalAct as act,
  type ObjectHostInstance, type UniversalComponent } from 'octane/universal'
import type { RelationshipState } from '@@/convex/follows/types'
import ProfileHeader from './ProfileHeader.btsx'

vi.mock('octane', () => import('octane/universal'))
vi.mock('@/lib/convex/hooks', () => ({
  useQuery: () => undefined,
  useQueryState: () => ({ value: undefined }),
}))
vi.mock('@/lib/graph/useFollow', () => ({
  useFollow: (_target: unknown, state: RelationshipState | undefined) => ({ state, followerDelta: 0, press: async () => {} }),
}))
vi.mock('@/lib/router', () => ({
  useRoute: () => ({ path: '/u/lee', search: '' }),
  buildPath: (path: string, params: Record<string, string>) => Object.entries(params).reduce((p, [key, v]) => p.replace(':' + key, v), path),
  navigate: vi.fn(), prefetchRoute: vi.fn(),
}))
vi.mock('@/lib/icons', async () => {
  const { defineUniversalComponent } = await import('octane/universal')
  return { Icon: defineUniversalComponent('object', () => null) }
})
vi.mock('@/components/profile/ProfileAvatar.btsx', async () => {
  const { defineUniversalComponent } = await import('octane/universal')
  return { default: defineUniversalComponent('object', () => null) }
})
vi.mock('@/components/profile/ProfileActions.btsx', async () => {
  const { defineUniversalComponent } = await import('octane/universal')
  return { default: defineUniversalComponent('object', () => null) }
})
vi.mock('@/components/memberships/MembershipLink.btsx', async () => {
  const { defineUniversalComponent } = await import('octane/universal')
  return { default: defineUniversalComponent('object', () => null) }
})
vi.mock('@/components/ui/ConfirmDialog.btsx', async () => {
  const { defineUniversalComponent } = await import('octane/universal')
  return { default: defineUniversalComponent('object', () => null) }
})
vi.mock('@/components/ui/Button.btsx', async () => {
  const { defineUniversalComponent, universalPlan, universalValue } = await import('octane/universal')
  const button = universalPlan('object', { kind: 'host', type: 'button', bindings: [['aria-label', 0]] })
  return { default: defineUniversalComponent('object', (props: { 'aria-label': string }) => universalValue(button, [props['aria-label']])) }
})

const host = createObjectContainer()
let root = createUniversalRoot(host, createObjectDriver())
function nodes(children: ObjectHostInstance[]): ObjectHostInstance[] {
  return children.flatMap(node => [node, ...nodes(node.children)])
}
const labels = () => nodes(host.children).filter(node => node.props?.['aria-label']).map(node => node.props['aria-label'])
const profile = { userId: 'lee-id', username: 'lee', displayName: 'Lee', avatarUrl: null, coverUrl: null, isPrivate: false, verified: false, isSelf: false }
function mount(state: RelationshipState | undefined, signedIn = true) {
  act(() => root.render(ProfileHeader as unknown as UniversalComponent, {
    profile, signedIn, relationship: state === undefined ? undefined : { state, canViewContent: state !== 'blocked' },
  }))
}
afterEach(() => {
  act(() => root.unmount())
  root = createUniversalRoot(host, createObjectDriver())
})
test('profile exposes Follow, Requested, then Message only for an approved outgoing follow', () => {
  mount('none')
  expect(labels()).toContain('Follow @lee')
  expect(labels()).not.toContain('Message @lee')
  mount('follows_you')
  expect(labels()).toContain('Follow back @lee')
  expect(labels()).not.toContain('Message @lee')
  mount('requested')
  expect(labels()).toContain('Requested @lee')
  expect(labels()).not.toContain('Message @lee')
  mount('following')
  expect(labels()).toContain('Message @lee')
  expect(labels()).not.toContain('Following @lee')
  mount('mutual')
  expect(labels()).toContain('Message @lee')
  mount('blocked')
  expect(labels()).not.toContain('Message @lee')
  expect(labels()).not.toContain('Follow @lee')
  mount(undefined)
  expect(labels()).not.toContain('Message @lee')
  mount('none', false)
  expect(labels()).toContain('Sign in to follow @lee')
})
