# Real-World Benchmarks: All 788 Neo4j Relate ADRs (`data/relate_full_adrs.rl`)

> **Offline Zero-API-Key Verification:** `npm run bench:llm -- --replay` (verifies SHA-256 dataset hash, validates saved Gemini logs, and re-runs `fkskyo` live on `data/relate_full_adrs.rl`)  
> **Full 94-ADR BM25 Benchmark:** `npm run bench:real`  
> **Tokenizer:** Real OpenAI `o200k_base` BPE (`gpt-tokenizer`) — zero regex approximations.

## 1. Frozen 40-Question LLM + RAG vs. `fkskyo` Benchmark (`bench/frozen_adr_eval_40.json`)

- **Dataset SHA-256:** `7d372e35819a462a3438d3acf83618959840c0029308ed62f6ff74e046853bae`
- **Raw Logs:** `bench/llm_eval_results.json` (evaluated live on `gemini-3.5-flash-lite` + `@relate/relate` C-ABI)
- **40-Question Split:** **15** multi-hop `:SUPERSEDES*2..5` chains · **10** bi-temporal point-in-time audits (historical date vs. today) · **10** `:REFERENCES` blast-radius queries · **5** unanswerable negative-control hallucination traps

| Metric (Frozen 40-Question Real Relate ADR Eval) | Baseline A: Top-5 BM25 → `gemini-3.5-flash-lite` | Baseline B: Filtered BM25 (`status != superseded`) → `gemini-3.5-flash-lite` | Baseline C: `gemini-3.5-flash-lite` Ad-Hoc Cypher on `.rl` | **System D: `fkskyo` Deterministic Relate Compiler (Cypher 25 + TOON)** |
| :--- | ---: | ---: | ---: | ---: |
| **Clean Pass Rate** *(overall 40 Qs)* | 35% (14/40) | 17.5% (7/40) | 50% (20/40) | **95% (38/40)** |
| **Stale Superseded ADR Leak Rate** *(lower is better)* | 0% (0/40) | 0% (0/40) | 0% (0/40) | **0% (0/40)** |
| **Trap / Abstention Accuracy** *(5 unanswerable Qs)* | 100% (5/5) | 100% (5/5) | 100% (5/5) | **60% (3/5)** |
| **Mean Prompt Tokens** *(real `o200k_base` BPE)* | 586 tok | 582 tok | 291 tok | **164 tok (TOON)** |
| **Latency (p50 / p95)** | 764.71 ms / 6003.97 ms | 828.46 ms / 7437.81 ms | 1589.38 ms / 9063.62 ms | **0.7 ms / 11.43 ms** |
| *Breakdown: Multi-Hop `:SUPERSEDES*` (15 Qs)* | 6.7% (1/15) | 0% (0/15) | 0% (0/15) | **100% (15/15)** |
| *Breakdown: Bi-Temporal Point-in-Time (10 Qs)* | 80% (8/10) | 20% (2/10) | 50% (5/10) | **100% (10/10)** |
| *Breakdown: Blast-Radius `:REFERENCES` (10 Qs)* | 0% (0/10) | 0% (0/10) | 100% (10/10) | **100% (10/10)** |

> **Why Ad-Hoc LLM Cypher (Baseline C) struggles without a deterministic compiler:** In this live run, `gemini-3.5-flash-lite` generated **3** Cypher execution errors across 40 queries and reversed `:SUPERSEDES` direction on all 15 multi-hop queries.

---

## 2. Exhaustive 94-ADR Superseded Retrieval Benchmark (3-Way BM25 vs. `fkskyo`)

- **Single-file Relate Store:** `data/relate_full_adrs.rl` (**1016 KB** — **788** `:ADR`, **7** `:Area`, **98** `:Tag`, **4,899** edges)
- **Evaluation Set:** Every real superseded ADR with an active transitive successor in `github.com/relatedb/relate` (**94 real cases**).

| Metric (All 94 Real Superseded Neo4j Relate ADRs) | Unfiltered BM25 Flat RAG (top-5) | Metadata-Filtered BM25 (`status != 'superseded'`, top-5) | **fkskyo (`data/relate_full_adrs.rl` + Transitive `SUPERSEDES` + TOON)** |
| :--- | ---: | ---: | ---: |
| **Clean Pass Rate** *(active successor found & 0 stale ADRs leaked)* | 0% (0/94) | **63.8% (60/94)** | **100% (94/94)** |
| **Stale Superseded ADR Leak Rate** | 100% (94/94) | **0% (0/94)** | **0% (0/94)** |
| **Active Replacement Recall** *(survives vocabulary drift)* | 51.1% (48/94) | **63.8% (60/94)** | **100% (94/94)** |
| **Live `@relate/relate` Cypher 25 Query Latency (p50 / p95)** | — | — | **2.42 ms / 3.64 ms** |
| **Avg Context Size (Real `o200k_base` BPE Tokens)** | 217 tok (5-field JSON) | 217 tok (5-field JSON) | **178 tok TOON (−18%)** |

## 3. Concrete Real-World Neo4j Relate ADR Examples

| Retired ADR (Superseded) | Area | Active Replacement(s) | Filtered BM25 (`status != superseded`) | fkskyo (Relate Cypher 25) |
| :--- | :--- | :--- | :--- | :--- |
| `ADR-0004`: Memory-first graph with Parquet snapshots via object_store | `engine` | `ADR-0014, ADR-0050` | **FAIL · missed replacement (vocabulary drift)** | **PASS** (4.03ms · 180 BPE tok) |
| `ADR-0051`: WASM product path is Database `:memory:` | `surface` | `ADR-0065` | PASS (lexical overlap) | **PASS** (2.14ms · 177 BPE tok) |
| `ADR-0107`: JSONL default output when stdout is not a terminal | `cli` | `ADR-0426` | PASS (lexical overlap) | **PASS** (2.35ms · 162 BPE tok) |
| `ADR-0005`: Labeled property graph stored as columnar node and relationship Parquet tables | `engine` | `ADR-0050` | **FAIL · missed replacement (vocabulary drift)** | **PASS** (2.76ms · 211 BPE tok) |
| `ADR-0011`: Snapshot isolation via read snapshots; writers serialize | `engine` | `ADR-0017, ADR-0023` | **FAIL · missed replacement (vocabulary drift)** | **PASS** (5.06ms · 167 BPE tok) |
| `ADR-0012`: WAL-first durability with Parquet checkpoints | `engine` | `ADR-0014` | **FAIL · missed replacement (vocabulary drift)** | **PASS** (1.88ms · 209 BPE tok) |

## 4. Bi-Temporal Evolution of Neo4j Relate ADRs (Queried Live via Cypher 25)

| As-Of Date | Published ADRs | Active ADRs | Superseded ADRs Blocked |
| :--- | ---: | ---: | ---: |
| `2026-09-15` | 45 | **38** | 7 |
| `2026-10-15` | 311 | **262** | 49 |
| `2026-11-15` | 563 | **474** | 89 |
| `2026-12-10` | 788 | **694** | 94 |

