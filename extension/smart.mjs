import ts from "./vendor/TSCharacters.js";
import st from "./vendor/STCharacters.js";
import { tr } from "./i18n.mjs";

const table = (data) =>
  new Map(data.split("|").map((entry) => entry.split(" ")));
const simple = table(ts),
  traditional = table(st);
function convert(s, dict = simple) {
  return Array.from(String(s || ""), (ch) => dict.get(ch) || ch).join("");
}
export const normalize = (s) =>
  convert(String(s || "").normalize("NFKC"))
    .toLowerCase()
    .replace(/[\p{P}\p{Z}\s]/gu, "");
const base = (s) =>
  String(s || "")
    .normalize("NFKC")
    .replace(
      /\s*(?:[(\[](?:with|feat(?:uring)?\.?|ft\.?)\s+[^()[\]]+[)\]]|\s+(?:feat(?:uring)?\.?|ft\.)\s+[^()[\]]+)$/i,
      "",
    )
    .trim();
export const title = (t) => normalize(base(t.name));
const lead = (t) =>
  normalize(t.artist?.split(/\s+&\s+|、|,|，|\s+feat\.?\s+/i)[0]);
const known = (id) => /^\d+$/.test(id);
export const sameArtist = (a, b) =>
  Boolean(
    known(a.artistId) && known(b.artistId)
      ? String(a.artistId) === String(b.artistId)
      : lead(a) && lead(a) === lead(b),
  );
export function distance(a, b) {
  return a.ms && b.ms ? Math.abs(a.ms - b.ms) : Infinity;
}
export function version(t) {
  const s = convert(t.name).toLowerCase();
  return [
    /\blive\b|现场|演唱会/,
    /remix|混音|dj版/,
    /acoustic|不插电/,
    /remaster|重制/,
    /instrumental|karaoke|伴奏|演奏版|纯音乐/,
    /sped up|加速/,
    /slowed|降速/,
    /radio edit/,
    /extended/,
    /\bdemo\b/,
    /翻唱|cover\b/,
    /重录|重唱|re-record/,
    /medley|串烧/,
  ]
    .map((r) => +r.test(s))
    .join("");
}
export function variant(a, b) {
  return version(a) === version(b) && (a.rating || "") === (b.rating || "");
}
const generic = new Set([
  "群星",
  "佚名",
  "variousartists",
  "anonymous",
  "unknownartist",
  "未知艺人",
]);
const distinct = (items) => [
  ...new Map(
    items
      .filter((t) => t.type === "songs" && t.playable && known(t.cid))
      .map((t) => [t.cid, t]),
  ).values(),
];
function closeness(a, b) {
  if (a === b && a) return 1;
  if (!a || !b || Math.min(a.length, b.length) < 4) return 0;
  const pairs = new Set(Array.from(a.slice(1), (_, i) => a.slice(i, i + 2)));
  let common = 0;
  for (let i = 1; i < b.length; i++)
    if (pairs.delete(b.slice(i - 1, i + 1))) common++;
  return (2 * common) / (a.length + b.length - 2);
}
function compare(a, b) {
  const text = closeness(title(a), title(b));
  const artist = sameArtist(a, b);
  const ms = distance(a, b);
  const exact = normalize(a.name) === normalize(b.name);
  const album = !!a.album && normalize(a.album) === normalize(b.album);
  const id = known(a.artistId) && known(b.artistId) && artist;
  const validCode = (t) => /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/i.test(t.isrc);
  const comparable = validCode(a) && validCode(b);
  const recording = comparable && a.isrc.toUpperCase() === b.isrc.toUpperCase();
  const sameVersion = variant(a, b);
  const score =
    50 * text +
    25 * Number(artist) +
    10 * Number(ms <= 2500) +
    8 * Number(album) +
    5 * Number(exact) +
    2 * Number(id) +
    100 * Number(recording) -
    30 * Number(!sameVersion);
  let reason = !sameVersion
    ? "otherVersion"
    : !artist
      ? "otherArtist"
      : text < 1
        ? "otherTitle"
        : ms > 2500
          ? "otherLength"
          : "reviewMatch";
  // Name similarity never establishes identity on its own.
  const reliable = recording && sameVersion && ms <= 2500;
  const strong =
    !comparable &&
    exact &&
    text === 1 &&
    id &&
    album &&
    sameVersion &&
    ms <= 1200 &&
    !generic.has(lead(a)) &&
    !generic.has(lead(b)) &&
    normalize(a.artist) === normalize(b.artist);
  if (artist && sameVersion && comparable && !recording)
    reason = "otherRecording";
  if (reliable || strong) reason = reliable ? "isrcMatch" : "metaMatch";
  return { score, reason, text, artist, reliable, strong };
}
export function rank(aliases, items) {
  return distinct(items)
    .map((item) => {
      const best = aliases
        .map((a) => compare(a, item))
        .sort((a, b) => b.score - a.score)[0];
      return { ...item, matchInfo: best };
    })
    .sort((a, b) => b.matchInfo.score - a.matchInfo.score);
}

export async function discover(rows, api, sf, from, log = () => {}) {
  if (!api.search) return;
  const unresolved = rows.filter(
    (r) => ["missing", "review"].includes(r.state) && r.track.name,
  );
  if (!unresolved.length) return;
  const ids = [...new Set(unresolved.map((r) => r.track.cid).filter(known))];
  const aliases = new Map(),
    cache = new Map();
  let incomplete = false;
  const language = sf === "cn" ? "zh-Hans" : "en-US";
  if (from)
    for (let i = 0; i < ids.length; i += 25) {
      try {
        const { items } = await api.catalog(from, {
          ids: ids.slice(i, i + 25).join(","),
          include: "artists",
          l: language,
        });
        for (const song of items) aliases.set(song.id, song);
      } catch {
        incomplete = true;
      }
    }
  for (const [i, r] of unresolved.entries()) {
    log(tr("smartProgress", sf.toUpperCase(), i + 1, unresolved.length));
    const original = r.track,
      localized = aliases.get(original.cid);
    const forms = [original, localized].filter(Boolean);
    const name = base(original.name);
    const terms = [
      ...new Set(
        [
          ...forms.map((t) =>
            [base(t.name), t.artist].filter(Boolean).join(" "),
          ),
          name,
          convert(name, sf === "cn" ? simple : traditional),
          base(localized?.name),
        ]
          .map((t) => t.trim())
          .filter(Boolean),
      ),
    ];
    const found = [...r.options];
    let failed = incomplete,
      successes = 0;
    for (const term of terms.slice(0, 5)) {
      const lang =
        sf === "us" && /[\p{Script=Han}]/u.test(term) ? "zh-Hans" : language;
      const key = lang + "|" + term;
      try {
        if (!cache.has(key)) cache.set(key, api.search(sf, term, lang));
        found.push(...(await cache.get(key)));
        successes++;
      } catch {
        failed = true;
      }
    }
    const ranked = rank(forms, found).filter(
      (t) =>
        t.matchInfo.reliable ||
        t.matchInfo.text >= 0.58 ||
        r.options.some((o) => o.cid === t.cid),
    );
    const best = ranked.find((t) => t.matchInfo.reliable);
    const strong = ranked.filter((t) => t.matchInfo.strong);
    // A strong metadata match still needs a unique release, a full search and a reviewable preview.
    const pick =
      best ||
      (!failed && strong.length === 1 && r.state === "missing"
        ? strong[0]
        : null);
    r.options = ranked.slice(0, 12);
    r.searches = successes;
    if (pick) {
      r.pick = pick;
      r.state = "add";
      r.method = best ? "ISRC" : "smart";
    } else {
      const relevant = ranked.some((t) => t.matchInfo.artist);
      if (relevant) r.state = "review";
      r.reason = failed
        ? "incompleteSearch"
        : relevant
          ? "reviewMatch"
          : ranked.length
            ? "noArtist"
            : "noRecording";
    }
  }
}
