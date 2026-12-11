# Devpost Submission Copy & 90-Second Demo Script — `fkskyo`

> Target Event: **Relate by Neo4j Hackathon 2026 ("Context, Connected")** (`relate.devpost.com`)  
> Submission Deadline: **December 11, 2026 @ 6:00 PM PST**  
> Required GitHub Topic: `relate` *(recommended: `relate-neo4j-hackathon`)*

---

## 1. Devpost Tagline (115 characters — under 140-char limit)

> **Bi-temporal memory compiler & ACID what-if simulator on Relate by Neo4j — proven on all 788 of Relate's own ADRs.**

---

## 2. Devpost Project Story (Mapped to the 5 Judging Criteria)

### Inspiration
AI coding and SRE agents fail silently whenever engineering decisions evolve. Flat vector and BM25 RAG treat organizational memory like an unsorted pile of markdown files: superseded Architecture Decision Records (ADRs) keep matching surface prompt keywords, static metadata filters (`status != 'superseded'`) erase historical truth needed for incident postmortems, and even giving an LLM direct Cypher access fails when it reverses relationship direction on multi-hop supersession chains.

Instead of proving our idea on a toy synthetic dataset, we pointed **`fkskyo`** directly at **all 788 real Architecture Decision Records from `github.com/relatedb/relate`**, compiled them into a single committed native Relate file (`data/relate_full_adrs.rl`, 1,016 KB), and tested what actually happens when real LLMs and RAG pipelines collide with Relate's own evolving architecture.

---

### What It Does
**`fkskyo`** is a deterministic **bi-temporal memory compiler & ACID what-if simulator** built on **Relate by Neo4j** (`@relate/relate` native C-ABI + `@relate/relate-wasm` in-browser):

1. **60-Second Proof Tour (Zero API Keys, In-Browser + Native `.rl`):**
   - **Step 1 — Watch Flat RAG Fail:** Queries real superseded Relate ADRs (`ADR-0157` → `ADR-0383`, `ADR-0011` → `ADR-0017`/`ADR-0023`, `ADR-0004` → `ADR-0014`/`ADR-0050`) side-by-side so you immediately see obsolete decisions leaking under BM25 while `fkskyo` traverses `:SUPERSEDES*1..6` in Relate.
   - **Step 2 — Deterministic Cypher 25 + Bi-Temporal Time Travel:** Slide `valid_at` across historical dates (`2026-09-15` → `2026-10-15` → `2026-12-10`) to watch `ADR-0107`, `ADR-0045`, and `ADR-0051` flip live between active and superseded, inspect the exact Cypher 25 executed, and see real `o200k_base` BPE token savings (TOON vs. compact JSON).
   - **Step 3 — Zero-Mutation ACID `ROLLBACK` What-If Simulator:** Click **"Simulate Superseding This ADR"** on high-fan-in ADRs like `ADR-0555` (36 active downstream `:REFERENCES` dependents) or `ADR-0042` (34 dependents). Relate runs `BEGIN` → insert proposed replacement → measure `:REFERENCES` blast radius → `ROLLBACK`, returning exact edge counts (`before === after`) and matching SHA-256 store hashes proving zero mutation.
2. **1-Command Live Repo Ingest (`ingest-repo`):** Point `npx tsx scripts/fkskyo-cli.ts ingest-repo ./docs/adr --out ./repo.rl` at any repository's ADRs or git history to build a queryable single-file `.rl` database immediately.
3. **7-Tool Stdio MCP Server (`scripts/fkskyo-mcp.ts`):** Drops directly into Claude Code, Cursor, or Codex with native `.rl` persistence (`--persist ./memory.rl`), bi-temporal context compilation, `SHORTEST 1` causal path proofs, iterative Deletion-Minimal Witness extraction, counterfactual truth-flip diffs, and ACID `ROLLBACK` what-if simulation.

---

### How We Built It with Relate by Neo4j
Every surface explicitly displays whether it is backed by native **`@relate/relate`** (`.rl` C-ABI) or **`@relate/relate-wasm`** (browser), with zero silent in-memory JS fallbacks and a collapsible **Inspect Cypher** drawer on every screen:

- **3 Committed Native `.rl` Stores:** `data/relate_full_adrs.rl` (**788** `:ADR`, **7** `:Area`, **98** `:Tag`, **125** `:SUPERSEDES`, **2,579** `:REFERENCES`, **4,899** total edges), `data/real_repo_history.rl`, and `data/fkskyo_enterprise.rl`. Judges can inspect them directly with `relate -d data/relate_full_adrs.rl --read-only "..."`.
- **Cypher 25 & Native Indexes:** 100% parameterized `UNWIND $rows` ingestion (hardened against quotes, backslashes, and injection), transitive `<-[:SUPERSEDES*1..6]-` lineage resolution, directed Cypher 25 `SHORTEST 1` causal path proofs, and native `ADR(id)` / `Entity(id)` indexes.
- **ACID `BEGIN` / `ROLLBACK` Counterfactual Transactions:** `simulateAdrSupersessionOnFullRl` and `runTransactionalWhatIfOnRl` execute real native `@relate/relate` transactions so agents can quantify downstream blast radius before committing a breaking decision.
- **Directed PPR + Exact-Ceiling Real BPE TOON Packer:** Combines Relate's bi-temporal subgraph with Directed Personalized PageRank and OpenAI's real `o200k_base` BPE tokenizer (`gpt-tokenizer`) to pack active context strictly within any token cap.

---

### Real Benchmarks (Verified Offline via `npm run bench:llm -- --replay`)

#### Frozen 40-Question LLM + RAG vs. `fkskyo` Benchmark (`data/relate_full_adrs.rl`)
SHA-256 sealed eval (`7d372e35819a...`) across **15** multi-hop `:SUPERSEDES*` chains, **10** bi-temporal point-in-time queries, **10** `:REFERENCES` blast-radius queries, and **5** unanswerable negative-control traps (`bench/llm_eval_results.json`):

| System | Clean Pass (40Q) | Multi-Hop (15) | Bi-Temporal (10) | Blast Radius (10) | Trap Abstain (5) | Mean Prompt Tok (`o200k_base`) | Latency (p50 / p95) |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **Baseline A:** Top-5 BM25 → `gemini-3.5-flash-lite` | 35.0% (14/40) | 6.7% (1/15) | 80.0% (8/10) | 0% (0/10) | 100% (5/5) | 586 tok | 764.71 / 6003.97 ms |
| **Baseline B:** Filtered BM25 (`status != superseded`) → `gemini-3.5-flash-lite` | 17.5% (7/40) | 0% (0/15) | 20.0% (2/10) | 0% (0/10) | 100% (5/5) | 582 tok | 828.46 / 7437.81 ms |
| **Baseline C:** `gemini-3.5-flash-lite` Ad-Hoc Cypher on `.rl` | 50.0% (20/40) | 0% (0/15) | 50.0% (5/10) | 100% (10/10) | 100% (5/5) | 291 tok | 1589.38 / 9063.62 ms |
| **System D: `fkskyo` Deterministic Relate Compiler** | **95.0% (38/40)** | **100% (15/15)** | **100% (10/10)** | **100% (10/10)** | 60.0% (3/5) | **164 tok (−72%)** | **0.70 / 11.43 ms** |

#### Exhaustive 94-ADR 3-Way Corpus Benchmark (`npm run bench:real`) & Hyperscale
- **All 94 real superseded Relate ADRs:** `fkskyo` **100% (94/94)** clean pass (`2.65 ms` p50, **−18% `o200k_base` BPE tokens** via TOON) vs. Metadata-Filtered BM25 **63.8% (60/94)** vs. Unfiltered BM25 **0% (0/94)**.
- **Hyperscale Endurance (`bench/ENDURANCE_RESULTS.md`):** Tested up to **250,000 nodes / 1,999,985 edges** in `@relate/relate-wasm` (`1.46 ms` p50 3-hop ego, `1.88 ms` p50 truth-flip diff, 0 stale leaks across 15,091 soak queries).

---

### Honest Challenges & Engineering Limits
1. **Why Ad-Hoc LLM Cypher Failed Multi-Hop (0/15):** Even with the full schema in its prompt, `gemini-3.5-flash-lite` reversed `:SUPERSEDES` edge direction on every multi-hop question (`(start)-[:SUPERSEDES*0..]->(active)` instead of `<-[:SUPERSEDES*1..6]-`) and returned silent empty sets (`[]`), plus 3 Cypher syntax/execution errors. Graphs need deterministic compiled traversals, not fragile prompt-generated Cypher.
2. **Real Lexical Trap Limitation in `fkskyo` (60% [3/5] Trap Abstention):** Our deterministic lexical seed lookup scored 100% (35/35) on all in-graph questions, but produced 2 false-positive matches on out-of-domain traps (`"Apache Kafka"` matched `ADR-0055` *"Apache License 2.0"*; `"resolution"` matched `ADR-0340` *"Zone resolution"*). Pairing deterministic Relate traversal with a multi-token coverage threshold or lightweight semantic abstention gate is our immediate next step.
3. **Real Relate Query-Planner Optimization (3,765× Speedup):** At 1.26M edges, `WHERE s.id IN $ids` fell back to a 7,078 ms full scan; rewriting to indexed `MATCH (s:Entity {id: $seed})` dropped p50 latency to `1.88 ms`.
4. **Concurrency & Parser Bounds:** Relate `.rl` files enforce exclusive writer locks (so our ACID What-If endpoint runs `BEGIN`/`ROLLBACK` against an isolated temp copy and returns a SHA-256 untouched-store receipt), and `ingest-repo` expects standard markdown ADR headers (`Date:`, `Status:`, `Supersedes:`).

---

### Mandatory Disclosures (Official Rules)
- **AI Assistance:** AI coding assistants were used during development for scaffolding, refactoring, test writing, and documentation editing; all system design, Relate Cypher 25 queries, benchmark harnesses, and live verification were engineered and validated during the contest period.
- **Template Origin:** Bootstrapped from Google's `aistudio-repository-template` (React + Vite + Express shell). All Relate integration, committed `.rl` stores, bi-temporal compiler, ACID what-if simulator, CLI, 7-tool MCP server, and benchmarks were created specifically for this hackathon.
- **Optional External APIs:** `gemini-3.5-flash-lite` is used only for optional live LLM showdown/extraction endpoints and generating the saved baseline comparison logs (`gemini-2.5-flash` returned HTTP 404 on newer keys). Zero API keys are needed to run the app, 60-Second Proof Tour, CLI, MCP server, `--replay`, or `npm run verify:judge`.

---

## 3. Second-by-Second 90-Second Screen-Capture Demo Script

**Setup before hitting record:**
- Browser open to `http://localhost:3000` (defaults to **`Relate ADRs (Real)`** with the **60-Second Proof Tour** bar visible at the top).
- Terminal window ready side-by-side (or split-tab) in the `fkskyo` repo directory with large readable font.

| Timestamp | Screen / Action | Spoken Voiceover (Tight, Direct, Zero Fluff) |
| :--- | :--- | :--- |
| **0:00 – 0:15** | **Browser (`Compiler` tab, Step 1 of Proof Tour active):** Show `ADR-0157` query running against `data/relate_full_adrs.rl`. Point cursor at the red **Flat BM25** card leaking obsolete `ADR-0157`, then at the green **`fkskyo`** card resolving active `ADR-0383` via `:SUPERSEDES`. | *"AI agents hallucinate whenever architecture evolves. Here are all 788 of Relate by Neo4j's own real ADRs inside a single `.rl` file. Ask Flat BM25 about `ADR-0157`—it leaks the obsolete ADR in red. `fkskyo` traverses Relate's `:SUPERSEDES` graph and resolves the active replacement, `ADR-0383`, in milliseconds."* |
| **0:15 – 0:40** | **Click Step 2 (`Time Travel`):** Show `ADR-0107` (`JSONL default output`). Click **Inspect Cypher** to reveal the live Cypher 25 statement and click an ADR card to expand its live `:SUPERSEDES` proof path. Drag the **Bi-Temporal Date Slider** from `2026-10-15` (shows `ADR-0107` **ACTIVE**) to `2026-12-10` (flips visibly to `ADR-0426`, blocking `ADR-0107`). Highlight the `o200k_base` TOON vs. JSON token delta. | *"Click Step 2 for real bi-temporal time travel—open Inspect Cypher and click any ADR for its live `:SUPERSEDES` proof path. On October 15, `ADR-0107` governed JSONL stdout. Slide to December 10 and Relate flips live to `ADR-0426`, packing compact TOON with 18% fewer real BPE tokens."* |
| **0:40 – 1:00** | **Click Step 3 (`ACID ROLLBACK What-If`):** Select `ADR-0555`, click **"Simulate Superseding This ADR"**. Show the 36 active `:REFERENCES` downstream ADRs impacted, the `4899 → 4900 → 4899` rollback edge count, and the green **`SHA-256 UNTOUCHED`** receipt. | *"Before retiring a core ADR, click Step 3. `fkskyo` runs a real native Relate `BEGIN → SIMULATE → ROLLBACK` transaction on `ADR-0555`, lists all 36 active downstream ADRs referencing it, rolls back cleanly, and proves via SHA-256 that `data/relate_full_adrs.rl` was never mutated."* |
| **1:00 – 1:15** | **Terminal (split view):** Run `relate -d data/relate_full_adrs.rl --read-only "MATCH (a:ADR)-[:SUPERSEDES*1..4]->(b:ADR) RETURN a.id, b.id LIMIT 10"`, show `npx tsx scripts/fkskyo-cli.ts ingest-repo ./docs/adr --out ./repo.rl`, and highlight the 7-tool stdio MCP server config (`scripts/fkskyo-mcp.ts --persist ./memory.rl`). | *"Because `fkskyo` writes standard single-file `.rl` stores, judges can query `data/relate_full_adrs.rl` directly with the `relate` CLI, ingest their own ADRs in one command with `ingest-repo`, or plug our 7-tool stdio MCP server straight into Claude Code or Cursor."* |
| **1:15 – 1:30** | **Browser (`Compare` tab) + Terminal:** Show the **Frozen 40-Question LLM-vs-fkskyo Table** (`95%` [38/40] & `0.7 ms` p50 vs. Flat LLM RAG `35%`, Filtered RAG `17.5%`, Ad-Hoc LLM Cypher `50%`) alongside `npm run bench:llm -- --replay` and `npm run verify:judge` (`6/6 PASSED`, 0 API keys). | *"Across 40 frozen questions on Relate's own ADRs, `fkskyo` hits 95% clean pass at 0.7 milliseconds—100% on all 35 in-graph queries—while ad-hoc LLM Cypher scores 50% by reversing `:SUPERSEDES` edges. Verify every number offline with zero API keys via `npm run verify:judge`. Thanks for watching."* |
