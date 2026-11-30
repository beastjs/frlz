export const EXPLORE_PATH = '/explore'

export const EXPLORE_TABS = [
  { id: 'for-you', label: 'For you' },
  { id: 'live', label: 'Live' },
  { id: 'creators', label: 'Creators' },
] as const

type ExploreTab = (typeof EXPLORE_TABS)[number]['id']

export function exploreTab(value: string | undefined): ExploreTab {
  return EXPLORE_TABS.find((tab) => tab.id === value)?.id ?? 'for-you'
}

export function explorePath(tab: ExploreTab): string {
  return tab === 'for-you' ? EXPLORE_PATH : `${EXPLORE_PATH}?tab=${tab}`
}
