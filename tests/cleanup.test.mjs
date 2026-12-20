import { test } from "node:test";
import assert from "node:assert/strict";
import {
  groups,
  recommend,
  rankings,
  changes,
  executeChanges,
} from "../extension/cleanup.mjs";
import { signature } from "../extension/engine.mjs";
const t = (id, album) => ({
  id: "i." + id,
  cid: String(id),
  album,
  type: "library-songs",
  name: "Song",
  artist: "Singer",
  ms: 230000,
  isrc: "USXYZ2233333",
});
const tracks = [t(1, "EP"), t(2, "Album"), t(3, "Best")];
const sets = groups(tracks);
const edits = changes(sets, [1]);
test("三条同曲可手选中间版本，先移出末尾", () => {
  assert.equal(sets.length, 1);
  assert.deepEqual(
    edits.map((e) => e.index),
    [2, 0],
  );
  assert.ok(edits.every((e) => e.keep.cid === "2"));
  assert.deepEqual(changes(sets, [-1]), []);
  assert.throws(() => changes(sets, [4]));
});
test("按艺人榜目录 ID 推荐，不采用搜索顺序", async () => {
  const ranks = await rankings(
    {
      catalog: async () => ({
        items: tracks.map((x) => ({ id: x.cid, artistId: "9" })),
      }),
      call: async (path) => {
        assert.equal(path, "/v1/catalog/cn/artists/9/view/top-songs");
        return { items: [{ id: "4" }, { id: "2" }, { id: "1" }] };
      },
    },
    "cn",
    sets,
  );
  assert.equal(recommend(sets[0], ranks, "popular"), 1);
  assert.equal(recommend(sets[0], ranks, "manual"), -1);
  assert.equal(recommend(sets[0], ranks, "first"), 0);
  assert.equal(recommend(sets[0], new Map(), "popular"), -1);
});
const plan = {
  name: "Example",
  pid: "p.test",
  sf: "us",
  initial: signature(tracks),
};
function fixture() {
  const list = tracks.slice();
  const api = {
    lists: async () => [{ id: plan.pid, name: plan.name, editable: true }],
    region: async () => "us",
    tracks: async () => list.slice(),
  };
  return { api, list };
}
const noop = async () => {};
test("逐次检查完整曲序，保留选定版本", async () => {
  const { api, list } = fixture();
  const n = await executeChanges(
    api,
    plan,
    edits,
    async (pid, cid, retain) => {
      assert.equal(retain, "2");
      list.splice(
        list.findIndex((x) => x.cid === cid),
        1,
      );
      return true;
    },
    noop,
    noop,
  );
  assert.equal(n, 2);
  assert.deepEqual(list, [tracks[1]]);
});
test("拒绝在预览后内容变化的歌单上操作", async () => {
  const { api, list } = fixture();
  list.pop();
  await assert.rejects(
    executeChanges(api, plan, edits, () => assert.fail(), noop, noop),
    /变化/,
  );
});
test("匹配失败时不会移出，服务端未回读时不重发", async () => {
  const { api } = fixture();
  await assert.rejects(
    executeChanges(api, plan, edits, async () => false, noop, noop),
    /网页/,
  );
  let count = 0;
  await assert.rejects(
    executeChanges(api, plan, edits, async () => ++count, noop, noop),
    /尚未确认/,
  );
  assert.equal(count, 1);
});
test("相邻时长相近但首尾差距较大的交叠分组全部跳过", () => {
  const chain = tracks.map((t, i) => ({
    ...t,
    isrc: null,
    ms: 230000 + 2800 * i,
  }));
  const sets = groups(chain);
  assert.equal(sets.length, 2);
  assert.ok(sets.every((g) => recommend(g, new Map(), "first") === -1));
  assert.throws(() => changes(sets, [0, 0]));
});
test("目录 ID 完全相同，未上榜也只保留首条", async () => {
  const list = tracks.map(() => ({ ...tracks[0] }));
  const sets = groups(list);
  assert.equal(recommend(sets[0], new Map(), "popular"), 0);
  const { api, list: raw } = fixture();
  raw.splice(0, 3, ...list);
  const indices = [];
  await executeChanges(
    api,
    { ...plan, initial: signature(raw) },
    changes(sets, [0]),
    async (pid, cid, retain, n, idx) => {
      assert.equal(n, raw.length);
      indices.push(idx);
      raw.splice(idx, 1);
      return true;
    },
    noop,
    noop,
  );
  assert.deepEqual(indices, [2, 1]);
  assert.equal(raw[0], list[0]);
});

test("Duplicate labels distinguish catalog identity, compatible ISRCs and text-only matches", () => {
  const a = t(1, "First");
  const b = t(2, "Second");
  const basis = (x, y) => groups([x, y])[0]?.basis;
  assert.equal(basis(a, { ...a, name: "Localized title" }), "catalogDuplicate");
  assert.equal(basis(a, b), "recordingDuplicate");
  assert.equal(basis(a, { ...b, isrc: "USXYZ2233334" }), "differentCodes");
  assert.equal(
    basis(a, { ...b, isrc: undefined, name: "ＳＯＮＧ！", artist: "SINGER" }),
    "textDuplicate",
  );
  const local = { ...a, cid: undefined, isrc: undefined };
  assert.equal(groups([local, b])[0].exact, false);
  assert.equal(basis(a, { ...b, name: "Song (Live)" }), undefined);
  assert.equal(basis(a, { ...b, ms: a.ms + 5000 }), undefined);
  assert.equal(
    basis(a, { ...b, isrc: undefined, artist: "Another artist" }),
    undefined,
  );
});
test("Mixed groups never promote a name-only match to a confirmed recording", () => {
  const a = t(1, "A");
  const [group] = groups([
    a,
    { ...a },
    t(2, "B"),
    { ...t(3, "C"), isrc: undefined },
  ]);
  assert.equal(group.basis, "textDuplicate");
  assert.equal(group.exact, false);
});
