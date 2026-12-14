# Agent Note: DSH daemon as an orchestration backbone

Status: proposed

English | [中文](2026-10-04-dsh-daemon-orchestration-backbone.zh.md)

## Problem

External applications need one reusable reasoning and execution runtime for coding, job applications, habit assistance, board-game design, and other automation domains. Starting an unrelated agent implementation for each application would duplicate model routing, tools, sessions, browser control, credentials, approvals, and lifecycle handling.

The current SDK and ACP applications provide process-oriented integration over stdio. They do not yet define a long-lived authenticated DSH service that multiple domain applications can use as a daemon. The Web API is owned by the browser product and its trust model, so it must not become an accidental general-purpose automation API.

## Proposal

Treat DSH as a reusable agent runtime and orchestration backbone. External applications remain authoritative for their domain data, business workflows, scheduling, retries, and user-facing product state. DSH owns model interaction, agent sessions, model-facing tools, MCP connections, browser capabilities, subprocess capabilities, session logs, and runtime-level approvals.

### Ownership split

| Concern | Owner |
| --- | --- |
| Domain records and business status | External application |
| Scheduling, heartbeat, retry, deduplication, and reconciliation | External application |
| Agent reasoning and tool orchestration | DSH |
| Session transcript and agent lifecycle | DSH |
| External service operations | Domain API or MCP connector, enforced by its service owner |
| Individual tool approval and runtime cancellation | DSH |
| Business-level human intervention and final authorization | External application, using DSH interaction capabilities |

### Integration stages

The first integration runs DSH as a child process controlled by the external application. The application uses the existing ACP automation contract when it needs persistent sessions, MCP attachment, cancellation, semantic updates, and permission responses. The application owns the child process and observes its exit.

The later daemon integration keeps one long-lived DSH process and adds an authenticated transport for multiple application clients. The daemon-facing protocol must expose session lifecycle, task input, cancellation, committed events, approval requests, human-intervention requests, health, and shutdown. It must not expose the browser UI protocol as a shortcut.

The daemon transport should reuse the service-level agent, session, approval, and tool interfaces rather than depend on the concrete agent loop. ACP remains the protocol reference for automation semantics; a future local Unix socket or authenticated network carrier may provide the daemon transport without restoring ACP as a product UI.

### Session and task identity

An external application creates one DSH Session for each independently auditable business task unless a domain has a documented reason to share a session. The application stores the relationship between its task id and the DSH Session id. DSH does not infer domain identity from titles or prompts.

The daemon keeps application-owned correlation ids on transport requests and emitted events. A reconnecting client can resume observation from durable session state, while business-task recovery remains the external application's responsibility.

### Capabilities and presets

Each domain selects an agent preset that exposes only the tools required for that domain. Domain integrations use typed service plugins or MCP servers for application-owned operations. A DSH tool must not bypass the domain service and write directly to an external application's database.

### Human intervention

DSH approval requests answer whether one specific runtime action may proceed. Domain applications additionally own business-level intervention records such as CAPTCHA completion, identity verification, document review, account creation, and final submission approval. The domain operation enforces the required approval; prompt wording or tool-schema omission is not enforcement.

The daemon returns a structured pending state and correlation id when work needs a person. The external frontend resolves that state and sends a typed continuation, rejection, or cancellation. A missing or disconnected answerer fails closed for actions that require approval.

### Browser and external side effects

Browser actions execute inside a task-owned browser context. CAPTCHA and equivalent anti-automation challenges cause a human-intervention state; DSH must not bypass them. Persistent browser profiles, restart recovery, account isolation, and action journaling are separate capabilities that must be added before unattended browser workflows are treated as reliable.

## Alternatives considered

**Let every external application embed DSH in-process.** Rejected because it couples each application to Cordis composition, complicates lifecycle ownership, and prevents one controlled runtime from serving several clients.

**Start a new DSH process for every individual tool call.** Rejected because it loses session continuity, browser state, tool discovery, and efficient model context reuse.

**Expose the existing Web API as the daemon API.** Rejected because the Web API is a browser product surface with browser-session authentication and presentation-oriented ownership. Reusing it would create a second authority model and couple automation clients to UI transport details.

**Make DSH own every application's database and scheduler.** Rejected because domain state, retry policy, and business invariants belong to the application that understands them. DSH should remain reusable across unrelated domains.

**Make the model the only human-approval authority.** Rejected because model classification is not a deterministic security or business-policy boundary. The service executing a side effect must enforce its approval requirement.

## Acceptance criteria

- A local external application can start a DSH runtime through a supported profile, create an isolated session, attach domain tools, observe committed events, handle permission requests, and shut the process down cleanly.
- A future daemon transport has authenticated client identity, session isolation, cancellation, reconnect behavior, bounded event delivery, and explicit shutdown semantics.
- DSH service packages remain usable without importing an external application's database or frontend.
- Domain operations reject missing business authorization even when a model calls their tools directly.
- Browser challenges produce a resumable human-intervention state rather than an attempted bypass.
- Tests cover process loss, duplicate requests, reconnect, cancellation, approval rejection, and external side effects with unknown outcomes.

## Risks

The daemon introduces a long-lived process owner, cross-process protocol compatibility, credential isolation, resource quotas, and recovery semantics that the current stdio integrations do not fully provide. A reconnect cannot assume that an interrupted external mutation failed; the domain service needs idempotency or reconciliation.

Persistent browser state creates a high-value credential store and can outlive the Session that used it. Browser profiles, credentials, and task ownership need separate lifecycle and access controls. A shared daemon also increases the impact of a plugin or connector misconfiguration, so presets and per-application authority must remain explicit.
