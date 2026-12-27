import { tr } from "./i18n.mjs";
import {
  endpoints,
  isJobUpdate,
  listJobs,
  overlap,
  validTime,
  validInterval,
} from "./scheduler.mjs";

export function setupDaily({
  $,
  area,
  node,
  button,
  invalidate,
  task,
  selection,
  durable,
}) {
  let pending,
    revision = 0;
  const label = ({ ends, both }) =>
    ends
      .map((e) => area(e.sf) + " · " + e.name + " (" + e.pid.slice(-5) + ")")
      .join(both ? " ⇄ " : " → ");
  const preset = [0, 30, 60, 300, 900, 1800, 3600];
  const frequency = ({ intervalSeconds: s, time }) =>
    s === 30
      ? tr("nearLive")
      : s === 60
        ? tr("oneMinute")
        : s
          ? tr("minutesEvery", s / 60)
          : tr("dailyTime") + " " + time;
  function timing(container, config = {}, isNew = false) {
    const { time = "09:00", intervalSeconds = 0 } = config;
    const select = node("select");
    select.ariaLabel = tr("frequency");
    for (const seconds of preset)
      select.add(
        new Option(
          seconds ? frequency({ intervalSeconds: seconds }) : tr("dailyTime"),
          String(seconds),
        ),
      );
    select.add(new Option(tr("customInterval"), "custom"));
    select.value = preset.includes(intervalSeconds)
      ? String(intervalSeconds)
      : "custom";
    const clock = node("input");
    clock.type = "time";
    clock.value = time;
    clock.ariaLabel = tr("dailyTime");
    const minutes = node("input");
    minutes.type = "number";
    minutes.min = "1";
    minutes.max = "1440";
    minutes.step = "1";
    minutes.ariaLabel = tr("customMinutes");
    minutes.value = String(
      config.minutes ?? (intervalSeconds >= 60 ? intervalSeconds / 60 : 10),
    );
    const custom = node("label");
    custom.append(minutes, node("span", tr("minuteUnit")));
    const toggle = () => {
      clock.hidden = select.value !== "0";
      custom.hidden = select.value !== "custom";
    };
    select.onchange = toggle;
    if (isNew) {
      select.id = "frequency";
      clock.id = "dailyTime";
      minutes.id = "customMinutes";
    }
    container.replaceChildren(select, clock, custom);
    toggle();
    return () => {
      const intervalSeconds =
        select.value === "custom"
          ? minutes.valueAsNumber * 60
          : Number(select.value);
      if (
        !validInterval(intervalSeconds) ||
        (!custom.hidden && !minutes.checkValidity())
      )
        return null;
      const time = clock.hidden ? "09:00" : clock.value;
      return validTime(time) ? { intervalSeconds, time } : null;
    };
  }
  let newTiming;
  const date = (ms) =>
    new Date(ms).toLocaleString(document.documentElement.lang, {
      dateStyle: "short",
      timeStyle: "medium",
    });
  const notice = (key, error = false) => {
    $("dailyStatus").textContent = key ? tr(key) : "";
    $("dailyStatus").classList.toggle("error", error);
  };
  const current = () => {
    const { a, b, left, right, both } = selection();
    if (
      !a ||
      a.snapshot ||
      !b ||
      !left ||
      !right?.editable ||
      (both && !left.editable)
    )
      return null;
    return { ends: endpoints(a, b, left, right), both };
  };
  const send = (command) =>
    task(async () => {
      notice(command.action === "run" ? "dailyRunning" : "");
      try {
        const result = await chrome.runtime.sendMessage({
          type: "daily",
          ...command,
        });
        notice(
          result || "dailyError",
          !["dailySaved", "dailyDone"].includes(result),
        );
      } catch {
        notice("dailyError", true);
      }
      await render();
    });
  function confirmAction(job, action, key, note) {
    pending =
      action === "add"
        ? {
            action,
            ends: job.ends,
            both: job.both,
            time: job.time,
            intervalSeconds: job.intervalSeconds,
          }
        : action === "time"
          ? {
              action,
              id: job.id,
              time: job.time,
              intervalSeconds: job.intervalSeconds,
            }
          : {
              action,
              id: job.id,
              checked: action === "resume" && !!job.blocked,
            };
    $("dailyTitle").textContent = tr(key);
    $("dailyOK").textContent = tr(key);
    $("dailyNote").textContent = tr(note);
    $("dailyTarget").textContent = label(job) + " · " + frequency(job);
    $("dailyPrivacy").hidden = action === "remove";
    $("dailyConfirm").returnValue = "cancel";
    $("dailyConfirm").showModal();
  }
  $("dailyConfirm").onclose = () => {
    const command = pending;
    pending = null;
    if (command && $("dailyConfirm").returnValue === "ok") send(command);
  };
  $("addDaily").onclick = () => {
    const job = current(),
      schedule = newTiming();
    if (!job || !schedule) {
      notice("dailyTimeError", true);
      return;
    }
    confirmAction({ ...job, ...schedule }, "add", "dailyAdd", "dailyConsent");
  };
  function card(job) {
    const row = node("article", null, "versionRow");
    row.append(node("strong", label(job) + " · " + frequency(job)));
    if (["dailyWriting", "dailyRunning"].includes(job.status)) {
      row.append(node("p", tr(job.status)));
      return row;
    }
    const state = job.blocked
      ? "dailyVerify"
      : job.paused
        ? "dailyPaused"
        : job.status || "dailyPlanned";
    row.append(node("p", tr(state), job.blocked ? "error" : ""));
    if (!job.paused && !job.blocked)
      row.append(node("small", tr("dailyNext", date(job.next))));
    if (job.last) row.append(node("small", tr("dailyLast", date(job.last))));
    if (job.stats)
      row.append(
        node(
          "small",
          tr(
            "dailyStats",
            date(job.success),
            job.stats.fresh,
            job.stats.retried,
            job.stats.added,
          ),
        ),
      );
    const queue =
      job.state?.flatMap((state, i) =>
        state.pending.map((t) => ({ ...t, sf: job.ends[1 - i].sf })),
      ) || [];
    if (queue.length) {
      const details = node("details");
      details.append(node("summary", tr("dailyQueue", queue.length)));
      for (const t of queue)
        details.append(
          node(
            "small",
            area(t.sf) +
              " · " +
              [t.name, t.artist, tr(t.reason)].filter(Boolean).join(" · "),
          ),
        );
      row.append(details);
    }
    const controls = node("div", null, "tools");
    const editor = node("div", null, "timing");
    const value = timing(editor, job);
    const update = button(tr("dailyUpdate"), () => {
      const schedule = value();
      if (!schedule) return notice("dailyTimeError", true);
      confirmAction(
        { ...job, ...schedule },
        "time",
        "dailyUpdate",
        "changeTiming",
      );
    });
    controls.append(editor, update);
    if (job.blocked || job.paused) {
      controls.append(
        button(tr("dailyResume"), () =>
          confirmAction(
            job,
            "resume",
            "dailyResume",
            job.blocked ? "dailyCheck" : "dailyConsent",
          ),
        ),
      );
    } else {
      controls.append(
        button(tr("dailyNow"), () =>
          confirmAction(job, "run", "dailyNow", "dailyConsent"),
        ),
        button(tr("dailyPause"), () => send({ action: "pause", id: job.id })),
      );
    }
    controls.append(
      button(
        tr("dailyRemove"),
        () => confirmAction(job, "remove", "dailyRemove", "dailyForget"),
        "link",
      ),
    );
    row.append(controls);
    return row;
  }
  async function render() {
    const n = ++revision;
    const jobs = durable ? await listJobs() : [];
    if (n !== revision) return;
    $("daily").textContent =
      tr("daily") + (jobs.length ? " · " + jobs.length : "");
    if ($("dailyPanel").hidden) return;
    const pair = durable ? current() : null;
    const clash = !!pair && overlap(pair.ends, jobs);
    $("dailyPair").textContent = pair
      ? label(pair)
      : tr(durable ? "dailyChoose" : "localRequired");
    newTiming = timing($("newTiming"), newTiming?.() || {}, true);
    for (const control of $("newTiming").querySelectorAll("input,select"))
      control.disabled = !pair || clash;
    $("addDaily").disabled = !pair || clash;
    $("dailySetup").querySelector("small").textContent = tr(
      clash ? "dailyOverlap" : "dailyScope",
    );
    $("dailyJobs").replaceChildren(...jobs.map(card));
    if (!jobs.length) $("dailyJobs").append(node("p", tr("dailyEmpty")));
  }
  $("daily").onclick = () =>
    task(async () => {
      invalidate();
      $("dailyPanel").hidden = false;
      notice("");
      await render();
      $("dailyPanel").scrollIntoView({ block: "nearest" });
    });
  $("closeDaily").onclick = invalidate;
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && isJobUpdate(changes))
      render().catch(() => notice("dailyError", true));
  });
  render().catch(() => notice("dailyError", true));
  return { render };
}
