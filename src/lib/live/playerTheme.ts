import { ICON_VIEWBOX, icons } from '../icons/icons'

export const PLAYER_THEME_ID = 'super-crush-player-theme'
export const DOWNLOAD_PLAYER_THEME_ID = 'super-crush-download-player-theme'
export const BARE_PLAYER_THEME_ID = 'super-crush-bare-player-theme'

function icon(slot: string, paths: string) {
  return `<svg slot="${slot}" viewBox="${ICON_VIEWBOX}" aria-hidden="true" focusable="false">${paths}</svg>`
}

function outline(paths: string) {
  return `<g fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${paths}</g>`
}

const speaker = '<path d="M12 3.5 6 8H3.5A1.5 1.5 0 0 0 2 9.5v5A1.5 1.5 0 0 0 3.5 16H6l6 4.5z"/>'
const innerWave = '<path d="M16 8a6 6 0 0 1 0 8"/>'
const outerWave = '<path d="M19.3 5a10 10 0 0 1 0 14"/>'
const captions =
  '<rect x="2" y="2" width="20" height="20" rx="4"/><path d="M10 10a2 2 0 1 0 0 4m6-4a2 2 0 1 0 0 4" fill="none" stroke="#151515" stroke-width="1.55" stroke-linecap="round"/>'

// Mux's Media Chrome theme takes static, repository-owned markup. Its own components
// handle playback state, keyboard controls, the settings menu, and fullscreen.
const markup = (download: boolean) => `
  <style>
    media-controller {
      container-type: size;
      --media-primary-color: white;
      --media-font-family: Manrope, sans-serif;
    }

    .controls {
      --player-button-size: clamp(36px, 5.0cqw, 64px);
      --player-icon-size: clamp(19px, 3.4cqw, 34px);
      --player-row-height: clamp(44px, 8.4cqw, 72px);
      --media-control-background: transparent;
      --media-control-hover-background: rgb(255 255 255 / .10);
      --media-control-padding: 0;
      --media-focus-box-shadow: inset 0 0 0 2px white;
      position: absolute;
      inset: auto 0 0;
      box-sizing: border-box;
      width: 100%;
      color: white;
      background: linear-gradient(transparent, rgb(0 0 0 / .78));
      padding-inline: clamp(2px, .35cqw, 5px);
    }

    .control-row {
      display: flex;
      align-items: center;
      min-height: var(--player-row-height);
      width: 100%;
    }

    .control-row > .spacer { flex: 1 1 auto; }

    .control-row :is(media-play-button, .seek-button, media-captions-button, media-mute-button,
      media-settings-menu-button, media-pip-button, media-fullscreen-button) {
      --media-button-icon-width: var(--player-icon-size);
      --media-button-icon-height: var(--player-icon-size);
      flex: 0 0 auto;
      width: var(--player-button-size);
      height: clamp(36px, 5cqw, 60px);
      border-radius: 50%;
    }

    .time {
      --media-font-size: clamp(14px, 3cqw, 30px);
      display: inline-flex;
      flex: 0 0 auto;
      align-items: center;
      gap: clamp(3px, .55cqw, 7px);
      margin-inline: 4px;
      color: rgb(255 255 255 / .68);
      font: var(--media-font-size)/1 var(--media-font-family);
      font-variant-numeric: tabular-nums;
      font-feature-settings: "tnum" 1;
      text-shadow: 0 1px 2px rgb(0 0 0 / .8);
      -webkit-user-select: none;
      user-select: none;
    }

    .time media-time-display { --media-text-color: white; }
    .time media-duration-display { --media-text-color: currentColor; }

    .timeline {
      display: flex;
      width: auto;
      height: 14px;
      border-radius: 8px;
      padding-inline: 7.25px;
      margin-inline: 4px;
      --media-range-track-height: 3px;
      --media-range-thumb-width: 9px;
      --media-range-thumb-height: 9px;
      --media-preview-box-display: none;
    }

    .controls:has(.volume:is(:hover, :focus-within)):not(:has(.volume-slider [mediavolumeunavailable])) .timeline {
      visibility: hidden;
    }

    .seek-button { display: none; }

    @media (min-width: 48rem) and (hover: hover) and (pointer: fine) {
      @container (width >= 440px) {
        .seek-button { display: inline-flex; }
      }
    }

    media-controller[mediastreamtype="live"] .time,
    media-controller[mediastreamtype="live"]:is(:not([mediatargetlivewindow]), [mediatargetlivewindow="0"]) :is(.timeline, .seek-button),
    media-controller:not([mediastreamtype="live"]) media-live-button {
      display: none;
    }

    media-live-button {
      border-radius: 50%;
      --media-button-padding: 0 6px;
      min-height: 36px;
    }

    .volume { position: relative; flex: 0 0 auto; }

    .volume-slider {
      --slider-length: clamp(40px, 100cqh - var(--player-row-height), 104px);
      position: absolute;
      inset-block-end: 100%;
      inset-inline-start: 50%;
      transform: translateX(-50%);
      z-index: 1;
      width: 30px;
      height: var(--slider-length);
      border-radius: 14px;
      visibility: hidden;
      background: rgb(20 20 20 / .92);
    }

    .volume-slider media-volume-range {
      position: absolute;
      inset: 50% auto auto 50%;
      transform: translate(-50%, -50%) rotate(-90deg);
      width: var(--slider-length);
      height: 40px;
      border-radius: inherit;
      --media-range-padding: 20px;
    }

    .volume:is(:hover, :focus-within) .volume-slider { visibility: visible; }
    .volume-slider:has([mediavolumeunavailable]) { display: none; }

    media-settings-menu {
      --media-settings-menu-background: rgb(20 20 20 / .96);
      --media-menu-border-radius: 8px;
    }

    media-controller[mediastreamtype="live"] .speed-setting,
    media-settings-menu-item:has(> media-captions-menu:not([mediasubtitleslist])),
    media-settings-menu-item:has(> media-audio-track-menu[mediaaudiotrackunavailable]),
    media-settings-menu-item:has(> media-rendition-menu[mediarenditionunavailable]) {
      display: none;
    }

    @container (width < 390px) {
      .controls { --player-button-size: clamp(30px, 11cqw, 42px); }
      .time { margin-inline: 2px; }
    }

    @container (width < 280px) {
      .time :is(span, media-duration-display) { display: none; }
    }
  </style>

  <media-controller
    defaultstreamtype="{{defaultstreamtype ?? 'on-demand'}}"
    gesturesdisabled="{{disabled}}"
    hotkeys="{{hotkeys}}"
    nohotkeys="{{nohotkeys}}"
    novolumepref="{{novolumepref}}"
    noautoseektolive="{{noautoseektolive}}"
    defaultsubtitles="{{defaultsubtitles}}"
    keyboardforwardseekoffset="{{forwardseekoffset}}"
    keyboardbackwardseekoffset="{{backwardseekoffset}}"
  >
    <slot name="media" slot="media"></slot>
    <slot name="poster" slot="poster"></slot>
    <media-loading-indicator slot="centered-chrome" noautohide></media-loading-indicator>
    <media-error-dialog slot="dialog" noautohide></media-error-dialog>

    <div class="controls">
      <media-time-range class="timeline" disabled="{{disabled}}"></media-time-range>
      <media-control-bar class="control-row">
        <media-play-button disabled="{{disabled}}">
          ${icon('play', '<path d="M7 4.5v15l12-7.5z"/>')}
          ${icon('pause', '<rect x="6" y="4" width="4" height="16" rx=".65"/><rect x="14" y="4" width="4" height="16" rx=".65"/>')}
        </media-play-button>
        <media-seek-backward-button class="seek-button" seekoffset="5" disabled="{{disabled}}">
          ${icon('icon', icons['rotate-ccw'])}
        </media-seek-backward-button>
        <media-seek-forward-button class="seek-button" seekoffset="5" disabled="{{disabled}}">
          ${icon('icon', `<g transform="translate(24) scale(-1 1)">${icons['rotate-ccw']}</g>`)}
        </media-seek-forward-button>
        <span class="spacer" aria-hidden="true"></span>
        <div class="time">
          <media-time-display notoggle></media-time-display>
          <span aria-hidden="true">/</span>
          <media-duration-display></media-duration-display>
        </div>
        <media-live-button disabled="{{disabled}}"></media-live-button>
        <media-captions-button disabled="{{disabled}}">
          ${icon('off', captions)}
          ${icon('on', captions + '<path d="M7 23.5h10" stroke="currentColor" stroke-linecap="round"/>')}
        </media-captions-button>
        <div class="volume">
          <media-mute-button disabled="{{disabled}}">
            ${icon('off', outline(speaker + '<path d="m16 9 5 6m0-6-5 6"/>'))}
            ${icon('low', outline(speaker + innerWave))}
            ${icon('medium', outline(speaker + innerWave + outerWave))}
            ${icon('high', outline(speaker + innerWave + outerWave))}
          </media-mute-button>
          <div class="volume-slider">
            <media-volume-range disabled="{{disabled}}"></media-volume-range>
          </div>
        </div>
        <media-settings-menu-button disabled="{{disabled}}">
          ${icon('icon', icons.settings)}
        </media-settings-menu-button>
        <media-pip-button disabled="{{disabled}}">
          <!-- The original icon from Mux Player's default theme. -->
          <svg viewBox="0 0 18 14" slot="icon" aria-hidden="true" focusable="false">
            <path d="M15.9891 0H2.011C0.9004 0 0 0.9003 0 2.0109V11.989C0 13.0996 0.9004 14 2.011 14H15.9891C17.0997 14 18 13.0997 18 11.9891V2.0109C18 0.9003 17.0997 0 15.9891 0ZM17 11.9891C17 12.5465 16.5465 13 15.9891 13H2.011C1.4536 13 1.0001 12.5465 1.0001 11.9891V2.0109C1.0001 1.4535 1.4536 0.9999 2.011 0.9999H15.9891C16.5465 0.9999 17 1.4535 17 2.0109V11.9891Z"/>
            <path d="M15.356 5.67822H8.19523C8.03253 5.67822 7.90063 5.81012 7.90063 5.97282V11.3836C7.90063 11.5463 8.03253 11.6782 8.19523 11.6782H15.356C15.5187 11.6782 15.6506 11.5463 15.6506 11.3836V5.97282C15.6506 5.81012 15.5187 5.67822 15.356 5.67822Z"/>
          </svg>
        </media-pip-button>
        <media-fullscreen-button disabled="{{disabled}}">
          ${icon('enter', outline('<path d="M14 4h6v6M20 4l-6 6M10 20H4v-6m0 6 6-6"/>'))}
          ${icon('exit', outline('<path d="M20 10h-6V4m0 6 6-6M4 14h6v6m0-6-6 6"/>'))}
        </media-fullscreen-button>
      </media-control-bar>
    </div>

    <media-settings-menu hidden anchor="auto">
      <media-settings-menu-item class="speed-setting">
        Speed
        <media-playback-rate-menu slot="submenu" rates="{{playbackrates}}" hidden>
          <div slot="title">Speed</div>
        </media-playback-rate-menu>
      </media-settings-menu-item>
      <media-settings-menu-item>
        Quality
        <media-rendition-menu slot="submenu" hidden><div slot="title">Quality</div></media-rendition-menu>
      </media-settings-menu-item>
      <media-settings-menu-item>
        Captions
        <media-captions-menu slot="submenu" hidden><div slot="title">Captions</div></media-captions-menu>
      </media-settings-menu-item>
      <media-settings-menu-item>
        Audio track
        <media-audio-track-menu slot="submenu" hidden><div slot="title">Audio track</div></media-audio-track-menu>
      </media-settings-menu-item>
      ${
        download
          ? `<media-settings-menu-item data-download-video>
        Download video
      </media-settings-menu-item>`
          : ''
      }
    </media-settings-menu>
    <slot></slot>
  </media-controller>
`

// The video alone, on whatever is behind it. The page has its own controls, so it neither
// takes nor changes the sound and volume remembered for the app's other players: at a
// remembered volume of 0 a reel would be silent, with nothing here to turn it up.
const bareMarkup = `
  <style>
    media-controller { --media-background-color: transparent; }
  </style>
  <media-controller defaultstreamtype="{{defaultstreamtype ?? 'on-demand'}}" gesturesdisabled nohotkeys nomutedpref novolumepref>
    <slot name="media" slot="media"></slot>
    <slot name="poster" slot="poster"></slot>
  </media-controller>
`

export function registerPlayerTheme(): void {
  const themes = {
    [PLAYER_THEME_ID]: markup(false),
    [DOWNLOAD_PLAYER_THEME_ID]: markup(true),
    [BARE_PLAYER_THEME_ID]: bareMarkup,
  }
  for (const [id, html] of Object.entries(themes)) {
    if (document.getElementById(id)) continue
    const template = document.createElement('template')
    template.id = id
    template.innerHTML = html
    document.head.append(template)
  }
}
