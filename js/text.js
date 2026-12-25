// Text helpers shared by the app and both backends: usernames, #tags, @mentions, search words.

// Same spelling for "İstanbul", "ISTANBUL" and "istanbul", so searches and #tags find each other.
export const fold = (s) => String(s || "").toLocaleLowerCase("tr").replace(/ı/g, "i").normalize("NFC");

// New usernames are lowercase only. Older accounts may still have capitals, so the key
// that reserves a name is always its lowercase form.
export const NAME_RULE = /^[a-z0-9._çğıöşü]{3,30}$/;
export const nameKey = (n) => String(n || "").toLowerCase();

const TOKEN = /(^|[^\p{L}\p{N}_&/])([#@])([\p{L}\p{N}_](?:[\p{L}\p{N}_.]*[\p{L}\p{N}_])?)/gu;

// Splits text into plain strings and { sign, word } tokens, in order.
export function tokens(text) {
  const out = []; let at = 0;
  for (const m of String(text || "").matchAll(TOKEN)) {
    const word = m[2] === "#" ? m[3].split(".")[0] : m[3]; // "#deniz.güneş" is the tag #deniz
    const start = m.index + m[1].length;
    out.push(text.slice(at, start), { sign: m[2], word });
    at = start + 1 + word.length;
  }
  out.push(String(text || "").slice(at));
  return out.filter(Boolean);
}
const words = (text, sign) => [...new Set(tokens(text).filter((t) => t.sign === sign).map((t) => t.word))];
export const mentionsIn = (text) => words(text, "@").slice(0, 10);
export const tagsIn = (text) => [...new Set(words(text, "#").map(fold))].slice(0, 30);

export const searchWords = (s) => [...new Set(fold(s).split(/[^\p{L}\p{N}_]+/u).filter((w) => w.length > 1))];
// Extra fields stored with a post so it can be found without downloading every post.
export const postIndex = (p) => ({ tags: tagsIn(p.caption), ara: searchWords([p.caption, p.location, p.musicTitle].join(" ")).slice(0, 60) });
