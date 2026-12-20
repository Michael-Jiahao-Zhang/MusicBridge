import { tr } from "./i18n.mjs";
import {
  endpoints,
  isJobUpdate,
  listJobs,
  overlap,
  validTime,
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
  const date = (ms) =>
    new Date(ms).toLocaleString(document.documentElement.lang, {
      dateStyle: "short",
      timeStyle: "short",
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
        ? { action, ends: job.ends, both: job.both, time: job.time }
        : { action, id: job.id, checked: action === "resume" && !!job.blocked };
    $("dailyTitle").textContent = tr(key);
    $("dailyOK").textContent = tr(key);
    $("dailyNote").textContent = tr(note);
    $("dailyTarget").textContent = label(job) + " · " + job.time;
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
      time = $("dailyTime").value;
    if (!job || !validTime(time)) {
      notice("dailyTimeError", true);
      return;
    }
    confirmAction({ ...job, time }, "add", "dailyAdd", "dailyConsent");
  };
  function card(job) {
    const row = node("article", null, "versionRow");
    row.append(node("strong", label(job)));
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
    const input = node("input");
    input.type = "time";
    input.value = job.time;
    input.ariaLabel = tr("dailyTime");
    const update = button(tr("dailyUpdate"), () => {
      if (!validTime(input.value)) return notice("dailyTimeError", true);
      send({ action: "time", id: job.id, time: input.value });
    });
    controls.append(input, update);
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
    $("dailyTime").disabled = $("addDaily").disabled = !pair || clash;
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
