# Repository and platform audit

## Reference checkouts

| Reference | Revision | Pattern carried forward |
| --- | --- | --- |
| Kujo for Grok Build (`kujo-cursor`) | `90fbd747ac78c3eeb161934b33de0db7a138b0ef` | The primary reference is the renamed Cursor integration. Separate the catalog from runnable bindings, keep six small gateway tools, bind capabilities to an operator-selected workspace, preserve product verdicts alongside transport status, and verify receipt bytes on read. Its three executable bindings use Ability's protected repository review pack, with private state and pinned sources. |
| Hermes | `4b42d54` | Historical 51 Ability baseline and profile-based discovery. Provider and process prerequisites vary per operation. |
| Command Code (`kujo-cmd`, `kujo-command`) | `f2c35c2`, `e25b764` | `kujo-cmd` preserves the MCP approval boundary and correlation. The separate `kujo-command` checkout is site content. |
| OpenCode | `d3d6b2c` | Separately maintained local policy, operator setup and evidence history. Uninstall preserves receipts by default. |
| Pi | `a90bc6a` | Optional scoped tools, versioned correlated receipt envelopes, fixture tests and dependency discovery. |
| Paperclip | `8c2e166` | Generated projections from pinned contracts, linked receipts and separate workflow and verification states. |
| MCP and Ability | `0a9c18f`, `1310603` | Project canonical definitions through explicit exposure policy. The existing application gateway owns authentication, approvals, idempotency and auditing. Experimental controlled STDIO needs a trusted controller and one-use tickets. |
| Agent Registry and Collaboration | `b45fb84`, `a59f681` | Registry IDs, explicit team enrollment, scoped deployment and platform-specific permission adapters. Collaboration's workspace-fixed MCP ships read-only roster and delivery status. |
| OpenClaw and Kiro | Local parent baseline and `efff8f6` | Inspected manifests and available read-only patterns. Neither is a dependency. |

Grok Build is an architecture example for local authorization and evidence. Gemini derives capability metadata directly from pinned Kujo product and Ability sources. The generated source manifest records the exact inputs.

## Capability admission matrix

| Area | Canonical sources inspected | Initial Gemini admission |
| --- | --- | --- |
| Gateway and profiles | Ability, Grok Build, Hermes | Progressive discovery and contract inspection. Separate executable admission from catalog membership. |
| Repository review | Ability repository review pack, PatchBrief, ChangeBucket, ShipCheck | Canonical pack requires source and workspace integrity checks, plus product-specific policy. Preserve as catalog entries until those controls are bound. |
| Execution | Dispatch `18b5c73`, Workcell `bc3f47a`, Workflows `981edc2` | Inspect only. A local worker, runner configuration, isolation and effect approval belong to canonical runtimes. |
| Specification and verification | Spec `cd548f6`, Eval `aadd932`, ShipCheck `7eedd9e` | Offer terminal entry points only with explicit operator authorization and deterministic outcome handling. No generic command tool. |
| Evidence | RunLedger `ab0ec5d`, Casefile `92e1d9b`, Lens `20071d8`, Agent Black Box `bb74c83` | Inspect upstream records using their canonical tooling. The extension can retain its independently verifiable checks with declared provenance. |
| Governance | Muzzle `2d508d3`, Watchdog `9f3005d`, Concord `f8812e7` | Catalog only. Gemini approvals and local authorization stay independently enforced. |
| Registry, teams and collaboration | Agent Registry, Chain of Command, Collaboration | Read-only inventory. Native subagent metadata cannot encode all canonical delegation and permission constraints. No automatic translation or enrollment. |
| Knowledge and artifacts | RAG `befd4cb`, PackWrite `b846753`, Howl `caf57b3` | Inspect only. Their own CLIs own storage, rendering, and external dependencies. |
| Replay and providers | Replay Lab `bc243a5`, Workflows, Dispatch | Inspect retained proof bytes. Canonical replay stays with the underlying product. A fresh Gemini prompt is a new inference. |
| Factories | Software `8c9d6bc`, WebOps `b6e6f57`, VideoOps `a2fa046`, Publishing House `639b6c3`, Product Launch `6354079` | Discover five implemented descriptors. Software Factory has a CLI. Other factories require canonical setup and action contracts; no general mission submission binding was admitted. |
| Additional factories | Local repositories and product manifests | No independently deployable Support, Bug Triage, Intelligence, QA or Maintenance factory verified. |

## Gemini CLI platform

Stable qualification target is Gemini CLI [0.71.1](https://github.com/google-gemini/gemini-cli/releases/tag/v0.71.1), the npm latest tag when checked on 2026-11-30. Preview and nightly are outside the qualification target. The host accepts a root-level manifest, copied local installs, Git and tagged release archives. A repo subdirectory can be installed locally and can be distributed as an archive whose root is the extension. MCP servers use stdio argv, preserve host approval, and cannot set extension-level trust. Native TOML commands under `commands/kujo/` are prompted with the `/kujo:` namespace. Skills and extension-scoped context support progressively loaded instructions. Slash-command arguments are prompt data. Avoid shell and file expansion directives.

Native lifecycle input fields and event names come from the official hook reference. Persist only explicitly enabled observation metadata. Preview subagents and remote agents offer a different permission and delegation model from Kujo's registry. Authentication, model selection, workspace trust, session restore, MCP approvals and sandbox settings remain host-owned. The host provides text, JSON and stream-JSON output, with independent semantics from the extension's verification receipt. Headless host exit alone is insufficient for a release gate.

Official sources: [Extension reference](https://geminicli.com/docs/extensions/reference/), [source at v0.71.1](https://github.com/google-gemini/gemini-cli/tree/v0.71.1), [custom commands](https://geminicli.com/docs/cli/custom-commands/), [hooks](https://geminicli.com/docs/hooks/reference/), [skills](https://geminicli.com/docs/cli/using-agent-skills/), [headless mode](https://geminicli.com/docs/cli/headless/), [settings](https://geminicli.com/docs/cli/settings/), [extension releases](https://geminicli.com/docs/extensions/releasing/), [gallery](https://geminicli.com/extensions/about/).
