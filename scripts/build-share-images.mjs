import { readFileSync } from "node:fs";
import { chromium } from "@playwright/test";

// Run from the project root with node scripts/build-share-images.mjs after installing Playwright Chromium.
const logo = readFileSync("src/assets/super-crush.svg", "base64");
const rays = Array.from({ length: 18 }, (_, i) =>
  `<path transform="rotate(${i * 20} 600 315)" d="M600 315l800 -45v116z"/>`
).join("");
const browser = await chromium.launch();
const page = await browser.newPage();
for (const [file, height] of [["share", 630], ["twitter", 600]]) {
  await page.setViewportSize({ width: 1200, height });
  await page.setContent(`<style>body{margin:0}svg{display:block}</style>
  <svg width="1200" height="${height}" viewBox="0 ${(630-height)/2} 1200 ${height}" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <radialGradient id="sky" r=".65">
        <stop stop-color="#57c9ff"/><stop offset="1" stop-color="#105af6"/>
      </radialGradient>
      <pattern id="dots" width="18" height="18" patternUnits="userSpaceOnUse">
        <circle cx="4" cy="4" r="2.8"/><circle cx="13" cy="13" r="2.8"/>
      </pattern>
      <radialGradient id="fade" r=".72">
        <stop offset=".43" stop-color="white" stop-opacity="0"/><stop offset="1" stop-color="white"/>
      </radialGradient>
      <mask id="edge"><rect width="1200" height="630" fill="url(#fade)"/></mask>
      <filter id="sticker" x="-.3" y="-.3" width="1.6" height="1.6">
        <feMorphology in="SourceAlpha" operator="dilate" radius="6" result="outline"/>
        <feFlood flood-color="white"/><feComposite in2="outline" operator="in" result="border"/>
        <feOffset in="outline" dx="0" dy="9"/>
        <feMerge><feMergeNode/><feMergeNode in="border"/></feMerge>
      </filter>
      <path id="spark" d="M0 -41 Q5 -5 31 0 Q5 5 0 41 Q-5 5 -31 0 Q-5 -5 0 -41"/>
      <g id="stickers">
        <g stroke="black" stroke-linejoin="round" stroke-width="9">
          <g transform="translate(157 176) rotate(-17)">
            <path d="M-68 0 Q-68 -52 0 -52 T68 0 Q68 49 3 49 L-37 72 L-29 45 Q-68 35 -68 0Z" fill="white"/>
            <path stroke-width="17" stroke-linecap="round" d="M-29 0h.1 M0 0h.1 M29 0h.1"/>
          </g>
          <g transform="translate(1042 157) rotate(16)">
            <path d="M0 67 C-15 54 -76 14 -76 -23 C-76 -64 -27 -82 0 -42 C27 -82 76 -64 76 -23 C76 14 15 54 0 67Z" fill="#ff3762"/>
            <path d="M-54 -24q0 -12 13 -15" stroke="white" fill="none" stroke-linecap="round"/>
          </g>
          <g transform="translate(164 471) rotate(11)">
            <path d="M10 -84L-56 10H-9L-22 79L58 -20H9L41 -84Z" fill="#ffdf37"/>
          </g>
          <g transform="translate(1048 448) rotate(14)">
            <rect x="-68" y="-50" width="136" height="100" rx="28" fill="#67f2d8"/>
            <path d="M-13 -22L22 0L-13 22Z" stroke-width="12"/>
          </g>
        </g>
        <image x="282" y="99" width="636" height="419" transform="rotate(-5 600 315)" href="data:image/svg+xml;base64,${logo}"/>
      </g>
    </defs>
    <rect width="1200" height="630" fill="url(#sky)"/>
    <g fill="#bdf4ff" opacity=".18">${rays}</g>
    <rect width="1200" height="630" fill="url(#dots)" mask="url(#edge)" opacity=".32"/>
    <g fill="white">
      <use href="#spark" transform="translate(80 330) scale(.68)"/>
      <use href="#spark" transform="translate(334 86) scale(.69)"/>
      <use href="#spark" transform="translate(285 139) scale(.32)"/>
      <use href="#spark" transform="translate(880 537) scale(.89)"/>
      <use href="#spark" transform="translate(930 495) scale(.39)"/>
      <use href="#spark" transform="translate(1130 307) scale(.58)"/>
    </g>
    <use href="#stickers" filter="url(#sticker)"/>
    <use href="#stickers"/>
  </svg>`);
  await page.screenshot({ path: `public/${file}.png` });
}
await browser.close();
