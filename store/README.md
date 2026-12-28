# Chrome Web Store submission • 上架清单

This directory contains public submission materials. Download **MusicBridge-Submission-Kit.zip** from the [release](https://github.com/Michael-Jiahao-Zhang/MusicBridge/releases/latest) and extract it. Only **MusicBridge-WebStore.zip** goes in the extension upload field. It has a root manifest. The other two archives are for users and maintainers.

解压上架资料包后，商店只上传 **MusicBridge-WebStore.zip**。商店包根目录直接包含 manifest.json。不要上传整个资料包或供用户手动安装的 Chrome 包。GitHub 发布不会向 Google 送审。

## Dashboard fields · 后台填写

| Field | Value |
| --- | --- |
| Home | https://michael-jiahao-zhang.github.io/MusicBridge/ |
| 中文主页 | https://michael-jiahao-zhang.github.io/MusicBridge/zh.html |
| Privacy policy | https://michael-jiahao-zhang.github.io/MusicBridge/privacy.html |
| 中文隐私政策 | https://michael-jiahao-zhang.github.io/MusicBridge/privacy-zh.html |
| Support | https://github.com/Michael-Jiahao-Zhang/MusicBridge/issues |
| Category suggestion | Entertainment → Music & Radio if offered, otherwise select the closest music or tools category |
| Price | Free |
| Language | English (default) and Simplified Chinese |
| Title and short summary | Loaded from the two manifest locale files |
| Descriptions | en/description.txt and zh-CN/description.txt |
| Screenshots | Upload each locale’s 01–05 PNGs in order at 1280 × 800 |
| Shared artwork | icon128.png from the ZIP or extension directory, small.png at 440 × 280 and marquee.png at 1400 × 560 |
| Reviewer notes | reviewer.txt. Use the private dashboard for any authorized test access |
| Suggested visibility | Private trusted testers first, then public after validation and rights review |

## Single purpose · 单一用途

Compare and maintain a user's Apple Music playlists across their own accounts and regions, including duplicate prevention, backups and optional scheduled additions.

在用户自己的 Apple Music 账号之间比较和维护歌单，包括避免重复、备份和按用户设定的计划追加歌曲。

## Permission justifications · 权限理由

- **scripting** runs bundled functions in Apple Music tabs. The main-world bridge invokes the page's existing MusicKit session. A separate isolated script interacts with playlist rows for user-confirmed removals. No code is downloaded by the extension.
- `https://music.apple.com/*` restricts tab discovery and the above scripts to the Apple Music web player. This is required for playlist metadata, catalog queries, verification, explicitly approved changes and optional scheduled checks. No access to other browsing sites is requested.
- **storage** remembers language and consent. Session storage holds temporary pairs, backups and pending receipts. Optional local storage persists pairs and schedules including retry progress. Persistent backup history uses extension IndexedDB.
- **nativeMessaging** is optional. A separately installed macOS helper links two consenting Chrome profiles on the same Mac for playlist requests. The pairing code stays in local extension storage. No Apple credentials are transferred.
- **alarms** wakes the worker for explicitly enabled local schedules, catch-up checks and retries. Schedules start disabled.
- **Incognito** is optional and user-granted in Chrome. Spanning mode lets one dashboard compare two separately signed-in windows. An export and import path is available.
- **Remote code**. The extension packages its logic and OpenCC tables, without remote script tags, dynamic code downloads or eval. It calls the existing page's MusicKit object. Explain this dependency explicitly in review. See [integration notes](APPLE.md).

## Data disclosures · 数据披露

Treat playlist names, IDs, track metadata, search terms and selected playlist page content as **Website content**. Apple receives relevant queries and approved mutations. An account's source metadata can be queried through the other account. No developer backend, ad network, data sale, unrelated data use or lending use. If the live form includes other categories, reconcile their definitions against actual data flows before certification. MusicBridge uses current tab URLs only to select the player and locate the intended playlist. It does not collect a browsing history, intercept passwords or export authentication tokens. Specify the signed-in status check and the use of user-selected snapshots. Review the privacy policy and [Limited Use rules](https://developer.chrome.com/docs/webstore/program-policies/limited-use) before the publisher signs the declarations.

歌单名称、ID、歌曲、查询词和所选网页内容按网站内容披露。明确说明 Apple 接收查询和授权变更、跨账号匹配、无痕数据保留及删除方式。提交者需结合控制台实际选项复核数据分类，亲自核实用途声明、开发者身份和适用的经营者信息。不要提供真实个人账号的密码或双重认证信息。

## Release checks · 提交前

1. Resolve the [Apple distribution questions](APPLE.md). Confirm a publisher account with two-step verification, registration, contact email and applicable identity and distribution declarations. No store ID or credentials are needed for GitHub packaging.
2. Verify the public policy and support links. Recheck [current listing requirements](https://developer.chrome.com/docs/webstore/cws-dashboard-listing), [image rules](https://developer.chrome.com/docs/webstore/images), [privacy fields](https://developer.chrome.com/docs/webstore/cws-dashboard-privacy) and [review instructions](https://developer.chrome.com/docs/webstore/cws-dashboard-test-instructions).
3. Upload the store ZIP in the [developer dashboard](https://chrome.google.com/webstore/devconsole), fill both locales, review disclosures and choose authorized distribution. Submit only after publisher sign-off. A store installation uses its own extension storage. Export needed backups before migrating. Disable overlapping schedules in the unpacked extension to avoid duplicate writers.
4. Run `npm test`, browser tests per README, and `npm run package` on any change. Update the version and RELEASE.md before tagging. The tag workflow publishes GitHub assets only.
