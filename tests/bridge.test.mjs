import { test } from "node:test";
import assert from "node:assert/strict";
import {
  match,
  resolve,
  apply,
  guard,
  readSnapshot,
  signature,
  same,
  candidates,
} from "../extension/engine.mjs";
import { client } from "../extension/apple.mjs";

const song = (id, overrides = {}) => ({
  id: String(id),
  cid: String(id),
  type: "songs",
  name: "歌 " + id,
  artist: "歌手",
  ms: 200000,
  playable: true,
  ...overrides,
});
const lookup = {
  catalog: async (sf, q) => ({
    items: q["filter[equivalents]"].split(",").map((id) => song(id)),
  }),
};
const skip = async () => {};
function fixture(n, create = false) {
  const store = new Map(),
    writes = [],
    tracks = [];
  const receipt = {
    get: (k) => store.get(k),
    set: (k, v) => store.set(k, v.slice()),
    clear: (k) => store.delete(k),
  };
  const api = {
    region: async () => "cn",
    lists: async () =>
      create ? [] : [{ name: "歌单", id: "p.1", editable: true }],
    tracks: async () => tracks,
    async append(pid, ids) {
      writes.push(ids);
      tracks.push(...ids.map((s) => song(s)));
    },
    async create(name, ids) {
      await this.append("p.1", ids);
      return "p.1";
    },
  };
  const plan = {
    api,
    name: "歌单",
    sf: "cn",
    pid: create ? undefined : "p.1",
    rows: Array.from({ length: n }, (_, i) => ({ pick: song(i + 1) })),
    initial: signature([]),
    dest: [],
  };
  return { api, plan, store, receipt, tracks, writes };
}
test("同 ID 去重，保留出现顺序，第二次不新增", async () => {
  const src = [song(3), song(1), song(3), song(2)];
  const rows = await match(src, [song(1)], lookup, "cn");
  assert.deepEqual(
    rows.map((r) => r.state),
    ["add", "exists", "duplicate", "add"],
  );
  assert.deepEqual(
    resolve(rows, [song(1)]).map((t) => t.cid),
    ["3", "2"],
  );
  assert.equal(resolve(rows, src).length, 0);
});
test("等价 ID 按映射关联，不按返回顺序猜测", async () => {
  const api = {
    catalog: async () => ({
      items: [song(12), song(11)],
      equivalents: { 1: [{ id: "11" }], 2: [{ id: "12" }] },
    }),
  };
  const rows = await match([song(1), song(2)], [], api, "us");
  assert.deepEqual(
    rows.map((r) => r.pick.id),
    ["11", "12"],
  );
});
test("ISRC 跨语言匹配，排除现场版、时长冲突、不同评级和无播放标识项", async () => {
  const isrc = "USABC2234567";
  const api = {
    catalog: async (sf, q) => ({
      items: q["filter[isrc]"]
        ? [
            song(2, { isrc, name: "Live" }),
            song(3, { isrc, ms: 260000 }),
            song(4, { isrc, rating: "explicit" }),
            song(5, { isrc, playable: false }),
            song(6, { isrc, name: "Song" }),
          ]
        : [],
    }),
  };
  const [r] = await match([song(1, { isrc })], [], api, "us");
  assert.equal(r.pick.id, "6");
  assert.equal(r.method, "ISRC");
});
test("版本冲突交给用户，不写入不支持的媒体", async () => {
  const api = {
    catalog: async () => ({
      items: [song(4, { name: "LIVE" })],
      equivalents: { 1: [{ id: "4" }] },
    }),
  };
  const rows = await match([song(1), { type: "music-videos" }], [], api, "us");
  assert.deepEqual(
    rows.map((t) => t.state),
    ["review", "unsupported"],
  );
  assert.deepEqual(resolve(rows, []), []);
});
test("缺少目录 ID 时可手选候选，同名不同艺人不算已有", async () => {
  const src = song(1, { cid: undefined });
  const [r] = await match([src], [], lookup, "cn");
  assert.equal(r.state, "missing");
  assert.equal(same(src, song(1, { artist: "别人" })), false);
  assert.equal(same(src, song(1)), true);
  const opts = await candidates(
    { search: async () => [song(2), song(1)] },
    "cn",
    src,
  );
  assert.equal(opts[0].id, "1");
});
test("快照丢弃外来字段，异常格式拒绝", () => {
  const d = {
    format: "musicbridge/1",
    sf: "cn",
    name: "歌单",
    tracks: [song(1, { unknown: 12 })],
  };
  assert.equal(readSnapshot(JSON.stringify(d)).tracks[0].unknown, undefined);
  assert.throws(() => readSnapshot('{"sf":"us"}'));
});
test("模拟 102 首新建和分批回读", async () => {
  const { plan, receipt, writes, store } = fixture(102, true);
  assert.equal(await apply(plan, receipt, skip, skip), 102);
  assert.deepEqual(
    writes.map((b) => b.length),
    [50, 50, 2],
  );
  assert.equal(store.size, 0);
});
test("响应丢失时不重试，未核实批次阻止再次提交", async () => {
  const { api, plan, receipt } = fixture(3);
  let n = 0;
  api.append = async () => {
    n++;
    throw Error("断网");
  };
  await assert.rejects(apply(plan, receipt, skip, skip), /断网/);
  await assert.rejects(apply(plan, receipt, skip, skip), /上次提交/);
  assert.equal(n, 1);
});
test("读回不完整时停止下一批", async () => {
  const { api, plan, receipt } = fixture(52);
  let n = 0;
  api.append = async () => {
    n++;
  };
  await assert.rejects(apply(plan, receipt, skip, skip), /暂未完整/);
  assert.equal(n, 1);
});
test("目标变更、只读和地区切换均中止", async () => {
  const { plan, tracks, api } = fixture(3);
  tracks.push(song(7));
  await assert.rejects(guard(plan), /变化/);
  api.lists = async () => [{ name: "歌单", id: "p.1", editable: false }];
  await assert.rejects(guard(plan), /不可编辑/);
  api.region = async () => "us";
  await assert.rejects(guard(plan), /地区/);
});
test("分页保留参数，库 ID 能查询对应的目录 ID", async () => {
  const api = client({}, async (tab, { path, query }) => {
    if (path.endsWith("songs")) return { items: [song(2, { id: "i.a" })] };
    if (query.offset) {
      assert.equal(query.limit, 100);
      return { items: [{ id: "i.a", type: "library-songs" }] };
    }
    return { items: [song(1)], next: path + "?offset=1" };
  });
  assert.deepEqual(
    (await api.tracks("p.test")).map((t) => t.cid),
    ["1", "2"],
  );
});
test("错误分页路径和循环分页会中止", async () => {
  for (const next of [
    "/v1/me/storefront?offset=1",
    "/v1/me/library/playlists?offset=1",
  ]) {
    const api = client({}, async () => ({ items: [], next }));
    await assert.rejects(api.lists(), /分页异常/);
  }
});
test("写入只使用 Apple 目录歌曲 ID", async () => {
  const api = client({}, async (tab, { path, body }) => {
    assert.equal(path, "/v1/me/library/playlists/p.test/tracks");
    assert.deepEqual(body.data, [{ id: "4", type: "songs" }]);
    return { status: 204 };
  });
  await api.append("p.test", ["4"]);
  assert.throws(() => api.append("p.test", ["i.x"]));
});
test("取消选择后不从重复行再次加入相同歌曲", async () => {
  const rows = await match([song(1), song(1), song(2)], [], lookup, "cn");
  rows[0].skip = true;
  assert.deepEqual(
    resolve(rows, []).map((t) => t.id),
    ["2"],
  );
});

test("非对称跨区映射不会把同一录音再次回传到原区", async () => {
  const { reconcile } = await import("../extension/engine.mjs");
  const api = {
    catalog: async (sf, q) => ({
      items: [song(2)],
      equivalents: { 1: [{ id: "2" }], 2: [{ id: "2" }] },
    }),
  };
  const a = [song(1)],
    b = [song(2)];
  const forward = await match(a, b, api, "cn");
  const reverse = await match(b, a, api, "us");
  assert.equal(forward[0].state, "exists");
  assert.equal(reverse[0].state, "add");
  reconcile(forward, reverse);
  assert.equal(reverse[0].method, "reverse");
  assert.deepEqual(resolve(reverse, a), []);
  assert.deepEqual(resolve(forward, b), []);
});
test("没有已确认的等价关系时不丢弃独立曲目", async () => {
  const { reconcile } = await import("../extension/engine.mjs");
  const a = [song(1)],
    b = [song(2)];
  const left = await match(a, b, lookup, "us"),
    right = await match(b, a, lookup, "cn");
  reconcile(left, right);
  assert.deepEqual(resolve(left, b), a);
  assert.deepEqual(resolve(right, a), b);
});

test("不同专辑、不同录音编码、同曲名同艺人且时长接近时默认拦截", async () => {
  const { duplicates } = await import("../extension/engine.mjs");
  const t = song(10, { name: "夜风", album: "单曲", isrc: "USABC2234561" });
  const alt = song(11, {
    name: "夜 风",
    album: "专辑",
    isrc: "USABC2234562",
    ms: 202800,
  });
  const rows = [{ pick: alt }];
  assert.deepEqual(resolve(rows, [t]), []);
  assert.equal(rows[0].state, "similar");
  assert.equal(rows[0].similar, t);
  assert.equal(same(t, alt), false);
  assert.deepEqual(duplicates([t, alt]), [
    { track: alt, other: t, exact: false },
  ]);
  assert.deepEqual(resolve([{ pick: t }, { pick: alt }], []), [t]);
});
test("相似曲名不遮挡现场版、其他艺人、评级差异和不同时长", () => {
  const t = song(1);
  for (const change of [
    { name: "歌 1 (Live)" },
    { artist: "其他人" },
    { rating: "explicit" },
    { ms: 240000 },
    { name: "歌 1 Remix" },
  ]) {
    const alt = song(2, { name: t.name, ...change });
    assert.deepEqual(resolve([{ pick: alt }], [t]), [alt]);
  }
});
test("上一批回读后若其他设备添加下批曲目则中止", async () => {
  const { plan, api, tracks, writes, receipt } = fixture(51);
  const append = api.append.bind(api);
  api.append = async (pid, ids) => {
    await append(pid, ids);
    tracks.push(song(51));
  };
  await assert.rejects(apply(plan, receipt, skip, skip), /下一批/);
  assert.equal(writes.length, 1);
});
test("同一录音重复出现只保留首项，审计不修改原歌单", async () => {
  const { duplicates } = await import("../extension/engine.mjs");
  const t = song(1, { isrc: "USABC2234567" });
  const alt = song(2, { isrc: t.isrc });
  const orig = [t, alt, t];
  assert.equal(duplicates(orig).filter((x) => x.exact).length, 2);
  assert.deepEqual(orig, [t, alt, t]);
  assert.deepEqual(
    resolve(
      orig.map((pick) => ({ pick })),
      [],
    ),
    [t],
  );
});
test("中英文译名不同的跨专辑版本在任一地区命中疑似同曲时两向均不自动追加", async () => {
  const { reconcile, duplicates } = await import("../extension/engine.mjs");
  const us = [
    song(1, { name: "Song A", artist: "Singer", ms: 200000 }),
    song(2, { name: "歌曲甲", artist: "Singer", ms: 202000 }),
  ];
  const cn = [
    song(1, { name: "歌曲甲", artist: "歌手", ms: 200000 }),
    song(2, { name: "歌曲甲", artist: "歌手", ms: 202000 }),
  ];
  const left = [{ track: us[0], pick: cn[0] }],
    right = [{ track: cn[1], pick: us[1] }];
  resolve(left, [cn[1]]);
  resolve(right, [us[0]]);
  assert.equal(right[0].state, "add");
  reconcile(left, right);
  assert.deepEqual(resolve(right, [us[0]]), []);
  assert.deepEqual(resolve(left, [cn[1]]), []);
  assert.equal(duplicates(us, cn).length, 1);
  assert.equal(duplicates(us, cn)[0].exact, false);
});
