# Agent Note: Interview application domain around DSH

Status: proposed

English | [中文](2026-10-04-interview-application-domain-around-dsh.zh.md)

## Problem

The interview application needs to discover jobs, adapt a CV, write cover letters, create accounts when required, fill application forms, pause for CAPTCHA or other human actions, and record the result. These operations span job sources, documents, email, browser state, credentials, approvals, and external side effects.

Conversation history alone cannot provide the application's authoritative state. A DSH Session can explain what an agent did, but it cannot replace the interview application's records, deduplication, retries, scheduling, or business status transitions.

## Proposal

Keep the interview application as the business owner and use DSH as its reasoning and execution runtime. The interview application owns its database, heartbeat worker, application state machine, frontend, external-provider credentials, and recovery policy. DSH receives one scoped task at a time and returns durable session evidence, artifacts, events, and pending human actions.

### Frontend and monorepo

The interview application uses TanStack Start for its `candidacy-web` frontend. The frontend owns authenticated views, filters, review queues, approval interactions, and live task presentation. It may provide a thin server-facing adapter, but it does not own the heartbeat, Playwright execution, DSH daemon, or long-running task recovery.

The application remains in a monorepo with separate deployable applications for the web frontend, domain API, heartbeat worker, and DSH runtime. Shared packages contain domain types, database access, event contracts, and the DSH integration. The monorepo does not make these processes one lifecycle owner.

### Local persistence

The interview application uses SQLite with Drizzle ORM and drizzle-kit migrations. The local SQLite database is the authoritative store for job postings, applications, state transitions, approvals, communications, artifact metadata, leases, and external identifiers. SQLite is sufficient for one user and one local deployment when all access uses transactions, WAL mode, a bounded busy timeout, and a local filesystem rather than a network share.

The application database and DSH session persistence remain separate. The application stores linked DSH Session ids, but DSH owns its session records and event log. Small generated text may be stored in SQLite; larger CV and document files use application-owned local artifact storage with database metadata and content hashes. Backups must use SQLite-aware backup or a quiesced copy and must include the artifact directory.

The repository layer keeps database access behind application-owned interfaces so a later move to a client/server database changes the provider rather than the state machine or frontend. A future migration becomes necessary if the application gains multiple concurrent hosts, remote access, network filesystem storage, or write volume that causes sustained lock contention.

### Application lifecycle

The application creates an idempotent task when a heartbeat discovers a new job posting. A task links the job posting, source account, CV template, candidate profile, DSH Session, and current application state. The application does not create a second task when the same source posting is delivered again.

The initial state vocabulary is:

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

The application owns transitions and records the reason, actor, timestamp, external identifier, and DSH Session id for each transition. DSH may recommend or request a transition, but the application validates and commits it.

### One DSH Session per application

Each application attempt uses one isolated DSH Session unless a later design proves that a different unit gives better auditability. The application stores the mapping and sends the agent only the data required for that task.

The agent preset exposes domain tools through an interview API or MCP server. Typical operations include reading a job posting, reading candidate data, saving a CV variant, saving a cover letter, recording an account requirement, requesting human intervention, and recording a submission result. These tools call the application service; they do not write database rows from model-authored code.

### Artifacts and communication

Generated CVs and cover letters are application artifacts with a source template, job-posting id, revision, content hash, review status, and linked DSH Session. Email drafts and sent messages are also application records. The application can display the artifact and communication history without reconstructing them from a transcript.

### Human-in-the-loop states

The application requires human intervention for CAPTCHA, identity verification, ambiguous or sensitive form answers, account creation confirmation, document approval, email sending, and final application submission. DSH pauses the session and publishes a structured request containing the task id, action, target, reason, and required response.

The frontend resolves the request through an application command. The command checks that the request is still pending, belongs to the current task, has not expired or been cancelled, and satisfies the required authority. The application then resumes, rejects, or cancels the DSH task.

Business authorization is enforced by the application service. A model-facing tool such as `submit_application` must reject unless the application state and approval record permit submission. A prompt instruction or an omitted tool from the model context is not sufficient protection.

### Browser execution

Browser automation uses a task-owned browser context and a source-specific account identity. The application records browser-session references without placing raw credentials in the DSH transcript. CAPTCHA is a pause for the human, not an obstacle for the agent to bypass.

The application reconciles uncertain outcomes. If the DSH process or browser connection dies after an external submit action, the application must query the source or require human confirmation before retrying. A generic retry loop is unsafe for account creation, email, and application submission.

### Heartbeat and recovery

The heartbeat owns discovery and scheduling, not model execution. It claims eligible tasks, starts or resumes DSH work, and periodically reconciles tasks whose DSH process or external provider disappeared. Each claim has a lease or equivalent ownership record so two heartbeat workers cannot submit the same application concurrently.

The application keeps retry counts, next-attempt times, provider errors, approval expiry, and unknown-outcome markers. DSH session persistence supports transcript recovery; it does not by itself prove that an external mutation succeeded or failed.

## Alternatives considered

**Store job applications only in DSH Sessions.** Rejected because session logs are not a domain database and do not provide authoritative status, unique constraints, provider reconciliation, or business queries.

**Let DSH own the heartbeat and application scheduler.** Rejected because discovery cadence, provider rate limits, leases, retries, and deduplication belong to the interview application.

**Use one long-lived conversation for every application.** Rejected because separate Sessions provide clearer audit boundaries, tool scope, failure recovery, and retention policy.

**Allow the agent to write directly to the interview database.** Rejected because model-authored code could bypass validation, authorization, idempotency, and audit requirements. The application service remains the write authority.

**Automate final submission without human approval.** Rejected because a wrong document, answer, recipient, or account can create irreversible external consequences. The first version requires explicit approval for final submission and other severe actions.

## Acceptance criteria

- Duplicate heartbeat deliveries create one application task and one active execution lease.
- Every application task links its job posting, artifacts, DSH Session, state transitions, approvals, and external identifiers.
- Domain tools cannot bypass application validation or write arbitrary database data.
- Document review, CAPTCHA, account creation, email send, and final submission produce resumable human-intervention states.
- Process loss after an external mutation produces an unknown outcome that blocks blind retry.
- The frontend can inspect current state, artifacts, communication history, pending human actions, and the linked DSH transcript.
- A completed application can be replayed as an audit without depending on the live browser or model provider.

## Risks

Job sources may change page structure, require authentication, impose rate limits, or prohibit automation. The application needs provider-specific adapters, bounded activity, respectful use, and a manual fallback.

Generated documents can contain incorrect claims or expose private information. Candidate data, credentials, browser profiles, and email content require separate access controls and redaction rules. Model output must remain draft content until the application records human approval.

External operations can have unknown outcomes after timeouts or process loss. The state machine must represent uncertainty instead of treating transport failure as a safe retry signal.
