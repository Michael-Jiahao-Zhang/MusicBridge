# MusicBridge

**English** · [简体中文](README.zh-CN.md) · [Download for Chrome](https://github.com/Michael-Jiahao-Zhang/MusicBridge/releases/latest/download/MusicBridge-Chrome.zip) · [Website](https://michael-jiahao-zhang.github.io/MusicBridge/) · [Privacy](https://michael-jiahao-zhang.github.io/MusicBridge/privacy.html)

MusicBridge is a free, open-source Chrome extension for syncing playlists between two Apple Music accounts, including the US and China storefronts. Preview what each account is missing, select the tracks you want, and confirm a one-way sync or two-way merge. You can also review duplicate recordings and pick which version to keep.

The extension runs locally. It uses your Apple Music web sessions and requires no separate server, developer key, Spotify account or build step. Both accounts need access to their own Apple Music libraries.

![Two-way preview for Night Drive, a fictional playlist in two regions](docs/preview-en.png)

## First connection and upgrades

Try the offline demo without signing in. Connect for one session to keep manual backups and pairs in memory until Chrome exits or the extension reloads. Choose local storage for persistent backups and optional scheduled sync. Verify pending writes before upgrading. Upgrades from v0.7.0 or v0.8.0 preserve existing daily schedules and their state. If coming from an older release, select local storage and resume any paused schedules individually.

Both modes can include Incognito playlist data. Closing an Incognito window alone does not erase it. Use **Data & privacy** to disconnect, switch modes or clear both stores. Switching leaves previous records in place. Resolve pending writes before clearing. Apple Music changes and exported files remain. References to persistent playlist history below apply to local mode.

Matching uses the source recording as the reference. Inspect artist, album, runtime and available ISRC and catalog ID when choosing a version. A different candidate artist is flagged. Metadata search leaves conflicting ISRCs for manual review even when titles and artists match.

## Keep both sign-ins after restart

On macOS, [pair two regular Chrome profiles](macos/README.md#english) to restore Apple Music tabs on startup. The optional helper uses native messaging and Python 3.9+. You can also open both profiles after macOS login. Apple may require verification. Use the steps below for the original setup without a helper.

## Quick start

1. [Download the extension](https://github.com/Michael-Jiahao-Zhang/MusicBridge/releases/latest/download/MusicBridge-Chrome.zip), unzip it to a permanent location and open `chrome://extensions` in desktop Chrome. Enable **Developer mode**, click **Load unpacked** and select the **extension** folder that contains `manifest.json`. Keep the folder in place.
2. Open MusicBridge’s **Details** and turn on **Allow in Incognito** to work with both accounts at once. Reopen MusicBridge from the toolbar if its tab closes. For a read-only demo, click **Try US → China** or **Try China → US** to compare 30 public chart entries with an empty playlist.
3. Sign in to [Apple Music](https://music.apple.com/) in a regular window for one account and in an Incognito window for the other. Enter login details only on Apple’s website. Keep both tabs open. Click **Refresh accounts**. Each account determines its own region.
4. Select a source playlist in **A** and a destination in **B**. MusicBridge preselects a unique editable playlist with the same name when possible. You can also choose **New playlist**. Choose two editable playlists to enable **Two-way merge**.
5. Click **Preview changes**. Review versions and deselect unwanted tracks. For a small first run, use **Select first 3**. Click **Review additions** and check the regions, names and counts before **Start sync**.
6. Keep the tabs open until MusicBridge verifies the additions. Preview again to see the added tracks under **Already present**.

The top-right language menu switches between English and 简体中文 and remembers your choice. Chinese browser locales start in Simplified Chinese. Other locales start in English. The switch preserves selections and leaves song names, artist names and playlist names as Apple supplied them.

## Automatic sync and retries

Automatic sync is off by default. When upgrading, replace the files in the existing extension folder, then click **Reload** at `chrome://extensions`. Only the optional two-profile mode requests native messaging in v0.9.0.

| Frequency | How it works |
| --- | --- |
| Every day | Runs at a local wall-clock time. Older daily schedules stay daily. |
| Every 30 seconds | Near real-time polling. Chrome or Apple may delay a check. Higher traffic and battery use. |
| Interval | Presets of 1, 5, 15, 30 or 60 minutes, or any whole number from 1 to 1440 minutes. |

Intervals start after the previous check finishes. **Update schedule** changes the frequency and restarts the timer while retaining progress, direction and pause status. A 1440-minute interval is elapsed time, so choose Every day for a fixed local time. Interval jobs check additions each time but defer each unresolved song for at least 6 hours. **Run now** bypasses that wait. Daily jobs retry at each run. The extension polls both playlists and does not receive push notifications.

1. Select two existing playlists. Check **Two-way merge** for both directions or leave it unchecked for A → B. Open **Automatic sync**, choose a time or interval, then confirm **Enable automatic sync**. Repeat for each separate pair. Each playlist can belong to one schedule.
2. Choose **Run now** to start immediately or wait for the scheduled time. Enabling a schedule authorizes future additions without a preview. The first run compares the whole pair, including songs omitted in earlier manual previews.
3. Later runs read both lists to detect changes. Only new source songs and unresolved songs still present in the source enter matching. Reordering or repeating an entry does not make it new. Removing a synced song on one side does not delete the other copy or trigger a refill from an unchanged source. Manual preview still compares everything.
4. The retry queue lists songs by destination and reason. A run adds only playable matches supported by catalog ID, Apple equivalence or ISRC. Suggestions based on metadata alone require manual review. A song may remain unavailable indefinitely. Each write is backed up and verified. If a write cannot be confirmed, check Apple Music and **Backups and history** before resuming.

Keep Chrome running with both Apple Music tabs signed in. The dashboard can be closed. [Chrome alarms](https://developer.chrome.com/docs/extensions/reference/api/alarms) may run late. An overdue schedule runs once on wake or restart. A missing session, renamed playlist or read failure defers a daily check for 30 minutes. Interval schedules retry after 1, 2, 4, 8, 16 and then 30 minutes until recovery. Reconnect the original tabs or recreate a renamed pair.

**Pause** keeps progress. **Remove schedule** clears the schedule, baseline and queue while leaving playlists and backups intact. Creating it again starts a full comparison. Schedules in `storage.local` include window types, regions, playlist names and IDs, track identifiers, retry metadata and run status. These persist in your Chrome profile even after closing Incognito windows.

![Automatic sync status and retry queue for a fictional playlist](docs/daily-en.png)

## Smart matching and batch sync

- Choose two playlists and select **Remember pair** to link different names. **Forget pair** removes the override. Otherwise, names that are unique after case, spacing, punctuation and Chinese script normalization pair automatically. Review the short playlist IDs before writing.
- Set **Two-way merge** for the desired direction, open **Batch sync**, select pairs and preview. Two-way mode only includes editable pairs. Check each playlist and direction in the summary. Changes are verified separately. If a later write stops, previously verified changes remain.
- When identifiers fail, MusicBridge queries Apple for translated titles and artist credits, searches using title variants and compares recording IDs, artist IDs, album, duration, rating and version markers. A unique, close metadata match with the same artist ID can be preselected. A title alone never authorizes a match. Inspect warnings before choosing a different artist or recording. Search results are limited and may miss releases.

## How sync works

- **Manual sync** appends missing songs in source order. It keeps existing tracks and their order. Removing a song from one side can make it eligible for addition again. Two-way sync runs sequentially, so a successful first direction stays in place if the second fails.
- **Matching** uses catalog IDs, Apple’s cross-region equivalents and recording codes (ISRCs). It cross-checks matches in reverse. When title, artist, version markers and content rating agree and durations differ by at most three seconds, it skips similar recordings by default, even across albums. Metadata can be incomplete or misleading.
- **Unmatched tracks** can be searched manually. Try another spelling or a translated title. Compare artist, album, duration and version. Local tracks may lack a catalog ID. Music videos and other unsupported items are skipped. An unmatched result alone cannot establish availability in a region.
- **One account at a time** is possible with **Export snapshot**. Switch accounts, refresh and import the JSON file for one-way sync. Export a fresh snapshot for each run. **Export report** records a preview, separate from the result of a write.
- **Interrupted sync** requires checking Apple Music first. Batches contain up to 50 songs. MusicBridge reads the destination back and never automatically retries a write. Wait for the library to update, refresh and preview again. Use **Help → Clear pending records** only after checking for duplicate risk. Browser restarts and extension reloads clear pending records.

## Choose which version to keep

Cleanup counts identical catalog tracks, recordings with matching ISRCs and compatible version, rating and duration, and groups that need review. Text matching handles script variants, character width, case, spaces and punctuation. A group containing a text-only match stays in review. Popularity helps choose what to keep and does not prove recording identity.

Select an editable playlist in A and click **Find duplicates**. Cleanup changes A only. If B is a playlist with the same name, it can help identify songs with different regional titles.

| Rule | Behavior |
| --- | --- |
| Most popular | Recommends the highest-ranked catalog ID already in the group using the artist’s top 100 songs for this region. If none ranks, the group is skipped. Identical catalog IDs default to the first entry. |
| First in playlist | Keeps the earliest position in the current playlist order. |
| Choose for each group | Starts with all groups skipped. Select individual versions to keep. |

You can override any recommendation. Changing the rule resets your choices. Rankings can differ between regions and do not provide per-version play counts. Cleanup skips ambiguous groups and entries without verifiable IDs. It does not replace a single song with a different release.

Use **Review removals** to check the list before confirming. MusicBridge opens the Apple Music playlist page and uses its **Remove from Playlist** command. Songs remain in your library. Leave the new tab untouched. MusicBridge checks the track order before and after each removal and stops if it cannot verify an action. Completed removals are not rolled back. Scan again when finished. Swap A and B to review the other account.

## Backups and history

Before modifying a playlist, MusicBridge saves a local version with the original track order and planned changes. If saving fails, the write stops. **Backups and history** includes one entry per destination, even in a batch. Changes made before v0.5.0 have no automatic backups.

| Action | Result |
| --- | --- |
| Undo a verified sync | Removes the exact added suffix in reverse order. A newly created playlist remains empty. |
| Undo verified duplicate cleanup | Appends the removed entries, including repeated versions, to the end. |
| Restore as copy | Creates a new playlist from the original catalog IDs, preserving order and repeats. Leaves the current playlist alone. |
| Export snapshot | Saves the previous track list as a local JSON file. This is also available when a full copy cannot be made. |

Review the entries and confirm. Use the same account and window type. An in-place undo requires an unchanged playlist ID, region, name and track sequence and the original editing permission. A different device editing the playlist can block rollback. If a write is interrupted, partial changes may remain. Check Apple Music before trying again. Unverified operations cannot be undone directly. Missing catalog IDs, unavailable recordings or changes to Apple's menu can prevent a restore.

**Local privacy** — In local mode, backups include track metadata from regular and Incognito windows and persist in this Chrome profile’s extension IndexedDB after windows close. Anyone with access to the profile can view them. Use **Delete local record** to remove individual entries. Export anything you want to keep before removing the extension or clearing its storage.

## Privacy and permissions

- Chrome grants scripting access to `https://music.apple.com/*`. Apple receives the necessary catalog lookups, search terms and playlist requests. MusicBridge does not read passwords, cookies or tokens, copy audio, or send data to a third-party server.
- `storage.local` saves your interface language and explicitly remembered pairs of region and playlist IDs. `storage.session` temporarily holds metadata for unconfirmed sync batches and session-only pairs and backups. Both windows share a dashboard. Close the dashboard as well as the Incognito window to clear the live preview. Local backups remain. Keep exported snapshots and reports private.
- Removing the extension leaves downloaded files and Apple Music changes intact. MusicBridge is an independent project. Changes to Apple Music’s web interface or MusicKit can affect compatibility.

## Development

Run `npm test` with Node.js 20+ for dependency-free unit tests. Chrome loads the extension directly. After editing files, reload the extension at `chrome://extensions`.

The optional browser tests require `playwright-core` and a Chrome for Testing binary that supports unpacked extensions. Set `CHROME_BIN` to the executable path and run `node tests/cleanup.browser.cjs` and `node tests/daily.browser.cjs`. Each uses a temporary profile and mock playlists without signing in. The daily test allows Incognito access in that profile and waits for a real Chrome alarm with the dashboard closed.

- `extension/scheduler.mjs` manages alarms and saved schedules. `extension/delta.mjs` selects additions, verifies writes and maintains retry queues.
- `extension/app.mjs` manages previews, choices and confirmations.
- `extension/smart.mjs` and `extension/pairs.mjs` rank search results and pair playlists.
- `extension/history.mjs` manages local backups and guarded restores.
- `extension/engine.mjs` matches recordings and verifies sync batches.
- `extension/apple.mjs` handles MusicKit calls and pagination.
- `extension/cleanup.mjs` groups duplicates, ranks versions and verifies removals.
- `extension/messages.mjs` and `extension/i18n.mjs` contain translations and language switching. Chrome uses `extension/_locales/` for the extension name and toolbar.

Apple references include [catalog equivalents](https://developer.apple.com/documentation/applemusicapi/get-equivalent-ids-for-the-albums-3ce20), [ISRC lookup](https://developer.apple.com/documentation/applemusicapi/get-multiple-catalog-songs-by-isrc), [artist rankings](https://developer.apple.com/documentation/applemusicapi/artists/views-data.dictionary), [playlist creation](https://developer.apple.com/documentation/applemusicapi/create-a-new-library-playlist) and [adding tracks](https://developer.apple.com/documentation/applemusicapi/add-tracks-to-a-library-playlist).

[MIT License](LICENSE) · Offline character tables from opencc-js 1.4.2 are distributed under the [third-party terms](extension/vendor/THIRD_PARTY_LICENSES.md).

## Packaging and store preparation

With the same browser prerequisites, run `node tests/privacy.browser.cjs` to check consent, isolation and deletion. Use Python 3.9+ and `npm run package` for the unpacked install, store upload and submission kit ZIPs. Pushing a matching version tag publishes GitHub release assets. No workflow submits to Google. Read the [publisher checklist](store/README.md) and [Apple integration review](store/APPLE.md).
