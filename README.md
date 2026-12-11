# fkskyo

**Never cite a dead architecture decision again.**

**Live Demo:** [https://fkskyo.ai.studio](https://fkskyo.ai.studio)

When teams and AI coding assistants search old engineering docs, normal keyword search often pulls up **outdated decisions that were already replaced**. `fkskyo` loads your Architecture Decision Records (ADRs) into a local **Relate by Neo4j** graph so it can follow replacement chains, answer what was true on any past date, and preview what breaks before you replace an active rule — all offline in milliseconds.

Tested out of the box on **all 788 real ADRs** from [`relatedb/relate`](https://github.com/relatedb/relate). **No API keys, Docker, or external database needed.**

> Built for the **Relate by Neo4j Hackathon 2026 ("Context, Connected")** · GitHub topic: `relate` · Licensed under [MIT](./LICENSE)

### What You Can Do
- **Verify:** Ask about any decision and see side-by-side what standard search pulls up vs. the current active rule.
- **Time Travel & Preview Changes:** Scrub back to any past date to see what was true back then, or test replacing an active ADR to see which other docs depend on it—without modifying the database file.
- **Cypher Lab:** Run live graph queries right in your browser or import new notes.
- **Use on Your Own Repo:** Turn any folder of markdown ADRs into a single local `.rl` graph file, or connect it to Claude / Cursor via MCP.

---

## Quick Start (Zero API Keys)

**You only need:** Node.js `>= 20` and `npm`.

```bash
# 1. Clone and install
git clone https://github.com/silverweber/fkskyo.git
cd fkskyo
npm install

# 2. Start the web app at http://localhost:3000
npm run dev
```

Want to verify everything in one command? Run the full automated check (type-check, 45 tests, production build, offline 40-question benchmark replay, MCP server check, and database checks):

```bash
npm run verify:judge
```

### Use `fkskyo` on Your Own Repo

Point the CLI at any folder of markdown ADRs to build your own local `.rl` graph file:

```bash
npx tsx scripts/fkskyo-cli.ts ingest-repo ./path/to/docs/adr --out ./my_repo.rl
```

### Query the 788-ADR Database Directly (Optional)

You can also inspect the committed `data/relate_full_adrs.rl` file (`1016 KB`, 893 nodes / 4,899 edges) straight from the official `relate` CLI:

```bash
# Follow replacement chains across Relate's own ADRs
relate -d data/relate_full_adrs.rl --read-only \
  "MATCH (a:ADR)-[:SUPERSEDES*1..4]->(b:ADR) RETURN a.id, b.id LIMIT 10"

# Count active vs. superseded ADRs
relate -d data/relate_full_adrs.rl --read-only \
  "MATCH (a:ADR) RETURN a.status AS status, count(a) AS adrs ORDER BY adrs DESC"

# See which active ADRs depend on ADR-0555
relate -d data/relate_full_adrs.rl --read-only \
  "MATCH (dep:ADR)-[:REFERENCES]->(target:ADR {id: 'ADR-0555'}) WHERE dep.status <> 'superseded' RETURN dep.id, dep.area, dep.title LIMIT 15"
```

*(No `relate` CLI installed? Run the same queries with `npm run cli -- query-rl --db data/relate_full_adrs.rl "<CYPHER>"`.)*

---

## Benchmark Results

All benchmarks below were executed live on **`data/relate_full_adrs.rl`** (all 788 real `github.com/relatedb/relate` ADRs) with real OpenAI **`o200k_base`** BPE token counts (`gpt-tokenizer`) and committed raw logs.

### 1. Frozen 40-Question LLM + RAG vs. `fkskyo` Evaluation (`bench/frozen_adr_eval_40.json`)

- **Dataset SHA-256:** `7d372e35819a462a3438d3acf83618959840c0029308ed62f6ff74e046853bae`
- **Split:** **15** multi-hop `:SUPERSEDES*2..5` chains · **10** bi-temporal point-in-time audits (historical date vs. today) · **10** `:REFERENCES` blast-radius queries · **5** unanswerable negative-control hallucination traps
- **Verify offline (zero API keys):** `npm run bench:llm -- --replay` *(verifies SHA-256, checks saved `bench/llm_eval_results.json`, and re-runs System D live against `data/relate_full_adrs.rl`)*

| Metric (Frozen 40-Question Real Relate ADR Eval) | Baseline A: Top-5 BM25 → `gemini-3.5-flash-lite` | Baseline B: Filtered BM25 (`status != superseded`) → `gemini-3.5-flash-lite` | Baseline C: `gemini-3.5-flash-lite` Ad-Hoc Cypher on `.rl` | **System D: `fkskyo` Deterministic Relate Compiler (Cypher 25 + TOON)** |
| :--- | ---: | ---: | ---: | ---: |
| **Clean Pass Rate** *(overall 40 Qs)* | 35.0% (14/40) | 17.5% (7/40) | 50.0% (20/40) | **95.0% (38/40)** |
| **Stale Superseded ADR Leak Rate** | 0% (0/40) | 0% (0/40) | 0% (0/40) | **0% (0/40)** |
| **Multi-Hop `:SUPERSEDES*` (15 Qs)** | 6.7% (1/15) | 0% (0/15) | 0% (0/15) | **100% (15/15)** |
| **Bi-Temporal Point-in-Time (10 Qs)** | 80.0% (8/10) | 20.0% (2/10) | 50.0% (5/10) | **100% (10/10)** |
| **Blast-Radius `:REFERENCES` (10 Qs)** | 0% (0/10) | 0% (0/10) | 100% (10/10) | **100% (10/10)** |
| **Trap / Abstention Accuracy (5 Qs)** | **100% (5/5)** | **100% (5/5)** | **100% (5/5)** | 60.0% (3/5)* |
| **Mean Prompt Tokens** *(`o200k_base` BPE)* | 586 tok | 582 tok | 291 tok | **164 tok (TOON, −72% vs. RAG)** |
| **Latency (p50 / p95)** | 764.71 / 6003.97 ms | 828.46 / 7437.81 ms | 1589.38 / 9063.62 ms | **0.70 / 11.43 ms** |

*\*Why System D missed 2/5 negative-control traps and why Baselines B & C failed multi-hop/time-travel is documented transparently in **Honest Limits** below.*

### 2. Exhaustive 94-ADR Superseded Retrieval Benchmark (`npm run bench:real`)

Across **all 94 real superseded ADRs** with an active transitive successor in `data/relate_full_adrs.rl` (`bench/REAL_ADR_BENCHMARK.md`):

| Metric (All 94 Real Superseded Neo4j Relate ADRs) | Unfiltered BM25 (top-5) | Metadata-Filtered BM25 (`status != 'superseded'`, top-5) | **fkskyo (`data/relate_full_adrs.rl` + Transitive `:SUPERSEDES` + TOON)** |
| :--- | ---: | ---: | ---: |
| **Clean Pass Rate** *(active successor found & 0 stale leaked)* | 0% (0/94) | 63.8% (60/94) | **100% (94/94)** |
| **Stale Superseded ADR Leak Rate** | 100% (94/94) | 0% (0/94) | **0% (0/94)** |
| **Native `@relate/relate` Latency (p50 / p95)** | — | — | **2.65 ms / 3.73 ms** |
| **Avg Context Size (`o200k_base` BPE)** | 217 tok (JSON) | 217 tok (JSON) | **178 tok TOON (−18%)** |

### 3. Scale & Endurance Highlights (`bench/RESULTS.md` & `bench/ENDURANCE_RESULTS.md`)

- **250,000 nodes / 1,999,985 bi-temporal edges** in `@relate/relate-wasm`: indexed 3-hop ego extraction stayed flat at **`1.46 ms` p50** and Counterfactual Truth-Flip Diff at **`1.88 ms` p50** with **0 stale leaks** across **15,091 nonstop soak queries** (`+4.4 MB` RSS over 4 minutes).
- **Real Query-Planner Finding (`3,765×` Speedup):** Replacing `WHERE s.id IN $clusterIds` (which triggered a `7,078 ms` scan at 1.26M edges) with indexed `MATCH (s:Entity {id: $seed})` dropped p50 latency to **`1.88 ms`**.

---

## Interactive Web App Guide

Live at **[https://fkskyo.ai.studio](https://fkskyo.ai.studio)** (or `http://localhost:3000` locally), organized into 4 focused views with **Daylight Washi** and **Moonlit Sumi** themes:

| View | Shortcut | What It Demonstrates |
| :--- | :--- | :--- |
| **Verify** | Key `1` | Side-by-side **Split Verdict Ledger** comparing Flat RAG (BM25) against `fkskyo`'s deterministic Cypher 25 `:SUPERSEDES` traversal across all 788 real Relate ADRs (e.g. `ADR-0004 → ADR-0050`, `ADR-0012 → ADR-0014`, `ADR-0157 → ADR-0602`), plus an interactive SVG **Causal Supersession & Reference Graph**, a one-click **Simulate superseding** bridge, and a slide-over **Inspect Cypher 25 / TOON** proof sheet. |
| **Time Travel** | Key `2` | Bi-temporal era scrubber showing what governed on any historical date vs. today (`ADR-0045 → ADR-0574`, `ADR-0107 → ADR-0426`, `ADR-0051 → ADR-0065`), paired with the **ACID Rollback Blast-Radius Studio** (`BEGIN → SIMULATE → ROLLBACK`) and interactive radial `:REFERENCES` shockwave constellation with SHA-256 untouched-file verification. |
| **Cypher Lab** | Key `3` | Live in-browser **Cypher 25 X-Ray Lab** running directly on `@relate/relate-wasm` with 5 runnable presets (`Active Facts`, `SHORTEST 1 Path`, `Superseded Edges`, `Predicate Density`, `Graph Nodes`), custom query execution, and a slide-over **Ingest & Local Kit** drawer (single-fact, bulk, Git/ADR import, snapshot export/import, and copyable CLI/MCP commands). |
| **Benchmarks** | Key `4` | Full frozen 40-question LLM vs. `fkskyo` ledger (`SHA-256` sealed), exhaustive 94-ADR superseded corpus census, transparent engineering limits, offline `--replay` command, and optional live Gemini A/B showdown. |
| **Command Palette** | `⌘K` / `Ctrl+K` | Live debounced search across all 788 ADRs in `data/relate_full_adrs.rl`, view jumping, and studio theme toggle (`T`). |

---

## How it uses Relate

**Relate mode: Single file (`.rl`)** — Single-file mode lets us pack all 788 real ADRs (893 nodes and 4,899 edges) into one portable ~1 MB `.rl` file committed right in Git, so anyone can clone the repo and run read-only queries, CLI/MCP tools, or ACID `ROLLBACK` previews offline with zero database server or Docker setup. It also makes SHA-256 verification trivial, proving the committed graph file is byte-for-byte untouched after every speculative what-if simulation.

Zero silent in-memory JS fallbacks: every UI surface, CLI command, and MCP response executes directly against native **`@relate/relate`** (`.rl` C-ABI) or in-browser **`@relate/relate-wasm`** (in-memory for the browser Cypher Lab), and the UI exposes the exact live Cypher 25 queries via the **Inspect Cypher 25** sheet and **Cypher Lab**.

| Relate Feature | Where `fkskyo` Uses It | Concrete Code / Artifact |
| :--- | :--- | :--- |
| **Native C-ABI `.rl` Stores** | 3 committed single-file `.rl` databases: `data/relate_full_adrs.rl` (`1,016 KB`, 893 nodes / 4,899 edges), `data/fkskyo_enterprise.rl` (`116 KB`, 60 nodes / 96 edges), and `data/real_repo_history.rl` (`52 KB`, 12 nodes / 14 edges) — read-only search, `ingest-repo`, incremental ACID writes | `src/lib/relateNativeStore.ts`, `data/*.rl`, `scripts/build-relate-stores.ts` |
| **In-Browser `@relate/relate-wasm`** | Zero-install browser graph sync, live bi-temporal filtering, interactive Cypher 25 X-Ray Lab (5 presets + arbitrary Cypher), `SHORTEST 1` paths, and counterfactual truth-flip diffs | `src/lib/relateWasm.ts`, `src/components/RelateKitView.tsx`, `src/components/IngestView.tsx` |
| **Cypher 25 `UNWIND` & Variable-Length Paths** | Parameterized `UNWIND $rows` ingestion (hardened against quotes, backslashes, and Cypher injection), transitive `<-[:SUPERSEDES*1..6]-` lineage chains, and directed `SHORTEST 1` causal path proofs | `src/lib/relateWasm.ts`, `src/lib/relateNativeStore.ts`, `src/components/CompareView.tsx`, `src/components/AdrLineageGraph.tsx` |
| **Native Indexes** | `CREATE INDEX adr_id_idx FOR (a:ADR) ON (a.id)` and `CREATE INDEX entity_id_idx FOR (n:Entity) ON (n.id)` enabling sub-3 ms indexed seeks up to 2M edges | `scripts/build-relate-stores.ts`, `src/lib/scaleBenchmark.ts` |
| **ACID `BEGIN` / `ROLLBACK` What-If** | Zero-mutation supersession blast-radius simulation: inserts proposed replacement inside `conn.begin()`, measures `:REFERENCES` impact + edge delta (`4899 → 4900 → 4899`), executes `conn.rollback()`, and returns a verified SHA-256 untouched-store receipt | `simulateAdrSupersessionOnFullRl` & `runTransactionalWhatIfOnRl` in `src/lib/relateNativeStore.ts`, `POST /api/relate-adrs/what-if`, `src/components/CompilerWorkbench.tsx`, `src/components/BlastRadiusGraph.tsx` |
| **7-Tool Stdio MCP Server** | Connects Claude Code / Cursor / Codex via JSON-RPC 2.0 with optional native `.rl` persistence (`--persist ./memory.rl`) | `scripts/fkskyo-mcp.ts` |

---

## CLI Reference (`scripts/fkskyo-cli.ts`)

Run any command via `npx tsx scripts/fkskyo-cli.ts <command>` (or `npm run cli -- <command>`):

| Command | Purpose | Example |
| :--- | :--- | :--- |
| `ingest-repo` | Scan any repo or ADR markdown directory and write a durable native `.rl` store via `@relate/relate` | `npx tsx scripts/fkskyo-cli.ts ingest-repo ./docs/adr --out ./my_repo.rl` |
| `query-rl` | Run read-only Cypher 25 directly on any `.rl` store via `@relate/relate` | `npx tsx scripts/fkskyo-cli.ts query-rl --db data/relate_full_adrs.rl "MATCH (a:ADR) RETURN count(a)"` |
| `what-if` | Run rollback-safe ACID `BEGIN`/`ROLLBACK` supersession simulation via `@relate/relate` | `npx tsx scripts/fkskyo-cli.ts what-if --src RelateWasmEngine --pred GOVERNED_BY --target ADR0999` |
| `query` | Compile bi-temporal TOON context via Relate WASM + Directed PPR within an exact BPE token budget | `npx tsx scripts/fkskyo-cli.ts query --scenario real-git-history --valid 2026-12-10 --budget 160` |
| `diff` | Compute live Relate WASM Counterfactual Truth-Flip Diff between two knowledge dates | `npx tsx scripts/fkskyo-cli.ts diff --scenario arch-drift --valid 2026-12-05 --earlier 2026-12-05 --later 2026-12-08` |
| `shortest` | Execute directed Cypher 25 `SHORTEST 1` causal proof path | `npx tsx scripts/fkskyo-cli.ts shortest --scenario compliance-swarm --src FraudAlert402 --dst SafeFallbackPlaybook` |
| `cypher` | Execute arbitrary Cypher 25 directly on a seeded WASM scenario | `npx tsx scripts/fkskyo-cli.ts cypher --scenario real-git-history "MATCH (n) RETURN n.name LIMIT 10"` |
| `import-git` | Ingest real `git log` + ADR markdown from a repo or file into Relate WASM | `npx tsx scripts/fkskyo-cli.ts import-git . --limit 30 --budget 160` |
| `scale` | Run live Relate WASM hyperscale benchmark + Deletion-Minimal Witness proof | `npx tsx scripts/fkskyo-cli.ts scale --nodes 20000 --deg 3 --runs 8` |

---

## 7-Tool Stdio MCP Server (`scripts/fkskyo-mcp.ts`)

Connect `fkskyo` directly to Claude Code, Claude Desktop, or Cursor over stdio JSON-RPC 2.0 (add `--persist ./memory.rl` to save ingested facts to a native `.rl` file):

```json
{
  "mcpServers": {
    "fkskyo": {
      "command": "npx",
      "args": ["tsx", "scripts/fkskyo-mcp.ts", "--persist", "./memory.rl"]
    }
  }
}
```

| MCP Tool | Description |
| :--- | :--- |
| `compile_bitemporal_context` | Compiles active bi-temporal facts at `(valid_as_of, known_as_of)` into a budget-capped TOON context payload using Relate + Directed PPR. |
| `shortest_causal_path` | Executes Cypher 25 `SHORTEST 1` directed causal path proofs between two entities at a given bi-temporal point. |
| `counterfactual_truth_flip_diff` | Computes retracted and newly discovered facts plus downstream ripple between two knowledge dates (`earlier_known` → `later_known`). |
| `ingest_fact_with_supersession` | Ingests a new bi-temporal fact, automatically retiring conflicting active edges and persisting incrementally when `--persist` is enabled. |
| `prove_minimal_causal_witness` | Extracts an iterative deletion-minimal causal witness subgraph proving why an answer holds. |
| `import_git_adr_history` | Parses markdown ADR headers and git history directly into the live bi-temporal Relate graph. |
| `simulate_what_if_supersession` | Runs a rollback-safe native `@relate/relate` ACID `BEGIN → SIMULATE → ROLLBACK` blast-radius preview with zero persisted mutations. |

---

## REST API Reference (`server.ts`)

The Express server (`server.ts`) exposes 6 endpoints powering the web UI:

| Method & Path | Engine | Purpose |
| :--- | :--- | :--- |
| `GET /api/relate-adrs/search` | Native `@relate/relate` (`data/relate_full_adrs.rl`) | Side-by-side BM25 vs. bi-temporal `:SUPERSEDES*1..6` search with `validAsOf`, `area`, `limit`, live Cypher 25 queries, and real `o200k_base` BPE TOON vs. JSON token counts. |
| `GET /api/relate-adrs/lineage/:id` | Native `@relate/relate` (`data/relate_full_adrs.rl`) | Returns full supersession predecessors, successors, and active downstream `:REFERENCES` dependents for any `ADR-XXXX`. |
| `POST /api/relate-adrs/what-if` | Native `@relate/relate` (`BEGIN`/`ROLLBACK`) | Simulates superseding an active ADR on an isolated store copy, returns all impacted active `:REFERENCES` ADRs, edge counts (`before === after`), and matching SHA-256 hashes. |
| `POST /api/what-if-acid` | Native `@relate/relate` (`BEGIN`/`ROLLBACK`) | Runs transactional ACID supersession what-if simulation on custom scenario graphs. |
| `POST /api/agent-showdown` | Optional Gemini (`GEMINI_API_KEY`) | Runs a live side-by-side A/B prompt comparison (Flat RAG vs. `fkskyo` TOON context). |
| `POST /api/extract-facts` | Optional Gemini (`GEMINI_API_KEY`) | Extracts structured bi-temporal triples from free-form incident notes or prose. |

---

## Architecture & Repository Structure

```text
fkskyo/
├── server.ts                       # Express production + Vite dev server (native Node 22 ESM .ts)
├── src/
│   ├── App.tsx                     # 4-view shell (Verify, Time Travel, Cypher Lab, Benchmarks), ⌘K, themes
│   ├── components/
│   │   ├── FkskyoHeader.tsx        # Slim 56px 3-zone navigation header + mobile drawer
│   │   ├── CompareView.tsx         # Verify view: Split Verdict Ledger + Cypher 25 / TOON slide-over sheet
│   │   ├── AdrLineageGraph.tsx     # Interactive SVG :SUPERSEDES + :REFERENCES lineage constellation
│   │   ├── CompilerWorkbench.tsx   # Time Travel scrubber + ACID ROLLBACK blast-radius studio
│   │   ├── BlastRadiusGraph.tsx    # Radial :REFERENCES shockwave graph + Affected Active ADRs ledger
│   │   ├── RelateKitView.tsx       # Live @relate/relate-wasm Cypher 25 X-Ray Lab + Local Kit drawer
│   │   ├── IngestView.tsx          # Single-fact, bulk, Git/ADR, and prose ingestion studio
│   │   ├── BenchmarksView.tsx      # 40-question frozen ledger, 94-ADR census, live Gemini showdown
│   │   ├── CommandPalette.tsx      # ⌘K debounced 788-ADR search & studio command modal
│   │   └── SakuraBackdrop.tsx      # Misty mountain sakura backdrop + 60fps pointer-reactive petal canvas
│   ├── lib/
│   │   ├── relateNativeStore.ts    # Native @relate/relate C-ABI queries, ACID ROLLBACK, ingest-repo
│   │   ├── relateWasm.ts           # In-browser @relate/relate-wasm sync, Cypher 25, SHORTEST 1, diffs
│   │   ├── fkskyoEngine.ts         # Bi-temporal evaluator, Directed PPR, exact-ceiling BPE TOON packer
│   │   ├── gitAdrImporter.ts       # Markdown ADR & git history parser
│   │   └── *.test.ts               # 45 unit, integration, ACID rollback, MCP, and adversarial QA tests
│   └── data/                       # Scenario presets + frozen benchmark snapshots
├── scripts/
│   ├── fkskyo-cli.ts               # 9-command CLI (`ingest-repo`, `query-rl`, `what-if`, `scale`, ...)
│   ├── fkskyo-mcp.ts               # 7-tool stdio JSON-RPC 2.0 MCP server
│   ├── verify-judge.ts             # 1-command 6-layer fresh-checkout verification suite (0 API keys)
│   ├── build-relate-stores.ts      # Builds committed data/*.rl stores with native indexes
│   └── benchmark*.ts               # Reproducible 40-Q LLM, 94-ADR corpus, and endurance benchmarks
├── data/                           # 3 committed native Relate .rl stores (788 real ADRs + enterprise + repo)
├── bench/                          # Frozen 40-Q eval set, SHA-256 receipts, raw logs, endurance reports
└── docs/DEVPOST_SUBMISSION.md      # Hackathon submission copy & 90-second demo script
```

---

## Hosting & Production Deployment

`fkskyo` runs a full-stack Express server (`server.ts`) backed by native `@relate/relate` bindings over `data/relate_full_adrs.rl`, so deploy it on any Node.js `>= 22` host (Google Cloud Run, Render, Railway, or Fly.io):

```bash
npm install
npm run build
NODE_ENV=production node server.ts   # binds to process.env.PORT || 3000 on 0.0.0.0
```

*(On Node 20, use `NODE_ENV=production npx tsx server.ts`.)* Live production deployment: **[https://fkskyo.ai.studio](https://fkskyo.ai.studio)**.

---

## Honest Limits & Engineering Tradeoffs

We prefer showing real measured boundaries over hiding failure cases:

1. **Lexical BM25 Seed Collisions on Out-of-Domain Traps (`60%` [3/5] vs. LLM `100%` [5/5]):** In our frozen 40-question eval, `fkskyo` scored **100% (35/35)** on every in-graph multi-hop, bi-temporal, and blast-radius question, but failed **2 of 5** unanswerable negative-control traps because single-token BM25 overlap matched `"Apache Kafka"` → `ADR-0055` (*"MemoryDB is licensed under Apache License 2.0"*) and `"resolution"` → `ADR-0340` (*"Zone resolution at a UTC instant"*). Pure lexical seed matching is fast (`0.7 ms`) and deterministic, but needs a multi-token coverage gate or lightweight semantic verifier for strict out-of-domain abstention.
2. **Why Ad-Hoc LLM Cypher (Baseline C) Scored `50%` (20/40) and Filtered RAG (Baseline B) Scored `17.5%` (7/40):**
   - Even with the exact schema in its prompt, `gemini-3.5-flash-lite` reversed `:SUPERSEDES` direction (`(start)-[:SUPERSEDES*0..]->(active)` instead of `<-[:SUPERSEDES*1..6]-`) on **all 15** multi-hop questions (`0/15`) and produced **3** Cypher execution errors across 40 queries.
   - Static metadata filtering (`status != 'superseded'`) broke point-in-time historical audits (`2/10`) because ADRs that are superseded *today* were valid at earlier dates.
3. **ADR Parser Header Assumptions:** `src/lib/gitAdrImporter.ts` and `ingest-repo` parse standard markdown ADR headers (`# ADR-...`, `Date:`, `Status:`, `Supersedes:`, `Superseded by:`) and git log streams. Free-form prose docs without structured headers require the optional LLM prose extractor (`Cypher Lab → Ingest & Local Kit`).
4. **Relate `.rl` Exclusive File Locks:** Native `@relate/relate` enforces exclusive writer locks on `.rl` files, meaning concurrent writers must serialize. To keep read-only queries unblocked and guarantee zero mutation of committed stores, `POST /api/relate-adrs/what-if` executes `conn.begin()` → simulate → `conn.rollback()` on an isolated temporary copy of `data/relate_full_adrs.rl` and hashes the committed store before and after (`storeSha256Before === storeSha256After`).
5. **Gemini Model Availability:** During live benchmarking, `gemini-2.5-flash` returned HTTP `404 NOT_FOUND` (*"no longer available to new users"*) on our API key; we switched the default optional model to Google's active recommended `gemini-3.5-flash-lite` (configurable via `GEMINI_MODEL` in `.env`).

---

## Mandatory Disclosures (Official Rules)

- **AI Coding Assistance:** **Gemini** was the sole AI coding assistant used during development for scaffolding, UI implementation, refactoring, test generation, and documentation drafting. All architecture decisions, Cypher 25 queries, benchmark harnesses, and live verification runs were engineered, reviewed, and tested by the author during the contest period.
- **Starter Template Origin:** The repository was initialized from Google's `aistudio-repository-template` (React + Vite + Express starter shell). All Relate database integration (`@relate/relate`, `@relate/relate-wasm`), committed `.rl` stores, bi-temporal compiler, PPR/TOON engine, ACID what-if simulator, CLI, 7-tool MCP server, and benchmarks were built from scratch for this hackathon.
- **Optional LLM Usage:** Optional features (`/api/agent-showdown`, `/api/extract-facts`, and live baseline generation in `npm run bench:llm`) call `gemini-3.5-flash-lite` via `@google/genai` when `GEMINI_API_KEY` is provided in `.env`. All core functionality—the 4 interactive web views (Verify, Time Travel, Cypher Lab, Benchmarks), `npm run bench:llm -- --replay`, CLI, 7-tool MCP server, and `npm run verify:judge`—operates 100% locally with zero API keys.
- **Real Data Attribution:** `data/relate_full_adrs.rl` and `data/relate_full_adrs_source.json` were compiled from the public open-source Architecture Decision Records in [`github.com/relatedb/relate`](https://github.com/relatedb/relate) (`docs/adr/*.md`, Apache-2.0).

---

## Optional Environment Variables

Copy `.env.example` to `.env` only if you want to run the optional Live AI Agent Showdown, Raw Prose Extractor, or live LLM re-evaluation (`npm run bench:llm`):

```bash
cp .env.example .env
# Set GEMINI_API_KEY=... (optional) and GEMINI_MODEL="gemini-3.5-flash-lite"
```

---

## License

MIT License — see [`LICENSE`](./LICENSE) for details.

