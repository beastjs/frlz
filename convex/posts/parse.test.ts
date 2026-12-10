import { describe, expect, test } from "vitest";
import { firstWebLink } from "../lib/webLinks";
import { extractHashtags, extractMentions, postTextLength, tokenizePostText } from "./parse";

describe("extractHashtags", () => {
  test("finds tags, lowercased, in first-seen order", () => {
    expect(extractHashtags("Morning #Coffee and #sunrise")).toEqual(["coffee", "sunrise"]);
    expect(extractHashtags("no tags here")).toEqual([]);
    expect(extractHashtags("")).toEqual([]);
  });

  test("keeps each tag once, whatever its case", () => {
    expect(extractHashtags("#cats #Cats #CATS #dogs #cats")).toEqual(["cats", "dogs"]);
  });

  test("stops at punctuation", () => {
    expect(extractHashtags("#cats! (#dogs), #birds. #fish? #snake's #a-b #c/d")).toEqual([
      "cats",
      "dogs",
      "birds",
      "fish",
      "snake",
      "a",
      "c",
    ]);
  });

  test("letters and numbers in any script, and underscores", () => {
    expect(extractHashtags("#café #東京 #Straße #mañana_2026 #ÉTÉ #١٢٣")).toEqual([
      "café",
      "東京",
      "straße",
      "mañana_2026",
      "été",
      "١٢٣",
    ]);
  });

  test("a composed and a decomposed accent are the same tag", () => {
    expect(extractHashtags("#café #café")).toEqual(["café"]);
  });

  test("needs 1 to 50 characters, and a # that starts a word", () => {
    const fifty = "a".repeat(50);
    expect(extractHashtags(`#${fifty}`)).toEqual([fifty]);
    expect(extractHashtags(`#${fifty}b`)).toEqual([]);
    expect(extractHashtags("# #! ##")).toEqual([]);
    expect(extractHashtags("issue#42 C# a_#b")).toEqual([]);
    expect(extractHashtags("##double")).toEqual(["double"]);
  });
});

describe("extractMentions", () => {
  test("finds usernames, lowercased, once each", () => {
    expect(extractMentions("Hi @Ana and @ben_k, cc @ANA")).toEqual(["ana", "ben_k"]);
    expect(extractMentions("nobody")).toEqual([]);
  });

  test("stops at punctuation", () => {
    expect(extractMentions("(@ana), @ben! @cyd. @dee's @eve-x")).toEqual(["ana", "ben", "cyd", "dee", "eve"]);
  });

  test("needs 3 to 30 ASCII letters, digits or underscores", () => {
    const thirty = "a".repeat(30);
    expect(extractMentions(`@${thirty}`)).toEqual([thirty]);
    expect(extractMentions(`@${thirty}b`)).toEqual([]);
    expect(extractMentions("@ab @abc")).toEqual(["abc"]);
    expect(extractMentions("@anä @日本語")).toEqual([]);
  });

  test("an email address or a word with @ inside is not a mention", () => {
    expect(extractMentions("mail ana@example.com or x@ben")).toEqual([]);
    expect(extractMentions("@@ana")).toEqual(["ana"]);
  });
});

describe("tokenizePostText", () => {
  test("splits text into plain runs, hashtags and mentions, losing nothing", () => {
    const text = "Hi @Ana! Love #Coffee, see ana@example.com #x";
    const tokens = tokenizePostText(text);
    expect(tokens).toEqual([
      { kind: "text", text: "Hi " },
      { kind: "mention", text: "@Ana", value: "ana" },
      { kind: "text", text: "! Love " },
      { kind: "hashtag", text: "#Coffee", value: "coffee" },
      { kind: "text", text: ", see ana@example.com " },
      { kind: "hashtag", text: "#x", value: "x" },
    ]);
    expect(tokens.map((token) => token.text).join("")).toBe(text);
  });

  test("links the same things extract finds", () => {
    const text = "#a #A @abc @ab issue#4 #" + "b".repeat(51);
    const tokens = tokenizePostText(text);
    const values = (kind: "hashtag" | "mention") => tokens.flatMap((t) => (t.kind === kind ? [t.value] : []));
    expect(values("hashtag")).toEqual(["a", "a"]);
    expect(values("mention")).toEqual(["abc"]);
  });

  test("keeps URL fragments, paths and punctuation separate from mentions and hashtags", () => {
    const text = "See (https://example.com/@other/A_(B)#section), www.example.com! #Outside @ana";
    const tokens = tokenizePostText(text);
    expect(tokens.filter((token) => token.kind === "link")).toEqual([
      { kind: "link", text: "https://example.com/@other/A_(B)#section", href: "https://example.com/@other/A_(B)#section" },
      { kind: "link", text: "www.example.com", href: "https://www.example.com/" },
    ]);
    expect(tokens.map((token) => token.text).join("")).toBe(text);
    expect(extractHashtags(text)).toEqual(["outside"]);
    expect(extractMentions(text)).toEqual(["ana"]);
    expect(firstWebLink(text)).toBe("https://example.com/@other/A_(B)#section");
  });

  test("keeps email, invalid URLs and non-web schemes as text", () => {
    const text = "a@www.example.com javascript:alert(1) https:///example.com https://user:pass@example.com";
    expect(firstWebLink(text)).toBeUndefined();
    expect(tokenizePostText(text)).toEqual([{ kind: "text", text }]);
  });
});

describe("postTextLength", () => {
  test("counts characters, not UTF-16 units", () => {
    expect(postTextLength("abc")).toBe(3);
    expect(postTextLength("😀")).toBe(1);
    expect(postTextLength("café")).toBe(4);
    expect(postTextLength("")).toBe(0);
  });
});
