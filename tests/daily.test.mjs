import { test } from "node:test";
import assert from "node:assert/strict";
import {
  arm,
  alarmName,
  due,
  dispatch,
  endpoints,
  execute,
  newJob,
  nextDaily,
  nextCheck,
  validInterval,
  reschedule,
  overlap,
  validTime,
} from "../extension/scheduler.mjs";
import { bind, selectDelta, syncDelta } from "../extension/delta.mjs";

const wait = async () => {};
const song = (num, custom = {}) => ({
  type: "songs",
  id: String(num),
  cid: String(num),
  name: "Track " + num,
  artist: "Artist",
  artistId: "9",
  album: "Collection",
  ms: 220000,
  playable: true,
  isrc: "USABC" + String(num).padStart(7, "0"),
  ...custom,
});
function fixture(left = [1, 2, 2], right = [2, 3], both = true) {
  const unavailable = new Set(),
    writes = [],
    backups = [],
    pending = new Map(),
    calls = [];
  const accounts = [left, right].map((ids, i) => {
    const sf = i ? "cn" : "us";
    const raw = ids.map((n) => song(n));
    const lists = [{ id: "p." + sf, name: "Set", editable: true }];
    const api = {
      lists: async () => lists,
      region: async () => sf,
      tracks: async () => raw.slice(),
      catalog: async (region, q) => {
        calls.push({ region, q });
        const ids = q.ids || q["filter[equivalents]"];
        return {
          items: ids
            ? ids
                .split(",")
                .filter((id) => !unavailable.has(region + id))
                .map((id) => song(id))
            : [],
        };
      },
      search: async () => [],
      append: async (pid, ids) => {
        writes.push([sf, ...ids]);
        raw.push(...ids.map((id) => song(id)));
      },
    };
    return { key: i ? "private" : "normal", sf, lists, api, raw };
  });
  const [a, b] = accounts;
  const ends = endpoints(a, b, a.lists[0], b.lists[0]);
  const job = newJob(ends, both, "09:00", accounts);
  const db = { put: async (e) => backups.push(structuredClone(e)) };
  const receipts = {
    get: (k) => pending.get(k),
    set: (k, v) => pending.set(k, v),
    clear: (k) => pending.delete(k),
  };
  const run = (j, ac, barrier, options) =>
    syncDelta(j, ac, barrier, { wait, db, receipts, ...options });
  const saved = [];
  const cycle = async (clock = Date.now, manual = false) =>
    execute(job, async () => saved.push(structuredClone(job)), {
      connect: async () => ({ accounts }),
      run,
      clock,
      manual,
    });
  return {
    a,
    b,
    accounts,
    job,
    unavailable,
    writes,
    backups,
    pending,
    cycle,
    saved,
    calls,
    db,
  };
}
test("Two-way first merge, exact backup before writes, no-op on a reorder or repeat", async () => {
  const f = fixture();
  await f.cycle();
  assert.equal(f.job.status, "dailyDone");
  assert.deepEqual(f.writes, [
    ["cn", "1"],
    ["us", "3"],
  ]);
  assert.deepEqual(
    f.backups.map((v) => v.state),
    ["pendingVersion", "verifiedVersion", "pendingVersion", "verifiedVersion"],
  );
  assert.ok(f.saved.some((j) => j.blocked));
  assert.equal(f.job.blocked, false);
  f.calls.length = 0;
  f.a.raw.reverse();
  await f.cycle();
  assert.deepEqual(f.job.stats, { fresh: 0, retried: 0, added: 0 });
  assert.equal(f.writes.length, 2);
  assert.equal(f.calls.length, 0);
});
test("Manual deletions and undo are not undone by the scheduler", async () => {
  const f = fixture();
  await f.cycle();
  f.b.raw.pop();
  f.a.raw.push(song(4), song(4));
  await f.cycle();
  assert.deepEqual(f.writes.at(-1), ["cn", "4"]);
  assert.deepEqual(
    f.b.raw.map((t) => t.cid),
    ["2", "3", "4"],
  );
  await f.cycle();
  assert.equal(f.job.stats.added, 0);
});
test("A track becomes available later and is added only once", async () => {
  const f = fixture([7, 7], []);
  f.unavailable.add("cn7");
  await f.cycle();
  assert.equal(f.job.state[0].pending.length, 1);
  assert.equal(f.writes.length, 0);
  await f.cycle();
  assert.equal(f.job.stats.retried, 1);
  f.unavailable.clear();
  await f.cycle();
  assert.deepEqual(f.job.stats, { fresh: 0, retried: 1, added: 1 });
  await f.cycle();
  assert.deepEqual(f.writes, [["cn", "7"]]);
  assert.equal(f.job.state[0].pending.length, 0);
});
test("Removed source drops out of the queue. One-way never writes back", async () => {
  const f = fixture([8], [3], false);
  f.unavailable.add("cn8");
  await f.cycle();
  f.a.raw.length = 0;
  f.unavailable.clear();
  await f.cycle();
  assert.equal(f.job.state[0].pending.length, 0);
  assert.equal(f.writes.length, 0);
});
test("Metadata-only choices stay pending even if a manual preview would suggest them", async () => {
  const f = fixture([8], []);
  f.unavailable.add("cn8");
  f.b.api.search = async () => [song(80, { name: "Track 8" })];
  await f.cycle();
  assert.equal(f.writes.length, 0);
  assert.equal(f.job.state[0].pending.length, 1);
});
test("Uncertain writes persist a stop marker instead of resubmitting", async () => {
  const f = fixture([1], []);
  let attempts = 0;
  f.b.api.append = async () => {
    attempts++;
    throw Error("lost");
  };
  await f.cycle();
  assert.ok(f.job.blocked);
  assert.equal(f.job.status, "dailyVerify");
  await f.cycle();
  assert.equal(attempts, 1);
  assert.deepEqual(due([f.job], Infinity), []);
  assert.equal(f.saved.at(-1).blocked, true);
});
test("Mid-run source changes abort before POST. Backup failure prevents writes", async () => {
  const f = fixture([1], []);
  f.db.put = async () => {
    f.a.raw.push(song(2));
  };
  await f.cycle();
  assert.equal(f.writes.length, 0);
  assert.equal(f.job.status, "dailyFailed");
  f.db.put = async () => {
    throw Error("quota");
  };
  await f.cycle();
  assert.equal(f.writes.length, 0);
  assert.equal(f.job.state, undefined);
});
test("Cross-region aliases already present are not copied in reverse", async () => {
  const f = fixture([1], [3]);
  f.b.api.catalog = async (region, q) =>
    q["filter[equivalents]"]
      ? { items: [song(3)], equivalents: { 1: [{ id: "3" }] } }
      : { items: [] };
  await f.cycle();
  assert.deepEqual(f.writes, []);
});
test("Unexpected account or playlist changes defer for half an hour", async () => {
  const f = fixture();
  assert.equal(bind(f.job, [f.a]), null);
  assert.ok(overlap([...f.job.ends].reverse(), [f.job]));
  f.b.lists[0].name = "Renamed";
  await f.cycle();
  assert.equal(f.job.status, "dailyOffline");
  assert.ok(f.job.next >= f.job.last + 1800000);
  assert.equal(f.writes.length, 0);
  f.b.lists[0].name = "Set";
  f.a.lists[0].editable = false;
  assert.equal(bind(f.job, f.accounts), null);
  f.job.both = false;
  assert.ok(bind(f.job, f.accounts));
});
test("Multibatch appends verify a complete prefix for every batch", async () => {
  const f = fixture(
    Array.from({ length: 112 }, (_, i) => i + 1),
    [],
    false,
  );
  await f.cycle();
  assert.equal(f.job.status, "dailyDone");
  assert.deepEqual(
    f.writes.map((x) => x.length - 1),
    [50, 50, 12],
  );
  await f.cycle();
  assert.equal(f.writes.length, 3);
});
test("Clock chooses the next local wall time and a missed schedule runs only once", async () => {
  const now = +new Date(2026, 11, 16, 9, 0);
  assert.equal(nextDaily("09:00", now), +new Date(2026, 11, 17, 9, 0));
  assert.equal(nextDaily("09:01", now), now + 60000);
  for (const t of ["24:00", "12:61", "10:0", "bad"])
    assert.equal(validTime(t), false);
  const job = { time: "09:00", next: now - 5 * 86400000 };
  const jobs = [job, { ...job, paused: true }, { ...job, blocked: true }];
  assert.deepEqual(due(jobs, now), [job]);
  await execute(job, wait, {
    clock: () => now,
    connect: async () => ({ accounts: [] }),
    run: async () => ({ stats: {}, state: [] }),
  });
  assert.deepEqual(due(jobs, now), []);
  assert.equal(job.next, nextDaily("09:00", now));
});
test("Rebuild a missing alarm, skip paused tasks and clear timers when disabled", async () => {
  const timers = new Map();
  const api = {
    get: (k) => timers.get(k),
    create: (k, v) => timers.set(k, { scheduledTime: v.when, ...v }),
    clear: (k) => timers.delete(k),
  };
  const jobs = [
    { next: 90000 },
    { next: 40000, paused: true },
    { next: 35000, blocked: true },
  ];
  await arm(jobs, api, 0);
  assert.equal(timers.get(alarmName).scheduledTime, 90000);
  timers.delete(alarmName);
  await arm(jobs, api, 0);
  assert.equal(timers.size, 2);
  jobs[0].paused = true;
  await arm(jobs, api, 0);
  assert.equal(timers.size, 0);
});
test("Source membership, not position or repetition, drives deltas", () => {
  assert.deepEqual(
    selectDelta([song(1), song(1), song(4), song(5)], {
      seen: ["c1", "c4"],
      pending: [{ key: "c4" }],
    }),
    { incoming: [song(5)], pending: [song(4)] },
  );
});

test("Restart recovers a read and keeps an interrupted write on hold until acknowledged", async (t) => {
  const timers = new Map();
  const key = "musicbridge.daily.v1";
  const read = {
    ...fixture().job,
    status: "dailyRunning",
    next: Date.now() + 1800000,
  };
  const write = {
    ...fixture().job,
    status: "dailyWriting",
    blocked: true,
    next: 1,
  };
  const local = { [key]: [read, write], "musicbridge.retention.v1": true };
  const runtime = {
    storage: {
      local: {
        get: async () => structuredClone(local),
        set: async (value) => Object.assign(local, structuredClone(value)),
      },
    },
    alarms: {
      get: (k) => timers.get(k),
      create: (k, v) => timers.set(k, { scheduledTime: v.when }),
      clear: (k) => timers.delete(k),
    },
  };
  for (const [name, value] of Object.entries({
    chrome: runtime,
    navigator: { locks: { request: (name, opts, fn) => fn({ name }) } },
  })) {
    const before = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true });
    t.after(() => {
      if (before) Object.defineProperty(globalThis, name, before);
      else delete globalThis[name];
    });
  }
  await dispatch({ action: "tick" });
  assert.equal(local[key][0].status, "dailyFailed");
  assert.equal(local[key][1].status, "dailyVerify");
  assert.equal(timers.get(alarmName).scheduledTime, read.next);
  const resume = { action: "resume", id: write.id };
  assert.equal(await dispatch(resume), "dailyVerify");
  assert.ok(local[key][1].blocked);
  assert.equal(await dispatch({ ...resume, checked: true }), "dailySaved");
  assert.ok(!local[key][1].blocked);
  assert.ok(local[key][1].next > Date.now());
});

test("An unexpected edit during POST prevents a successful checkpoint", async () => {
  const f = fixture([1], [2], false);
  const append = f.b.api.append;
  f.b.api.append = async (...args) => {
    await append(...args);
    f.b.raw.unshift(song(7));
  };
  await f.cycle();
  assert.equal(f.job.status, "dailyVerify");
  assert.ok(f.job.blocked);
  assert.equal(f.job.state, undefined);
  await f.cycle();
  assert.equal(f.writes.length, 1);
});

test("Intervals validate boundaries and an old daily schedule keeps its wall time", () => {
  for (const seconds of [0, 30, 60, 300, 420, 900, 1800, 3600, 86400])
    assert.ok(validInterval(seconds));
  for (const seconds of [null, "60", NaN, Infinity, 1, 15, 45, 90, -60, 86460])
    assert.equal(validInterval(seconds), false);
  const now = new Date(2026, 2, 6, 8, 59, 10).getTime();
  const older = { time: "09:00" };
  assert.equal(nextCheck(older, now), nextDaily(older.time, now));
  assert.equal(nextCheck({ ...older, intervalSeconds: 30 }, now), now + 30000);
  assert.throws(() => nextCheck({ ...older, intervalSeconds: 25 }, now));
});
test("Schedule edits preserve the baseline, direction, pause and uncertain-write barrier", () => {
  const job = {
    paused: true,
    blocked: true,
    state: [{ seen: ["c1"] }],
    both: true,
  };
  const original = structuredClone(job);
  assert.equal(reschedule(job, "09:00", 41, 100), false);
  assert.deepEqual(job, original);
  assert.ok(reschedule(job, "09:10", 420, 100));
  assert.equal(job.next, 420100);
  for (const key in original) assert.deepEqual(job[key], original[key]);
  assert.deepEqual(due([job], Infinity), []);
});
test("Fast checks add new songs immediately but keep the pending queue on its own clock", async () => {
  const f = fixture([1], [2]);
  let now = 100000;
  const clock = () => now;
  f.unavailable.add("cn1");
  f.job.intervalSeconds = 30;
  await f.cycle(clock);
  assert.equal(f.job.next, now + 30000);
  assert.equal(f.job.state[0].pending[0].retryAfter, now + 21600000);
  f.calls.length = 0;
  now += 30000;
  await f.cycle(clock);
  assert.deepEqual(f.job.stats, { fresh: 0, added: 0, retried: 0 });
  assert.equal(f.calls.length, 0);
  f.unavailable.clear();
  f.a.raw.push(song(3));
  now += 30000;
  await f.cycle(clock);
  assert.deepEqual(f.job.stats, { fresh: 1, added: 1, retried: 0 });
  assert.equal(f.job.state[0].pending.length, 1);
  now = 100000 + 21600000;
  await f.cycle(clock);
  assert.deepEqual(f.job.stats, { fresh: 0, added: 1, retried: 1 });
  assert.equal(f.job.state[0].pending.length, 0);
  assert.deepEqual(f.writes, [
    ["us", "2"],
    ["cn", "3"],
    ["cn", "1"],
  ]);
});
test("Run now forces a pending retry and source deletions prune deferred items", async () => {
  const f = fixture([1, 2], [], false);
  f.job.intervalSeconds = 420;
  f.unavailable.add("cn1");
  f.unavailable.add("cn2");
  await f.cycle();
  f.a.raw.pop();
  await f.cycle();
  assert.equal(f.job.state[0].pending.length, 1);
  f.unavailable.clear();
  await f.cycle(Date.now, true);
  assert.deepEqual(f.writes, [["cn", "1"]]);
});
test("Interval connection failures back off and a success resets the cadence", async () => {
  const f = fixture([1], []);
  f.job.intervalSeconds = 30;
  const clock = () => 12345;
  f.b.sf = "hk";
  for (const n of [1, 2, 4, 8, 16, 30, 30]) {
    await f.cycle(clock);
    assert.equal(f.job.next, clock() + n * 60000);
  }
  f.b.sf = "cn";
  await f.cycle(clock);
  assert.equal(f.job.next, clock() + 30000);
  assert.equal(f.job.failures, 0);
});
test("A worker waking near a deadline does not postpone the alarm", async () => {
  let timers = new Map();
  const api = {
    get: (k) => timers.get(k),
    create: (k, v) => timers.set(k, { scheduledTime: v.when }),
  };
  await arm([{ next: 32000 }], api, 0);
  await arm([{ next: 32000 }], api, 29000);
  assert.equal(timers.get(alarmName).scheduledTime, 32000);
});
