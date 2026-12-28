import { dispatch, isAlarm } from "./scheduler.mjs";

import {
  startLink,
  restorePage,
  reconfigure,
  handleProfile,
  linkAlarm,
} from "./profiles.mjs";
import { profileKey, choiceKey } from "./privacy.mjs";

function restore() {
  startLink().catch(() => {});
  restorePage().catch(() => {});
}
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && (profileKey in changes || choiceKey in changes))
    reconfigure().catch(() => {});
});
chrome.permissions.onRemoved.addListener(() => reconfigure().catch(() => {}));
chrome.permissions.onAdded.addListener(() => startLink().catch(() => {}));
chrome.action.onClicked.addListener(async () => {
  const url = chrome.runtime.getURL("index.html");
  const [tab] = await chrome.tabs.query({ url });
  if (tab) {
    await chrome.windows.update(tab.windowId, { focused: true });
    await chrome.tabs.update(tab.id, { active: true });
  } else await chrome.tabs.create({ url });
});

let ticking;
function tick() {
  ticking ??= dispatch({ action: "tick" })
    .catch(() => {})
    .finally(() => {
      ticking = undefined;
    });
  return ticking;
}
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === linkAlarm) startLink().catch(() => {});
  if (isAlarm(alarm.name)) tick();
});
chrome.runtime.onStartup.addListener(() => {
  restore();
  tick();
});
chrome.runtime.onInstalled.addListener(() => {
  restore();
  tick();
});
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (
    sender.id !== chrome.runtime.id ||
    sender.url !== chrome.runtime.getURL("index.html")
  )
    return;
  if (message?.type === "profile") {
    handleProfile(message).then(respond, () => respond({ ok: false }));
    return true;
  }
  if (message?.type !== "daily") return;
  Promise.resolve(ticking)
    .then(() => dispatch(message))
    .then(respond, () => respond("dailyError"));
  return true;
});
startLink().catch(() => {});
// Rebuild missing alarms on worker startup, even on older Chrome releases.
tick();
