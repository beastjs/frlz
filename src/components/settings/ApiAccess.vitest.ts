import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { setImmediate as flush } from 'node:timers/promises'
import { createObjectContainer, createObjectDriver, createUniversalRoot, flushUniversalAct as act,
  type ObjectHostInstance, type UniversalComponent } from 'octane/universal'
import ApiAccess from './ApiAccess.btsx'

vi.mock('octane', () => import('octane/universal'))
vi.mock('@/components/ui/Button.btsx', async () => {
  const { defineUniversalComponent, universalPlan, universalValue } = await import('octane/universal')
  const button = universalPlan('object', { kind: 'host', type: 'button', bindings: [['onClick', 0], ['title', 1]] })
  return { default: defineUniversalComponent('object', (props: { onClick: () => void; title: string }) =>
    universalValue(button, [props.onClick, props.title])) }
})
const issue = vi.fn()
const revoke = vi.fn()
const copy = vi.fn()
const query = vi.fn()
let viewer = { generation: 1, userId: 'owner' }
vi.mock('@/stores/session', () => ({ useViewer: () => viewer, viewerStore: { getState: () => viewer } }))
vi.mock('@/lib/convex/hooks', () => ({ useFreshQueryState: () => query(), useMutation: () => revoke }))
vi.mock('@/lib/auth/apiTokenReauth', () => ({ issuePilotToken: (...args: unknown[]) => issue(...args) }))

const host = createObjectContainer()
let root = createUniversalRoot(host, createObjectDriver())
function nodes(children: ObjectHostInstance[]): ObjectHostInstance[] {
  return children.flatMap(node => [node, ...nodes(node.children)])
}
const all = (type: string) => nodes(host.children).filter(node => node.type === type)
const click = (title: string) => act(() => {
  const button = all('button').find(node => node.props.title === title)
  if (!button) throw Error('Missing button ' + title)
  host.dispatchEvent(button, 'click', {})
})
const mount = () => act(() => root.render(ApiAccess as unknown as UniversalComponent, { uid: 'owner' }))
const ready = { enabled: true, issue: true, tokens: [] }
const token = { id: 'row', name: 'Local assistant', fingerprint: 'abcdef', expiresAt: Date.now() + 60_000 }
beforeEach(() => {
  query.mockReturnValue({ value: ready, error: null })
  issue.mockResolvedValue('synthetic-response')
  vi.stubGlobal('document', Object.assign(new EventTarget(), { hidden: false }))
  vi.stubGlobal('navigator', { clipboard: { writeText: copy } })
})
afterEach(() => {
  act(() => root.unmount())
  root = createUniversalRoot(host, createObjectDriver())
  vi.resetAllMocks()
  vi.unstubAllGlobals()
})

test('no issue control during loading, failure or ineligible state, revoke still works when disabled', async () => {
  for (const state of [{}, { error: Error('offline') }, { value: { ...ready, issue: false } }]) {
    query.mockReturnValue(state)
    mount()
    expect(all('button')).toHaveLength(0)
  }
  query.mockReturnValue({ value: { enabled: false, issue: false, tokens: [token] } })
  mount()
  click('Revoke token')
  await flush()
  expect(revoke).toHaveBeenCalledWith({ id: token.id })
  expect(issue).not.toHaveBeenCalled()
})

test('one-time display, failed copy, retry, dismissal and remount', async () => {
  mount()
  click('Create token')
  await flush()
  expect(all('code')).toHaveLength(1)
  copy.mockRejectedValueOnce(Error('denied'))
  click('Copy token')
  await flush()
  expect(all('code')).toHaveLength(1)
  click('Copy token')
  expect(copy).toHaveBeenCalledWith('synthetic-response')
  click('Dismiss token')
  expect(all('code')).toHaveLength(0)
  act(() => root.unmount())
  root = createUniversalRoot(host, createObjectDriver())
  mount()
  expect(all('code')).toHaveLength(0)
})

test.each(['hide', 'switch', 'unmount'])('drop late responses on %s and prevent duplicate submissions', async reason => {
  let finish!: (secret: string) => void
  issue.mockReturnValue(new Promise<string>(resolve => { finish = resolve }))
  mount()
  const button = all('button')[0]!
  act(() => { host.dispatchEvent(button, 'click', {}); host.dispatchEvent(button, 'click', {}) })
  expect(issue).toHaveBeenCalledOnce()
  if (reason === 'hide') {
    Object.assign(document, { hidden: true })
    act(() => document.dispatchEvent(new Event('visibilitychange')))
    Object.assign(document, { hidden: false })
  } else if (reason === 'switch') {
    viewer = { ...viewer, generation: viewer.generation + 1 }
    mount()
  } else {
    act(() => root.unmount())
    root = createUniversalRoot(host, createObjectDriver())
  }
  finish('late')
  await flush()
  expect(all('code')).toHaveLength(0)
})

test.each(['hide', 'switch'])('clear an already visible token on %s', async reason => {
  mount()
  click('Create token')
  await flush()
  expect(all('code')).toHaveLength(1)
  if (reason === 'hide') {
    Object.assign(document, { hidden: true })
    act(() => document.dispatchEvent(new Event('visibilitychange')))
  } else {
    viewer = { ...viewer, generation: viewer.generation + 1 }
    mount()
  }
  expect(all('code')).toHaveLength(0)
})

test('a server denial does not suggest a blocked Google popup or reveal error details', async () => {
  issue.mockRejectedValueOnce({ data: { code: 'FORBIDDEN', message: 'private detail' } })
  mount()
  click('Create token')
  await flush()
  const alert = JSON.stringify(all('p').find(node => node.props.role === 'alert'))
  expect(alert).toContain('The server denied token creation')
  expect(alert).not.toMatch(/popup|private detail/)
  expect(all('code')).toHaveLength(0)
})

test('expired records allow replacement and a lost response never reveals anything', async () => {
  query.mockReturnValue({ value: { ...ready, tokens: [{ ...token, expiresAt: 1 }] } })
  issue.mockRejectedValueOnce(Error('disconnected'))
  mount()
  click('Create token')
  await flush()
  expect(all('code')).toHaveLength(0)
  expect(all('p').some(node => node.props.role === 'alert')).toBe(true)
})
