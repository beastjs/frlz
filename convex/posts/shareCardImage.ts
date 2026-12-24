"use node";
// Draws a post's share card: 1200×630, the size both Open Graph and X show in full. satori lays
// it out and turns text into outlines, sharp crops the pictures and makes the JPEG.
import satori, { type Font } from "satori";
import sharp from "sharp";
import type { ShareCard } from "./share";
import { FONTS, LOGO_PNG } from "./shareCardAssets.data";

export const CARD_WIDTH = 1200;
export const CARD_HEIGHT = 630;
/** White space around the content. */
const MARGIN = 60;
const PICTURE_HEIGHT = CARD_HEIGHT - 2 * MARGIN;
const GLYPH_TIMEOUT_MS = 2_500;
/** A picture beyond this many pixels is left out instead of exhausting the function's memory. */
const PICTURE_MAX_PIXELS = 100_000_000;

/** What the card shows, with its pictures loaded: null when there is none or it couldn't be. */
export interface ShareCardDrawing {
  card: ShareCard;
  avatar: Uint8Array | null;
  picture: Uint8Array | null;
}

const fonts: Font[] = FONTS.map(({ name, weight, data }) => ({ name, weight, style: "normal", data: Buffer.from(data, "base64") }));
const FAMILY = [...new Set(FONTS.map((font) => font.name))].join(", ");
const LOGO = `data:image/png;base64,${LOGO_PNG}`;

type Style = Record<string, string | number>;
type Node = { type: string; props: Record<string, unknown> };
type Child = Node | string | null;
const h = (type: string, props: Record<string, unknown>, ...children: Child[]): Node => ({
  type,
  props: { ...props, children: children.filter((child) => child !== null) },
});
const box = (style: Style, ...children: Child[]) => h("div", { style: { display: "flex", ...style } }, ...children);

/** Turned upright, cropped to the most interesting part and re-encoded, or null when it isn't a readable image. */
async function crop(image: Uint8Array | null, width: number, height: number): Promise<string | null> {
  if (image === null) return null;
  try {
    const jpeg = await sharp(image, { limitInputPixels: PICTURE_MAX_PIXELS })
      .rotate()
      .resize(width, height, { fit: "cover", position: "attention" })
      .flatten({ background: "#ffffff" })
      .jpeg({ quality: 90 })
      .toBuffer();
    return `data:image/jpeg;base64,${jpeg.toString("base64")}`;
  } catch {
    return null;
  }
}

/** Fetches art and fonts for one card. `failed` is set by anything that may work next time, not by art that doesn't exist. */
class GlyphSource {
  failed = false;

  async get(url: string): Promise<Response | null> {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(GLYPH_TIMEOUT_MS) });
      if (response.ok) return response;
      if (response.status === 429 || response.status >= 500) this.failed = true;
    } catch {
      this.failed = true;
    }
    return null;
  }
}

const emojiCode = (emoji: string) => {
  // Twemoji file names leave out the "show as emoji" selector unless the emoji is a joined sequence.
  const shown = emoji.includes("\u200d") ? emoji : emoji.replace(/\ufe0f/g, "");
  return Array.from(shown, (character) => character.codePointAt(0)!.toString(16)).join("-");
};

// Google Fonts families for the scripts Manrope doesn't cover, by satori's language codes.
const SCRIPT_FONTS: Record<string, string> = {
  "ja-JP": "Noto Sans JP", "ko-KR": "Noto Sans KR", "zh-CN": "Noto Sans SC", "zh-TW": "Noto Sans TC", "zh-HK": "Noto Sans HK",
  "th-TH": "Noto Sans Thai", "bn-IN": "Noto Sans Bengali", "ar-AR": "Noto Sans Arabic", "ta-IN": "Noto Sans Tamil",
  "ml-IN": "Noto Sans Malayalam", "he-IL": "Noto Sans Hebrew", "te-IN": "Noto Sans Telugu", devanagari: "Noto Sans Devanagari",
  kannada: "Noto Sans Kannada", symbol: "Noto Sans Symbols", math: "Noto Sans Math", unknown: "Noto Sans",
};

/** Emoji art and other scripts' glyphs, fetched only for text that needs them (cards are for public posts only). */
async function loadGlyphs(source: GlyphSource, code: string, text: string): Promise<string | Font[]> {
  if (code === "emoji") {
    const response = await source.get(`https://cdn.jsdelivr.net/gh/jdecked/twemoji@16.0.1/assets/svg/${emojiCode(text)}.svg`);
    if (response === null) return [];
    return `data:image/svg+xml;base64,${Buffer.from(await response.arrayBuffer()).toString("base64")}`;
  }
  // Characters several languages share come as "ja-JP|zh-CN|…".
  const family = code.split("|").map((language) => SCRIPT_FONTS[language]).find((name) => name !== undefined) ?? SCRIPT_FONTS.unknown;
  const css = await source.get(`https://fonts.googleapis.com/css2?family=${encodeURIComponent(family)}:wght@500&text=${encodeURIComponent(text)}`);
  const url = /src: url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\) format\('(?:opentype|truetype)'\)/.exec(css === null ? "" : await css.text())?.[1];
  const font = url === undefined ? null : await source.get(url);
  return font === null ? [] : [{ name: `${family} ${code}`, weight: 500, style: "normal", data: await font.arrayBuffer() }];
}

/** Text size and how many lines fit, by how much there is to say and how wide its column is. */
function textFit(text: string, wide: boolean): { fontSize: number; lineClamp: number } {
  const length = Array.from(text).length;
  // Each line break takes a line whatever its length.
  const weight = length + (text.split("\n").length - 1) * (wide ? 30 : 18);
  if (wide) {
    if (weight <= 50) return { fontSize: 72, lineClamp: 2 };
    if (weight <= 100) return { fontSize: 54, lineClamp: 3 };
    return { fontSize: 39, lineClamp: 5 };
  }
  if (weight <= 48) return { fontSize: 52, lineClamp: 3 };
  if (weight <= 88) return { fontSize: 42, lineClamp: 4 };
  return { fontSize: 33, lineClamp: 5 };
}

const verifiedBadge = (size: number) => h(
  "svg",
  { width: size, height: size, viewBox: "0 0 24 24", style: { marginLeft: 8, flexShrink: 0 } },
  h("path", { fill: "#1d6bff", d: "M12 1.5l2.6 2 3.3-.2 1 3.1 2.8 1.8-1 3.1 1 3.2-2.8 1.8-1 3.1-3.3-.2-2.6 2-2.6-2-3.3.2-1-3.1L2.300 14.500l1-3.200-1-3.100 2.800-1.800 1-3.100 3.300.2z" }),
  h("path", { fill: "none", stroke: "#fff", strokeWidth: 2.2, strokeLinecap: "round", strokeLinejoin: "round", d: "M8 11.600l2.700 2.700L16 9" }),
);

/** The card's JPEG. `complete` is false when a picture or character is missing that may load next time. */
export async function drawShareCard({ card, avatar, picture }: ShareCardDrawing): Promise<{ image: Buffer; complete: boolean }> {
  const { author } = card;
  // A picture with nothing said beside it gets more of the card.
  const pictureWidth = card.text === "" ? 650 : 490;
  const [avatarImage, pictureImage] = await Promise.all([crop(avatar, 176, 176), crop(picture, pictureWidth, PICTURE_HEIGHT)]);
  const wide = pictureImage === null;
  const text = card.text || (wide ? "See this post on Super Crush" : "");
  const fit = textFit(text, wide);

  // As the app's Avatar shows someone without a photo.
  const initials = author.displayName.trim().split(/\s+/).slice(0, 2).map((word) => Array.from(word)[0]?.toUpperCase() ?? "").join("");

  const header = box(
    { alignItems: "center", width: "100%" },
    avatarImage === null
      ? box(
          { width: 88, height: 88, borderRadius: 44, flexShrink: 0, alignItems: "center", justifyContent: "center", background: "#1d6bff", color: "#fff", fontSize: 36, fontWeight: 800 },
          initials,
        )
      : h("img", { src: avatarImage, width: 88, height: 88, style: { borderRadius: 44, flexShrink: 0 } }),
    box(
      { flexDirection: "column", marginLeft: 20, flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0 },
      box(
        { alignItems: "center", width: "100%" },
        h("div", { style: { display: "block", lineClamp: 1, wordBreak: "break-all", fontSize: 34, fontWeight: 800, lineHeight: 1.25, letterSpacing: "-0.02em", flexShrink: 1 } }, author.displayName),
        author.verified ? verifiedBadge(34) : null,
      ),
      h("div", { style: { display: "block", lineClamp: 1, wordBreak: "break-all", fontSize: 26, lineHeight: 1.3, color: "#5b6170" } }, `@${author.username}`),
    ),
  );

  const badge = card.badge === null ? null : box(
    { alignItems: "center", alignSelf: "flex-start", marginTop: 22, padding: "6px 16px", borderRadius: 10, background: card.badge === "LIVE" ? "#ff2d55" : "#000", color: "#fff", fontSize: 24, fontWeight: 800, letterSpacing: "0.06em" },
    card.badge,
  );

  const words = text === "" ? null : h(
    "div",
    { style: { display: "block", marginTop: badge === null ? 26 : 16, width: "100%", fontSize: fit.fontSize, lineClamp: badge === null ? fit.lineClamp : Math.max(2, fit.lineClamp - 1), fontWeight: fit.fontSize >= 42 ? 800 : 500, lineHeight: 1.22, letterSpacing: "-0.02em", whiteSpace: "pre-wrap", wordBreak: "break-word" } },
    text,
  );

  const play = box(
    { position: "absolute", top: PICTURE_HEIGHT / 2 - 52, left: pictureWidth / 2 - 52, width: 104, height: 104, borderRadius: 52, alignItems: "center", justifyContent: "center", background: "#fff", border: "6px solid #000" },
    h("svg", { width: 48, height: 48, viewBox: "0 0 24 24", style: { marginLeft: 8 } }, h("path", { d: "M4 2.500v19L21 12z", fill: "#000", stroke: "#000", strokeWidth: 2, strokeLinejoin: "round" })),
  );
  const frame = pictureImage === null ? null : box(
    { position: "relative", flexShrink: 0, width: pictureWidth, height: PICTURE_HEIGHT, marginLeft: 40 },
    h("img", { src: pictureImage, width: pictureWidth, height: PICTURE_HEIGHT, style: { borderRadius: 24, border: "6px solid #000" } }),
    card.picture?.kind === "video" ? play : null,
  );

  const layout = box(
    { width: CARD_WIDTH - 2 * MARGIN, height: PICTURE_HEIGHT, marginLeft: MARGIN, marginTop: MARGIN, fontFamily: FAMILY, fontWeight: 500, color: "#0b0d12" },
    box(
      { flexDirection: "column", flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0, height: PICTURE_HEIGHT },
      header, badge, words,
      box({ flexGrow: 1 }),
      h("img", { src: LOGO, width: 384, height: 90, style: { flexShrink: 0 } }),
    ),
    frame,
  );

  const glyphs = new GlyphSource();
  const svg = await satori(layout as unknown as Parameters<typeof satori>[0], {
    width: CARD_WIDTH, height: CARD_HEIGHT, fonts, loadAdditionalAsset: (code, segment) => loadGlyphs(glyphs, code, segment),
  });
  const image = await sharp(Buffer.from(svg), { unlimited: true })
    .flatten({ background: "#ffffff" })
    .jpeg({ quality: 88, mozjpeg: true })
    .toBuffer();
  const loaded = (author.avatarUrl === null || avatar !== null) && (card.picture === null || picture !== null);
  return { image, complete: loaded && !glyphs.failed };
}
