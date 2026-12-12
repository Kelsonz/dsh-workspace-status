# Workspace status · 工作区状态

给 DeepSeek Harness Web UI 侧边栏里的**工作区文件夹行**加上会话状态徽标。多个会话同时进行、工作区分组被折叠时，也能一眼看出哪个文件夹正在跑、有几个在跑，以及是否有会话在等你处理。

A DeepSeek Harness Web UI plugin that adds a live session-activity badge to each sidebar Workspace folder row, so folded Workspace groups still reveal which folders are busy and how many sessions are running or waiting for you.

## 功能

每个有活动会话的工作区文件夹行（含「未分组」行）右侧会出现一个小徽标：

| 徽标 | 含义 |
| --- | --- |
| 转圈图标 + 数字 | 该工作区有 N 个会话正在运行（含后台子代理正在运行） |
| 琥珀色圆点 + 数字 | 该工作区有 N 个会话正在等待你回答 / 审批 / 确认计划 |
| 绿色圆点 + 数字 | 该工作区有 N 个会话已完成但未查看；只在该工作区没有运行中、等待中的会话时单独显示，打开对应会话后消失 |
| 无徽标 | 该工作区没有任何运行中、等待中或未读完成的会话 |

一个会话只按它自己那一行会显示的状态计入一个分类，优先级依次为：等待处理 → 运行中 → 已完成未读，所以数字不会重复计数。徽标最多并排显示「等待」和「运行中」两个分段（各带数字），宽度约 20–55px。

- **折叠后保留**：折叠工作区分组、或把鼠标移到文件夹行上时，徽标仍然保留。行内操作按钮（「新建会话」「…」）出现时，徽标自动左移让出按钮位置，不会盖住按钮，也不会在折叠的瞬间消失。
- **跟随布局**：徽标跟随侧边栏滚动、窗口缩放和分组折叠动画对齐。
- **安静**：没有活动会话的工作区不显示任何徽标。
- **无障碍**：`role="status"` + 当前语言的完整摘要（例如「项目A：2 个会话运行中」），视觉圆点与数字对读屏器隐藏；状态变化时朗读摘要。
- **纯展示**：徽标是 `pointer-events: none` 的展示元素，不拦截点击，也不改变行的展开 / 折叠、拖拽、右键菜单等原有交互。
- **跟随语言**：中文 / English。

## 安装

### 从 GitHub 源码安装

在 DSH profile 中把本仓库作为插件加入（示例）：

```sh
pnpm add github:Kelsonz/dsh-workspace-status
```

然后启用 bundle `@local/dsh-workspace-status`（或从 **插件 → 添加插件 → 本地目录** 选择本仓库）。

### 本地目录安装

1. 下载本仓库（或 Release 中的 `dsh-workspace-status-v0.1.0.zip`）并解压到本机固定目录。
2. DSH → 设置 → **插件** → **添加插件**（本地目录），选择含 `package.json` 的目录。
3. 启用 **工作区状态**。
4. 刷新页面（macOS ⌘R，其他平台 F5）。

插件市场（awesome-dsh-plugin / dsh-market）收录后，也可以直接在市场里搜索安装。

**要求**：DeepSeek Harness `0.2.2-rc.5` 或更新版本，Web UI（`dsh.client.platform = "web"`）。Host 端不注册任何服务，因此不增加模型请求。

## 实现说明与限制

- **渲染位置**：侧边栏工作区浏览器只为「会话行」提供插槽，没有为「工作区标题行」提供插槽；替换整个 `sidebar.workspaces` 会遮蔽内置浏览器。因此插件注册在 `shell.overlay`（框架级悬浮层，官方定义为徽标 / 状态胶囊使用的可点击穿透层），再按内置行标记 `[data-row-key^="workspace:"]` 的实时位置把徽标对齐到文件夹行上。数据来自插槽标准 Hook `useWorkspaces` / `useSessions` / `useSessionStatus`，与会话行本身使用的状态一致。
- **窄窗口 / 抽屉模式**：抽屉模式（窗口较窄时）会把侧边栏抬到悬浮层之上，徽标会被侧边栏遮住，因此该模式下看不到徽标；常规宽屏布局不受影响。
- **没有文件夹行可挂靠的视图**：侧边栏收成窄栏、「单列表」分组、搜索视图下徽标自动隐藏。
- **工作区树**：被折叠祖先隐藏的子工作区行没有可挂靠的行，其徽标不会合并显示到祖先行；展开后恢复。
- **宿主标记依赖**：依赖 `data-row-key` 与 `data-sidebar-list-area` 标记。未来的 Harness 版本若改动这些标记，插件会静默显示为无徽标（不会报错），更新 `client.js` 后刷新页面即可恢复。
- 徽标叠放在文件夹行右侧、可能覆盖标题末尾的省略号；这是为了不修改内置行布局而做的取舍。

## 验证状态

- 离线检查：`node --check` + `scripts/check.mjs` 全部通过，覆盖清单、patch、语言资源、图标、活动聚合、徽标渲染树，以及悬停、操作按钮、离屏、窄行、折叠等定位场景。
- 运行中：在 DeepSeek Harness 0.2.2-rc.5 中确认 `shell.overlay` 的 `workspace-status.badges` 客户端插槽注册生效。
- 未验证：当前发布过程没有浏览器截图能力，实际观感、深浅色主题和真实滚动/折叠动效未做截图验证；欢迎在 Issue 中反馈具体现象。市场详情页截图待补充。

## 隐私与安全

见 [SECURITY.md](SECURITY.md)：不联网、不读会话日志、不读文件或令牌、无遥测；Host 端零注册。

## 开发

```sh
node --check index.js && node --check client.js
node scripts/check.mjs
```

修改 `client.js` 后，客户端包需要刷新 Harness 页面才会重新加载（本地链接安装不需要重新构建）。

## 许可

[MIT](LICENSE) © 2026 Kelsonz
