import { connectAccounts } from "./connection.mjs";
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
export const jobsFrom = (value) => (Array.isArray(value) ? value : []);
export async function listJobs() {
  return jobsFrom((await chrome.storage.local.get(storeKey))[storeKey]);
}
export const isJobUpdate = (changes) => Object.hasOwn(changes, storeKey);
export const isAlarm = (name) => name === alarmName || name === safetyAlarm;
const enabled = (job) => !job.paused && !job.blocked;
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
export function newJob(ends, both, time, accounts, now = Date.now()) {
  const job = {
    id: crypto.randomUUID(),
    ends,
    both: !!both,
    time,
    next: nextDaily(time, now),
  };
  if (!bind(job, accounts)) throw Error("unbound");
  return job;
}
export async function execute(
  job,
  save,
  { connect = connectAccounts, run = syncDelta, clock = Date.now } = {},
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
    const result = await run(job, accounts, async () => {
      if (fenced) return;
      fenced = true;
      job.blocked = true;
      job.status = "dailyWriting";
      await save();
    });
    if (!result) {
      job.status = "dailyOffline";
      job.next = clock() + 30 * 60000;
    } else {
      job.status = "dailyDone";
      job.state = result.state;
      job.stats = result.stats;
      job.success = clock();
      job.next = nextDaily(job.time, job.success);
      job.blocked = false;
    }
    await save();
  } catch {
    job.blocked = fenced;
    job.status = fenced ? "dailyVerify" : "dailyFailed";
    job.next = clock() + 30 * 60000;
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
  const when = Math.max(now + 30000, Math.min(...active.map((j) => j.next)));
  const current = await alarms.get(alarmName);
  if (!current || Math.abs(current.scheduledTime - when) > 1000)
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
  const { action, id, time } = command;
  const job = jobs.find((j) => j.id === id);
  try {
    if (action === "tick") {
      const ready = due(jobs, Date.now());
      if (ready.length) {
        await arm(jobs);
        for (const pending of ready) await execute(pending, save);
      }
    } else if (action === "add") {
      if (!validTime(time)) return "dailyTimeError";
      const ends = command.ends;
      if (overlap(ends, jobs)) return "dailyOverlap";
      const { accounts } = await connectAccounts();
      if (!bind({ ends, both: command.both }, accounts))
        return "dailyBindError";
      jobs.push(newJob(ends, command.both, time, accounts));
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
        job.next = nextDaily(job.time);
      } else if (action === "time") {
        if (!validTime(time)) return "dailyTimeError";
        job.time = time;
        job.next = nextDaily(time);
      } else if (action === "run") {
        if (!enabled(job)) return "dailyChanged";
        await execute(job, save);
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
