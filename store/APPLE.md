# Apple Music integration review · 接入评估

**Status • unresolved distribution risk.** The extension is technically packaged for Chrome. Neither Apple authorization for this integration nor a Chrome Web Store decision has been obtained. No store submission is part of the GitHub release.

## Current implementation

- `extension/apple.mjs` injects the packaged `inApple` function into the main world of a music.apple.com tab. It calls the website's existing MusicKit instance with a restricted set of API paths. Authorization stays in the page. The code obtains storefront, playlist and catalog data and can create or append to playlists.
- `extension/cleanup.mjs` uses isolated-world page controls to remove chosen playlist rows after confirmation. Automatic schedules never remove tracks. Page structure and localized menu labels can change.
- `extension/scheduler.mjs` uses both signed-in tabs for opt-in jobs. Catalog and account calls can include metadata from the other account. This is a dependency on Apple's web player. The extension does not have an independently issued Apple developer token or MusicKit app registration.

## Decision before public distribution

Read the applicable [US Apple Media Services terms](https://www.apple.com/legal/internet-services/itunes/us/terms.html) and [mainland China terms](https://www.apple.com/legal/internet-services/itunes/cn/terms.html). They restrict automated scraping, copying, analysis and monitoring. Do not assume a subscriber's permission alone authorizes distribution of this website integration. Confirm permitted use of page sessions, automated checks, menu automation, metadata persistence and cross-account transfer with Apple or qualified counsel. Avoid any claim of endorsement or access beyond each storefront's catalog.

The [official MusicKit and Apple Music API route](https://developer.apple.com/musickit/) supports user-authorized playlist operations. Assess a registered media identifier, secure developer-token signing outside the extension and separate user authorization for each account. Do not bundle a signing key, copy webpage tokens or load a remote SDK into extension pages. Validate account isolation, token lifecycle, rate limits, playlist creation, additions and region-specific availability. Check whether supported operations cover each removal and restore flow. Disable unsupported actions in any replacement build. A hosted service would change the privacy and security model and would require updated disclosures and review.

See [Chrome MV3 requirements](https://developer.chrome.com/docs/webstore/program-policies/mv3-requirements) and [Incognito handling](https://developer.chrome.com/docs/extensions/develop/security-privacy/user-privacy). Review the existing MusicKit call as a dependency with the store. No extension script is fetched from a server. No store approval is assumed.

## 中文结论

当前版本通过 Apple Music 网页已有的 MusicKit 会话查询和写入，整理重复还需要操作网页菜单。用户允许使用账号与 Apple 是否许可第三方以这种方式公开分发是两个问题。美区和国区条款均涉及自动化抓取、复制、分析与监控限制。正式送审前应核实网页会话、定时查询、跨账号传递元数据、保存期限和菜单操作的许可范围，并向 Google 说明调用网页对象的方式。

如改走官方接入，应注册媒体标识、安全签发开发者令牌、让两个账号分别授权，并逐项测试创建、追加、移出与恢复。私钥不能放进扩展。若增加签发服务，需要重新审核隐私政策、权限与数据流。目前没有申请 Apple 开发者凭据或部署令牌服务。
