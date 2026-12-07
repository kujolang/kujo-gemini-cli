# Architecture, policy and evidence

Gemini loads the extension context, commands and skills and starts one stdio MCP process. Node handles MCP framing, child supervision and canonical workspace identity. Kujo owns catalog queries, workspace-binding validation, verification, checksum generation and receipt inspection. The adapter passes fixed executable names and structured arguments. A request cannot choose an executable, path, network destination or configuration file. An untrusted Kujo worker gets only the required native capabilities and no inherited environment. The operator launcher alone can start Gemini with its ordinary environment for configured authentication.

Selecting `authorize` grants repeatable permission to verify one artifact within the resolved working directory. The configured check may create one local receipt per execution. Use it only in a workspace and user account you control. Revocation prevents future admissions and does not roll back an admitted operation. Command and skill text is advisory. Gemini's own sandbox, policy and approval controls apply separately. Runtime restrictions and scope checks supplement the host's policy. The extension does not provision an OS sandbox for Gemini or control other Gemini tools.

The path grammar allows non-hidden ASCII segments; check input is bounded to 1 MiB. Native beneath-root reads reject traversal and symlinks. The worker does not return artifact bytes. The directory identity pairs the canonical path and filesystem identity, and the parent checks owner-only directories on POSIX. Use a trusted copy of the extension and a trusted Kujo executable on an absolute `PATH` entry. Same-user code, a compromised runtime or a hostile concurrent local process falls outside the boundary. Protect evidence with filesystem or runner isolation if those actors are in scope.

## Evidence

Evidence lives under `~/.kujo-gemini-cli/receipts/WORKSPACE_ID/RECEIPT_SHA256.json`. The ID is SHA-256 of the stored bytes. Compare it independently with `shasum -a 256`. The result records execution, verification, approval digest, authorized relative path, expected and observed artifact digests, timing, and observed host metadata when available. Source revision comes from a bounded Git HEAD read when available. Git HEAD identifies the checkout revision and does not describe uncommitted changes. Session identity and model labels are observed only in terminal-managed headless runs. No credentials, artifact bytes or raw conversations are written to the extension's receipt. Gemini can retain its own session history under its own settings.

The receipt hash detects changed bytes and is neither a signature nor proof of identity. Evidence files grow per invocation and are retained for operator review. The extension applies no automatic retention or upload. A binary, model or workflow that generated certain artifact bytes is outside the proof provided by this check. A valid receipt does not certify implementation or release readiness.

## Hooks and sessions

The package leaves lifecycle hooks off until configured. The operator can enable either native SessionStart or SessionEnd independently. Hooks retain only the allowlisted event, source or reason, workspace ID, session ID and timestamp, and only in a bound workspace. Identical observations coalesce by checksum. A resume event is labeled only when Gemini provides that source. The headless receipt can be joined to an observed session on its session ID. Tool history, delegated relationships and other lifecycle events are outside this observation contract. SessionEnd is best effort in Gemini itself.


## Additional execution boundaries

Canonical reviews require an operator-approved standalone Git checkout. The review worker checks pinned source trees and official runtime bytes, refuses executable Git configuration and linked metadata, and executes only fixed canonical commands. ShipCheck adds scan-path checks. The review subprocess receives no ambient user credentials, and the tool exposes only bounded summary fields. Full receipts are private workspace-scoped evidence and may contain repository metadata. The filesystem and repository must remain operator-controlled throughout a review.

Dispatch authorizes exact plan bytes from the terminal and registers one effect-free checksum handler. Its output directory is generated in private workspace state by the adapter. The workflow worker receives no process, shell or network rights. Gemini can inspect retained state and trace by run ID. A plan must be reviewed by the operator before each execution.

The separate Workcell Dispatch route runs a committed workflow under the pinned fixture engine. Workcell enforces a read-only root filesystem, a disposable source copy, no network and resource limits. It returns the canonical workflow state separately from the verified artifact manifest. A paused state never counts as completed verification.

Local delegation requires an operator-approved plan and a trusted Ollama service on loopback. The pinned Kujo worker restricts HTTP to the two local endpoints and refuses redirects. It exposes no tools to the delegated role and checks the canonical payload and response schemas. Redact checks the task before inference and holds responses with detections or scanner failures. Replay verifies the complete stored receipt and its original response bytes. The response remains untrusted. Account-level trust in the local daemon and model files is required.

Software Factory submission is confined to the explicit operator terminal command, a native grant with submit authority and the digest of the frozen mission. The canonical offline doctor runs before the native controller writes submission intent. The controller's terminal status supplies no release or deployment authorization.

Factory checks use one bound, non-symlink workspace directory per factory, a reviewed manifest digest, and bounded file and path checks. Verification reads listed files and writes a local receipt. Replaying a deterministic artifact check requires the same current authorization and does not invoke a model.

RunLedger history opens only the workspace’s conventional ledger through bounded beneath-root reads. Listing exposes record IDs, which can contain task or model slugs. Inspection retains a source digest, recorded status and known numeric token counts. The adapter omits note text, commands, prompt paths and the work directory from the output.

Headless restoration selects only the exact Gemini UUID from a valid prior workspace verification receipt. The original artifact authorization must still match. The host records a link only after Gemini reports the expected UUID. Gemini retains its normal model, context and approval behavior during restoration.
