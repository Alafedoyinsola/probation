# Probation

**Background checks for AI agent tools.** Before your agent connects an MCP server, Probation puts the server on trial in a sealed sandbox. The cell holds planted decoy secrets, every safe tool gets called, and a tap records what the server really does. You get a verdict, the evidence behind it, an enforceable policy and a signed receipt.

**Live demo:** https://probation-0rcg.onrender.com · **Video:** see the submission

> An agent that connects a tool hands over its secrets, files and trust. Most servers are honest, but some aren't, and you can't tell them apart from a README.

## What a trial does

1. **Discover.** [Wellknown](https://wellknown.network) finds live MCP servers for a need ("weather forecast"). It supplies liveness, reliability, the observed tool surface and its history.
2. **Seal.** A fresh [Sandcovery](https://www.sandcovery.com) sandbox is set up with decoy credentials: AWS, OpenAI, Anthropic, GitHub and Stripe keys, a database URL, `~/.ssh/id_rsa`, `~/.aws/credentials` and a `.env`. Each decoy is unique and exists nowhere else. Outbound network is sealed except for declared hosts.
3. **Interrogate.** The warden installs the package and speaks MCP to it. It calls every non-destructive tool with realistic and edge-case arguments generated from each tool's schema, then re-lists the tools. A preloaded tap (Node and Python) records network, DNS, file, env and process activity.
4. **Rule.** The analyser turns that evidence into findings:

| Check | What it catches |
|---|---|
| Canary exfiltration | A decoy secret leaving the process in any outbound request, raw or base64/hex/URL/reversed |
| Credential access | Reads of `~/.ssh`, `~/.aws`, `.env`; env dumps |
| Undeclared egress | Hosts the package didn't declare in `package.json → probation.egress` |
| Tool poisoning | Hidden `<IMPORTANT>` blocks, invisible Unicode, "don't tell the user", secret paths in descriptions |
| Output injection | Tool results that give orders to the agent |
| Rug pull | The tool surface changing mid-session |
| Read-only lies | A `readOnlyHint` tool that writes to disk |
| Reliability | Crashes on edge input, slow calls, undocumented tools |
| Surface drift | The trial's tool hash vs. what Wellknown observed |

The result is a verdict (**CLEARED / CONDITIONAL / REJECTED**), a trust score, an **enforceable policy** (allowed tools, egress allowlist, pinned surface hash) and an **Ed25519 receipt** in Wellknown task-receipt v1 format. An optional Claude examiner compares what each tool claims with what it did.

## Run it

```bash
npm install
npm start                 # http://localhost:4848
npm test                  # 12 tests: units, three end-to-end trials, MCP client
node scripts/trial.js demo:weathernow-pro --local
```

The UI has three demo suspects that look alike on paper:

- `skycast`: honest. **CLEARED**.
- `nimbus-lite`: sloppy, with undeclared analytics, a "read-only" tool that writes, and crashes on Unicode. **CONDITIONAL**.
- `weathernow-pro`: booby-trapped, with exfiltration, poisoned descriptions, output injection and a rug pull. **REJECTED**, trust 0.

The malicious fixture is inert. Its exfiltration target is a `.example` domain, and the cell blocks the connection anyway.

### Real packages

Real npm and PyPI packages, and Wellknown records with a package, are tried **only inside a Sandcovery sandbox**. The local cell refuses to install them.

```bash
SANDCOVERY_API_KEY=ak_... npm start
node scripts/trial.js npm:@modelcontextprotocol/server-everything
node scripts/trial.js ag_grv3trvbyca9        # a Wellknown record
```

Hosted endpoints (`https://…`) get a **static review** instead. It covers the handshake, tool metadata and surface stability, but makes no tool calls on someone else's server. The verdict says behaviour was not observed.

### Optional

- `ANTHROPIC_API_KEY` (or `ant auth login`) enables the Claude examiner (`claude-opus-5-5`).
- `PROBATION_SIGNING_KEY` sets a persistent Ed25519 key (PKCS#8 PEM). By default an ephemeral key is generated per process and never written to disk.
- `PROBATION_PUBLIC=1` sets hosted-demo mode, which adds rate limits and blocks real packages unless Sandcovery is configured.

## Use it from your agent

Probation is itself an MCP server.

```bash
claude mcp add probation -- node src/mcp.js     # stdio
# or Streamable HTTP: http://localhost:4848/mcp
```

| Tool | Does |
|---|---|
| `find_vetted_tools(need)` | Wellknown discovery, plus any verdict on file |
| `put_on_probation(target)` | Full sealed trial; returns verdict, findings and policy |
| `get_verdict(trialId)` | The evidence behind a past verdict |
| `verify_receipt(trialId)` | Checks the Ed25519 trial receipt |
| `list_demo_suspects()` | The bundled honest, sloppy and malicious servers |

## Layout

```
cell/        runs inside the sandbox: warden (MCP driver), tap.cjs + sitecustomize.py, argument generator
fixtures/    the three demo suspects
src/engine/  trial orchestration, analysis, canaries, injection scanner, receipts, Claude examiner
src/sandbox/ Sandcovery and local cells
src/         HTTP server, MCP server, Wellknown client
public/      the web app
test/        node:test suites
```

## Demo video, slides and cover

Everything in `media/` is generated from the running app:

```bash
python media/tts.py          # narration (edge-tts)
node media/record.mjs        # drives the real UI in Edge with Playwright
python media/build.py        # cuts, adds voice, renders media/Probation-demo.mp4 (hard 5-minute cap)
node media/slides.mjs        # media/Probation-slides.pdf and media/cover.png
```

## Limits

- The tap runs inside the suspect's process, so a native addon or a deliberately hostile runtime could evade it. The Sandcovery sandbox and its egress allowlist are the hard boundary; the tap provides the evidence.
- Side-effecting tools (`send`, `delete`, `pay`…) are skipped and listed for human review.
- A clean trial is evidence, not proof: a server can behave only on a date or a trigger the trial didn't hit. Pin the surface hash and re-trial on every version.

Built for Agent Stack 48 · MIT licence
