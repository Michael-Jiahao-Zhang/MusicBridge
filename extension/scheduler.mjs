import { connectAccounts } from "./connection.mjs";
import { profile, restorePage, startLink } from "./profiles.mjs";
import { bind, syncDelta } from "./delta.mjs";

import {
  persistent,
  pauseSchedules,
  scheduleKey as storeKey,
} from "./privacy.mjs";
export const alarmName = "musicbridge.daily";
const safetyAlarm = "musicbridge.wake";
export const validTime = (time) => /^([01]\d|2[0-3]):[0-5]\d$/.test(time);
export function nextDaily(time, now = Date.now()) {
  if (!validTime(time)) throw Error("time");
  const [h, m] = time.split(":").map(Number);
  const date = new Date(now);
  // Set local wall time afresh, including on days with a clock change.
  date.setHours(h, m, 0, 0);
  if (date.getTime() <= now) {
    date.setDate(date.getDate() + 1);
    date.setHours(h, m, 0, 0);
  }
  return date.getTime();
}
// Absent or zero seconds preserves the local wall clock of older daily jobs.
export function validInterval(seconds) {
  return (
    seconds === 0 ||
    seconds === 30 ||
    (Number.isInteger(seconds) &&
      seconds >= 60 &&
      seconds <= 86400 &&
      seconds % 60 === 0)
  );
}
export function nextCheck({ time, intervalSeconds = 0 }, now = Date.now()) {
  if (!validInterval(intervalSeconds)) throw Error("interval");
  return intervalSeconds ? now + intervalSeconds * 1000 : nextDaily(time, now);
}
export function reschedule(job, time, intervalSeconds = 0, now = Date.now()) {
  if (!validTime(time) || !validInterval(intervalSeconds)) return false;
  job.time = time;
  job.intervalSeconds = intervalSeconds;
  job.next = nextCheck(job, now);
  job.failures = 0;
  return true;
}
function defer(job, now) {
  job.failures = Math.min(6, (job.failures || 0) + 1);
  const minutes = job.intervalSeconds
    ? Math.min(30, 2 ** (job.failures - 1))
    : 30;
  job.next = now + minutes * 60000;
}
export const jobsFrom = (value) => (Array.isArray(value) ? value : []);
export async function listJobs() {
  return jobsFrom((await chrome.storage.local.get(storeKey))[storeKey]);
}
export const isJobUpdate = (changes) => Object.hasOwn(changes, storeKey);
export const isAlarm = (name) => name === alarmName || name === safetyAlarm;
const enabled = (job) =>
  !job.paused &&
  !job.blocked &&
  validInterval(job.intervalSeconds === undefined ? 0 : job.intervalSeconds);
export function due(jobs, now) {
  return jobs
    .filter((job) => enabled(job) && job.next <= now)
    .sort((a, b) => a.next - b.next);
}
export function endpoints(a, b, left, right) {
  return [
    [a, left],
    [b, right],
  ].map(([account, list]) => ({
    window: account.key,
    sf: account.sf,
    pid: list.id,
    name: list.name,
  }));
}
function sameEnd(a, b) {
  return a.sf === b.sf && a.pid === b.pid && a.window === b.window;
}
export function overlap(ends, jobs) {
  return jobs.some((job) =>
    job.ends.some((e) => ends.some((other) => sameEnd(e, other))),
  );
}
export function newJob(
  ends,
  both,
  time,
  accounts,
  now = Date.now(),
  intervalSeconds = 0,
) {
  const job = {
    id: crypto.randomUUID(),
    ends,
    both: !!both,
  };
  if (!reschedule(job, time, intervalSeconds, now)) throw Error("schedule");
  if (!bind(job, accounts)) throw Error("unbound");
  return job;
}
export async function execute(
  job,
  save,
  {
    connect = connectAccounts,
    run = syncDelta,
    clock = Date.now,
    manual = false,
  } = {},
) {
  if (!enabled(job)) return;
  // A worker stopped before POST can be restarted. Stopped during POST must
  // stay paused, even after browser restart, until a human checks Apple.
  let fenced = false;
  const now = clock();
  job.last = now;
  job.status = "dailyRunning";
  job.next = now + 30 * 60000;
  await save();
  try {
    const { accounts } = await connect();
    const result = await run(
      job,
      accounts,
      async () => {
        if (fenced) return;
        fenced = true;
        job.blocked = true;
        job.status = "dailyWriting";
        await save();
      },
      { now, manual },
    );
    if (!result) {
      job.status = "dailyOffline";
      defer(job, clock());
    } else {
      job.status = "dailyDone";
      job.state = result.state;
      job.stats = result.stats;
      job.success = clock();
      job.failures = 0;
      job.next = nextCheck(job, job.success);
      job.blocked = false;
    }
    await save();
  } catch {
    job.blocked = fenced;
    job.status = fenced ? "dailyVerify" : "dailyFailed";
    defer(job, clock());
    await save();
  }
}

// Every writer (including the dashboard) uses this lock. Only the worker
// handles job edits, and IDs, not playlist display names, determine scope.
export async function arm(jobs, alarms = chrome.alarms, now = Date.now()) {
  const active = jobs.filter(enabled);
  if (!active.length) {
    await alarms.clear(alarmName);
    await alarms.clear(safetyAlarm);
    return;
  }
  const target = Math.min(...active.map((j) => j.next));
  const when = Math.max(now + 30000, target);
  const current = await alarms.get(alarmName);
  if (
    !current ||
    current.scheduledTime < target - 1000 ||
    current.scheduledTime > when + 1000
  )
    await alarms.create(alarmName, { when });
  // Covers a service worker being evicted mid-read, or a lost one-shot alarm.
  if (!(await alarms.get(safetyAlarm)))
    await alarms.create(safetyAlarm, { periodInMinutes: 15 });
}
async function locked(command) {
  if (!(await persistent())) {
    await pauseSchedules();
    return "localRequired";
  }
  const jobs = await listJobs();
  const save = () => chrome.storage.local.set({ [storeKey]: jobs });
  // Holding the exclusive write lock means a previous in-flight status
  // is stale. A stopped read can retry. A stopped write needs inspection.
  let recovered = false;
  for (const j of jobs) {
    if (j.status === "dailyWriting" || j.status === "dailyRunning") {
      j.status = j.blocked ? "dailyVerify" : "dailyFailed";
      recovered = true;
    }
  }
  if (recovered) await save();
  const { action, id, time, intervalSeconds = 0 } = command;
  const job = jobs.find((j) => j.id === id);
  try {
    if (action === "tick") {
      const ready = due(jobs, Date.now());
      if (ready.length) {
        await arm(jobs);
        const config = await profile();
        if (config?.role === "peer") return "dailyOffline";
        if (config) {
          await startLink().catch(() => {});
          await restorePage().catch(() => {});
        }
        // Share tab and playlist discovery across simultaneous pairs. Each
        // write still rechecks both playlists through its bound tab.
        let discovery;
        for (const pending of ready) {
          await execute(pending, save, {
            connect: () => (discovery ??= connectAccounts()),
          });
          if (
            config &&
            pending.status === "dailyOffline" &&
            pending.failures <= 3
          ) {
            pending.next = Date.now() + 60000;
            await save();
          }
        }
      }
    } else if (action === "add") {
      if (!validTime(time) || !validInterval(intervalSeconds))
        return "dailyTimeError";
      const ends = command.ends;
      if (overlap(ends, jobs)) return "dailyOverlap";
      const { accounts } = await connectAccounts();
      if (!bind({ ends, both: command.both }, accounts))
        return "dailyBindError";
      jobs.push(
        newJob(ends, command.both, time, accounts, Date.now(), intervalSeconds),
      );
      await save();
    } else {
      if (!job) return "dailyChanged";
      if (action === "remove") jobs.splice(jobs.indexOf(job), 1);
      else if (action === "pause") job.paused = true;
      else if (action === "resume") {
        if (job.blocked && !command.checked) return "dailyVerify";
        job.paused = false;
        job.blocked = false;
        job.status = "dailyResumed";
        job.failures = 0;
        job.next = nextCheck(job);
      } else if (action === "time") {
        if (!reschedule(job, time, intervalSeconds)) return "dailyTimeError";
      } else if (action === "run") {
        if (!enabled(job)) return "dailyChanged";
        await execute(job, save, { manual: true });
        return job.status;
      } else return "dailyChanged";
      await save();
    }
    return "dailySaved";
  } finally {
    await arm(jobs);
  }
}
export async function dispatch(command) {
  return navigator.locks.request(
    "musicbridge-write",
    { ifAvailable: true },
    async (lock) => {
      if (!lock) {
        if (command.action === "tick" && (await listJobs()).some(enabled))
          await chrome.alarms.create(alarmName, { delayInMinutes: 1 });
        return "syncBusy";
      }
      return locked(command);
    },
  );
}
