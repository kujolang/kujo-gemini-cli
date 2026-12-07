# Kujo Gemini CLI performance hardening

## Scope

This pass covers the native Gemini CLI integration before its standalone release. The integration connects Gemini’s stdio and terminal interfaces to pinned first-party Kujo product workers and local evidence. The relevant dependencies are Node 22+, Kujo 1.10.0, the qualified Gemini CLI 0.71.1 interface, pinned product archives, and optional local Docker, CMS, Ollama and Software Factory services. Other integrations and the workstation’s separate orchestration code are outside this audit.

Code revisions and measurements are recorded in the verification receipt below.

## Finding ledger

| ID | Priority | Area | Finding and evidence | Action | Status |
| --- | --- | --- | --- | --- | --- |
| H1 | P1 | Filesystem and CPU | `source-integrity.mjs` awaited an open, two stats, reads and close for each source member before beginning the next one. The pinned Dispatch tree contains 1,402 files. | Verify up to eight files at a time. Reserve the shared byte budget before reading each file and wait for every file handle to close on an invalid batch. Preserve canonical byte ordering and digests. | Fixed |
| H2 | P1 | Child output and memory | `host.mjs` buffered a complete headless transcript, decoded it into a string, split it, parsed every event and retained it through several scans. Receipts use five metadata fields. | Inspect JSON lines while the child runs and retain only the observation state. Enforce the existing total output ceiling and discard partial observations when the child is cancelled or fails supervision. | Fixed |
| H3 | P1 | Protocol framing | The MCP reader copied each pending frame on every fragment and repeatedly searched already scanned bytes. | Parse complete frames in place and grow a bounded scratch buffer only for partial lines. Keep the existing frame and concurrent-call limits. | Fixed |
| H4 | P1 | Startup | All commands and MCP startup loaded the agent registry twice and parsed the full agent contract set before executing, including doctor, hooks and artifact verification. | Load the agent modules only when exporting, delegating or replaying. Share the pinned product lock module across the three consumers. | Fixed |
| H5 | P1 | Catalog discovery | Kujo rebuilt a projected inventory before filtering. Exact inspection loaded the complete inventory and parsed the Ability catalog again for an Ability result. | Iterate eligible source groups directly, filter kind and profile before matching text, and read each needed catalog once. | Fixed |
| H6 | P2 | Child IPC | Every core call serialized all integration binding IDs, including artifact checks and hooks with no use for them. | Include the ID list only for catalog discovery and inspection. | Fixed |
| H7 | P2 | Runtime integrity | An official Kujo runtime check streamed the executable in 64 KiB pieces. | Use 256 KiB pieces with the same byte ceiling, SHA-256 and checks before and after the read. | Fixed |
| H8 | P1 | Cancellation | Source-tree verification kept opening and hashing files even after the active request was cancelled. | Forward cancellation to source verification and stop in-progress hashing at a file-read boundary. | Fixed |
| H9 | P2 | Version probes | Routine MCP requests probe the executable’s version. That overhead remains in measured discovery time. | Leave probes in place pending a design that preserves compatibility with operator-installed executables. | Needs more evidence |
| H10 | P2 | Provisioning and retention | The source-cache installer downloads pinned archives sequentially. Factory and Workcell evidence depend on their canonical retention contracts. | Keep download and evidence behavior. Measure cache construction and retention on a suitable host before changing operator-visible behavior. | Deferred |

## Coverage and compatibility

- **Phases 0–4:** Reviewed the extension manifest, shipped catalog, CLI and MCP entry points, Kujo workers, hooks, subprocess supervision, source pinning, product adapters, receipts, state and CI. Measured real pinned source and runtime verification plus representative terminal and MCP workloads.
- **Phases 5–6:** Reviewed `KUJO.md`, native commands, the six on-demand skills, field schemas, discovery paging, receipt inspection, replay, and model-facing output. Kept the structured result and legacy MCP text representation for compatible clients. No model-token or context savings were inferred from local IPC changes.
- **Phases 7–9:** Reviewed timeouts, aborts, scope and digests for approvals, private receipts, symlink and workspace boundaries, worker capabilities, and concurrent MCP admission. Existing safeguards and bounds remain enforced. Source proofs are recomputed for each operation. No integrity result persists across requests.
- **Phases 10–13:** Public CLI options, output schemas, tool names, error precedence, receipt formats, config, environment settings, dependency pins and release packaging are unchanged. New deterministic regressions cover integrity ordering, budget exhaustion, cancellation, fragmented stream bytes, malformed observations and tool-error precedence. No wall-clock CI threshold was introduced.
- **Phases 14–16:** Tracked syntax, source and startup changes here. Existing release, compatibility, fixture and artifact paths were retained. The integration has no external Node runtime dependency to remove. The protocol text representation and legacy Dispatch alias still serve existing contracts.
- **Phases 17–18:** Implemented the bounded changes above and ran the local baseline, targeted checks and comparable benchmarks described below.

## Security and remaining work

Workspace ownership, canonical executable identity, pin digests, capability flags, bounded filesystem reads, and single-use approval rules are preserved. Buffer reuse cannot expose bytes beyond the current frame. Hash workers reserve bytes before reading and keep file identity checks. The local and headless paths continue to distinguish model completion from independently verified artifacts.

No changes are required in another Kujo repository to adopt this pass. Replacing external cache path trust with immutable execution snapshots would need a separately designed contract and performance measurement. Historical Software Factory release completion and hosted-provider qualification remain separate from this performance pass. Hosted CI and optional live checks are listed in the verification receipt.

## Verification receipt

- Starting local revision `abe0c6c76ffd36393343c3978372b893bc858d28`. The corresponding remote baseline matches `6d1d12e` under `kujo-gemini-cli/`.
- Code tested at local revision `fd4ece9` and pushed as `180acb10743607a10a832d5fb5d3f1c679e58164`. The later report commit adds this document.
- `npm run check` passed before and after. The baseline `npm test` with no optional fixtures passed 11 and skipped 10.
- With `KUJO_TEST_DISPATCH_CACHE`, `KUJO_TEST_REVIEW_CACHE`, and `KUJO_TEST_SOFTWARE_FACTORY` set to the extracted pinned cache and owned canonical Factory checkout, `npm test` passed 17 of 21 before and 19 of 23 after. Both runs skipped the optional live CMS, Ollama, Workcell and Gemini-host cases. The Factory fixture exercises the canonical controller without running a real model.
- On a separate locally provisioned HFS+ RAM volume, `KUJO_TEST_GEMINI=/path/to/gemini KUJO_TEST_REVIEW_CACHE=/path/to/cache node --test --test-name-pattern="real Gemini CLI" tests/extension.test.mjs` passed using actual Gemini CLI 0.71.1. It exercised native installation, MCP registration, interactive and headless operation, session restore, review and history tools, upgrade, and uninstall. Model inference used the existing loopback fixture. The optional live CMS, Ollama and Docker integrations were outside the final host run.
- An initial extended run on the SSD hit `ENOSPC`. The repeated local suite passed. The paired benchmark also required RAM-backed temporary state after the SSD refused a receipt write.
- Hosted CI for the code revision failed before starting the job. GitHub reported an account billing or spending-limit issue.

### Paired performance measurements

Run `node scripts/benchmark-hardening.mjs BEFORE AFTER SOURCE_CACHE` with the official Kujo executable on `PATH`. `BEFORE` and `AFTER` point to extracted extension roots, prepared with `git archive REV:kujo-gemini-cli` and `tar -xf -`. The source cache contains the unchanged pinned Dispatch tree. Use a writable `TMPDIR` for the benchmark receipts.

The harness warmed each case once and alternated targets across nine samples per case. It checked report success and exact filtered catalog output. This run used macOS Darwin 25.6.0, Intel Core i7-9750H, Node 26.12.1, Kujo 1.10.0 and a 64 MiB HFS+ RAM volume for temporary state. The Dispatch source tree contained 1,402 files and 6,473,039 bytes. The headless fixture emitted 3,570,800 bytes of message events, in addition to initialization and completion events, without a live model call.

| Workload | Median before | Median after | Slowest before | Slowest after |
| --- | ---: | ---: | ---: | ---: |
| Dispatch tree integrity | 981.7 ms | 392.8 ms | 1684.3 ms | 574.8 ms |
| Official runtime integrity | 261.1 ms | 221.5 ms | 333.9 ms | 272.6 ms |
| Warm filtered discovery via MCP | 103.9 ms | 90.9 ms | 126.8 ms | 115.3 ms |
| Cold doctor | 322.7 ms | 311.5 ms | 359.7 ms | 321.3 ms |
| Cold artifact check | 444.0 ms | 426.7 ms | 719.7 ms | 627.2 ms |
| Headless fixture | 769.6 ms | 765.9 ms | 1180.9 ms | 1004.8 ms |

Source verification had the largest observed change. The headless median was essentially unchanged. Streaming removes transcript retention and repeated scans by construction, but peak RSS was not measured. Timing differences in the smaller cold cases should be interpreted with their variability. Provider latency, installation network throughput, and actual model tokens and cost were outside the measurement.
