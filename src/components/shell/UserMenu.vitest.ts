import { afterEach, expect, test, vi } from 'vitest'
import { createObjectContainer, createObjectDriver, createUniversalRoot, flushUniversalAct as act,
  type ObjectHostInstance, type UniversalComponent, type UniversalRenderable } from 'octane/universal'
import UserMenu from './UserMenu.btsx'

vi.mock('octane', () => import('octane/universal'))
vi.mock('@octanejs/base-ui/menu', async () => {
  const { defineUniversalComponent, universalPlan, universalValue } = await import('octane/universal')
  const pass = defineUniversalComponent('object', (props: { children?: UniversalRenderable }) => props.children)
  const itemPlan = universalPlan('object', { kind: 'host', type: 'button', bindings: [['aria-label', 0], ['onClick', 1]] })
  const Item = defineUniversalComponent('object', (props: { 'aria-label'?: string; onClick?: () => void }) =>
    universalValue(itemPlan, [props['aria-label'], props.onClick]))
  return { Menu: { Root: pass, Trigger: pass, Portal: pass, Positioner: pass, Popup: pass, Item, Separator: defineUniversalComponent('object', () => null) } }
})
vi.mock('@/components/ui/Avatar.btsx', async () => {
  const { defineUniversalComponent } = await import('octane/universal')
  return { default: defineUniversalComponent('object', () => null) }
})
vi.mock('@/lib/icons/Icon.btsx', async () => {
  const { defineUniversalComponent } = await import('octane/universal')
  return { default: defineUniversalComponent('object', () => null) }
})
const navigate = vi.fn()
vi.mock('@/lib/router', () => ({
  useRoute: () => ({ path: '/explore', search: '' }),
  buildPath: (path: string, params: Record<string, string>) => Object.entries(params).reduce((p, [key, v]) => p.replace(':' + key, v), path),
  navigate: (...args: unknown[]) => navigate(...args), prefetchRoute: vi.fn(),
}))
const user = { email: 'reader@example.test', verified: false, role: 'user', status: 'active' }
let me: { user: typeof user; profile: null | { username: string; displayName: string; avatarUrl: string | null } }
vi.mock('@/stores/session', () => ({ useSession: () => ({ status: 'signedIn', me }), signOut: vi.fn() }))
const host = createObjectContainer()
let root = createUniversalRoot(host, createObjectDriver())
function nodes(children: ObjectHostInstance[]): ObjectHostInstance[] {
  return children.flatMap(node => [node, ...nodes(node.children)])
}
const identity = () => nodes(host.children).find(node => node.props?.['aria-label'] === 'View profile: Reader')
function mount() {
  act(() => root.render(UserMenu as unknown as UniversalComponent, { placement: 'rail' }))
}
afterEach(() => {
  act(() => root.unmount())
  root = createUniversalRoot(host, createObjectDriver())
  navigate.mockClear()
})
test('the account popover avatar and name navigate to your own profile', () => {
  me = { user, profile: { username: 'reader', displayName: 'Reader', avatarUrl: null } }
  mount()
  const button = identity()
  expect(button).toBeDefined()
  act(() => host.dispatchEvent(button!, 'click', {}))
  expect(navigate).toHaveBeenCalledWith('/u/reader')
})
test('an account without a username does not have a profile link', () => {
  me = { user, profile: null }
  mount()
  expect(identity()).toBeUndefined()
  expect(navigate).not.toHaveBeenCalled()
})
