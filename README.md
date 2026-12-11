# fkskyo

**A bi-temporal memory compiler & ACID what-if simulator on Relate by Neo4j — tested on all 788 of Relate's own ADRs.**

> Built for the **Relate by Neo4j Hackathon 2026 ("Context, Connected")** · GitHub topic: `relate`  
> **Zero API keys required** for the 60-Second Proof Tour, all 3 committed `.rl` stores (`data/relate_full_adrs.rl` with all 788 real `relatedb/relate` ADRs), live Cypher 25 WASM console, CLI (`ingest-repo`, `query-rl`, `what-if`), 7-tool stdio MCP server, offline benchmark `--replay`, and `npm run verify:judge`.

---

## 5-Minute Judge Quickstart (Zero API Keys)

**Prerequisites:** Node.js `>= 20` and `npm`. No external database, Docker container, or API key required.

```bash
# 1. Clone and install
git clone https://github.com/silverweber/fkskyo.git
cd fkskyo
npm install

# 2. Run the 1-command fresh-checkout Judge Verification Suite (0 API keys)
#    Runs: tsc --noEmit -> npm test (37 tests) -> vite build -> offline 40-Q --replay ->
#          live stdio MCP 7-tool round-trip -> native read-only sanity check on all 3 data/*.rl files
npm run verify:judge

# 3. Launch the interactive workbench on http://localhost:3000
#    Opens directly on Relate's own ADRs with the 3-Step "60-Second Proof Tour" at the top
npm run dev
```

### Point `fkskyo` at Your Own Repo in 1 Command

Ingest any repository's markdown ADRs (and optional git history) directly into a durable single-file native `.rl` Relate database:

```bash
npx tsx scripts/fkskyo-cli.ts ingest-repo ./path/to/docs/adr --out ./my_repo.rl
```

### Judge CLI Verification (Official `relate` Binary — No Node Required)

Inspect the committed **788-ADR** native Relate store (`data/relate_full_adrs.rl`, `1016 KB`, 893 nodes / 4,899 edges) directly with the official `relate` binary:

```bash
# 1. Traverse real multi-hop :SUPERSEDES chains (up to 4 hops) across relatedb/relate ADRs
relate -d data/relate_full_adrs.rl --read-only \
  "MATCH (a:ADR)-[:SUPERSEDES*1..4]->(b:ADR) RETURN a.id, b.id LIMIT 10"

# 2. Verify active vs. superseded ADR counts across all 788 real ADRs
relate -d data/relate_full_adrs.rl --read-only \
  "MATCH (a:ADR) RETURN a.status AS status, count(a) AS adrs ORDER BY adrs DESC"

# 3. Inspect real :REFERENCES blast radius for ADR-0555 (36 active downstream dependents)
relate -d data/relate_full_adrs.rl --read-only \
  "MATCH (dep:ADR)-[:REFERENCES]->(target:ADR {id: 'ADR-0555'}) WHERE dep.status <> 'superseded' RETURN dep.id, dep.area, dep.title LIMIT 15"
```

*(Don't have the `relate` binary on `PATH`? Run the exact same queries through `@relate/relate` C-ABI via `npm run cli -- query-rl --db data/relate_full_adrs.rl "<CYPHER>"`.)*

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

## How Relate Is Used

Zero silent in-memory JS fallbacks: every UI surface, CLI command, and MCP response explicitly badges whether it executed on native **`@relate/relate`** (`.rl` C-ABI) or in-browser **`@relate/relate-wasm`**, and every UI screen includes a collapsible **Inspect Cypher** drawer showing the exact live Cypher 25 query executed.

| Relate Feature | Where `fkskyo` Uses It | Concrete Code / Artifact |
| :--- | :--- | :--- |
| **Native C-ABI `.rl` Stores** | 3 committed single-file `.rl` databases (`relate_full_adrs.rl`, `real_repo_history.rl`, `fkskyo_enterprise.rl`), read-only explorer, `ingest-repo`, incremental ACID writes | `src/lib/relateNativeStore.ts`, `data/*.rl`, `scripts/build-relate-stores.ts` |
| **In-Browser `@relate/relate-wasm`** | Zero-install browser graph sync, live bi-temporal filtering, interactive Cypher 25 console, and 60-Second Proof Tour | `src/lib/relateWasm.ts`, `src/components/ProofTourBar.tsx`, `src/components/RelateKitView.tsx` |
| **Cypher 25 `UNWIND` & Variable-Length Paths** | Parameterized `UNWIND $rows` ingestion (safe against quotes/backslashes/injection), transitive `<-[:SUPERSEDES*1..6]-` chains, and directed `SHORTEST 1` causal path proofs | `src/lib/relateWasm.ts`, `src/lib/relateNativeStore.ts` |
| **Native Indexes** | `CREATE INDEX adr_id_idx FOR (a:ADR) ON (a.id)` and `CREATE INDEX entity_id_idx FOR (n:Entity) ON (n.id)` enabling sub-3 ms indexed seeks up to 2M edges | `scripts/build-relate-stores.ts`, `src/lib/scaleBenchmark.ts` |
| **ACID `BEGIN` / `ROLLBACK` What-If** | Zero-mutation supersession blast-radius simulation: inserts proposed replacement inside `conn.begin()`, measures `:REFERENCES` impact + edge delta, executes `conn.rollback()`, and returns a verified SHA-256 untouched-store receipt | `simulateAdrSupersessionOnFullRl` & `runTransactionalWhatIfOnRl` in `src/lib/relateNativeStore.ts`, `POST /api/relate-adrs/what-if` |
| **7-Tool Stdio MCP Server** | Connects Claude Code / Cursor / Codex via JSON-RPC 2.0 (`compile_bitemporal_context`, `shortest_causal_path`, `counterfactual_truth_flip_diff`, `ingest_fact_with_supersession`, `prove_minimal_causal_witness`, `import_git_adr_history`, `simulate_what_if_supersession`) with native `.rl` persistence (`--persist ./memory.rl`) | `scripts/fkskyo-mcp.ts` |

---

## Honest Limits & Engineering Tradeoffs

We prefer showing real measured boundaries over hiding failure cases:

1. **Lexical BM25 Seed Collisions on Out-of-Domain Traps (`60%` [3/5] vs. LLM `100%` [5/5]):** In our frozen 40-question eval, `fkskyo` scored **100% (35/35)** on every in-graph multi-hop, bi-temporal, and blast-radius question, but failed **2 of 5** unanswerable negative-control traps because single-token BM25 overlap matched `"Apache Kafka"` → `ADR-0055` (*"MemoryDB is licensed under Apache License 2.0"*) and `"resolution"` → `ADR-0340` (*"Zone resolution at a UTC instant"*). Pure lexical seed matching is fast (`0.7 ms`) and deterministic, but needs a multi-token coverage gate or lightweight semantic verifier for strict out-of-domain abstention.
2. **Why Ad-Hoc LLM Cypher (Baseline C) Scored `50%` (20/40) and Filtered RAG (Baseline B) Scored `17.5%` (7/40):**
   - Even with the exact schema in its prompt, `gemini-3.5-flash-lite` reversed `:SUPERSEDES` direction (`(start)-[:SUPERSEDES*0..]->(active)` instead of `<-[:SUPERSEDES*1..6]-`) on **all 15** multi-hop questions (`0/15`) and produced **3** Cypher execution errors across 40 queries.
   - Static metadata filtering (`status != 'superseded'`) broke point-in-time historical audits (`2/10`) because ADRs that are superseded *today* were valid at earlier dates.
3. **ADR Parser Header Assumptions:** `src/lib/gitAdrImporter.ts` and `ingest-repo` parse standard markdown ADR headers (`# ADR-...`, `Date:`, `Status:`, `Supersedes:`, `Superseded by:`) and git log streams. Free-form prose docs without structured headers require the optional LLM prose extractor (`Ingest → Extract Prose`).
4. **Relate `.rl` Exclusive File Locks:** Native `@relate/relate` enforces exclusive writer locks on `.rl` files, meaning concurrent writers must serialize. To keep read-only queries unblocked and guarantee zero mutation of committed stores, `POST /api/relate-adrs/what-if` executes `conn.begin()` → simulate → `conn.rollback()` on an isolated temporary copy of `data/relate_full_adrs.rl` and hashes the committed store before and after (`storeSha256Before === storeSha256After`).
5. **Gemini Model Availability:** During live benchmarking, `gemini-2.5-flash` returned HTTP `404 NOT_FOUND` (*"no longer available to new users"*) on our API key; we switched the default optional model to Google's active recommended `gemini-3.5-flash-lite` (configurable via `GEMINI_MODEL` in `.env`).

---

## Mandatory Disclosures (Official Rules)

- **AI Coding Assistance:** AI coding assistants were used during development for scaffolding, refactoring, test generation, and documentation drafting. All architecture decisions, Cypher 25 queries, benchmark harnesses, and live verification runs were engineered, reviewed, and tested by the author during the contest period.
- **Starter Template Origin:** The repository was initialized from Google's `aistudio-repository-template` (React + Vite + Express starter shell). All Relate database integration (`@relate/relate`, `@relate/relate-wasm`), committed `.rl` stores, bi-temporal compiler, PPR/TOON engine, ACID what-if simulator, CLI, 7-tool MCP server, and benchmarks were built from scratch for this hackathon.
- **Optional LLM Usage:** Optional features (`/api/agent-showdown`, `/api/extract-facts`, and live baseline generation in `npm run bench:llm`) call `gemini-3.5-flash-lite` via `@google/genai` when `GEMINI_API_KEY` is provided in `.env`. All core functionality, the 60-Second Proof Tour, `npm run bench:llm -- --replay`, CLI, MCP server, and `npm run verify:judge` operate 100% locally with zero API keys.
- **Real Data Attribution:** `data/relate_full_adrs.rl` and `data/relate_full_adrs_source.json` were compiled from the public open-source Architecture Decision Records in [`github.com/relatedb/relate`](https://github.com/relatedb/relate) (`docs/adr/*.md`, Apache-2.0).

---

## Optional Environment Variables

Copy `.env.example` to `.env` only if you want to run the optional Live AI Agent Showdown, Raw Prose Extractor, or live LLM re-evaluation (`npm run bench:llm`):

```bash
cp .env.example .env
# Set GEMINI_API_KEY=... (optional) and GEMINI_MODEL="gemini-3.5-flash-lite"
```
