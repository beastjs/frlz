import { readFileSync } from "node:fs";
import { chromium } from "@playwright/test";
import sharp from "sharp";

// From the project root, run node scripts/build-share-images.mjs with Playwright Chromium installed.
const logo = readFileSync("src/assets/super-crush.svg", "base64");
const stickers = readFileSync("src/assets/crush-stickers.svg", "utf8");
const burst = readFileSync("src/styles/crush-burst.css", "utf8");

// Keep the stickers above and below the wordmark on phones, beside it in link previews.
function artwork(compact) {
  const [width, height] = compact ? [900, 800] : [1200, 630];
  const sparkles = compact
    ? [[72, 394, .75], [346, 101, .64], [391, 62, .29], [818, 387, .88], [558, 699, .7], [514, 743, .32]]
    : [[80, 334, .68], [323, 83, .72], [278, 131, .32], [889, 536, .9], [935, 488, .38], [1120, 306, .6]];
  return `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <filter id="sticker" x="-.3" y="-.3" width="1.6" height="1.6">
        <feMorphology in="SourceAlpha" operator="dilate" radius="7" result="outline"/>
        <feFlood flood-color="white"/><feComposite in2="outline" operator="in" result="border"/>
        <feOffset in="outline" dy="11"/>
        <feMerge><feMergeNode/><feMergeNode in="border"/></feMerge>
      </filter>
      <path id="spark" d="M0 -41 Q5 -5 31 0 Q5 5 0 41 Q-5 5 -31 0 Q-5 -5 0 -41"/>
      <path id="rays" d="M-18 0l-27 -17 M0 -14l-8 -32 M20 -7l17 -23" stroke="white" stroke-width="10" stroke-linecap="round"/>
      ${stickers}
      <g id="wordmark">
        <g transform="translate(${width / 2} ${height / 2 - 8}) rotate(-7) scale(${compact ? .90 : 1})">
          <image x="-325" y="-214" width="650" height="428" href="data:image/svg+xml;base64,${logo}"/>
        </g>
      </g>
    </defs>
    <g fill="white">
      ${sparkles.map(([x, y, size]) => `<use href="#spark" transform="translate(${x} ${y}) scale(${size})"/>`).join("")}
      <use href="#rays" transform="translate(${compact ? '66 73' : '78 106'}) rotate(-43)"/>
      <use href="#rays" transform="translate(${compact ? '833 731' : '1123 531'}) rotate(139)"/>
    </g>
    <use href="#chat-sticker" transform="translate(${compact ? '135 145' : '156 173'}) rotate(-15)"/>
    <use href="#heart-sticker" transform="translate(${compact ? '767 107' : '1041 163'}) rotate(14)"/>
    <use href="#bolt-sticker" transform="translate(${compact ? '100 677' : '160 461'}) rotate(10)"/>
    <use href="#play-sticker" transform="translate(${compact ? '762 654' : '1047 451'}) rotate(13)"/>
    <use href="#wordmark" filter="url(#sticker)"/>
    <use href="#wordmark"/>
  </svg>`;
}

const browser = await chromium.launch();
try {
  // Render at 2x for crisp curves and small sticker details.
  const page = await browser.newPage({ deviceScaleFactor: 2 });
  await page.setViewportSize({ width: 900, height: 800 });
  await page.setContent(`<style>body{margin:0}svg{display:block}</style>${artwork(true)}`);
  await sharp(await page.screenshot({ omitBackground: true })).webp({ lossless: true }).toFile("src/assets/sign-in.webp");

  await page.setContent(`<style>${burst}body{margin:0;font-size:18px;height:100vh;display:grid;place-content:center;overflow:hidden}</style>
    <body class="crush-burst">${artwork(false)}</body>`);
  for (const [file, height] of [["share", 630], ["twitter", 600]]) {
    await page.setViewportSize({ width: 1200, height });
    await sharp(await page.screenshot()).resize(1200).png().toFile(`public/${file}.png`);
  }
} finally {
  await browser.close();
}
