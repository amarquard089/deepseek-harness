# Agent Note: DSH 作为编排骨干的 daemon

Status: proposed

[English](2026-10-04-dsh-daemon-orchestration-backbone.md) | 中文

## Problem

外部应用需要一个可复用的推理与执行运行时，用于 coding、求职申请、习惯助手、桌游设计及其他自动化领域。若每个应用都自行实现 agent，就会重复模型路由、工具、会话、浏览器控制、凭据、审批和生命周期管理。

当前 SDK 与 ACP 应用提供了基于 stdio 的进程级集成，但还没有定义一个可由多个领域应用使用的长期运行、经过认证的 DSH daemon。Web API 属于浏览器产品及其信任模型，不能意外变成通用自动化 API。

## Proposal

将 DSH 作为可复用的 agent 运行时与编排骨干。外部应用继续拥有领域数据、业务工作流、调度、重试和用户可见产品状态；DSH 拥有模型交互、agent session、模型工具、MCP 连接、浏览器能力、子进程能力、session 日志和运行时级审批。

### Ownership split

| Concern | Owner |
| --- | --- |
| 领域记录与业务状态 | 外部应用 |
| 调度、heartbeat、重试、去重与对账 | 外部应用 |
| Agent 推理与工具编排 | DSH |
| Session transcript 与 agent 生命周期 | DSH |
| 外部服务操作 | 领域 API 或 MCP connector，并由服务 owner 强制执行 |
| 单个工具的审批与运行时取消 | DSH |
| 业务级人工干预与最终授权 | 外部应用，使用 DSH 的交互能力 |

### Integration stages

第一阶段由外部应用启动 DSH 子进程。应用在需要持久 session、MCP 挂载、取消、语义更新和权限响应时使用现有 ACP 自动化协议；应用拥有子进程并观察其退出。

后续 daemon 集成保留一个长期运行的 DSH 进程，并为多个应用客户端增加经过认证的传输。daemon 协议需要提供 session 生命周期、任务输入、取消、已提交事件、审批请求、人工干预请求、健康状态和关闭；不能把浏览器 UI 协议当作捷径暴露出去。

Daemon transport 应复用 agent、session、approval 和 tool 的服务级接口，而不是依赖具体 agent loop。ACP 继续作为自动化语义参考；未来的本地 Unix socket 或经过认证的网络 carrier 可以提供 daemon 传输，而不会把 ACP 恢复成产品 UI。

### Session and task identity

外部应用为每个需要独立审计的业务任务创建一个 DSH Session，除非领域明确需要共享 session。应用保存自己的 task id 与 DSH Session id 的关联；DSH 不从标题或 prompt 推断领域身份。

Daemon 在请求和事件中保留应用拥有的 correlation id。重新连接的客户端可以从 durable session state 恢复观察，但业务任务的恢复仍由外部应用负责。

### Capabilities and presets

每个领域选择只暴露所需工具的 agent preset。领域集成通过 typed service plugin 或 MCP server 提供应用操作。DSH tool 不得绕过领域服务，直接写入外部应用数据库。

### Human intervention

DSH approval request 回答一个具体运行时操作是否可以执行。领域应用还拥有 CAPTCHA 完成、身份验证、文档审查、账户创建和最终提交审批等业务级干预记录。领域操作本身必须执行所需审批；不能依靠 prompt 文案或省略 tool schema 来执行强制。

当工作需要人时，daemon 返回带 correlation id 的结构化 pending state。外部 frontend 解决该状态，并发送 typed continuation、rejection 或 cancellation。需要审批的操作在 answerer 缺失或断开时必须 fail closed。

### Browser and external side effects

浏览器操作在任务拥有的 browser context 内执行。CAPTCHA 及同类反自动化挑战会产生人工干预状态；DSH 不得绕过它们。持久 browser profile、重启恢复、账户隔离和 action journal 是独立能力，在这些能力可用前，不应把无人值守浏览器工作视为可靠。

## Alternatives considered

**让每个外部应用在进程内嵌入 DSH。** 不采用，因为这会把每个应用绑定到 Cordis 组合，复杂化生命周期所有权，也无法让一个受控运行时服务多个客户端。

**为每次工具调用启动新的 DSH 进程。** 不采用，因为这会丢失 session 连续性、浏览器状态、工具发现和模型上下文复用。

**把现有 Web API 暴露成 daemon API。** 不采用，因为 Web API 是带浏览器 session 认证、由 presentation 所有的浏览器产品 surface。复用它会产生第二套 authority 模型，并让自动化客户端绑定 UI transport 细节。

**让 DSH 拥有所有应用的数据库与 scheduler。** 不采用，因为领域状态、重试策略和业务不变量属于理解这些规则的应用。DSH 应继续跨领域复用。

**让模型成为唯一的人工审批 authority。** 不采用，因为模型分类不是确定性的安全或业务策略边界。执行副作用的服务必须强制自己的审批要求。

## Acceptance criteria

- 外部应用可以通过受支持的 profile 启动本地 DSH runtime，创建隔离 session，挂载领域工具，观察已提交事件，处理权限请求并干净关闭进程。
- 未来 daemon transport 具备认证客户端身份、session 隔离、取消、重连、有界事件投递和明确的关闭语义。
- DSH service package 可以不导入外部应用的数据库或 frontend 而使用。
- 即使模型直接调用 tool，领域操作也会拒绝缺失的业务授权。
- 浏览器挑战产生可恢复的人工干预状态，而不是尝试绕过挑战。
- 测试覆盖进程丢失、重复请求、重连、取消、审批拒绝和结果未知的外部副作用。

## Risks

Daemon 引入长期进程 owner、跨进程协议兼容、凭据隔离、资源配额和恢复语义；当前 stdio 集成尚未完整提供这些能力。重连不能假设被中断的外部 mutation 已失败；领域服务需要幂等或对账。

持久 browser state 会形成高价值凭据存储，并可能长于使用它的 Session。Browser profile、凭据和任务所有权需要独立的生命周期与访问控制。共享 daemon 也会放大 plugin 或 connector 配置错误的影响，因此 preset 与每个应用的 authority 必须保持显式。
