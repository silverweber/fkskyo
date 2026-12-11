# Devpost Submission Copy & 90-Second Demo Script — `fkskyo`

> Target Event: **Relate by Neo4j Hackathon 2026 ("Context, Connected")** (`relate.devpost.com`)  
> Live Demo: **[https://fkskyo.ai.studio](https://fkskyo.ai.studio)**  
> Repository: **[https://github.com/silverweber/fkskyo](https://github.com/silverweber/fkskyo)** (MIT License)  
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
**`fkskyo`** is a deterministic **bi-temporal memory compiler & ACID what-if simulator** built on **Relate by Neo4j** (`@relate/relate` native C-ABI + `@relate/relate-wasm` in-browser), live at **[https://fkskyo.ai.studio](https://fkskyo.ai.studio)** with zero API keys required:

1. **Verify (Split Verdict Ledger + Live `:SUPERSEDES` Lineage Graph):**
   - Queries real superseded Relate ADRs (`ADR-0004 → ADR-0050`, `ADR-0012 → ADR-0014`, `ADR-0157 → ADR-0602`) or any of the 788 ADRs via `⌘K` Command Palette side-by-side so you immediately see obsolete decisions leaking under Flat RAG (BM25) while `fkskyo` traverses `<-[:SUPERSEDES*1..6]-` in Relate.
   - Includes an interactive SVG **Causal Supersession & Reference Graph**, a slide-over **Inspect Cypher 25 / TOON** proof sheet (with real `o200k_base` BPE token counts), and a one-click **Simulate superseding** bridge into Time Travel.
2. **Time Travel & Zero-Mutation ACID `ROLLBACK` Blast-Radius Studio:**
   - Scrub `valid_at` across historical dates (`2026-09-15 → 2026-10-15 → 2026-11-15 → 2026-12-10`) to watch `ADR-0045 → ADR-0574`, `ADR-0107 → ADR-0426`, and `ADR-0051 → ADR-0065` flip live between active and superseded.
   - Simulate superseding high-fan-in ADRs (`ADR-0555` with 36 active downstream `:REFERENCES` dependents, `ADR-0042`, `ADR-0186`, or any custom `ADR-XXXX`). Native `@relate/relate` executes `BEGIN → SIMULATE → ROLLBACK`, rendering an interactive radial `:REFERENCES` shockwave graph, exact edge counts (`4899 → 4900 → 4899`), and a verified **`SHA-256 untouched`** receipt.
3. **Cypher 25 X-Ray Lab & 1-Command Live Repo Ingest (`ingest-repo`):**
   - Execute 5 live `@relate/relate-wasm` presets (`Active Facts`, `SHORTEST 1 Path`, `Superseded Edges`, `Predicate Density`, `Graph Nodes`) or arbitrary Cypher 25 queries directly in the browser, or open the **Ingest & Local Kit** drawer to ingest facts/ADR markdown and export snapshots.
   - Point `npx tsx scripts/fkskyo-cli.ts ingest-repo ./docs/adr --out ./repo.rl` at any repository's ADRs to build a durable single-file `.rl` database immediately.
4. **7-Tool Stdio MCP Server (`scripts/fkskyo-mcp.ts`):**
   - Drops directly into Claude Code, Claude Desktop, or Cursor with native `.rl` persistence (`--persist ./memory.rl`), bi-temporal context compilation, `SHORTEST 1` causal path proofs, iterative Deletion-Minimal Witness extraction, counterfactual truth-flip diffs, Git/ADR import, and ACID `ROLLBACK` what-if simulation.

---

### How We Built It with Relate by Neo4j
Zero silent in-memory JS fallbacks: every surface executes live Cypher 25 on native **`@relate/relate`** (`.rl` C-ABI) or **`@relate/relate-wasm`** (browser), with an **Inspect Cypher 25** slide-over sheet on Verify and full interactive query execution in Cypher Lab:

- **3 Committed Native `.rl` Stores:** `data/relate_full_adrs.rl` (`1,016 KB`, **788** `:ADR`, **7** `:Area`, **98** `:Tag`, **125** `:SUPERSEDES`, **2,579** `:REFERENCES`, **893** nodes / **4,899** total edges), `data/fkskyo_enterprise.rl` (`116 KB`, 60N / 96E), and `data/real_repo_history.rl` (`52 KB`, 12N / 14E). Judges can inspect them directly with `relate -d data/relate_full_adrs.rl --read-only "..."`.
- **Cypher 25 & Native Indexes:** 100% parameterized `UNWIND $rows` ingestion (hardened against quotes, backslashes, and Cypher injection), transitive `<-[:SUPERSEDES*1..6]-` lineage resolution, directed Cypher 25 `SHORTEST 1` causal path proofs, and native `ADR(id)` / `Entity(id)` indexes.
- **ACID `BEGIN` / `ROLLBACK` Counterfactual Transactions:** `simulateAdrSupersessionOnFullRl` and `runTransactionalWhatIfOnRl` execute real native `@relate/relate` transactions so agents can quantify downstream blast radius before committing a breaking decision.
- **Directed PPR + Exact-Ceiling Real BPE TOON Packer:** Combines Relate's bi-temporal subgraph with Directed Personalized PageRank and OpenAI's real `o200k_base` BPE tokenizer (`gpt-tokenizer`) to pack active context strictly within any token cap.
- **45 Automated Tests + 6-Layer Judge Verification (`npm run verify:judge`):** Covers cyclic `:SUPERSEDES` termination, timestamp boundaries, Cypher injection resistance, SHA-256 ACID rollback invariance, cross-process `.rl` persistence, lock contention, all 7 stdio MCP JSON-RPC 2.0 tools, and `@relate/relate-wasm` parity.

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
- **AI Assistance:** **Gemini** was the sole AI coding assistant used during development for scaffolding, UI implementation, refactoring, test writing, and documentation editing; all system design, Relate Cypher 25 queries, benchmark harnesses, and live verification were engineered and validated during the contest period.
- **Template Origin:** Bootstrapped from Google's `aistudio-repository-template` (React + Vite + Express shell). All Relate integration, committed `.rl` stores, bi-temporal compiler, ACID what-if simulator, CLI, 7-tool MCP server, and benchmarks were created specifically for this hackathon.
- **Optional External APIs:** `gemini-3.5-flash-lite` is used only for optional live LLM showdown/extraction endpoints and generating the saved baseline comparison logs (`gemini-2.5-flash` returned HTTP 404 on newer keys). Zero API keys are needed to run the web app, CLI, MCP server, `--replay`, or `npm run verify:judge`.

---

## 3. Second-by-Second 90-Second Screen-Capture Demo Script

**Setup before hitting record:**
- Browser open to **`https://fkskyo.ai.studio`** (or `http://localhost:3000`) on the default **Verify** tab.
- Terminal window ready side-by-side (or split-tab) in the `fkskyo` repo directory with large readable font.

| Timestamp | Screen / Action | Spoken Voiceover (Tight, Direct, Zero Fluff) |
| :--- | :--- | :--- |
| **0:00 – 0:18** | **Browser (`Verify` tab, default Case `01. Snapshot codecs`):** Point to the left **Flat RAG · BM25** verdict leaking retired `ADR-0004` (crossed out in crimson), then to the right **`fkskyo · Cypher 25`** verdict resolving active `ADR-0050`, plus the live **Causal Supersession & Reference Graph** below. Click **Inspect Cypher 25** to slide open the live Cypher 25 + TOON sheet, then press `Esc`. | *"AI agents hallucinate whenever architecture evolves. Here are all 788 of Relate by Neo4j's own real ADRs inside a single `.rl` file. Ask Flat BM25 about snapshot codecs—it leaks retired `ADR-0004`. `fkskyo` traverses Relate's `:SUPERSEDES` graph and resolves active `ADR-0050` in under a millisecond—with the exact Cypher 25 and compact TOON payload one click away."* |
| **0:18 – 0:42** | **Click `Time Travel` tab (Key `2`):** Select **`02. JSONL Stdout`** and scrub the bi-temporal date slider from `2026-09-28` (`ADR-0107` active) to `2026-12-10` (flips live to `ADR-0426`). Scroll slightly to the **ACID Rollback Blast-Radius Studio** showing `ADR-0555`: highlight the 36 active downstream `:REFERENCES` radial shockwave, `4899 → 4900 → 4899`, and **`Rolled back cleanly · SHA-256 untouched`**. | *"In Time Travel, drag the date scrubber to see what governed on any past date—on September 28, `ADR-0107` governed JSONL stdout; by December 10 it flipped to `ADR-0426`. Below, `fkskyo` runs a real native Relate `BEGIN → SIMULATE → ROLLBACK` transaction on `ADR-0555`, mapping all 36 active downstream ADRs referencing it while proving via SHA-256 that the `.rl` file was never mutated."* |
| **0:42 – 1:00** | **Click `Cypher Lab` (Key `3`) & press `⌘K`:** Click preset `02. SHORTEST 1 Path` to execute live Cypher 25 in `@relate/relate-wasm` right in the browser, then open `⌘K` and type `WAL` to jump straight to any of the 788 ADRs. Press `T` briefly to flash **Moonlit Sumi** dark mode. | *"Cypher Lab runs live Cypher 25—including `SHORTEST 1` causal paths—right inside the browser via `@relate/relate-wasm`, and `⌘K` searches all 788 ADRs live against the native `.rl` store."* |
| **1:00 – 1:15** | **Terminal (split view):** Run `relate -d data/relate_full_adrs.rl --read-only "MATCH (a:ADR)-[:SUPERSEDES*1..4]->(b:ADR) RETURN a.id, b.id LIMIT 10"`, show `npx tsx scripts/fkskyo-cli.ts ingest-repo ./docs/adr --out ./repo.rl`, and highlight the 7-tool stdio MCP server config (`scripts/fkskyo-mcp.ts --persist ./memory.rl`). | *"Because `fkskyo` writes standard single-file `.rl` stores, judges can query `data/relate_full_adrs.rl` directly with the `relate` CLI, ingest their own ADRs in one command with `ingest-repo`, or plug our 7-tool stdio MCP server straight into Claude Code or Cursor."* |
| **1:15 – 1:30** | **Browser (`Benchmarks` tab, Key `4`) + Terminal:** Show the **Frozen 40-Question Benchmark** (`95.0%` [38/40] & `0.7 ms` p50 vs. Flat LLM RAG `35%`, Filtered RAG `17.5%`, Ad-Hoc LLM Cypher `50%`) and **94/94** census alongside `npm run verify:judge` (`6/6 PASSED`, 45 tests, 0 API keys). | *"Across 40 frozen questions on Relate's own ADRs, `fkskyo` hits 95% clean pass at 0.7 milliseconds—100% on all 35 in-graph queries—while ad-hoc LLM Cypher scores 50% by reversing `:SUPERSEDES` edges. Verify every number offline with zero API keys via `npm run verify:judge`. Thanks for watching."* |
