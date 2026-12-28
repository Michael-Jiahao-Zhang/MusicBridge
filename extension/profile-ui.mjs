import { profile, permission, validCode } from "./profiles.mjs";
import { profileKey, writeLock, persistent, scheduleKey } from "./privacy.mjs";
import { tr } from "./i18n.mjs";

export async function setupProfiles($, mode) {
  if (mode !== "local") return null;
  const config = await profile();
  $("profiles").hidden = false;
  $("profileId").textContent = chrome.runtime.id;
  $("pairSetup").hidden = !!config;
  $("linkActive").hidden = !config;
  $("showCode").hidden = config?.role !== "main";
  $("linkCode").hidden = true;
  const error = (key) => {
    $("linkError").textContent = tr(key);
  };
  const change = async (next) => {
    try {
      if (next && !(await chrome.permissions.request(permission)))
        return error("linkPermission");
      await navigator.locks.request(
        writeLock,
        { ifAvailable: true },
        async (lock) => {
          if (!lock) return error("syncBusy");
          if (!(await persistent()) || (await profile())?.code !== config?.code)
            return error("linkRefresh");
          const jobs =
            (await chrome.storage.local.get(scheduleKey))[scheduleKey] || [];
          if (next?.role === "peer" && jobs.length) return error("peerJobs");
          if (next) await chrome.storage.local.set({ [profileKey]: next });
          else {
            await chrome.storage.local.remove([profileKey]);
            await chrome.permissions.remove(permission);
          }
          location.reload();
        },
      );
    } catch {
      error("linkPermission");
    }
  };
  $("beMain").onclick = () =>
    change({ role: "main", code: crypto.randomUUID().replaceAll("-", "") });
  $("bePeer").onclick = () => {
    const code = $("pairCode").value.trim().toLowerCase();
    if (!validCode(code)) return error("badPairCode");
    change({ role: "peer", code });
  };
  if (!config) return null;
  $("setup").hidden = true;
  $("unlink").onclick = () => change(null);
  $("profiles").open = true;
  $("linkRole").textContent = tr(
    config.role === "main" ? "linkMain" : "linkPeer",
  );
  $("showCode").onclick = () => {
    const field = $("linkCode");
    field.hidden = !field.hidden;
    field.value = field.hidden ? "" : config.code;
    if (!field.hidden) field.select();
  };
  const update = async (action) => {
    const status = await chrome.runtime
      .sendMessage({ type: "profile", action })
      .catch(() => null);
    $("linkState").textContent = tr(
      {
        online: "linkOnline",
        waiting: "linkWaiting",
        permission: "linkPermission",
      }[status?.link] || "linkUnavailable",
    );
  };
  $("openPage").onclick = async () => {
    await update("open");
  };
  await update("status");
  setInterval(() => {
    if (!document.hidden) update("status");
  }, 4000);
  return config.role;
}
