# Agent Note: DSH daemon orchestrator control plane

Status: proposed

English | [中文](2026-10-04-dsh-daemon-orchestrator-control-plane.zh.md)

## Problem

Using DSH across many repositories and applications currently requires entering each workspace and selecting or creating its Sessions separately. A single local control agent should let the user inspect the laptop's workspaces, Sessions, and automation tasks from one place while preserving the isolation and ownership of each workspace.

The control agent must not become a second agent runtime or an unrestricted replacement for the DSH daemon. It needs a clear relationship with the daemon and with ordinary workspace Sessions. Starting subagent children is also the wrong abstraction for this control path: the target of coordination is a Session in a selected workspace, whose own Agent executes with that workspace's preset and permissions.

## Proposal

Run the orchestrator as a DSH Agent connected to the long-lived DSH daemon. The daemon is the runtime authority that hosts Sessions, resolves workspaces, applies presets, executes tools, persists history, and publishes lifecycle events. The orchestrator is a durable control-plane Session that uses narrow management tools to request operations from the daemon.

The orchestrator starts, resumes, steers, pauses, inspects, and cancels **Sessions in workspaces**. It does not start or resume child Agents through `ctx.subagents` for ordinary workspace work. A target Session's own Agent performs the requested work. Subagents remain available inside that target Session when its selected workflow explicitly needs delegation.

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

The orchestrator's Session uses a dedicated control workspace rather than a coding repository. Its model context contains a compact catalog and current objectives; detailed workspace, Session, and task information is retrieved through bounded tools.

### Orchestrator management surface

The first management surface should expose typed operations with opaque handles and bounded results:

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

`session_start` selects a workspace, an agent preset, and an initial instruction. `session_resume` selects an existing Session and delivers a new instruction. Both operations are daemon requests; the orchestrator does not construct an Agent or directly manipulate a child lifecycle.

The daemon validates workspace membership, Session identity, preset availability, permissions, and caller authority before performing an operation. The tool schema is a discovery aid, not the enforcement point. A stale, foreign, archived, or unauthorized Session handle fails explicitly.

### Events and context

The daemon emits compact lifecycle facts for the orchestrator: Session started, waiting for input, awaiting approval, paused, completed, failed, cancelled, or changed. The orchestrator receives identifiers, statuses, summaries, and retrieval links rather than complete transcripts for every Session.

The orchestrator requests detailed history only when needed and with explicit bounds. It does not continuously poll every workspace through model turns. External events, daemon notifications, schedules, and user requests wake the orchestrator for a bounded coordination decision.

### Laptop control

Whole-laptop control is exposed through explicit capabilities selected by the target Session's preset. The orchestrator may request a system-management Session or a workspace Session with browser, shell, filesystem, or computer-use capabilities, but it does not receive unrestricted direct access merely because it is the global agent.

Read-only inspection, local reversible changes, external writes, destructive operations, and system or security changes remain distinct approval classes. The daemon and the target capability owner enforce those classes, and the orchestrator presents the resulting human-intervention request.

### Failure and availability

The orchestrator is a coordinator, not the source of truth for domain work. Interview applications, coding tasks, and other services retain their own durable task state and can continue or reconcile independently when the orchestrator is offline. The daemon persists Session history and reports runtime failure; the domain owner decides whether an external operation is safe to retry.

If the daemon disconnects, the orchestrator reports the affected Sessions as unavailable or uncertain and does not infer that an external side effect failed. Reconnection restores observation from daemon-owned Session state, while application-specific recovery remains with the owning service.

## Alternatives considered

**Make the orchestrator start and resume subagent children.** Rejected because the user wants to control workspace Sessions, not create a parent-child Agent forest for every repository. Child-agent authority and lifecycle would also make ordinary workspace navigation depend on the subagent seam.

**Let the orchestrator directly run shell, browser, and filesystem tools everywhere.** Rejected because a global agent would bypass workspace presets, capability ownership, and per-task approval. It should request a properly scoped Session instead.

**Make the orchestrator a separate dispatcher process with no DSH Session.** Rejected because the control surface benefits from DSH's durable conversation, model routing, tools, approvals, and user interaction. The daemon remains the process authority; the orchestrator remains a DSH Agent.

**Load every workspace and transcript into the orchestrator prompt.** Rejected because prompt size and stale context would grow with the laptop. Catalogs, summaries, identifiers, and bounded retrieval keep the control plane usable.

**Require the orchestrator for every domain task to continue.** Rejected because it creates a single point of failure. Domain applications retain their own durable execution and use the orchestrator for coordination and inspection.

## Acceptance criteria

- The orchestrator runs as a DSH Session connected to the DSH daemon, not as a separate unstructured control script.
- It can list and inspect workspaces and Sessions through model-facing management tools with bounded results.
- It can start or resume a Session in a selected workspace with an explicit preset and instruction.
- It can send, pause, cancel, and observe target Sessions without using the subagent provider for ordinary workspace coordination.
- The daemon enforces Session ownership, workspace membership, preset authority, approval requirements, and stale-handle rejection.
- The orchestrator receives compact lifecycle events and retrieves detailed history only on demand.
- A daemon disconnect produces an explicit unavailable or uncertain state and never implies that an external mutation failed.
- Domain tasks remain recoverable when the orchestrator is offline.

## Risks

The orchestrator becomes a high-value control surface for the entire laptop. A broad management tool, weak Session authorization, or implicit preset escalation could turn one prompt injection into unrelated workspace or system actions. The daemon must authenticate the orchestrator, preserve Session and workspace ownership, and enforce capability restrictions in the operation that performs the action.

The global catalog can become stale while Sessions change concurrently. Every operation needs a fresh daemon-side lookup and a clear result identity; the orchestrator must not treat a previously observed status as permission to mutate a Session.

One control Session can accumulate many objectives and become difficult to maintain. Compaction, structured objectives, bounded summaries, and separate domain Sessions are required to keep the orchestrator's context focused.
