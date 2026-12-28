# MusicBridge · 双账号跨重启登录 / Persistent profiles

[English](#english) · macOS · Google Chrome · Python 3.9+

## 中文

同一台 Mac 上用两份普通 Chrome 个人资料分别保留美区和国区登录。密码、Cookie、登录令牌始终由原浏览器和 Apple 管理。苹果要求的重新登录、受信任设备确认或双重认证仍需本人完成。已登录的无痕窗口不能迁移到新资料，首次请在新资料的 Apple 网页登录国区。需要普通窗口和无痕窗口模式的用户可跳过整个安装过程。

1. 下载并解压 **MusicBridge-Chrome.zip**，将原来的扩展文件就地更新，保留文件夹路径和扩展 ID。点击 Chrome 的个人资料图标，新增一份仅本机使用的个人资料。在两份资料中打开 `chrome://extensions`，开启开发者模式，从**同一份** `extension` 文件夹加载插件。原来的扩展只需重新加载。不要移除已有扩展，以免删除计划。
2. 在两边选择「连接并允许本机保存」。展开「跨重启登录 · macOS」，核对两个 Chrome ID 相同。在解压目录内执行以下命令，将 EXTENSION_ID 换成实际 ID。仅为当前 macOS 用户安装，无需 sudo。

   ```sh
   python3 macos/setup.py --install EXTENSION_ID
   ```

3. 原来有计划的美区资料点「设为美区主端」，同意本机通信，显示配对码。在另一份资料输入该码并点「连接为国区副端」，允许本机通信。只在这台 Mac 的副端使用配对码，不要发到聊天或问题报告。只支持一对资料。副端必须没有计划。
4. 两边都显示「本机已连通」代表传输正常。分别在两个普通窗口的 Apple Music 标签页登录美区和国区。回主端点「刷新连接」，确认美区与「国区 · 第二份个人资料」。如页面未就绪，等加载完再刷新。原有计划按地区、完整歌单 ID、名称和编辑权限核验，无需重建。配对模式不使用无痕标签页。跨资料操作支持读取、建歌单和追加，不支持远程删除或撤销删除。
5. Chrome 打开相应个人资料时会恢复缺失的 Apple Music 页面。若希望登录 Mac 后打开两份资料，在每份资料的 `chrome://version` 查看个人资料路径末尾的目录名。下面是示例，请替换成实际目录名。仅在下次登录 Mac 后生效。无需开启系统自动登录。

   ```sh
   python3 macos/setup.py --login Default "Profile 1"
   ```

已登录 macOS 但主动退出 Chrome 后不会反复启动。重开两个资料即可恢复。错过的定时任务合并补跑，刚启动尚未联通时，前三次连接失败约一分钟后重试。Apple 拒绝登录或歌单信息变化时不会绕过核验。上次写入未经确认的计划保持暂停。检查主端「自动同步」中的运行结果。

**隐私和卸载**　只在可信的 Mac 用户账户中配对。配对码和角色保存在两份资料的本机扩展存储中，可访问该资料的人也能看到。仅限这台电脑的用户目录中使用 Unix 套接字，握手验证配对码，不开放网络端口。程序在内存中转发歌单、歌曲元数据、曲库查询和操作结果，不保存消息日志。双方都可以「断开本端配对」并恢复原模式，已启用的计划仍可能继续运行。要停止同步请先暂停计划。切换到仅会话或停止连接也会丢弃本端配对。Chrome 的网站登录状态独立保留。在两端断开，再执行以下任一命令，退出 Chrome 以结束已运行的实例。

```sh
python3 macos/setup.py --no-login
python3 macos/setup.py --remove
```

第一条只取消下次登录时自动打开两份资料，第二条同时删除本机程序和 Chrome 注册文件。升级 Python 后若无法连接，重新运行安装命令。启用登录启动后移动或删除 Chrome 个人资料前，请先关闭登录启动，避免重新创建旧资料。

## English

Use two regular Chrome profiles on one Mac. Apple and Chrome manage the sessions. A fresh China sign-in is required because Incognito sessions do not migrate. Apple may still require reauthentication or two-factor verification. Skip setup entirely to keep the original regular and Incognito workflow.

1. Extract **MusicBridge-Chrome.zip**. Update the original folder in place and reload the extension at `chrome://extensions`. Removing it loses schedules. Create a local-only Chrome profile for China. Enable Developer mode there and load the **same** extension folder. Choose **Save on this device** in both.
2. Expand **Persistent profiles · macOS**. Verify the two extension IDs match. In the extracted folder run `python3 macos/setup.py --install EXTENSION_ID` with that ID. No sudo. Only one pair per macOS user.
3. Choose **Set up US primary** in the profile with your schedules. Grant native messaging, reveal the code and enter it only in the other local profile. Choose **Link China companion** there and allow native messaging. The companion must have no existing schedules. Keep the code private.
4. **Local link online** means transport is ready. Sign in to Apple Music in the corresponding regular tab on each side. Refresh accounts in the primary after both load. Verify **US** and **China · Second profile**. Paired mode ignores Incognito tabs. The primary can read the companion library, create playlists and append songs. Cross-profile removals are unavailable. Schedules retain their IDs, frequency and progress. Storefronts, full playlist IDs, names and permissions must still match.
5. Opening the profiles restores missing Apple Music tabs. To open both after macOS login, check the last component of Profile Path at `chrome://version` in each profile. Substitute both directory names in `python3 macos/setup.py --login Default "Profile 1"`. This takes effect next login. It does not log you in to macOS or relaunch Chrome after an intentional quit. Overdue checks catch up once, retrying the first three offline checks after about a minute. Unverified writes remain paused.

**Privacy and removal**. Use a trusted local account. Each profile stores its role and pairing code in extension local storage. Anyone with profile access may see it. The helper authenticates local connections in a private directory under your user account. It relays playlist metadata, catalog queries, song additions and results in memory. No network listener or message logs. To stop syncing, pause schedules first. Unlink on both sides to return to regular and Incognito mode. Disconnecting or switching to session mode forgets that side's pairing. These changes preserve Apple sign-ins. Run `python3 macos/setup.py --no-login` to disable launch at subsequent logins before renaming or removing profiles. Use `python3 macos/setup.py --remove` to also remove the host and Chrome registration. Quit Chrome to stop active instances. Reinstall the helper if your Python interpreter moves.

Files under `~/Library/` include `Application Support/MusicBridge/relay.py`, an empty lock directory with transient socket under `Application Support/MusicBridge/link/`, `Application Support/Google/Chrome/NativeMessagingHosts/org.musicbridge.profiles.json` and optionally `LaunchAgents/org.musicbridge.profiles.plist`.
