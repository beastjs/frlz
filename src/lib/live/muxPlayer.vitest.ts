import { expect, test } from 'vitest'
import { playerAttributes } from './muxPlayer'
import { BARE_PLAYER_THEME_ID, DOWNLOAD_PLAYER_THEME_ID, PLAYER_THEME_ID } from './playerTheme'

const opts = { playbackId: 'p', streamType: 'on-demand', title: 'Video', accentColor: null, tokens: null } as const

test('a bare player has the theme without controls; the others keep theirs', () => {
  expect(BARE_PLAYER_THEME_ID).toBe('super-crush-bare-player-theme')
  expect(playerAttributes({ ...opts, bare: true }).theme).toBe(BARE_PLAYER_THEME_ID)
  expect(playerAttributes({ ...opts, bare: true, download: true }).theme).toBe(BARE_PLAYER_THEME_ID)
  expect(playerAttributes(opts).theme).toBe(PLAYER_THEME_ID)
  expect(playerAttributes({ ...opts, download: true }).theme).toBe(DOWNLOAD_PLAYER_THEME_ID)
})
