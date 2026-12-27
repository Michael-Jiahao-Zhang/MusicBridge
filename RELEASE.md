## MusicBridge v0.8.0 · 自定义同步频率

- 每对歌单可选每天固定时间、每 30 秒检查，或每 1 至 1440 分钟检查。旧版的每日计划保持原频率。更改频率不清除已同步记录。
- 间隔模式优先处理新增歌曲。未匹配歌曲至少间隔 6 小时重查，可点「立即运行」提前重试。断线时会逐步降低重试频率。
- 接近实时模式依赖轮询，Chrome、休眠或 Apple 资料库延迟都可能影响实际时间。请保持 Chrome 和两个已登录的 Apple Music 网页开启。无新增权限。

## Custom sync frequency

- Set a daily time, 30-second polling or a custom 1–1440 minute interval per playlist pair. Existing daily schedules stay daily. Edits preserve sync progress.
- Interval checks prioritize additions. Unresolved tracks wait at least 6 hours between automatic retries. Run now checks sooner. Connection failures back off automatically.
- Keep Chrome running with both Apple Music tabs signed in. Polling can be delayed by Chrome, sleep or Apple library updates. No additional permissions.

Use **MusicBridge-Chrome.zip** for unpacked installation. The other two archives are for store preparation. No Chrome Web Store submission.

[Website](https://michael-jiahao-zhang.github.io/MusicBridge/) · [中文官网](https://michael-jiahao-zhang.github.io/MusicBridge/zh.html) · [Privacy](https://michael-jiahao-zhang.github.io/MusicBridge/privacy.html)
