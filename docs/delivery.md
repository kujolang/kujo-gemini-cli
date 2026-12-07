# Implementation and release qualification

## Status

Kujo Gemini CLI 0.9.2 ships as a standalone Gemini CLI extension. It binds all 48 catalog IDs, extends workspace RunLedger history, restores exact receipt-bound Gemini sessions, and qualifies live Software Factory submission on a rootless local engine. Software Factory release completion, Agent Collaboration enrollment, hosted-provider execution and independent release approval remain open.

| Item | Delivered behavior |
| --- | --- |
| Host compatibility | Gemini CLI 0.71.1 and host Kujo 1.10.0. The 0.7.0 real-host fixture passed on Ubuntu x64 and macOS x64 with Node 26.12.1. Colima's AppArmor/seccomp Docker context qualified the isolated profile on macOS. Windows and other Gemini versions remain unqualified. |
| Extension surfaces | Root manifest, one stdio server, 16 tool schemas, 17 native slash commands, six native skills, extension-scoped context, optional SessionStart and SessionEnd hooks configured through Gemini settings. |
| Ecosystem discovery | 48 cataloged operation IDs with 48 native bindings, including constrained operations and terminal-authorized writes. The catalog includes 85 agent contracts, four teams and 44 Workflow references. |
| Execution | Local review and inline validation, terminal-approved Dispatch checksum plans, and Workcell-backed Foreman checks and repair, both SSG build modes, operator-selected offline Workcell commands, and canonical Dispatch fixture workflows. |
| Interactive and headless | Native prompts and MCP are available in trusted interactive and noninteractive sessions. The terminal wrapper consumes Gemini's native stream JSON and emits one final JSON result with exits 0, 1, 2, 3, 64, 124 and 130. |
| CI | Generic shell gate qualified with Eval JUnit and checksum output and a ShipCheck JSON gate. The 0.9.1 Ubuntu job passed 17 cases and skipped four optional service fixtures. GitLab runner and SARIF qualification are pending. |
| Correlation and replay | Workspace identity, Git HEAD when available, optional observed session events, exact-UUID headless restoration and receipt links, model identity, verification timing and approval digest. Receipt reinspection and deterministic artifact replay are available. Replay uses current bytes and requires the original operator binding. Local model receipts preserve original checked responses and are replayable by digest without inference. Dispatch and Workflows retain their own replay contracts. |
| Agents and factories | 85 agent contracts, checksummed canonical role and team exports, handoff validation, five factory export contracts, and Software Factory mission preparation and scoped status and evidence. Local Ollama accepts explicitly authorized advisory tasks. Software Factory submission is terminal-only and subject to canonical preflight. |
| Implementation | Kujo handles catalog queries, verification admission, verification, observations and receipt inspection. Node handles Gemini and MCP protocol, subprocess supervision and filesystem identity. JSON, TOML and Markdown are host formats. Shell is the CI example. |
| Shared changes | No Kujo, Grok Build, OpenClaw, Kiro or other shared source changes. |

## Verification

Run from the extension directory:

```sh
npm run check
npm test
KUJO_TEST_REVIEW_CACHE=/absolute/cache KUJO_TEST_DISPATCH_CACHE=/absolute/cache \
  KUJO_TEST_GEMINI="$(command -v gemini)" npm test
node scripts/benchmark.mjs
```

The full 0.6.0 local suite passed all 17 cases. It ran all six CMS operations against an official isolated loopback CMS with a disposable database, including real request issuance and application for each SEO write. The Ubuntu suite passed 16 cases and skipped that CMS service fixture. Both runs used the actual Gemini CLI 0.71.1 for installation, MCP negotiation, interactive use, and headless tool calls with loopback inference. The SSG fixture verified artifact bytes and overwrite rejection, and Foreman analysis ran against two actual Git commits.

The original Docker Desktop preflight stopped because it did not report AppArmor. The Colima Workcell context reported both AppArmor and seccomp. The canonical hello workload `wc-0bdc7c8d23684180b96e359b898f30ee` and all four catalog operations then completed. The Workcell suite independently verifies manifests, the repair patch, the bytes and listing of each site archive, the one-use grant, and deterministic failed execution.

The 0.7.0 local suite passed 18 cases including actual Gemini CLI headless execution of an approved Workcell run using loopback inference. A separate run passed the canonical Software Factory preparation and inspection fixture along with the agent export and MCP contract checks. The final Ubuntu job passed 16 of 19 cases. It skipped local CMS, Workcell, and Software Factory services. The workflow checked the archive before upload.

The 0.8.0 Ubuntu job passed 16 of 20 tests and skipped four separately provisioned fixtures. The job used actual Gemini CLI 0.71.1 with loopback inference for native install, registration, interactive and headless execution, upgrade and uninstall. The downloaded candidate archive passed its published checksum and installed successfully on macOS with MCP connected.

Colima executed the canonical offline Dispatch routed-review workflow. A separate approval-gated workflow returned canonical state `paused` and terminal exit 3. Both runs retained Workcell-verified evidence. A live local Ollama invocation retained a schema-checked response and returned the same receipt on replay without inference. A separate test used the actual Gemini CLI to invoke the native delegation tool and receive a live local Ollama receipt. The Gemini model endpoint in that test was a loopback fixture. The upstream Agent Collaboration reference ran 11 tests against its own checkout and the canonical agent catalog, including deterministic Chain of Command enrollment. That upstream test did not cover a Gemini enrollment adapter. [Qualification evidence and digests](../evidence/qualification-0.8.json)

The 0.8.0 Software Factory preflight test presented the exact prepared mission ID and digest under a native submit grant. The canonical offline doctor blocked before submission intent on missing pinned dependencies and free disk below its 2 GiB minimum. A pinned Agent Collaboration checkout was available locally as an unreleased reference. Its expected public source archive could not be retrieved. Live enrollment, provider-routed missions and independent release sign-off remain open.

The 0.9.1 candidate passed 17 of 21 Ubuntu tests on actual Gemini CLI 0.71.1 with loopback inference. The fixture restored an exact headless session and verified that a missing receipt or changed authorization blocked before another model request. The archive checksum and canonical Spec validation passed. ShipCheck independently passed the candidate tree with five warnings and no error-level findings.

Software Factory passed all 38 canonical offline checks and all 39 checks with its actual rootless Workcell engine and preloaded image. The native submit command admitted exact sealed converter missions and denied a duplicate submission. The extension checked an owned provenance artifact and a failure artifact against their file digests. A duration-limited run stopped with a canonical timeout receipt. A longer local Ollama run completed six model requests and reached Factory verification, where an independently enforced role boundary rejected prohibited file effects and the controller exited 1. The canonical offline verifier accepted the failed run’s 209-file evidence bundle. A third run routed the reviewer to a second installed Ollama model. Both models completed requests. The controller hit its mission limit during rework, and the extension returned exit 124 from the recorded timeout. These runs qualify admission, execution, evidence access, local model routing and failure propagation. [Qualification evidence](../evidence/qualification-0.9.1.json)

A separate local Qwen 1.5B model reviewed the one-use grant boundary. It flagged nonwritable state, which the adapter already handles by failing closed. The wider local model review timed out. This is a scoped model-assisted review.

The 0.2.0 canonical-review CI run passed real Gemini loopback coverage for PatchBrief. A macOS setup installed the extracted 0.1.0 archive, listed all six skills and connected its MCP server. The 0.1.0 Ubuntu CI run also passed the native fixture and packaged the release archive.

Kujo Spec validated [the candidate contract](../integration.spec.json) using `cd548f629dfdb59089217955dc0f4fa9ce9abf72`. The isolated [example gate](../examples/ci-gate.sh) used Eval `aadd932ed46a6a78eb4d5ee51bddc46ebe0ed9d2` and ShipCheck `7eedd9e02d8730d65e06e16f4984d909d23539bc`. The source lookups used clean checkouts. The test suite verifies closed input schemas, path traversal, symlink rejection, cross-workspace isolation, runtime shadowing, authorization and revocation, concurrent receipts, evidence integrity, timeout, and metadata-only hook deduplication. Separate security-team or independent reviewer qualification remains open.

[Raw fixture evidence](../evidence/examples/) retains two receipts whose filenames are the digest of their exact bytes, plus summary extracts. Verify from that directory using `shasum -a 256 -c SHA256SUMS`.

The 0.1.0 [local benchmark](../evidence/benchmark.json) sampled nine fresh invocations per case on an Intel Core i7-9750H macOS x64 host. It observed median elapsed times of 234.3 ms for an empty Node process, 307.7 ms for Doctor and 272.4 ms for a one-file verification. The slowest observed times were 298.1 ms, 365.9 ms and 294.1 ms respectively. The sampled receipt was 787 bytes and the benchmark wrapper's observed maximum RSS was 47,484,928 bytes. This measures cold-process timings in a shared environment, with fixture writes on a temporary RAM volume. It establishes neither model latency nor token savings. Warm MCP startup, interactive memory and prompt token overhead remain unmeasured. The installed context text is 550 bytes.

The 0.8.0 sample on the same CPU with Node 26.12.1 and Kujo 1.10.0 measured medians of 310.8 ms for an empty Node process, 420.3 ms for Doctor and 596.6 ms for one-file verification over nine cold samples each. It retained a 787-byte receipt. The CPU-only local Ollama fixture took approximately 150 seconds at the provider under concurrent machine load. [Benchmark measurements](../evidence/qualification-0.8.json)

## Demonstrations

| Requested demonstration | Reproduction and result |
| --- | --- |
| A. Verified repair | Use the quickstart, change the reviewed fixture bytes, then restore them and rerun verification. This exercises the deterministic repair signal only. Agent-driven implementation remains unqualified. |
| B. Headless verified execution | Run the pinned-host fixture test. The real Gemini executable reports completion and Kujo independently verifies the artifact, retaining separate outcomes. |
| C. CI release gate | Run the example with a trusted clean ShipCheck checkout as target and an approved fixture. The passing gate exited 0. Changing the approved artifact produced exit 1 and an Eval failure even while ShipCheck passed its 16 checks. Archived summary extracts show both. |
| D. Independent agent review | Use the local advisory delegation example and inspect the role, provider and evidence digest. Formal independent sign-off remains open. |
| E. Reproducible execution | Rehash the checked-in fixture receipt bytes and compare expected with observed digest. Use `inspect` for your own workspace receipts. Use `replay` to recheck current artifact bytes under the same authorization. Use `model-replay` to inspect an exact recorded Ollama response without inference. |
| F. Policy enforcement | Run headless in an unbound disposable workspace. It exits 3 before inference. The runtime tests also verify path and symlink protection. |
| G. Software Factory mission | `/kujo:factories software-factory` finds the descriptor. Use `factory-bind` and `factory-verify` for an existing export. The terminal adapter submits an exact prepared mission after preflight. The rootless local fixture exercised live submission, duplicate refusal, artifact checksums and a failed canonical verification gate. |
| H. Cross-provider collaboration | The optional local fixture pairs the actual Gemini CLI loopback harness with the pinned Kujo Ollama adapter and an installed local model. Hosted inference and coordinated multi-provider factory runs remain unqualified. |
| I. Verification fails despite agent completion | Run the pinned-host fixture with the wrong artifact bytes. Gemini reports completion, the verification remains failed, and the launcher exits 1. The live Software Factory retry also exited 1 after its independent gate rejected model-produced work. |

## Distribution

Local install command is `gemini extensions install /absolute/path/to/kujo-gemini-cli`. For GitHub installation, put the extension in a repository with a root manifest or publish a compatible tagged GitHub release archive rooted at the manifest. Make the tag and manifest version agree. Run `git archive --format=tar HEAD:kujo-gemini-cli | gzip -n` from the repository root. Check that the archive contains `gemini-extension.json` and the runtime files, generate `SHA256SUMS`, and rerun native installation from an extracted archive. [Gemini's release guide](https://geminicli.com/docs/extensions/releasing/)

The candidate is private package metadata for toolchain use. Public package publishing, release creation, gallery submission and launch announcement distribution require separate authorization. A public listing would need a repository URL, versioned archive or root manifest, installation instructions, and a precise supported-host statement. [Gemini CLI Extensions](https://geminicli.com/extensions/about/)

### Website and December 2 Remember draft

**Kujo for Gemini CLI** brings Kujo ecosystem discovery and operator-authorized artifact verification to Gemini CLI. Run a check from an interactive session or CI, and inspect the local receipt independently. Gemini retains its own model and permission settings. The integration qualifies three canonical review bindings, constrained Dispatch checksum plans, and retained factory evidence. The integration also supports local advisory delegation and offline Dispatch. Live factory mission execution remains a release gate.

## Upstream source provenance

This extension builds its inventory from the sources recorded in `catalog/catalog-sources.json`. Local product dependencies are pinned directly to their canonical repositories and runtime release. The review invokes canonical Ability `13106032028d1f89645352b64d48f45b2cecaffe`. The standalone Git guard, five manifest readers and deterministic Dispatch adapter execute through Gemini-owned paths and bindings. The Dispatch runtime is pinned by content to `43a29a107dd6c646d55d0261672bbc84e9266fc5`.

The native host owns its MCP registration, workspace authorization and local execution. Published product packs with their own effects and service requirements are documented as references until they have direct native bindings.
