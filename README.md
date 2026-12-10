# fkskyo

Time-travel memory and causal proof for AI agents—so agents stop hallucinating superseded decisions and can audit what they believed before a postmortem landed.

> Built for the **Relate by Neo4j Hackathon ("Context, Connected")** · Required GitHub topic: `relate` *(recommended: `relate-neo4j-hackathon`)*  
> **Zero API keys required** for the browser workbench, 3 committed `.rl` stores (including all **788 real Neo4j Relate ADRs**), CLI, 7-tool stdio MCP server (with native `.rl` persistence + ACID `BEGIN`/`ROLLBACK` what-if simulation), live Cypher 25 console, Git/ADR importer, and scale benchmarks.

---

## Use case

AI coding, SRE, and personal assistants fail whenever operational knowledge evolves over time. Flat vector and keyword RAG treat memory like an unsorted filing cabinet:
1. **Stale-fact hallucinations:** Retired policies, replaced cache configs, and superseded ADRs still match surface prompt keywords and leak into agent context.
2. **Missed multi-hop fixes:** The active runbook or safety proof often sits 2–3 relationships away from the user's question (e.g., `BrowserWalkStackRisk → RelateWasmEngine → ADR0145_WasmOpfsVfs → ADR0843_StackSafe10kHop`) and shares few lexical tokens with the prompt.
3. **No retroactive audit trail:** Overwriting a fact erases what an agent believed *before* a postmortem or regression arrived, making incident and compliance audits impossible.

**fkskyo** solves this by modeling agent memory as a connected **bi-temporal graph** in Relate by Neo4j—tracking both *when a fact was true in the real world* and *when the system learned about it*—so agents receive only active, causally proven context packed into compact TOON under any strict token budget.

---

## How it uses Relate

- **Mode:** Three committed single-file `.rl` persistent stores (`data/relate_full_adrs.rl` with all **788 real `relatedb/relate` ADRs**, `data/fkskyo_enterprise.rl`, and `data/real_repo_history.rl`, built and verified via `@relate/relate`) **plus** in-memory `@relate/relate-wasm` (Cypher 25) for zero-install browser, CLI, and MCP execution.
- **Why this mode:** Shipping committed single-file `.rl` stores lets judges and developers inspect the durable graphs directly with the `relate` CLI or `npm run cli -- query-rl`, while native `@relate/relate` powers durable `.rl` MCP persistence and ACID `conn.begin()`/`conn.rollback()` what-if simulations, and `@relate/relate-wasm` powers instant zero-setup Cypher 25 execution in the browser workbench.
- **What the graph models:**
  - **Operational & Decision Graphs:** Typed entities labeled `:Agent`, `:Service`, `:Decision`, `:Incident`, `:Policy`, and `:Artifact` connected by directed causal/governance edges (`IMPACTS`, `GOVERNED_BY`, `USES_CACHE`, `VERIFIED_BY`, `MITIGATED_BY`, `ACTIVATES`, `IMPLEMENTED_BY`) carrying bi-temporal properties (`valid_from`, `valid_until`, `ingested_at`, `invalidated_at`, `superseded_by`, `author`, `evidence`).
  - **Full 788-ADR Open-Source Corpus (`data/relate_full_adrs.rl`):** All **788** `:ADR`, **7** `:Area`, and **98** `:Tag` nodes connected by **125** real `:SUPERSEDES`, **2,579** `:REFERENCES`, **788** `:IN_AREA`, and `:TAGGED_WITH` edges (**4,899** total edges) with native `ADR(id)` indexes for sub-3ms transitive supersession resolution.

---

## Setup and run

**Prerequisites:** Node.js `>= 20` and `npm`. No external database or API keys required.

```bash
# 1. Install dependencies
npm install

# 2. Typecheck, build, and run all 34 automated tests (including all 3 .rl stores, incremental .rl writes, 788-ADR search, parameterized UNWIND & ACID rollback)
npm run lint
npm run build
npm test

# 3. Launch the interactive web workbench on http://localhost:3000
npm run dev

# Or run the compiled production server:
NODE_ENV=production npm start
```

### Inspect All 3 Committed `.rl` Stores Directly (Relate CLI or `npm run cli -- query-rl`)

```bash
# Query ALL 788 real github.com/relatedb/relate ADRs directly in data/relate_full_adrs.rl (no separate CLI install needed)
npm run cli -- query-rl --db data/relate_full_adrs.rl \
  "MATCH (old:ADR {id: 'ADR-0107'})<-[:SUPERSEDES*1..5]-(curr:ADR) WHERE curr.status <> 'superseded' RETURN old.id AS retired, curr.id AS active_replacement, curr.title AS title"

# Or inspect with the official Relate CLI:
relate query --database data/real_repo_history.rl \
  "MATCH p = SHORTEST 1 (a {id: 'rel_inc'}) (()-[r WHERE r.ingested_at <= '2026-12-10' AND r.valid_from <= '2026-12-10' AND (r.valid_until IS NULL OR r.valid_until > '2026-12-10' OR r.invalidated_at > '2026-12-10')]->()){1,5} (b {id: 'rel_adr843'}) RETURN [n IN nodes(p) | n.name] AS causal_chain, [rel IN relationships(p) | type(rel)] AS predicates"

# Deterministically rebuild & verify all 3 committed .rl stores via @relate/relate
npm run build:store

# Run the real-world 94-case benchmark over all 788 Neo4j Relate ADRs (writes bench/REAL_ADR_BENCHMARK.md)
npm run bench:real
```

### Runnable CLI (`scripts/fkskyo-cli.ts`) & 7-Tool Stdio MCP Server (`scripts/fkskyo-mcp.ts`)

```bash
# Compile bi-temporal TOON across all 6 built-in scenarios:
# incident-triage | arch-drift | compliance-swarm | enterprise-mesh | personal-ai | real-git-history
npm run cli -- query --scenario real-git-history --valid 2026-12-10 --known 2026-12-10 --budget 165
npm run cli -- query --scenario enterprise-mesh --valid 2026-12-08 --known 2026-12-08 --budget 160

# Run a rollback-safe ACID BEGIN -> SIMULATE -> ROLLBACK What-If Supersession inside @relate/relate
npm run cli -- what-if --scenario real-git-history --src RelateWasmEngine --pred GOVERNED_BY --target ADR0900_SharedOpfsPool

# Run a Counterfactual Truth-Flip Diff (retroactive audit)
npm run cli -- diff --scenario real-git-history --valid 2026-10-05 --earlier 2026-10-05 --later 2026-12-10

# Execute directed Cypher 25 SHORTEST 1 causal proof (accepts node IDs OR entity names)
npm run cli -- shortest --scenario enterprise-mesh --src RegionFailoverAlert --dst ZeroDowntimeFailoverRunbook

# Ingest real git commit history & ADR Markdown from any local repo (or --file) into live Relate WASM
npm run cli -- import-git .
```

Connect **fkskyo** to Claude Code, Cursor, or Codex over stdio MCP (**7 live Relate tools**: `compile_bitemporal_context`, `shortest_causal_path`, `counterfactual_truth_flip_diff`, `ingest_fact_with_supersession`, `prove_minimal_causal_witness`, `import_git_adr_history`, and **`simulate_what_if_supersession`** using real `@relate/relate` `conn.begin()`/`conn.rollback()`). Pass `--persist ./fkskyo-memory.rl` (native `.rl` persistence via `@relate/relate`!) or `.fkskyo.json`:

```json
{
  "mcpServers": {
    "fkskyo-relate": {
      "command": "npx",
      "args": ["tsx", "scripts/fkskyo-mcp.ts", "--persist", "./fkskyo-memory.rl"],
      "env": { "FKSKYO_SCENARIO": "real-git-history" }
    }
  }
}
```

### Optional AI Endpoints (`.env`)

Copy `.env.example` to `.env` and set `GEMINI_API_KEY` (plus optional `GEMINI_MODEL`, defaulting to `gemini-2.5-flash`) only if you want to run the optional **Live AI Agent Showdown** (`Compare` tab) or **Raw Prose Extractor** (`Ingest → Extract Prose` tab).

---

## Where the data lives

| Artifact | Path | Description |
| :--- | :--- | :--- |
| **Full 788-ADR Relate Corpus Store** | `data/relate_full_adrs.rl` | Committed native single-file Relate store (**893 nodes / 4,899 edges**: all **788** real `github.com/relatedb/relate` ADRs, **125** `:SUPERSEDES`, **2,579** `:REFERENCES`, **7** areas, **98** tags, indexed `ADR(id)`). |
| **Real Open-Source Relate Store** | `data/real_repo_history.rl` | Committed native single-file Relate store (**12 nodes / 14 bi-temporal edges**) built from real ADRs & git commits in `github.com/relatedb/relate` (`ADR-0009 → 0024`, `ADR-0051 → 0084 → 0145`, `ADR-0713 → 0725`, `ADR-0843` / `c121e01`, commit `02fba9f`). |
| **Enterprise Mesh Relate Store** | `data/fkskyo_enterprise.rl` | Committed native single-file Relate store (**60 nodes / 96 bi-temporal edges**) modeling a 6-cluster multi-agent operational mesh. |
| **Reproducible Seeds & Source** | `data/*.cypher`, `data/relate_full_adrs_source.json` | Offline-reproducible Cypher 25 `MERGE` seeds and extracted 788-ADR metadata for `npm run build:store`. |
| **Benchmark Reports** | `bench/REAL_ADR_BENCHMARK.md`, `bench/RESULTS.md`, `bench/ENDURANCE_RESULTS.md` | Reproducible real-world 788-ADR benchmark (`npm run bench:real`), 120-scenario & hyperscale (`100K`–`250K` nodes / up to `2M` edges) reports (`npm run bench`, `npm run bench:hyperscale`, `npm run bench:endurance`). |

---

## 2-Minute Judge Walkthrough (`http://localhost:3000`)

1. **Live 788-ADR Relate Explorer (`Compare` tab):** Search all **788 real Neo4j Relate ADRs** live against `data/relate_full_adrs.rl` (zero API keys), compare **Metadata-Filtered BM25 (`status != 'superseded'`)** against Relate `:SUPERSEDES` traversal on vocabulary-drift cases (`ADR-0004 → ADR-0014/ADR-0050`, `ADR-0011 → ADR-0017/ADR-0023`), flip the `validAsOf` date (`2026-09-15` → `2026-12-10`) to watch `ADR-0107` transition from active to superseded, and click any ADR to inspect live `:SUPERSEDES` and `:REFERENCES` lineage.
2. **Retroactive Audit & ACID What-If Rollback (`Compiler` tab):** Select **Relate ADRs (Real)**, click **Retroactive Audit** (`valid = 2026-10-05`, `known = 2026-12-10`) to view the Counterfactual Truth-Flip Diff, then click any active edge → **Simulate What-If Supersession** → **Verify Native Relate ACID Rollback** to execute a live `@relate/relate` `BEGIN → SIMULATE → ROLLBACK` transaction receipt right from the browser.
3. **60-Node Enterprise Mesh (`Compiler` tab):** Click **02. Inspect 60N Mesh & Minimal Witness** to see Relate WASM prune 96 edges down to a verified 3-edge minimal causal witness (`−96.88%`) and pack compact TOON under a strict real `o200k_base` BPE token ceiling.
4. **Live Cypher 25 Console (`Relate Kit` tab):** Run arbitrary Cypher 25 directly inside the embedded browser Relate WASM engine or export `.cypher`, `.fkskyo.json`, Python SDK, and MCP configs.

---

## Architecture & Real Relate Engine Findings

Under the hood, **fkskyo** runs a 4-stage pipeline inside Relate (with **100% parameterized `UNWIND $rows` Cypher** across both `@relate/relate-wasm` and native `@relate/relate`, plus **true incremental ACID `.rl` transactions** via `appendFactToRlFile` on MCP writes):
1. **Bi-Temporal Cypher 25 Filter:** Parameterized queries (`$valid`, `$known`) filter active edges inside Relate without dropping historical lineage.
2. **Cypher 25 `SHORTEST 1` & Iterative Deletion-Minimal Witness:** Proves shortest temporally valid causal reachability, then iteratively tests edge removals (`r.id IN $keptIds`) to prune redundant active edges while proving every remaining witness edge is necessary.
3. **Directed Personalized PageRank (PPR):** Weights forward causal edges (`1.0`) and reverse context edges (`0.55`) to surface 2–3 hop mitigation bridges missed by surface keyword matching.
4. **Exact-Ceiling Real BPE TOON Packer:** Counts tokens using OpenAI’s real **`o200k_base`** BPE tokenizer (`gpt-tokenizer`, zero regex heuristics) and packs active facts strictly within any token cap (**−12% to −18% fewer real BPE tokens** than minified 5-field JSON).

> **Real Relate Query-Planner Finding (`3,765×` Speedup at 2M Edges):**  
> While endurance-testing `@relate/relate-wasm` up to **250,000 nodes / 1,999,985 bi-temporal edges** (`bench/ENDURANCE_RESULTS.md`), we found that `WHERE s.id IN $clusterIds` fell back to a full edge scan (**`7,078 ms`**), whereas rewriting to an indexed `MATCH (s:Entity {id: $seed})` seek dropped p50 latency to **`1.88 ms`** (**3,765× faster**) with **0 stale leaks** and **0 WASM traps** across **15,091 nonstop soak queries** (`+4.4 MB` RSS delta over 4 minutes).

---

## Benchmarks: Real Open-Source Graph + Controlled Synthetic Stress Suite

### 1. Real-World 3-Way Corpus Benchmark: All 788 Neo4j Relate ADRs (`data/relate_full_adrs.rl`)
Evaluated directly against **`data/relate_full_adrs.rl`** (`readOnly: true` via `@relate/relate`) across all **94 real superseded ADRs** in `github.com/relatedb/relate`, scored against an **independent raw-frontmatter oracle** (`data/relate_full_adrs_source.json`) with **real OpenAI `o200k_base` BPE tokens** (`gpt-tokenizer`) (`npm run bench:real`, full breakdown in `bench/REAL_ADR_BENCHMARK.md`):

Even when flat RAG adds a `WHERE status != 'superseded'` metadata filter to block stale leaks, it **still misses 34 of 94 real replacements (36.2%)** whenever terminology shifts across ADR versions (e.g., `ADR-0004` Parquet snapshots → `ADR-0014` WAL materialization; `ADR-0011` snapshot isolation → `ADR-0017`/`ADR-0023`), whereas Relate’s transitive `:SUPERSEDES` traversal resolves all 94/94 in `2.65 ms` p50:

| Metric (All 94 Real Superseded Neo4j Relate ADRs) | Unfiltered BM25 (top-5) | Metadata-Filtered BM25 (`status != 'superseded'`, top-5) | **fkskyo (`data/relate_full_adrs.rl` + Transitive `SUPERSEDES` + TOON)** |
| :--- | ---: | ---: | ---: |
| **Clean Pass Rate** *(active successor found & 0 retired ADRs leaked)* | 0% (0/94) | **63.8% (60/94)** | **100% (94/94)** |
| **Stale Superseded ADR Leak Rate** | 100% (94/94) | **0% (0/94)** | **0% (0/94)** |
| **Active Replacement Recall** *(survives vocabulary drift)* | 51.1% (48/94) | **63.8% (60/94)** | **100% (94/94)** |
| **Live `@relate/relate` Cypher 25 Latency (p50 / p95)** | — | — | **2.65 ms / 3.73 ms** |
| **Avg Context Size (Real `o200k_base` BPE Tokens)** | 217 tok (JSON) | 217 tok (JSON) | **178 tok TOON (−18%)** |

### 2. Controlled Synthetic Stress Suite (120 Randomized Graphs — Seeds `7`, `11`, `202`)
Reproducible via `npm run bench` (`bench/RESULTS.md`, live `@relate/relate-wasm`, real `o200k_base` BPE tokens):

| Metric (Controlled Synthetic Stress Suite) | Okapi BM25 Flat RAG (`k1=1.5, b=0.75`) | **fkskyo (Relate WASM + PPR + TOON)** |
| :--- | ---: | ---: |
| **Clean Pass Rate (120 scenarios)** | 8% (9/120) | **100% (120/120)** |
| **Stale Hallucination Leak Rate** | 78% (94/120) | **0% (0/120)** |
| **Multi-Hop Bridge Recall** | 33% (40/120) | **100% (120/120)** |
| **Real `o200k_base` BPE Savings vs. Compact 5-Field JSON** | 0% | **−12% BPE tokens** |

### 3. Connected Multi-Path Hyperscale Ladder (`npm run bench` & `npm run bench:hyperscale`)

| Scale Tier (`@relate/relate-wasm v1.6.0`) | Live Relate Graph | Stale Edges | 3-Hop Ego p50 | `SHORTEST 1` p50 | Truth-Flip Diff p50 | TOON (Leaks) | Iterative Deletion-Minimal Witness |
| :--- | :---: | ---: | ---: | ---: | ---: | :---: | :---: |
| Mid-Scale Connected (`npm run bench`) | **1,000N / 3,020E** | 753 | `2.01ms` | `1.45ms` | `2.25ms` | 108 tok (**0** leaks) | **3E** (6 DAG → −3 pruned, `99.90066%` cut) |
| Enterprise Connected (`npm run bench`) | **10,000N / 30,020E** | 7,503 | `3.17ms` | `1.85ms` | `2.73ms` | 108 tok (**0** leaks) | **3E** (6 DAG → −3 pruned, `99.99001%` cut) |
| Hyperscale Connected (`npm run bench`) | **50,000N / 150,020E** | 37,503 | **`1.83ms`** | **`1.09ms`** | **`1.37ms`** | 108 tok (**0** leaks) | **3E** (6 DAG → −3 pruned, **`99.998%`** cut in `11.32ms`) |
| **Extreme Hyperscale (`npm run bench:hyperscale`)** | **100,000N / 599,999E** | **149,998** | **`2.61ms`** | **`1.36ms`** | **`1.81ms`** | 108 tok (**0** leaks) | **3E** (6 DAG → −3 pruned, **`99.9995%`** cut in `26.71ms`) |

*(See `bench/ENDURANCE_RESULTS.md` for the 250,000-node / 1,999,985-edge stress run and 4-minute nonstop soak report via `npm run bench:endurance`.)*

---

## Repository Layout

- `data/` — Committed native single-file Relate stores (`relate_full_adrs.rl`, `fkskyo_enterprise.rl`, `real_repo_history.rl`), Cypher 25 seeds (`*.cypher`), and 788-ADR source metadata.
- `scripts/build-relate-stores.ts` & `scripts/benchmark-real-adrs.ts` — Deterministic `@relate/relate` builder (`npm run build:store`) and real 788-ADR benchmark (`npm run bench:real`).
- `src/lib/relateNativeStore.ts` — Native `@relate/relate` C-ABI `.rl` persistence, read-only query runner, and ACID `BEGIN`/`ROLLBACK` What-If simulator.
- `src/lib/relateWasm.ts` — Embedded `@relate/relate-wasm` driver (Cypher 25 `MERGE`, bi-temporal filter, directed `SHORTEST 1`, Counterfactual Truth-Flip Diff, Deletion-Minimal Witness, live Console).
- `src/lib/fkskyoEngine.ts` — Directed PPR, exact-ceiling TOON packer, Okapi BM25 baseline, non-destructive supersession, bulk ingest, and artifact generator.
- `src/data/realRepoScenario.ts`, `src/data/enterpriseScenario.ts`, & `src/data/realAdrBenchmarkSnapshot.ts` — Real `github.com/relatedb/relate` datasets and live-generated 788-ADR benchmark snapshot.
- `src/lib/gitAdrImporter.ts` — Pure bi-temporal parser for real `git log` history and ADR Markdown with chronological supersession.
- `scripts/fkskyo-cli.ts` & `scripts/fkskyo-mcp.ts` — Executable Relate CLI (`query-rl`, `what-if`, `query`, `diff`, `shortest`, `import-git`, `scale`) and 7-tool JSON-RPC 2.0 stdio MCP server (with native `.rl` persistence & ACID rollback simulation).
- `server.ts` — Express + Vite server hosting the web workbench and optional Gemini endpoints (`/api/agent-showdown`, `/api/extract-facts`).
