chrome.action.onClicked.addListener(async () => {
  const url = chrome.runtime.getURL("index.html");
  const [tab] = await chrome.tabs.query({ url });
  if (tab) {
    await chrome.windows.update(tab.windowId, { focused: true });
    await chrome.tabs.update(tab.id, { active: true });
  } else await chrome.tabs.create({ url });
});
