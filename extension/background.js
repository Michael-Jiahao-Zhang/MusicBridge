import { dispatch, isAlarm } from "./scheduler.mjs";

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
  if (isAlarm(alarm.name)) tick();
});
chrome.runtime.onStartup.addListener(tick);
chrome.runtime.onInstalled.addListener(tick);
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (
    sender.id !== chrome.runtime.id ||
    sender.url !== chrome.runtime.getURL("index.html") ||
    message?.type !== "daily"
  )
    return;
  Promise.resolve(ticking)
    .then(() => dispatch(message))
    .then(respond, () => respond("dailyError"));
  return true;
});
// Rebuild missing alarms on worker startup, even on older Chrome releases.
tick();
