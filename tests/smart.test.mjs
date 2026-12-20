import { test } from "node:test";
import assert from "node:assert/strict";
import { normalize, rank, title } from "../extension/smart.mjs";
import { match, resolve } from "../extension/engine.mjs";
import { pairLists, remember } from "../extension/pairs.mjs";
const track = (cid, fields = {}) => ({
  id: cid,
  cid,
  type: "songs",
  name: "海風",
  artist: "陳雨",
  artistId: "30",
  album: "時光",
  ms: 200000,
  playable: true,
  ...fields,
});
const src = track("1");
const dest = track("2", {
  name: "海风",
  artist: "陈雨",
  album: "时光",
  ms: 200050,
});
const api = (items) => ({
  catalog: async () => ({ items: [] }),
  search: async () => items,
});
const compare = async (items) =>
  (await match([src], [], api(items), "us", undefined, "cn"))[0];
test("Normalized script and unique artist, album and duration can propose a match", async () => {
  assert.equal(normalize("海風！"), normalize("海风"));
  const r = await compare([dest]);
  assert.equal(r.method, "smart");
  assert.equal(resolve([r], [dest]).length, 0);
  assert.equal(resolve([r], [{ ...dest, cid: "7" }]).length, 0);
});
test("Same title and near-identical timing never authorize a cover", async () => {
  const r = await compare([
    { ...dest, artist: "陈鱼", artistId: "17", ms: 200020 },
  ]);
  assert.equal(r.state, "missing");
  assert.equal(r.reason, "noArtist");
  assert.equal(r.options[0].matchInfo.reason, "otherArtist");
});
test("Live takes, multiple releases, changed ratings, short edits and unknown artists need review", async () => {
  for (const choices of [
    [{ ...dest, name: "海风 (Live)" }],
    [dest, track("3")],
    [{ ...dest, rating: "explicit" }],
    [{ ...dest, ms: 190000 }],
    [{ ...dest, artistId: null }],
    [{ ...dest, name: "海风 (feat. Another)" }],
  ]) {
    const r = await compare(choices);
    assert.equal(r.pick, undefined);
  }
});
test("Bilingual aliases from Apple can locate another release", async () => {
  const en = track("3", { name: "Sea Breeze", artist: "Rain", album: "Time" });
  const a = {
    catalog: async (sf) => ({
      items: sf === "cn" ? [{ ...en, id: "1", cid: "1" }] : [],
    }),
    search: async (_, q) => (q === "Sea Breeze Rain" ? [en] : []),
  };
  const [r] = await match([src], [], a, "us", undefined, "cn");
  assert.equal(r.pick.cid, "3");
  assert.equal(rank([src], [dest])[0].matchInfo.strong, true);
});
test("A failed search does not convert partial metadata into an addition", async () => {
  const a = api([]);
  a.search = async (_, q) => {
    if (q.includes(" ")) throw Error();
    return [dest];
  };
  const [r] = await match([src], [], a, "us");
  assert.equal(r.reason, "incompleteSearch");
  assert.equal(r.pick, undefined);
});
test("Pairing skips ambiguous titles, supports reversed saved pairs and removes overrides", () => {
  const list = (name, id) => ({ name, id, editable: true });
  const a = {
      sf: "us",
      lists: [list("風", "a"), list("海", "b"), list("海", "c")],
    },
    b = { sf: "cn", lists: [list("风", "d"), list("海", "e")] };
  assert.equal(pairLists(a, b).length, 1);
  const saved = remember([], a, a.lists[0], b, b.lists[1]);
  assert.equal(pairLists(b, a, saved)[0].right.id, "a");
  assert.equal(pairLists(a, b, saved).length, 1);
  assert.deepEqual(remember(saved, b, b.lists[1], a, a.lists[0]), []);
});

test("Artist credit suffixes are stripped without truncating ordinary titles", () => {
  assert.equal(title({ name: "Left Alone" }), "leftalone");
  assert.equal(title({ name: "With You" }), "withyou");
  assert.equal(title({ name: "Dance With Me" }), "dancewithme");
  assert.equal(title({ name: "Sea (with Sky)" }), "sea");
});

test("Matching artist metadata cannot override two different recording codes", async () => {
  const a = { ...src, isrc: "USAAA2000001" };
  const b = { ...dest, isrc: "USAAA2000002" };
  const [row] = await match([a], [], api([b]), "us", undefined, "cn");
  assert.equal(row.pick, undefined);
  assert.equal(row.options[0].matchInfo.reason, "otherRecording");
  assert.equal(row.track.isrc, a.isrc);
  assert.equal(
    rank([a], [{ ...b, isrc: a.isrc.toLowerCase() }])[0].matchInfo.reliable,
    true,
  );
});
