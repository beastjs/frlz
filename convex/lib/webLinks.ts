const WEB_LINK = /(?<![\p{L}\p{N}_@./:+-])(?:https?:\/\/|www\.)[^\s<>"'“”‘’`\\]+/giu;
const OPENING_BRACKET = new Map([[")", "("], ["]", "["], ["}", "{"]]);

function trimLinkPunctuation(text: string): string {
  const counts = new Map<string, number>();
  for (const character of text) counts.set(character, (counts.get(character) ?? 0) + 1);
  let end = text.length;
  while (end > 0) {
    const last = text[end - 1]!;
    const opening = OPENING_BRACKET.get(last);
    if (opening && (counts.get(last) ?? 0) > (counts.get(opening) ?? 0)) {
      counts.set(last, (counts.get(last) ?? 0) - 1);
    } else if (!/[.,;:!?…]/u.test(last)) {
      break;
    }
    end--;
  }
  return text.slice(0, end);
}

export function* webLinks(text: string) {
  for (const match of text.matchAll(WEB_LINK)) {
    const label = trimLinkPunctuation(match[0]);
    const href = /^www\./i.test(label) ? `https://${label}` : label;
    if (!/^https?:\/\/[^/?#]/i.test(href)) continue;
    const url = URL.parse(href);
    if (url === null || url.username || url.password) continue;
    yield { index: match.index, text: label, href: url.href };
  }
}

export function firstWebLink(text: string): string | undefined {
  return webLinks(text).next().value?.href;
}

export function* tokenizeWebLinks(text: string) {
  let at = 0;
  for (const link of webLinks(text)) {
    if (link.index > at) yield { kind: "text" as const, text: text.slice(at, link.index) };
    yield { kind: "link" as const, text: link.text, href: link.href };
    at = link.index + link.text.length;
  }
  if (at < text.length) yield { kind: "text" as const, text: text.slice(at) };
}
