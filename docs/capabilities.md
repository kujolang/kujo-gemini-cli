# Capability reference

## Native tools

| Tool | Inputs | Result and effects |
| --- | --- | --- |
| `kujo_discover` | Optional keyword, kind, profile, offset and limit | Bounded summaries, total, next offset. Includes agents, teams and workflows. |
| `kujo_inspect` | Exact ID | Catalog descriptor marked `reference` or `operator_authorized`. Ability descriptors include upstream schemas, effects, dependency and source references. |
| `kujo_cms` | Exact CMS ID and JSON input | Reads the bound loopback CMS through the CMS-owned permission checks. The two SEO writes use the operator terminal approval flow. |
| `kujo_ssg` | Exact SSG ID and JSON input | Runs pinned SSG inspection and validation helpers. Artifact export uses the operator terminal. |
| `kujo_isolated` | Exact operation ID and approved plan SHA-256 | Consumes one operator grant for a network-disabled Workcell run and returns verified receipts and declared artifacts. |
| `kujo_status` | Empty object | Local runtime version, opaque workspace ID and binding presence. Reads runtime and state metadata. |
| `kujo_doctor` | Empty object | Runtime compatibility and operator setup guidance. |
| `kujo_execute` | Exact operation ID. Workcell requires a run ID. | Gives operator-authorized product results with a private receipt. Includes Workcell evidence, Fence, Concord, RunLedger, Muzzle, PackWrite and MCP. |
| `kujo_validate` | Exact validator ID and inline document. Agent payloads require an agent ID and action. | Runs canonical schema, Eval and Redact checks. Handoff and agent schema checks use locally bundled contracts and return a validity verdict and document digest. |
| `kujo_replay` | Workspace artifact receipt SHA-256 | Rechecks the current artifact under its original binding without a model call. |
| `kujo_factory_verify` | One exact supported factory ID | Verifies a bound export against its manifest digest and retains evidence. |
| `kujo_factory_control` | Status, evidence or artifact digest action with a scoped Software Factory submission ID | Reads canonical control data. Artifact digest requires a run ID and a relative textual artifact path. |
| `kujo_delegate` | One operator-approved delegation plan SHA-256 | Runs the selected canonical advisory role with a named local Ollama model. Retains a receipt and schema-checked response. |
| `kujo_model_replay` | Delegation receipt SHA-256 | Verifies the recorded response and receipt digests before returning the original response. |
| `kujo_workflow_status` | Exact workspace Dispatch run ID | Checks the retained workflow envelope and available terminal state and trace. |
| `kujo_receipts` | Lowercase SHA-256 ID | Reads and verifies a workspace-scoped receipt. |

MCP carries each result as structured content and a JSON text block. Input contracts reject unknown fields. Errors use `ok: false`, a stable code and a bounded message. An observed digest mismatch remains a valid tool result and returns an explicit failed verification verdict. The terminal launcher maps it to exit 1.

The [Ability inventory](../catalog/abilities.json) contains direct Foreman, SSG and MCP package definitions, the CMS pack declarations, and [native Gemini operations](../catalog/native-operations.json) backed by independently verified Kujo product sources. The [source records](../catalog/catalog-sources.json) give each repository, revision, path and file checksum. Profiles filter search. A row with a native operation names its Gemini route. Other rows describe product capabilities, including service-owned CMS contracts. Agent and factory references are read directly from their own registries and packages.

## Remaining coverage

All 48 entries in `catalog/abilities.json` have a native binding. This measures bindings for this extension’s catalog, including the two added RunLedger projections. Separate agent, team, factory and workflow records are outside the count. Some bindings expose constrained product contracts.

| Operation scope | Required boundary or qualification |
| --- | --- |
| `kujo.foreman.verification.execute` | Execute a check ID from Foreman's canonical plan against an exact Git commit in Workcell. Use a stable idempotency key. |
| `kujo.foreman.repair.apply-bounded` | Apply the canonical documentation typo repair inside a disposable Git worktree and export the patch. The source workspace is read-only to the operation. |
| `kujo.ssg.site.build`, `kujo.ssg.site.build-shards` | Run the canonical build and sharding script inside an offline Workcell. Return a verified site archive, with no implicit publication. |
| General workflow execution | `kujo.gemini.workcell.run` accepts approved argv and declared artifacts under the same local isolation profile. `kujo.dispatch.workflow.run` runs a contained workflow through canonical Dispatch fixture mode. The separate checksum route remains available. |
| Delegation and factory missions | Local advisory delegation supports eligible registry roles. Chain of Command enrollment remains upstream. Software Factory supports preparation, inspection and a terminal submission route gated by canonical preflight. Live factory completion requires separate qualification. |

### Direct product checks

Run `validator-bind /absolute/path/to/cache` from the operator terminal first. The host verifies Kujo and the pinned source tree, then uses the same binding for interactive and headless tool calls. Reports contain bounded summaries, upstream exit codes and output digests. The local receipt records what the adapter observed. These checks do not start providers, run repository test commands, or apply changes.

| Operation ID | Input and result |
| --- | --- |
| `kujo.mcp.manifest.validate` | Reads the workspace's `mcp.manifest.json`. Returns verdict, error count and canonical receipt ID. |
| `kujo.gemini.workcell.evidence.verify` | Takes a Workcell run ID. Checks manifest coverage, artifact checksums and receipt schema under `.workcell/runs/`. Returns separate manifest and receipt verdicts. |
| `kujo.gemini.runledger.runs.list` | Lists up to 20 run IDs from the workspace ledger and returns a continuation cursor. |
| `kujo.gemini.runledger.run.inspect` | Takes an exact `ledger_id`. Returns recorded status, token counts when present, and the source record checksum. |
| `kujo.gemini.muzzle.workflows.count` | Takes no arguments. Returns the count from the canonical Muzzle list operation. |
| `kujo.gemini.packwrite.pack.validate` | Takes no arguments. Validates the workspace's configured local pack and returns verdict and problem counts. |
| `kujo.foreman.verification.plan` | Takes no arguments. Returns planned check IDs and their required flags. |
| `kujo.foreman.change.analyze` | Takes exact full base and head Git commit IDs under `review-bind`. Retains counts and a diff digest. |
| `kujo.foreman.release.judge` | Takes a JSON object with a `run`. Returns the canonical judgment marked as caller-supplied evidence. |

## Native commands

| Commands under `/kujo:` | Function |
| --- | --- |
| `status`, `capabilities`, `doctor` | Extension and runtime diagnostics. |
| `spec`, `dispatch`, `workcell`, `review`, `shipcheck` | Find and inspect upstream contracts. |
| `verify` | Run the authorized check through MCP. |
| `receipts`, `evidence`, `replay` | Inspect known verification receipt IDs or discover related operations. |
| `history` | List workspace RunLedger IDs or inspect the recorded state of an exact run. |
| `agents`, `delegate`, `factories`, `policies` | Discover ecosystem setup and requirements. |

Command arguments contribute prompt text. Tool schemas remain the operational boundary. Prompt command execution depends on the configured Gemini model and host permissions.

Skills cover specification, isolated work and recovery, verification, evidence, collaboration and release. They are advisory and load on demand. The extension ships concise Gemini-specific workflow guidance. Canonical agent packages and third-party skills retain their original source and formats.

## Upstream capabilities

- **Review and verification.** PatchBrief, ChangeBucket and ShipCheck invoke the canonical Ability pack with pinned product sources and Gemini-owned workspace bindings. The example runs operator-selected Eval and ShipCheck checkouts from CI.
- **Workflow and policy.** The operator terminal runs constrained checksum workflows through Dispatch. Authorize a committed fixture-mode workflow for Workcell to use canonical Dispatch routing offline. Local Concord drift inspection runs through `kujo_execute`. Live provider Dispatch jobs, Workflows, Muzzle and Watchdog require their canonical runtime interfaces and authorization.
- **Accountability and replay.** RunLedger provides a bounded count, paginated ID listing and exact record summaries. Casefile, Lens and Agent Black Box require their canonical interfaces. Reinspect an immutable extension receipt by checksum, or rerun an artifact check and compare the digests. Use `kujo_model_replay` for retained local model responses. Dispatch and Workflows replay remain in their canonical tools.
- **Agents and teams.** Inspect the manifests, schema contracts and permission bounds for all 85 agents, or find the membership of a canonical team. Validate a `kujo.handoff/v1` payload using `kujo.agents.handoff.validate`. Validate input or output against an exact role using `kujo.agents.payload.validate`. Read-only and advisory roles can return a schema-checked local model response. Chain of Command execution and collaboration still require runtime enrollment and policy mapping.
- **Workflow inventory.** The 44 reference entries come from the canonical Workflow catalog. Each includes its native entry point, requirements, approvals and evidence contract. Gemini runs committed Dispatch fixture workflows through approved Workcell plans. Each workflow still needs an available fixture provider and supported local contracts.
- **Factories.** The five catalog entries include Software Factory, WebOps, VideoOps, Publishing House and Product Launch with upstream setting and package data. Gemini can verify retained export bytes for all five. Software Factory preparation, status, evidence and terminal-only submission use its native controller. Other factory missions use their upstream interfaces. The discovery audit found no independently deployable additional factory among the proposed names.
- **Knowledge and providers.** RAG, PackWrite, Howl and provider-specific workflows remain reference entries. Gemini keeps its own provider configuration. Ollama delegation uses the pinned Kujo Ollama package and a separately approved local plan. Other Kujo-managed providers require their own qualified runners.
