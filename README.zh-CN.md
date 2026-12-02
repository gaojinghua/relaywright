# Relaywright

[English](README.md)

Relaywright 是在 Mac 本机运行的研发工作台。打开一项 Linear 任务，就能看到方案、段落讨论、Claude 实现、Codex 验证、截图和发布记录。名字由表示「接力」的 *relay* 与表示「工匠」的 *wright* 组成。

![含功能开发、缺陷修复和代码评审的工作台示例](docs/overview.png)

*图中的工单和额度均为示例数据。*

## 安装

从 [GitHub Releases](https://github.com/gaojinghua/relaywright/releases) 下载与 Mac 架构匹配的 DMG，打开后把 **Relaywright** 拖进 **Applications**。此次分发的 Apple Silicon 版本需要 macOS 14 或以上，包内自带 Node.js。本地构建使用 ad-hoc 签名，发布文件附带 SHA-256 校验值。当前分发没有 Apple Developer ID 签名和公证。

首次启动跟随系统语言，右上角可以切换简体中文和 English。切换时保留流程、所选 Artifact 版本和查看模式，用户文档、评论和原始回复保留原文。

## 使用

1. 在「集成与授权 → 本机配置」选择工作空间、默认项目，以及 Claude A、B、C 各自的配置目录。
2. 在授权中心连接一次 Linear，再从侧边导航打开「Linear 收件箱」。分配给自己的未完成工单按优先级排列，紧急工单置顶，同级按创建时间从新到旧排序。时间以本地时区显示。点工单可打开已有流程或创建流程。「添加任务」也支持输入工单号或本地任务标题。「导入工单 JSON」会保留导出工单的原始编号和链接。
   可按 Linear 的实际状态筛选，包括已结束的工单。「新建工单」和「批量新建」会在所选 Linear 团队中创建工单并指派给你。批量新建时每行输入一个标题，提交后逐张显示结果。已有工单可勾选后「批量接入流程」。
3. 功能开发和重构先讨论 Artifact。选中原文可发起段落评论、请 Claude 回复或生成新版本。批准最新版本后即可派发实现。HTML 文档支持隔离的交互预览。
4. 在「跨账号交接」中选定版本、接收方和下一步。交接包保存该版本、未解决的评论与相关执行摘要。随后可以立即派单，或排队等官方额度恢复。五小时窗口和周窗口分别核验。
5. 在「原始会话」中核对发送正文、接收正文与执行结果。点击入口可回到 Claude Desktop 的 Code 会话，或 Codex 桌面会话。连续讨论复用会话，接收方已有的同一版正文可以用摘要引用。
6. 在「验证与发布」截取本地网页，或归档 Web、iOS、Android、Mac 截图。每条截图保留环境、构建和版本。PR、构建产物、Argo CD、生产版本和端侧发布分别留证，然后可预览并回写 Linear。
7. 手机回复显示问题选择「移动端渲染」，绑定当时的 Agent 原回复，可在复现步骤查看全文。为修复前后各截取或导入一张完整 iOS Simulator PNG，保存 App 版本、机型与系统版本，核对修复后截图。流程在关闭时会检查两张截图与原回复的关联。
8. 关联 GitHub PR 后，可在「验证与发布」审查、合并。配置本机发布适配器后，可查看当前镜像与配置版本，点击生产同步、核验线上结果。新候选含额外提交时，须批准与目标仓库、PR、合并提交、候选提交、镜像摘要、配置版本及应用完全对应的发布范围 Artifact。

「修复 → 验证」按官方额度和已有会话选择 Claude 配置，实现完成后自动进入独立 Codex 验证。验收失败可回送 Claude 修正，最多再执行两轮。阻塞或连续失败会保留记录。若执行中途额度用尽，工作台保存原会话、固定版本和文件修改记录。手动派单可以选择是否允许其他账号接续，自动修复流程会选择可用配置。代码评审使用独立的审查与复核流程。

## 本机连接

| 连接 | 使用条件 |
| --- | --- |
| Claude | 安装官方 Claude Code CLI 并登录对应配置。模型权限取决于账号和 CLI 版本。 |
| Codex | CLI 用于执行，桌面 App 的协议处理器用于重新打开原始会话。 |
| Linear | 在工作台授予一次 OAuth 权限，也可向本机服务传入已有 Linear API key。 |
| GitHub、Argo CD | 使用本机 gh 和 argocd，可在授权中心登录与检查状态。读取发布状态不会触发生产同步。 |
| 验证截图 | 本地网页使用 Google Chrome 截图，原生端截图可以手动归档。 |

服务监听 127.0.0.1 的 4399 端口，工作台数据保存在 `~/Library/Application Support/Relaywright`。Claude 和 Codex 各自保管凭证和原生会话。排队任务需要 Mac 保持唤醒且服务能够运行，有待办时退出窗口仍可继续处理。

正文、版本和段落评论以工作台为准。可以给某版挂上 Claude 原生 Artifact 链接。跨账号交接通过持久 Claude Code 会话传递冻结快照。Claude 网页版私有 Artifact 评论的跨账号双向同步尚未接入。

## 源码与验证

本地开发使用 Node.js 24 LTS 和 npm。安装依赖后执行以下命令。

```sh
npm ci
npm start
npm run check
npm test
npm run test:ui
```

在安装 Xcode Command Line Tools 的 Mac 上执行 `npm run build:mac` 生成 App、DMG 和校验文件。执行 `npm run test:mac` 会挂载镜像，把 App 复制到干净目录，用内置运行时真实启动 WebKit 窗口。构建和验证路径可以通过 `RELAYWRIGHT_BUILD_CACHE`、`WORKBENCH_TEST_DIR` 指定。

执行器及工单适配器复用了 MIT 许可的 Agent Orchestrator 0.2.0。Linear OAuth 使用官方 MCP TypeScript SDK，界面使用 Lucide 图标。上游许可证随对应文件保留。

- [Agent Orchestrator](https://github.com/OrchestratorInc/agent-orchestrator)
- [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk)
- [Lucide](https://lucide.dev)
