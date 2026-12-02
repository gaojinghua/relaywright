# Relaywright

[简体中文](README.zh-CN.md)

Relaywright is a local macOS workbench for development tasks that move between Linear, Claude and Codex. Open an issue to see its design, implementation sessions, verification screenshots and release evidence together. The name combines *relay*, passing work along, with *wright*, a craftsperson.

![Example workspace with feature, bug-fix and code-review workflows](docs/overview.png)

*Example workspace with synthetic tasks and usage values.*

## Install

Download the disk image matching your Mac from [GitHub Releases](https://github.com/gaojinghua/relaywright/releases). Open it, drag **Relaywright** into **Applications** and launch the app. The distributed Apple Silicon build requires macOS 14 or later and includes its own Node.js runtime. The local development build uses an ad-hoc signature. Apple notarization and Developer ID signing are separate from the included SHA-256 checksum.

Relaywright follows the system language on first launch. Use the selector in the top bar to switch between English and Simplified Chinese. Workflow text and original agent replies keep the language in which they were written.

## Your first workflow

1. Open **Connections → Local configuration**. Choose your workspace root and a default project. Point Claude A, B and C at your own Claude Code profiles.
2. Connect Linear through the browser and open **Linear inbox** in the sidebar. Assigned open issues appear in priority order with Urgent first. Within each priority, the newest issues appear first. Creation times use your local time zone. Click an issue to open its workflow or start one. **Add task** also accepts an issue ID or a local title. **Import issue JSON** preserves the original ID and URL of an exported issue.
   Use **Status** to filter by a Linear status, including closed issues. **New issue** and **Create in bulk** create issues in your chosen Linear team and assign them to you. Bulk entry takes one title per line and returns a receipt for each issue. To start local workflows from existing issues, select their checkboxes and choose **Start workflows**.
3. For a feature or refactor, draft an Artifact, annotate a passage and approve a version. HTML Artifacts run inside an isolated preview. A pinned handoff preserves the version, unresolved discussions, relevant prior results, destination and next instruction.
4. Dispatch to a profile now or queue it for its next available quota window. The quota display includes both the five-hour and weekly limits, reset times and observation status. An unknown or exhausted window keeps queued work pending.
5. Open **Session ledger** to compare the submitted task text against the native receipt and reopen the original conversation. Follow-up discussions reuse their session. When the same version is already present, the next prompt can refer to its digest.
6. In **Verification & release**, capture a loopback web preview in Chrome or attach an image for Web, iOS, Android or Mac. Link a PR, Actions build, Argo CD application or Apple storefront, or record a release observation with its source. Preview the Linear update before posting it.
7. For a mobile reply-rendering bug, select **Mobile rendering**, bind the stored Agent reply and open it from the reproduction step. Capture or import a full-screen iOS Simulator PNG for each version. Record the app revision, simulator and OS, then review the after screenshot. The completion step checks both screenshots against the original reply.
8. A linked GitHub PR exposes review and merge controls. A configured owner-local delivery provider supplies the live image, configuration revision, production sync and online verification. Confirm each operation in the delivery tab. When a newer build includes more commits, an approved release-scope Artifact must match the repository, PR, merge commit, candidate SHA, digest, configuration revision and applications.

Feature and refactor implementation require approval of the latest Artifact. **Fix → verify** selects a profile using the official quota windows and existing session history. A bug-fix implementation dispatches independent Codex QA. A failed check can return to Claude for up to two corrective passes. Blocked or repeatedly failing checks stay visible for inspection. If Claude hits its limit mid-task, the queue preserves the native session, pinned version and recorded file edits. Manual dispatches offer a cross-profile continuation switch. Automatic bug routing can select another available profile. Code review has a separate workflow.

## Local integrations

| Capability | Local prerequisite |
| --- | --- |
| Claude | Claude Code CLI and an authorized profile. The app uses the official CLI usage and resume commands. Model options depend on the account and CLI version. |
| Codex | Codex CLI for execution and the Codex desktop URL handler to reopen a thread. |
| Linear | One browser OAuth grant for Relaywright, or a Linear API key supplied to the server environment. |
| GitHub and Argo CD | The respective `gh` and `argocd` CLIs. Sign-in and status are available from Connections. Reading release state does not start deployments. |
| Browser evidence | Google Chrome for local web screenshots. Native client screenshots can be attached with their build and environment. |

The HTTP service binds to `127.0.0.1:4399`. Workflow data, OAuth state and archived evidence live in `~/Library/Application Support/Relaywright`. Claude and Codex keep their own credentials and native session storage. A queued dispatch needs the local service running and the Mac awake. The macOS app can leave its service running after exit while work is pending.

Artifact versions and comment threads are stored by Relaywright. A native Claude Artifact URL can be attached to a version. Cross-profile handoffs send an explicit snapshot through a persistent Claude Code session. This release has no automatic mirroring of the private comment database in Claude’s hosted Artifacts product.

## Develop and verify

Use Node.js 24 LTS and npm. The built-in SQLite API is required.

```sh
npm ci
npm start
npm run check
npm test
npm run test:ui
```

The UI suite uses an installed Google Chrome with isolated fixture data. On macOS, Xcode Command Line Tools and the system disk-image utilities can build and verify a distributable.

```sh
npm run build:mac
npm run test:mac
```

The package script verifies the pinned official Node archive and installs locked production dependencies into the app. It writes the app, DMG and checksum under `dist/`. The install test mounts the image, copies the app to a clean directory and boots the native WebKit view using the bundled runtime and an isolated data store. Use `RELAYWRIGHT_BUILD_CACHE` and `WORKBENCH_TEST_DIR` to choose build and verification directories.

## Credits

The Claude, Codex and Linear adapters are based on the MIT-licensed Agent Orchestrator packages pinned at 0.2.0. Relaywright uses the official Model Context Protocol TypeScript SDK for Linear OAuth. Interface icons are from Lucide and their license is included in `web/Lucide-LICENSE.txt`. Bundled runtime and JavaScript packages retain their upstream licenses.

- [Agent Orchestrator](https://github.com/OrchestratorInc/agent-orchestrator)
- [Model Context Protocol TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk)
- [Lucide](https://lucide.dev)
