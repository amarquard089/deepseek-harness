# Agent Note: DSH daemon 编排器控制平面

Status: proposed

[English](2026-10-04-dsh-daemon-orchestrator-control-plane.md) | 中文

## Problem

目前跨多个 repository 与应用使用 DSH，需要分别进入每个 workspace 并选择或创建 Session。一个本地 control agent 应让用户从一个位置检查 laptop 的 workspace、Session 与自动化任务，同时保留各 workspace 的隔离与所有权。

Control agent 不能变成第二个 agent runtime，也不能绕过 DSH daemon 成为不受限制的替代品。它需要与 daemon 以及普通 workspace Session 保持清晰关系。对这个控制路径来说，启动 subagent child 也不是正确抽象：协调目标是选定 workspace 中的 Session，而该 Session 自己的 Agent 会按 workspace 的 preset 与权限执行。

## Proposal

让编排器作为一个连接到长期运行 DSH daemon 的 DSH Agent 运行。Daemon 是拥有 runtime authority 的一方，负责托管 Session、解析 workspace、应用 preset、执行 tool、持久化 history 并发布生命周期事件。编排器是一个 durable control-plane Session，通过狭窄的 management tool 向 daemon 请求操作。

编排器启动、恢复、steer、暂停、检查和取消的是 **workspace 中的 Session**。普通 workspace 工作不通过 `ctx.subagents` 启动或恢复 child Agent。目标 Session 自己的 Agent 执行请求；只有目标 Session 选定的 workflow 明确需要 delegation 时，才使用 subagent。

### Control-plane topology

```text
User
  |
  v
Orchestrator DSH Session
  |
  | daemon management protocol
  v
DSH daemon
  |
  +-- Workspace registry
  +-- Workspace Session A -> coding Agent
  +-- Workspace Session B -> interview Agent
  +-- Workspace Session C -> habit Agent
  +-- Workspace Session D -> board-game Agent
```

编排器 Session 使用专用 control workspace，而不是 coding repository。其 model context 只包含紧凑 catalog 与当前目标；详细 workspace、Session 与 task 信息通过有界 tool 按需读取。

### Orchestrator management surface

第一版 management surface 应通过 opaque handle 与有界结果提供 typed operation：

```text
workspace_list
workspace_inspect
session_list
session_inspect
session_start
session_resume
session_send
session_pause
session_cancel
session_wait
task_status
```

`session_start` 选择 workspace、agent preset 和初始 instruction。`session_resume` 选择既有 Session 并发送新 instruction。两者都是 daemon request；编排器不创建 Agent，也不直接操作 child lifecycle。

Daemon 在执行操作前校验 workspace membership、Session identity、preset availability、permissions 和 caller authority。Tool schema 只用于发现能力，不能作为 enforcement。stale、foreign、archived 或未授权的 Session handle 必须显式失败。

### Events and context

Daemon 向编排器发送紧凑的生命周期事实：Session started、waiting for input、awaiting approval、paused、completed、failed、cancelled 或 changed。编排器接收 identifier、status、summary 和 retrieval link，而不是所有 Session 的完整 transcript。

编排器只在需要时按明确上限请求详细 history。它不会通过 model turn 持续轮询每个 workspace。External event、daemon notification、schedule 和 user request 会唤醒编排器，执行一次有界的协调决策。

### Laptop control

Whole-laptop control 通过目标 Session preset 选择的显式 capability 提供。编排器可以请求 system-management Session，或请求带有 browser、shell、filesystem 或 computer-use capability 的 workspace Session；但它不能仅因自己是 global agent 就获得不受限制的直接访问。

只读检查、本地可逆修改、外部写入、破坏性操作以及 system 或 security 修改仍是不同的审批类别。Daemon 与目标 capability owner 执行这些类别，编排器展示最终的人工干预请求。

### Failure and availability

编排器是 coordinator，不是领域工作的 source of truth。Interview app、coding task 和其他服务保留自己的 durable task state；即使编排器离线，它们也可以继续或自行对账。Daemon 持久化 Session history 并报告 runtime failure；外部操作是否可以安全重试由领域 owner 决定。

Daemon 断开时，编排器将受影响的 Session 报告为 unavailable 或 uncertain，不推断外部副作用已经失败。重连后从 daemon-owned Session state 恢复观察；应用专属的 recovery 仍由 owner service 负责。

## Alternatives considered

**让编排器启动与恢复 subagent child。** 不采用，因为用户希望控制 workspace Session，而不是为每个 repository 创建 parent-child Agent forest。Child-agent authority 与 lifecycle 也会让普通 workspace 导航依赖 subagent seam。

**让编排器直接在所有地方运行 shell、browser 和 filesystem tool。** 不采用，因为 global agent 会绕过 workspace preset、capability ownership 和每个 task 的审批。编排器应请求一个范围正确的 Session。

**把编排器做成没有 DSH Session 的独立 dispatcher process。** 不采用，因为 control surface 可以受益于 DSH 的 durable conversation、model routing、tools、approvals 和 user interaction。Daemon 仍是 process authority；编排器仍是 DSH Agent。

**把所有 workspace 与 transcript 放入编排器 prompt。** 不采用，因为 prompt size 与过期 context 会随 laptop 增长。Catalog、summary、identifier 和有界读取可以保持 control plane 可用。

**要求所有领域任务都必须由编排器才能继续。** 不采用，因为这会制造 single point of failure。领域应用保留自己的 durable execution，并使用编排器进行协调与检查。

## Acceptance criteria

- 编排器作为连接 DSH daemon 的 DSH Session 运行，而不是独立的无结构 control script。
- 它可以通过 model-facing management tool 以有界结果列出和检查 workspace 与 Session。
- 它可以用显式 preset 与 instruction 在指定 workspace 启动或恢复 Session。
- 它可以在不为普通 workspace 协调使用 subagent provider 的情况下发送、暂停、取消和观察目标 Session。
- Daemon 强制 Session ownership、workspace membership、preset authority、approval requirement 和 stale-handle rejection。
- 编排器接收紧凑 lifecycle event，并只按需读取详细 history。
- Daemon 断开会产生明确的 unavailable 或 uncertain 状态，绝不暗示外部 mutation 已失败。
- 编排器离线时，领域 task 仍可恢复。

## Risks

编排器会成为整个 laptop 的高价值控制 surface。宽泛的 management tool、薄弱的 Session authorization 或隐式的 preset escalation，可能让一次 prompt injection 触发无关 workspace 或 system 操作。Daemon 必须认证编排器，保持 Session 与 workspace ownership，并在实际执行操作的地方强制 capability restriction。

Global catalog 可能在 Session 并发变化时过期。每次操作都需要 daemon 侧重新查找并返回清晰的 result identity；编排器不能把之前观察到的 status 当作修改 Session 的 permission。

一个 control Session 可能累积过多目标而难以维护。需要 compaction、结构化 objectives、有界 summary 和独立 domain Session 来保持编排器 context 聚焦。
