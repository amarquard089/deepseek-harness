# Agent Note: 围绕 DSH 的求职应用领域

Status: proposed

[English](2026-10-04-interview-application-domain-around-dsh.md) | 中文

## Problem

求职应用需要发现职位、调整 CV、撰写 cover letter、按需创建账户、填写申请表，并在 CAPTCHA 或其他人工操作处暂停，同时记录最终结果。这些操作横跨职位来源、文档、邮件、浏览器状态、凭据、审批和外部副作用。

仅靠 conversation history 不能提供应用的 authoritative state。DSH Session 可以解释 agent 做了什么，但不能替代求职应用的记录、去重、重试、调度或业务状态迁移。

## Proposal

让求职应用继续拥有业务，并将 DSH 作为推理与执行 runtime。求职应用拥有数据库、heartbeat worker、申请状态机、frontend、外部 provider 凭据和恢复策略。DSH 一次接收一个有范围的任务，并返回 durable session evidence、artifacts、events 和待处理的人工作业。

### Frontend and monorepo

求职应用使用 TanStack Start 构建 `candidacy-web` frontend。Frontend 拥有认证视图、筛选器、审查队列、审批交互和 live task 展示。它可以提供薄的 server-facing adapter，但不拥有 heartbeat、Playwright 执行、DSH daemon 或长期任务恢复。

应用继续放在 monorepo 中，并为 web frontend、domain API、heartbeat worker 和 DSH runtime 保留独立的可部署应用。共享 package 提供领域类型、数据库访问、事件协议和 DSH 集成。Monorepo 不会让这些进程拥有同一个生命周期。

### Local persistence

求职应用使用 SQLite、Drizzle ORM 和 drizzle-kit migration。这个本地 SQLite 数据库作为职位、申请、状态迁移、审批、通信、artifact metadata、lease 和 external identifier 的 authoritative store。对于单个用户和单机部署，SQLite 已经足够；所有访问必须使用 transaction、WAL mode、有界 busy timeout，并且只能使用本地文件系统，不能使用 network share。

应用数据库与 DSH session persistence 保持分离。应用保存关联的 DSH Session id，但 DSH 拥有自己的 session record 和 event log。较小的生成文本可以保存在 SQLite 中；较大的 CV 和文档文件使用应用拥有的本地 artifact storage，数据库保存 metadata 与 content hash。备份必须使用 SQLite-aware backup 或在 quiesced 状态下复制，并同时包含 artifact directory。

Repository layer 通过应用拥有的 interface 访问数据库，使未来迁移到 client/server database 时只需替换 provider，而不改变状态机或 frontend。当应用增加多个并发 host、远程访问、network filesystem storage，或写入量导致持续 lock contention 时，才需要迁移。

### Application lifecycle

Heartbeat 发现新职位时，应用创建一个幂等 task。Task 关联职位、source account、CV template、candidate profile、DSH Session 和当前申请状态。相同 source posting 再次投递时，应用不得创建第二个 task。

初始状态词汇为：

```text
discovered
queued
analyzing
documents_ready
awaiting_document_review
account_creation
awaiting_human
form_filling
awaiting_submission
submitted
failed
```

应用拥有状态迁移，并为每次迁移记录 reason、actor、timestamp、external identifier 和 DSH Session id。DSH 可以建议或请求迁移，但应用负责校验并提交迁移。

### One DSH Session per application

每次申请使用一个隔离的 DSH Session，除非后续设计证明其他单位更适合审计。应用保存关联关系，并只向 agent 发送该任务所需的数据。

Agent preset 通过 interview API 或 MCP server 暴露领域工具。典型操作包括读取职位、读取候选人资料、保存 CV variant、保存 cover letter、记录账户要求、请求人工干预和记录提交结果。这些 tool 调用应用服务；model-authored code 不直接写数据库行。

### Artifacts and communication

生成的 CV 与 cover letter 是应用 artifacts，包含 source template、职位 id、revision、content hash、review status 和关联的 DSH Session。邮件草稿与已发送消息也属于应用记录。应用可以直接展示 artifact 和 communication history，而不必从 transcript 重建。

### Human-in-the-loop states

应用要求 CAPTCHA、身份验证、含糊或敏感表单答案、账户创建确认、文档批准、发送邮件和最终申请提交都经过人工干预。DSH 暂停 Session，并发布包含 task id、action、target、reason 和所需 response 的结构化请求。

Frontend 通过应用 command 解决请求。Command 检查请求仍处于 pending、属于当前 task、没有过期或取消，并满足所需 authority。应用随后 resume、reject 或 cancel DSH task。

业务授权由应用服务执行。例如 `submit_application` 只有在应用状态和 approval record 都允许提交时才可以成功。Prompt 指令或从模型 context 中省略 tool 都不是充分保护。

### Browser execution

浏览器自动化使用任务拥有的 browser context 和 source-specific account identity。应用记录 browser-session reference，但不把原始凭据放入 DSH transcript。CAPTCHA 是等待人完成的暂停，不是 agent 应绕过的障碍。

如果 DSH process 或 browser connection 在外部 submit 后退出，应用必须查询 source 或要求人工确认后才可以重试。账户创建、邮件和申请提交不能使用通用 retry loop。

### Heartbeat and recovery

Heartbeat 拥有发现与调度，不拥有模型执行。它 claim 可执行 task，启动或恢复 DSH 工作，并定期对账 DSH process 或外部 provider 消失的 task。每次 claim 都需要 lease 或等价的 ownership record，避免两个 heartbeat worker 并发提交同一申请。

应用保存 retry count、next-attempt time、provider error、approval expiry 和 unknown-outcome marker。DSH session persistence 支持 transcript recovery，但本身不能证明外部 mutation 成功或失败。

## Alternatives considered

**只把求职申请存储在 DSH Session 中。** 不采用，因为 session log 不是领域数据库，也不能提供 authoritative status、唯一约束、provider reconciliation 或业务查询。

**让 DSH 拥有 heartbeat 与申请 scheduler。** 不采用，因为发现频率、provider rate limit、lease、重试和去重属于求职应用。

**每个申请使用一个长期 conversation。** 不采用，因为独立 Session 提供更清晰的审计边界、工具范围、失败恢复和保留策略。

**允许 agent 直接写求职数据库。** 不采用，因为 model-authored code 可以绕过校验、授权、幂等和审计要求。应用服务继续作为写入 authority。

**不经人工审批自动最终提交。** 不采用，因为错误的文档、答案、收件人或账户可能造成不可逆外部后果。第一版要求最终提交及其他严重操作获得明确审批。

## Acceptance criteria

- 重复 heartbeat delivery 只创建一个 application task 和一个 active execution lease。
- 每个 application task 关联职位、artifacts、DSH Session、状态迁移、审批和 external identifiers。
- Domain tool 不能绕过应用校验或任意写入数据库。
- 文档审查、CAPTCHA、账户创建、发送邮件和最终提交都产生可恢复的人工干预状态。
- 外部 mutation 后进程丢失会产生 unknown outcome，并阻止盲目重试。
- Frontend 可以查看当前状态、artifacts、通信历史、待处理的人工作业和关联的 DSH transcript。
- 已完成的申请可以在不依赖 live browser 或 model provider 的情况下作为审计记录重放。

## Risks

职位来源可能改变页面结构、要求认证、限制频率或禁止自动化。应用需要 provider-specific adapter、有界活动、合规使用和人工 fallback。

生成文档可能包含错误声明或泄露私人信息。候选人数据、凭据、browser profile 和邮件内容需要独立的访问控制与脱敏规则。在应用记录人工批准前，模型输出必须保持为 draft content。

外部操作可能在 timeout 或进程丢失后处于未知结果。状态机必须表示不确定性，不能把 transport failure 当作安全重试信号。
