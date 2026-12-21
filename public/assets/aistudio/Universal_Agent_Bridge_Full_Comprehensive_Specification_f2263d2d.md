# Universal Agent Bridge
# Comprehensive Product Requirements and Implementation Specification

Version: 2.0 — full-product restart specification
Prepared for a new builder. This is a standalone specification, not an MVP brief or source-code implementation.

## Contents

- 1. Document authority, purpose, and delivery contract
- 2. Product identity and outcomes
- 3. Non-negotiable rules and realism boundaries
- 4. Users, spaces, and access roles
- 5. Information architecture and navigation
- 6. Design system and Claude-inspired layout
- 7. Authentication and first-run onboarding
- 8. Provider connections and credential lifecycle
- 9. Model catalog, categorization, and selection
- 10. Teams, agents, roles, and flexible duplication
- 11. Project creation, repository import, and environment setup
- 12. Durable orchestration and task lifecycle
- 13. Synchronization, handoffs, and version-aware integration
- 14. Memory architecture and user controls
- 15. Sandboxes, workspace persistence, and terminal execution
- 16. Languages, frameworks, and multi-service support
- 17. Previews and agent access to the built application
- 18. Coding workbench, files, Git, and checkpoints
- 19. Permissions, approvals, and tool integrations
- 20. Settings and administration
- 21. Reliability, budgets, cancellation, and recovery
- 22. Backend architecture and component contracts
- 23. Data model and consistency rules
- 24. API and tool behavior requirements
- 25. Security, privacy, and operational requirements
- 26. Status semantics and evidence presentation
- 27. Required user journeys and acceptance scenarios
- 28. Test strategy and evidence standards
- 29. Implementation work packages and consolidated handover
- 30. Final builder instruction

---

## 1. Document authority, purpose, and delivery contract

This document is the full product requirements and implementation specification for a clean restart of Universal Agent Bridge, a configurable name. It is the standalone handover to a new builder. Do not assume the builder has previous conversations, code, or knowledge of earlier decisions.

Build a complete multi-agent software-development platform: users connect model providers and supported coding-agent integrations, compose teams, and direct them to produce real projects in persistent isolated workspaces with terminals, memory, executable verification, and application previews. The platform must make multiple models operate on the same evolving project rather than independently answer the same question.

This is not the former review-only MVP. The previous restriction disabling execution is superseded. Real execution is required through properly isolated runner infrastructure. An inability of the chosen UI-builder platform to host that infrastructure is a deployment dependency to solve or disclose, not permission to relabel stored text as a sandbox.

MUST means required for completion of this specification. SHOULD means the default expectation; departures need a documented justification. MAY means optional. A requirement can be blocked by an external dependency, but it must not disappear from the delivery record.

The builder may implement and test in internal stages. The user does not want repeated requests to test unfinished slices. Complete the agreed implementation and all available checks, then deliver one integrated acceptance handover. Ask only questions that genuinely prevent progress. Do not manufacture successful tests, connections, agent activity, or previews to make the product look complete.

This document specifies required behavior, not a claim that the software already exists. It does not grant permission to use unsupported provider authentication or bypass external service restrictions.

---

## 2. Product identity and outcomes

Working name: Universal Agent Bridge. Branding, text, and navigation labels must be configurable through appropriate localization/configuration mechanisms. The product is project-agnostic: software is its primary workbench, but teams can also create research, designs, documentation, and analysis artifacts without requiring a runnable application.

The promise is: connect models and agents, assemble an appropriately resourced team, and build real projects together in a polished workspace where shared context, memory, execution, and previews actually work.

A user must be able to begin with an idea or existing repository, select a single agent or a team, approve or delegate a plan, observe useful work, inspect intermediate evidence, intervene, and obtain a coherent export or repository result. The platform must retain the project and important decisions across sessions.

Product success is not measured by how many activity messages appear. It is demonstrated by traceable file changes, version-specific reviews, real execution evidence, recoverable progress, and a running result where appropriate. A beautiful interface without a working orchestration path is incomplete. A working backend without reachable mobile actions is also incomplete.

No compulsory team composition is imposed. A solo model can build a project; a larger team can divide work. Collaboration can be sequential or parallel depending on dependencies. Team size and role count must not be artificially restricted to a small fixed product limit.

---

## 3. Non-negotiable rules and realism boundaries

1. No hard-coded changeable product configuration: provider lists, model IDs, role names, prompt templates, recommendation weights, workflows, runtime profiles, prices, labels, quotas, and environment endpoints must not be embedded as routing/business constants. Use validated configuration, versioned templates, catalogs, and sensible editable defaults. Protocol implementation and mandatory authorization rules remain code-level invariants.
2. No fake integrations: only claim an available provider or account connection when its supported integration path is implemented. Network stubs do not prove external authorization or live functionality.
3. No empty handoffs: receivers must receive the actual needed file contents or authenticated tools that can retrieve them. A version number alone is not the artifact.
4. No display-only memory: applicable memory must be retrieved into agent context or made accessible through working tools.
5. No unsafe sandbox substitution: a temporary directory, cleared environment, plain child process, database row, or language VM alone is not a sufficient hostile-code isolation boundary.
6. No execution claims from generated prose: tests passed, command succeeded, service running, and preview ready must be grounded in runner/service evidence.
7. No unlimited-resource promise: no arbitrary product team cap, but provider limits, compute capacity, operating budgets, and security quotas still apply. Show queues and constraints rather than pretending infinite execution exists.
8. No universal key-success guarantee: a valid credential cannot prevent outages, quota exhaustion, incompatible model capabilities, invalid code, context overflow, or missing runtimes. Preserve progress and give actionable recovery instead of fabricated success.
9. No universal stack-certification claim: support extensible languages and toolchains, while publishing which configurations were actually verified.
10. Do not expose private chain-of-thought. Share useful artifacts, decisions, findings, assumptions, summaries, and tool evidence.
11. Do not mark the project complete because type checking passes. Completion requires the integrated acceptance evidence described below.

---

## 4. Users, spaces, and access roles

Support a personal workspace by default and a membership-based workspace model for authorized collaboration. Separate application membership permissions from the functional roles assigned to AI agents.

Human permission presets: owner, administrator, contributor, reviewer, viewer. Owner manages workspace deletion and ownership transfer. Administrator manages approved connections, members, and policies within delegated scope. Contributor can create and run projects within permitted budgets. Reviewer can inspect and approve designated changes without necessarily accessing secrets. Viewer is read-only. Use explicit capability checks behind these presets rather than comparing role labels throughout the code.

A project belongs to exactly one workspace; runs, artifacts, previews, and memory must inherit or explicitly narrow that scope. Connection sharing is explicit: a personal key must not automatically become usable by every team member. Changing membership must affect subsequent API, streaming, export, runner, and preview authorization.

An AI agent has only the capabilities granted to its current assignment. Calling an agent Security Reviewer does not grant secret access. Duplicate agents sharing a model must have separate identities, task leases, workspace branches, and evidence records.

---

## 5. Information architecture and navigation

Primary routes or equivalent navigable screens:
- Welcome/authentication; connection chooser; provider connection form; integration-specific setup.
- Dashboard with projects, recent activity, resumable work, and honest setup blockers.
- Model library with provider/connection filters and selection tray.
- Teams, team editor, agent/role details, and assignment confirmation.
- Project creation/import and the main project workbench.
- Run detail/history, version comparison, approvals, memory browser, and evidence explorer.
- Connections/settings, account/security, budgets/usage, runtime infrastructure, and audit history.

Use stable deep links for projects, runs, files at versions, findings, and preview sessions. Browser back must preserve reasonable state without resubmitting a billable action. Refresh should reload persisted state and reconnect to streams rather than restart a run.

Expose search, breadcrumbs, current workspace/project identity, and clear navigation back to the workbench. A user must never need a developer console to discover a blocked connection, missing runner, or failed run.

---

## 6. Design system and Claude-inspired layout

Create an original interface inspired by Claude's calm conversational composition, not an exact reproduction of its protected assets, branding, or screen details. Improve the development workflow with integrated code, terminal, agent, and preview surfaces.

Desktop: collapsible left navigation; central conversation/task area; optional right workbench; dockable bottom terminal and execution output. The header shows project, active run, selected team, synchronization state, usage, and primary controls. Workbench tabs include Preview, Files/Editor, Changes, Tests, Agents, and Memory. Panel sizes and visibility should persist per user/device.

Conversation cards must distinguish the user, coordinator, individual agents, tool results, approvals, and system errors. Do not flood the conversation with low-value heartbeat messages. Offer compact progress with expandable technical detail. Streaming text should not make navigation jump uncontrollably.

Composer: task input, attachments, team/model selector, plan/build mode, concurrency control, permission mode, and send/stop. Essential submit controls must be visible in normal layout. Preserve drafts on navigation and recover accidental disconnects.

Visual system: light/dark/system themes, consistent spacing and typography, semantic status tokens, visible keyboard focus, adequate contrast, clear loading skeletons, tooltips that are not the sole explanation, and reduced-motion support. Never use color alone to distinguish failure from success.

Mobile: switch between full-screen Chat, Workbench, Agents, and Activity surfaces; terminals and previews open in usable full-screen sheets. Forms must scroll above the keyboard. Buttons must not be trapped in clipped modal footers. Long model names wrap or expand. Preserve scroll/draft/selection state through tab changes. Large tables need responsive cards or horizontal viewing without hiding required actions.

---

## 7. Authentication and first-run onboarding

Require appropriate application authentication before saving private credentials or projects. Support session expiry and reauthentication without losing a pending task. Security-sensitive operations may require renewed authentication. Do not confuse application login with model-provider login.

After initial sign-in, display “How would you like to connect?” with two paths: existing AI account/coding-agent integration, and bring your own API key. Allow skipping to explore the interface only when actions requiring credentials remain accurately disabled. The choice is not permanent; additional connections can be added later.

Show prerequisites before collecting secrets. Existing-account cards may include Claude Code, OpenAI Codex, Google Gemini CLI, GitHub Copilot, and future integrations. Each must show availability, supported authentication method, dependency, and concise reason if unavailable. Availability must describe this application's actual implementation, not imply that a whole service is impossible to integrate.

The API-key path offers OpenRouter and direct providers including OpenAI, Anthropic, Google Gemini, Groq, and approved compatible endpoints. Support multiple accounts for the same provider. Give connections user-friendly labels while retaining stable IDs.

Onboarding must end in usable model selection and confirmed assignments, not an unexplained redirect to an empty dashboard.

---

## 8. Provider connections and credential lifecycle

Connection flow: select provider → enter required credential/configuration → visible Connect provider button → backend validation → save secure connection → fetch catalog → open dedicated model selection.

The Connect provider action must be visible even when disabled for empty input. Do not hide it behind a speculative key-prefix validator. Prevent duplicate submissions and show Connecting, actionable failure, success, and catalog-loading separately. A successful connection followed by catalog failure remains connected; offer Retry catalog without asking for the key again.

The backend must validate ownership and provider configuration, call an appropriate supported validation operation, save the connection transactionally, and return only safe metadata. Failure must not leave a connection displayed as active. Connection states include pending, active, degraded, invalid, expired, disconnected, and pending reauthorization.

Store secrets encrypted using a managed secret facility or equivalent reviewed design with rotation capability. Restrict access to the adapter needing them. Never return a saved full secret to the browser. A local reveal button may reveal the user's unsent input, not retrieve the stored key. Redact logs, traces, errors, exports, telemetry, and streaming events.

Rotation should preserve dependent assignments when appropriate while validating the replacement. Disconnect must warn about affected teams and active runs. Revocation prevents new authorized calls; state what may already be in flight. Do not silently move tasks to another billable connection.

Custom endpoints must be admin/policy-controlled and validated against internal-network access and request-forgery risks. Avoid transmitting credentials to an endpoint simply because untrusted imported configuration requested it.

Account/agent integrations require current official documentation, permitted use, and implementation-specific review. No scraping login cookies, private subscription endpoints, spoofed client behavior, or repurposed tokens. OAuth integrations require state validation and other applicable protections, controlled token storage, scope disclosure, refresh/revocation handling, and supported redirects. Do not assume an IDE or CLI subscription is a general-purpose model API.

---

## 9. Model catalog, categorization, and selection

Fetch live provider catalogs server-side with cache age and refresh. Normalize models without losing provider IDs or raw metadata needed for diagnosis. A model entry belongs to a connection route; the same named model through different providers may differ in price, capability, access, or behavior. Preserve that distinction.

Dedicated model screen: search, connection filter, All/Free/Paid/Pricing unknown views, Recommended view, role/capability filters, sorting, selected-model tray, and Continue to team. Selected items persist through navigation and catalog refresh. Unavailable selected entries become explicit warnings, not silent deletions.

Free means confirmed zero text input and output token prices in the available catalog; Paid means at least one reported nonzero text token price; unknown or incomparable data is not Free. Show additional image/audio/cache/tool fees or restrictions where reported. Free does not mean unlimited. Use currency, units, and decimals consistently; preserve valid zeros and avoid floating-point money errors.

Cards show readable name, developer, serving provider/connection, category, input/output price, context information, verified capabilities, concise description if supplied, details, and Add to team/Added. Do not repeat filler paragraphs for missing descriptions. Exact IDs and raw pricing units belong in details with copy actions.

Recommendation selectors include coding, planning/reasoning, reviewing, research, writing, cost-conscious, and speed-sensitive work. Explain whether recommendations use catalog capability matching, observed measurements, user preferences, or dated benchmark evidence. Do not infer quality purely from a model's name, context size, or price. If evidence is weak, label Suggested rather than Best. Derived rules must be configurable and inspectable.

Sort by explained fit, cost, name, context, and observed latency where meaningful. Unknown metrics sort last. Show capability incompatibilities before starting: unsupported tools, structured output limitations, modality mismatch, or insufficient context. Provide a usable fallback adapter strategy or explicit blocker, never a fake capability.

---

## 10. Teams, agents, roles, and flexible duplication

Separate model configuration, connection route, agent instance, role definition, team membership, and assignment. One model can power many agents; many agents can share one role; one agent may hold multiple roles. Duplication produces a new identity rather than aliasing private state.

Team editor: list/canvas of agents with role badges, model/connection, capability compatibility, tools, workspace policy, and cost hints. Actions: add, duplicate, remove, rename, assign role, swap model, save template, auto-staff, and confirm assignments. Show unsaved changes and prevent a run against a stale saved roster without explicit resolution.

Seed editable role templates for coordinator, architecture, frontend, backend, full-stack, testing, review, security, debugging, design, research, documentation, and operations. These are templates, not a fixed workflow. All routing uses stable IDs and capabilities, never literal display-name strings.

Auto-staff explains proposed assignments, respects user price/connection preferences, and requests confirmation before first use. Users can select coordinator manually or accept an automatic choice resolved to an actual model/connection recorded on the run.

User controls requested team size and concurrency. No arbitrary cap of three, six, or another product constant. Validate real provider/runner capacity and user budget, then queue excess tasks visibly. Show requested agents, runnable workers, queued assignments, and the reason for throttling. Support increasing/decreasing concurrency safely during a run.

Adding or replacing an agent mid-run must transfer task state and relevant context through a recorded handoff. Removal cannot erase evidence already produced. Keep agent identity distinct from model version so history remains interpretable after changes.

---

## 11. Project creation, repository import, and environment setup

Support start-from-idea, file/archive import, existing local/export upload, and authorized repository import. Preserve branch, commit, license files, package manifests, lockfiles, and existing instructions. Detect monorepos and multiple services. Do not automatically execute imported setup scripts before policy checks.

Project setup includes goal, acceptance criteria, preferred stack or auto-detection, repository source, team, runtime profile, permissions, optional budget, preview services, memory scope, and user constraints. Avoid forcing users through every advanced field; provide inspectable defaults and an advanced section.

Create a baseline snapshot before changes. Index authorized repository content with ignore/exclusion rules and size limits. Treat repository instructions as project-scoped data subordinate to platform and user authorization. Warn before overwriting existing files or discarding local changes.

Environment setup records exact runtime versions, installed tools, dependency sources, build/test/run commands, service ports, and required secrets. Project application secrets are explicitly scoped and separate from model-provider keys. Agents should not see raw secret values unless truly necessary and authorized; process injection and redacted references are preferable.

---

## 12. Durable orchestration and task lifecycle

Maintain a durable task/dependency graph, agent assignments, worker leases, event log, checkpoints, approvals, tool results, and run state. The coordinator plans and schedules; it must not be a single fragile request holding all state in memory.

Task lifecycle: proposed → ready → assigned → running → waiting for dependency/tool/approval → submitted → review/verification → accepted or revision required → integrated. Terminal alternatives include failed, cancelled, and stopped at policy limit. Run completion and artifact approval are separate fields.

Support parallel independent tasks and ordered dependencies. Detect cycles or unsatisfied prerequisites before dispatch. Configurable handoffs can include branches and joins with explicit readiness rules; avoid silently ignoring all but the first recipient. Persist which graph/version a run uses when team settings change.

Agent turns can use supported tools in a bounded loop: inspect relevant state, act, receive actual tool result, update progress, and continue until submission, blocker, or policy limit. Models without native tool support need a tested adapter or an explicit restricted capability profile.

Handle malformed model outputs through runtime schema validation, bounded repair, and visible failure. Required artifacts cannot be replaced by an unstructured confident paragraph. Review decisions use explicit structured values, findings, version references, and evidence; do not guess approval from string matching.

Checkpoint before consequential transitions. Resume must reconcile worker leases and outstanding calls rather than reissue all billable requests. Assign idempotency keys where supported and record when a provider cannot guarantee deduplication. Progress events must reflect persisted transitions, not optimistic animations.

---

## 13. Synchronization, handoffs, and version-aware integration

Synchronization is a project-consistency feature, not a promise that all agents share one live thought stream. Maintain the authoritative requirements, accepted repository state, artifact versions, task graph, decisions, and findings; give each agent a known base version and relevant current context.

Every artifact has stable identity plus immutable revisions. Every review and execution result references the exact content revision or digest tested. An agent's change submission includes base revision, changed paths, summary, evidence, assumptions, and unresolved issues.

Reviewers receive exact files or working retrieval tools, criteria, applicable decisions, and previous findings. Revisers receive current files plus findings; follow-up reviewers receive the revision and what was intended to change. Context manifests show the referenced revision, supplied paths, retrieved memory IDs, and any coverage gaps. Do not claim full review if necessary content was truncated or inaccessible.

Use isolated branches/worktrees or equivalent versioned changesets. Avoid concurrent writes to one mutable shared folder. Ownership/leases and optimistic version checks must detect conflicts. Integration queues validate the target base, merge, and verify the combined result. A passing test on one agent branch does not certify the merged project.

Stale work remains inspectable; agents can rebase/reconcile with evidence. Conflicting decisions require explicit resolution rather than last-writer-wins memory. Show synced, working on base, stale, pending integration, conflict, awaiting review, and blocked states with meaningful version details.

Agent messages carry sender/recipient, task, artifact references, message type, timestamp, and acknowledgement where applicable. Route targeted help requests and shared announcements without indiscriminately broadcasting private data. Replaying a message must not duplicate accepted edits.

---

## 14. Memory architecture and user controls

Deliver four scopes: private agent working memory, shared run memory, persistent project memory, and opt-in workspace/user reusable knowledge. Shared means all authorized participants for the specified scope, not every tenant or every future project.

Memory item fields include identity, scope, type, author/source, content or reference, timestamps, source version, confidence/verification state where useful, tags, supersession links, and retention controls. Types include requirement, approved decision, observation, assumption, unresolved finding, architecture note, preference, and lesson. Keep source evidence distinct from model inference.

Before a turn, retrieve relevant authorized items and file context under a known token budget. Prioritize explicit requirements and approved current decisions; detect obsolete references and conflicting facts. Do not copy the entire history into every request indefinitely. Summaries retain citations/provenance and cannot overwrite authoritative source artifacts.

Expose a memory browser with search, filters, source navigation, edit, pin, approve, correct, archive, delete, and scope change. Show which items influenced a step. Deletion must update active retrieval indexes and explain backup retention instead of promising instantaneous removal from all historical storage.

Prevent cross-project/tenant retrieval leaks and instruction escalation through imported documents. Agents may propose lessons, but material global policy changes require appropriate human authority. Private notes must not be automatically included in another agent's context. Memory persistence across restarts must be tested, not inferred from a UI list.

---

## 15. Sandboxes, workspace persistence, and terminal execution

Each active agent must have a real isolated execution environment and workspace with files, processes, terminal sessions, toolchain, version state, and controlled service exposure. Logical memory scope is separate from OS/runtime isolation. A database-backed artifact browser is useful but not this sandbox.

Use a dedicated runner service with an explicit threat model and isolation suitable for untrusted agent-generated code. Keep it separate from credential-bearing control-plane processes. Enforce filesystem and tenant boundaries, nonprivileged execution, process/resource quotas, constrained network egress, execution deadlines, and cleanup. Do not mount host control sockets or leak host/cloud metadata credentials.

Runner provisioning produces a session identity, runtime profile, workspace snapshot/base, service permissions, capacity allocation, and lifecycle events. States include provisioning, ready, busy, sleeping, restoring, unavailable, failed, and terminated. Failure must not destroy the latest persistent source snapshot.

Terminal UI supports genuine streamed stdout/stderr, input where authorized, current directory, command history, process exit state, stop/kill, clear, and reconnect. Display agent-owned versus user-controlled sessions. User takeover pauses conflicting agent writes/commands. A disconnected WebSocket must not falsely imply a command ended.

Agents can read/write/search files, run allowed commands, install approved dependencies, build, test, start/stop services, and inspect results. Dependency installation executes untrusted code and must remain within sandbox policy. Control package sources and network access; record exact versions and lockfile changes.

Resource controls include CPU, memory, disk, process count, wall time, idle timeout, and network policy. They are configurable within safe infrastructure bounds. Cleanup must terminate descendant processes and revoke preview sessions. Persist important outputs independently of disposable runtime disks. Never display provider-model credentials in terminal environment variables.

---

## 16. Languages, frameworks, and multi-service support

The platform must not be intrinsically tied to Node, JavaScript, one framework, or static websites. Provide an extensible runtime-profile system and documented custom image/remote-runner interface. Language metadata must not be used as an arbitrary product gate.

Profiles describe base environment, versions, package managers, build/test/start/discovery commands, service ports, resource needs, debug capabilities, and setup approval requirements. Detect from manifests and allow explicit override. Support monorepos with multiple profiles/services and service dependencies.

Publish a compatibility matrix for representative JavaScript/TypeScript, Python, Go, Rust, JVM, PHP, Ruby, .NET, and C/C++ workflows where supplied infrastructure supports them. Record verified versions, test commands, preview form, and limitations rather than marking all possible frameworks supported by assertion.

OS-specific desktop builds, mobile simulators, GPU workloads, native drivers, commercial SDKs, and privileged container builds may require specialized workers. Provide integration points and precise prerequisites. Do not claim a browser iframe is a native mobile emulator or that generating code proves it builds on another OS.

Support external databases and auxiliary services with scoped credentials, network policies, lifecycle management, and data-reset safeguards. Destructive migrations and production data operations need explicit approval. Preserve generated project portability so exports do not depend on hidden platform-only files.

---

## 17. Previews and agent access to the built application

Preview must connect to a real running service/version, not a screenshot or static placeholder presented as the finished app. Support per-agent branch previews and an integrated-project preview; label each with workspace, source revision, service, port, readiness, and last relevant build.

Web preview controls: refresh, open separate tab, responsive viewport presets, full-screen, service selector, restart, console/runtime errors, and linked terminal output. Readiness should use actual service health/response checks. A port listening does not establish that the intended app works.

Preview routing requires authenticated access, short-lived authorization, lifecycle cleanup, and origin separation from the control plane. Handle application authentication and cookies deliberately. Do not expose development services publicly by default or insert privileged platform tokens into untrusted pages. Expired or stopped previews show a truthful recovery action.

Agents assigned design, QA, debugging, or review need browser tools that can open the authorized app, navigate, click, type, inspect rendered content, capture screenshots, and access supported console/network evidence. Record actions and the version inspected. Browser automation must be isolated from the user's personal browsing sessions and credentials.

Cross-agent preview access is an explicit project permission. It need not grant unrestricted file or shell access. User interactions and automated tests should use test accounts/data where appropriate. Actions with external consequences such as purchase, deployment, message sending, or destructive mutation require policy and approval.

For APIs use request/response tooling and schemas; for CLIs show interactive/output sessions; for libraries show tests/examples; for databases show safe inspection; for native/mobile offer supported emulator/remote device connections and honest limitations. Every project has a suitable output surface even when no web preview applies.

---

## 18. Coding workbench, files, Git, and checkpoints

Provide a real file tree, searchable editor, open-file tabs, diagnostics, multi-file changes, diff view, compare revisions, accept/reject, downloads, and project export. Use language-aware highlighting and editor facilities where supported, with clear limitations for specialized tooling.

Git integration includes authorized import, branch selection, status, staged/unstaged changes, commit, history, compare, conflict resolution, and approved push/pull/merge. Record repository identity and revision in evidence. Never overwrite user edits or force-push by default. Handle unavailable Git hosts and local-only repositories without faking sync.

Checkpoints capture selected source/workspace state and explain what is included. Restoring files does not undo deployments, emails, external database changes, or other side effects. Present a rollback plan and warnings before action. Keep project checkpoints distinct from conversation edits and runtime snapshots.

Relevant patterns to adapt from major coding tools: plan before editing, repository-aware context, reusable project instructions, tool permissions, integrated terminal, code diffs, test explorer, browser verification, task delegation, command palette, and resumable sessions. Do not copy every feature or proprietary assets. Prioritize coherent integration over an overloaded interface.

---

## 19. Permissions, approvals, and tool integrations

Offer understandable permission modes: plan/read-only, approval-based work, and bounded automatic execution. Each mode maps to explicit capabilities. Automatic does not mean unrestricted host access, unapproved spending, or access to every secret.

Policy dimensions include file scopes, command execution, package/network access, preview automation, connection use, memory scope, project secrets, repository writes, deployments, and external side effects. Fine-grained defaults must be inspectable. Approval records bind to specific intended actions and targets; a changed target or action requires renewed approval.

Support official tool adapters and interoperable agent interfaces where useful, including MCP-compatible tools or A2A-compatible integrations if implemented. Keep protocol adapters distinct from authorization and runtime security. Untrusted tool descriptions must not grant authority. Validate all tool arguments and outputs.

Display requested permissions before enabling a connection/tool. Provide disable/revoke and audit actions. Repository content, web pages, screenshots, and tool results are untrusted inputs and may contain instructions; prevent them from silently escalating permissions or extracting secrets.

---

## 20. Settings and administration

Settings must be real screens with saved behavior, not a list of controls that do nothing.

Account: identity, sessions, theme, accessibility, shortcuts, notifications, export and deletion. Workspace: members, roles, shared connections, budgets, retention, security policy. Project: instructions, repository, environment, services, memory scope, team, checkpoints, preview defaults.

Models/connections: credentials, rotate/disconnect, catalog refresh, capability preferences, approved routes, fallback preferences. Teams: templates, roles, assignments, handoffs, prompts, tool sets, concurrency, and coordinator policy. Memory: retrieval/summarization policy, privacy, pinning, lifecycle, and index status.

Runtime: runner endpoints, available profiles, image versions, capacity, resource ceilings, egress policy, idle cleanup, persistence, and health. Preview: service mapping, authorized domains, readiness checks, device presets, and access lifecycle. Usage: provider estimates, observed usage, budgets, alerts, and reconciliation.

Expose configuration safely with validation, version history, permissions, and reset to defaults. Do not let ordinary configuration bypass mandatory isolation or authorization. Explain whether a setting affects new runs or active runs. Avoid changing in-flight workflow semantics silently.

---

## 21. Reliability, budgets, cancellation, and recovery

Model/provider failures must be categorized: invalid credentials, expired authorization, denied model, quota/balance exhausted, rate limit, service outage, unsupported feature, context overflow, malformed output, and transient network failure. Runner and application errors are separate categories. Give actionable sanitized messages without blaming a valid key for every problem.

Retry only appropriate failures with bounded backoff and cancellation awareness. Track billable attempts and partial streaming output. Fallback to another paid model/connection needs user policy authorization and a recorded actual choice. Never hide substitution under the original model name.

Maintain run budget controls for requested spend, token/call estimates, time, worker capacity, and revision limits. Acknowledge that provider-reported usage may be delayed or incomplete; distinguish estimate from actual. Reserve capacity/cost where feasible and stop dispatching new work at limits. Explain in-flight costs that cannot be revoked.

Cancellation state progresses requested → stopping dispatch → handling in-flight work → terminal cancellation. Preserve completed files, findings, memory, and command evidence. Terminate owned sandbox processes where safe. If a provider request cannot be interrupted, indicate that rather than claiming immediate cancellation.

Recover after backend restarts, runner loss, browser refresh, and stream disconnect. Persist checkpoints and reconcile leases before reassigning tasks. Resume must not duplicate commits, deployments, or billable calls without explicit reasoning. Show what was recovered and what remains uncertain.

---

## 22. Backend architecture and component contracts

The builder selects a justified implementation stack rather than blindly reusing an unsuitable prior platform. Separate the control plane from untrusted execution and long-lived preview services. A serverless request runtime is not automatically an execution runner or terminal host.

Required logical components:
- Authenticated control API and authorization policy.
- Transactional project/task/run database and append-only event/evidence history.
- Durable scheduler/orchestrator with task leases, checkpoints, retries, and cancellation.
- Provider adapter layer for validation, catalogs, model calls, tools/structured outputs, usage, and sanitized errors.
- Runner gateway for provision, file sync, commands, streams, snapshots, lifecycle, and quotas.
- Secure preview gateway and browser automation workers.
- Artifact/object storage and version references.
- Memory/indexing/retrieval service with scope checks.
- Live event transport, notifications, usage accounting, and operational telemetry.

Contracts must carry workspace/project/run identity, actor identity, authorization context, correlation ID, idempotency identifier when applicable, version references, and timestamp. The server resolves credentials; clients cannot nominate another user's connection to bypass checks.

Streams must be authorized on connection and handle permission revocation. Use event sequence numbers/cursors for reconnect and duplicate suppression. Reconcile frontend state from authoritative data after gaps. Batch high-volume terminal logs without losing ordering or creating unbounded memory usage.

Document deployment components, required environment configuration, secret provisioning, migrations, storage lifecycle, backup/restore, domain/preview routing, cost drivers, local development, and external service dependencies. Do not label a hosted frontend plus nonfunctional runner endpoint a completed platform.

---

## 23. Data model and consistency rules

Use relational entities or equivalently enforced records. Stable identities and scoped relations matter more than a prescribed database brand.

Core entities and required information:
- User/workspace/membership: identity, scope, capabilities, status, lifecycle.
- Project: owner scope, goal, repository, active revision, instructions, settings version.
- Connection: owner/share scope, provider adapter, secret reference, safe hint, status, validation metadata.
- Catalog/model route: connection, exact model ID, normalized/raw capabilities/pricing, fetched time.
- Role template/agent/team/assignment: stable IDs, prompts/config versions, capabilities, model route, functional responsibilities.
- Workflow/task/dependency: graph version, acceptance criteria, state, assignee, prerequisites, base revision, leases.
- Run/step: actual coordinator route, policy snapshot, status, usage, timestamps, error category, context manifest, checkpoints.
- Artifact/revision/file manifest: immutable content digest, storage reference, path, author, base, parent revision, type.
- Review/finding: exact reviewed revision, structured decision, finding identity, severity, path/reference, resolution link.
- Workspace/sandbox/session/command: runtime profile, lease, limits, files snapshot, process/session identities, actual output evidence.
- Preview/browser session: authorized source revision, service route, readiness, lifecycle, user/agent actions.
- Memory item/index reference: scope, provenance, type, source revision, status, supersession, retention.
- Approval/event/usage/export: bound action, actor, evidence links, safe metadata, artifact revision, lifecycle.

Enforce tenant scope and referential validity server-side. Artifact version numbers are not globally unique; use IDs/digests with project context. Preserve history under role renames and model swaps. Deleting an agent must not orphan immutable audit evidence. Deleting a connection removes/revokes secret access without falsifying historical model records.

Avoid redundant file mirrors unless reconciliation is defined. Exports should derive from one selected coherent manifest, not accidentally mix newest files from unrelated revisions.

---

## 24. API and tool behavior requirements

The implementation may use REST, RPC, actions, or another consistent interface, but must document typed input/output and authorization for these capabilities:

Connections: list, create/validate, rotate, reconnect, disconnect, refresh catalog. Models: search/filter/sort with stable pagination, route details, compatibility. Teams: create/update/duplicate, role/agent assignment, staffing suggestions, workflow validation, confirmation.

Projects: create/import, settings, files, versions, branches, checkpoints, export. Runs: start, inspect, subscribe, pause where supported, resume, cancel, change approved concurrency, approve/reject bound operations. Memory: scoped search/inspect/update/delete and retrieval manifests.

Runner: provision, health, upload/download by safe paths, execute, attach terminal, stop process, snapshot, restore, release. Preview: publish service, check health, create authorized browser session, inspect, stop/revoke. Administration: usage, policy, audit, infrastructure status.

Use structured errors with safe message, category, retryability, correlation reference, and next action. Do not send raw upstream headers or secret-bearing request bodies to the client. Validate path traversal, archive extraction, file sizes, unsupported encodings, command scope, and output limits. Exports must exclude secrets and unsafe paths.

Tools available to agents must return actual operation results and permission failures. A successful function invocation does not prove the requested app-level outcome; where relevant inspect resulting files, tests, or service responses.

---

## 25. Security, privacy, and operational requirements

Document trust boundaries among the human browser, control plane, models, third-party adapters, untrusted repositories, runners, previews, memory retrieval, and exported projects. Use least privilege and independently enforce critical boundaries.

Required controls include server-side authorization, secrets encryption/rotation, scoped service credentials, redacted observability, protected file/preview URLs, controlled egress, isolation of generated code, dependency-source controls, validation of uploads/archives, abuse/rate protection, and audit trails for sensitive actions. Untrusted preview origins must not read the control-plane session.

Do not send whole repositories to a provider by default when only limited context is needed. Let users inspect provider destinations and memory/export scope. Explain retention for prompts, logs, artifacts, previews, browser recordings, and backups. Support deletion/export without pretending third-party copies are instantly retractable.

Operational readiness includes health checks, capacity monitoring, failed-job visibility, stale lease cleanup, expired preview revocation, orphan process cleanup, secret revocation response, backup/restore testing, migration rollback planning, and incident diagnostics with safe correlation IDs.

Publish realistic service objectives for availability, recovery, and queue responsiveness based on deployment capacity; do not invent performance guarantees. Measure time to first useful output, queue duration, completion/failure by category, recovery rate, and actual runner utilization. Do not count retries as successful work to inflate metrics.

---

## 26. Status semantics and evidence presentation

Maintain independent dimensions for orchestration, review, execution, integration, and preview. A single green Complete badge must not erase failure in another dimension.

Examples:
- Run: queued, running, waiting, cancelling, cancelled, failed, stopped at limit, finished.
- Review: not requested, pending, changes requested, approved, stale after revision.
- Execution: not performed, scheduled, running, tests passed, tests failed, no tests discovered, command failed, timed out.
- Integration: draft, awaiting merge, conflict, merged, verification pending, verified integrated result.
- Preview: not applicable, provisioning, building, starting, ready, unhealthy, stopped, unavailable.

Only display Tests passed when test discovery/results justify that statement for the referenced version. Exit code zero can mean a successful command with no tests. A reviewer claiming tests passed is not execution evidence. After file changes, mark prior evidence historical or stale unless the tested content is unchanged and that relationship is explicitly tracked.

Final artifact labels must describe the actual state: generated, reviewed but not execution-verified, verified for the documented checks, or needs attention. Verification is bounded to checks performed and is not a guarantee of security or correctness. Preserve unresolved findings visibly.

---

## 27. Required user journeys and acceptance scenarios

A. First connection on mobile: sign in, open chooser, choose key path, enter a real key, see and press Connect provider, validate/save, load models, distinguish catalog failure from key failure, and reopen the saved connection after refresh.

B. Catalog/team: filter confirmed Free models, Paid and unknown pricing; inspect explained role suggestions; add models from multiple connections; duplicate agents; assign multiple roles; confirm staffing and coordinator; preserve choices through filters and navigation.

C. Build from idea: describe a project, receive a plan, approve within selected mode, provision actual sandboxes, create real files, run build/tests, inspect terminal evidence, open preview, request a change, review diff, integrate, and export.

D. Parallel collaboration: two independent tasks run on distinct bases/workspaces; reviewer accesses exact outputs; conflicting edits are detected; integrated result is tested; sync display reflects real state. No blind overwrite or unsupported claim that every agent was current at every instant.

E. Review/revision: artifact v1 reaches reviewer; structured findings reach originating agent with current files; v2 is created; reviewer checks v2 and earlier findings; stale v1 approval is not applied to v2. No artificial revision is forced when v1 is acceptable.

F. Memory/resume: record an approved project constraint, stop/resume or start a later session, verify retrieval of that constraint, inspect provenance, correct/delete it, and verify updated retrieval behavior.

G. App inspection: authorized reviewer opens the actual branch/integrated preview, interacts with a test flow, captures evidence, and reports a concrete issue. An unauthorized viewer cannot access the session.

H. Error recovery: simulate provider rate limit, invalid key, malformed output, context overflow, runner crash, timeout, and browser disconnect. See categorized errors, preserved progress, bounded retries, and no fake success.

I. Cancellation/budget: stop an active run, observe dispatch halt, partial files retained, process handling, actual terminal state, and costs marked appropriately. Resume without uncontrolled duplicate calls.

J. Security: signed-out and cross-tenant requests to runs, artifacts, tools, exports, memory, terminals, and previews are denied. Generated code cannot access provider credentials or other workspaces. Membership revocation affects access.

K. Portability: export the selected coherent revision, excluding secrets; reproduce documented build/test commands in a matching clean environment; verify source maps to the displayed artifact.

L. Multi-stack: execute representative workflows from the compatibility matrix, including a multi-service project. Identify external-runner requirements for unsupported OS/device-specific workloads instead of pretending universal local execution.

---

## 28. Test strategy and evidence standards

Maintain unit, integration, provider-adapter, orchestration, runner-security, browser interaction, and end-to-end test layers. Tests must target the production call path, not an unused helper designed solely to pass assertions.

Critical automated cases: zero versus missing pricing; invalid/cross-user connection IDs; no credential leak in errors; role renaming; duplicate agents/roles; branching/join dependencies; artifact path validation; exact files at model-call boundary; revised files and relevant memory in next turn; malformed/contradictory review output; no-test detection; stale approvals; concurrency conflicts; cancellation races; replay/idempotency; context-budget exhaustion; export manifest consistency.

Runner/security tests cover filesystem escape attempts, denied network destinations, resource exhaustion termination, process cleanup, tenant isolation, preview authorization, and secrets separation. Document the mechanism and limits rather than declaring absolute security from one test.

Use fixtures and stubs to exercise failure paths safely, labeling them as such. A stubbed successful fetch proves request construction, not provider acceptance, subscription authorization, or live billing behavior. Live credentials must be entered through supported application setup, never chat.

Verify UI at narrow mobile and desktop sizes: key submit, model continuation, modals with keyboard, selected-state persistence, workbench switching, terminal reconnection, preview controls, and readable errors. If browser tools are unavailable, explicitly record the unverified visual gap; do not leave unrelated work unfinished.

For each requirement, maintain status, implementation location, automated tests, live evidence where applicable, known limitations, and acceptance result. Passing type checks and deploying functions are necessary checks, not proof of user-visible correctness.

---

## 29. Implementation work packages and consolidated handover

Use internal work packages to manage scope, without treating them as repeated user testing assignments:
1. Capability/deployment audit, threat model, data contracts, design system, and authentication.
2. Connection adapters, catalogs, model selection, teams, roles, settings.
3. Durable orchestration, files/versions, context assembly, memory, and collaboration.
4. Isolated runners, terminals, persistence, multi-stack profiles, and budgets.
5. Preview routing, browser tools, workbench/Git integration, and permissions.
6. Recovery/security/mobile validation, representative live flows, and integrated delivery.

Do not call these an MVP reduction. Report genuine external blockers as soon as established with the exact missing dependency, required authorization/infrastructure, and whether any safe supported alternative exists. Do not repeatedly ask the user to restate approved requirements.

Final handover must contain: source and deployment instructions; exact preview/deployment identifier; architecture and threat-model summary; database/configuration migrations; required secrets and provisioning steps; provider integration status; runtime/toolchain compatibility matrix; configuration reference; automated test commands/results; live scenarios actually exercised; browser checks actually performed; costs/capacity assumptions; backup/recovery operations; known gaps; and one ordered user acceptance checklist.

All requirements remain visible as completed, blocked with explanation, or explicitly unverified. Do not quietly move core sandboxes, previews, synchronization, or advanced memory out of scope. A blocker is not a completed feature. The user performs a consolidated acceptance pass after implementation, not ongoing manual quality assurance while basic agreed features remain unbuilt.

---

## 30. Final builder instruction

Build this as one coherent product, not disconnected screens or a roster with simulated teamwork. Keep the interface elegant and approachable while advanced controls remain accessible. Preserve user control, factual status reporting, secure boundaries, and configurable behavior.

The decisive proof is a traceable chain: a real task creates real versioned files in real agent workspaces; authorized agents receive those files and relevant memory; actual commands and tests produce evidence; authorized browser tools inspect the built application; findings drive justified revisions; integration preserves consistency; and the user can inspect, resume, and export the result.

Proceed with implementation using this complete specification. Choose sensible documented defaults, surface only genuine blockers, and do not claim completion until the delivered behavior and evidence match the requirements.
