# Real-World 3-Way Benchmark: All 788 Neo4j Relate ADRs (`data/relate_full_adrs.rl`)

> Reproducible via `npm run build:store && npm run bench:real`  
> Executed directly against **`data/relate_full_adrs.rl`** (`readOnly: true`) using Neo4j’s official `@relate/relate` C-ABI driver.  
> Ground-truth successor oracle computed independently from raw `data/relate_full_adrs_source.json` frontmatter; tokens counted via real OpenAI **`o200k_base`** BPE (`gpt-tokenizer`).

## Corpus Summary (100% Real `github.com/relatedb/relate` `docs/adr/*.md`)

- **Single-file Relate Store:** `data/relate_full_adrs.rl` (**1016 KB**)
- **Nodes:** **788** `:ADR` + **7** `:Area` + **98** `:Tag`
- **Relationships:** **4,899** total (**125** `:SUPERSEDES`, **2,579** `:REFERENCES`, plus `:IN_AREA` & `:TAGGED_WITH`)
- **Evaluation Set:** Every real superseded ADR with an active transitive successor in `github.com/relatedb/relate` (**94 real cases**).

## 3-Way Head-to-Head Results (Including Fair Metadata-Filtered BM25)

Even if a flat RAG pipeline adds a metadata filter (`WHERE status != 'superseded'`) to eliminate stale leaks, it **still misses** active replacements whenever the successor ADR changes terminology or sits 2+ hops away—**34 of 94 real cases (36.2%)** where Relate’s `:SUPERSEDES` traversal finds the exact replacement:

| Metric (All 94 Real Superseded Neo4j Relate ADRs) | Unfiltered BM25 Flat RAG (top-5) | Metadata-Filtered BM25 (`status != 'superseded'`, top-5) | **fkskyo (`data/relate_full_adrs.rl` + Transitive `SUPERSEDES` + TOON)** |
| :--- | ---: | ---: | ---: |
| **Clean Pass Rate** *(active successor found & 0 stale ADRs leaked)* | 0% (0/94) | **63.8% (60/94)** | **100% (94/94)** |
| **Stale Superseded ADR Leak Rate** | 100% (94/94) | **0% (0/94)** | **0% (0/94)** |
| **Active Replacement Recall** *(survives vocabulary drift)* | 51.1% (48/94) | **63.8% (60/94)** | **100% (94/94)** |
| **Live `@relate/relate` Cypher 25 Query Latency (p50 / p95)** | — | — | **2.65 ms / 3.73 ms** |
| **Avg Context Size (Real `o200k_base` BPE Tokens)** | 217 tok (5-field JSON) | 217 tok (5-field JSON) | **178 tok TOON (−18%)** |

## Concrete Real-World Neo4j Relate ADR Examples

| Retired ADR (Superseded) | Area | Active Replacement(s) | Filtered BM25 (`status != superseded`) | fkskyo (Relate Cypher 25) |
| :--- | :--- | :--- | :--- | :--- |
| `ADR-0004`: Memory-first graph with Parquet snapshots via object_store | `engine` | `ADR-0014, ADR-0050` | **FAIL · missed replacement (vocabulary drift)** | **PASS** (4.59ms · 180 BPE tok) |
| `ADR-0051`: WASM product path is Database `:memory:` | `surface` | `ADR-0065` | PASS (lexical overlap) | **PASS** (2.84ms · 177 BPE tok) |
| `ADR-0107`: JSONL default output when stdout is not a terminal | `cli` | `ADR-0426` | PASS (lexical overlap) | **PASS** (3.19ms · 162 BPE tok) |
| `ADR-0005`: Labeled property graph stored as columnar node and relationship Parquet tables | `engine` | `ADR-0050` | **FAIL · missed replacement (vocabulary drift)** | **PASS** (3.52ms · 211 BPE tok) |
| `ADR-0011`: Snapshot isolation via read snapshots; writers serialize | `engine` | `ADR-0017, ADR-0023` | **FAIL · missed replacement (vocabulary drift)** | **PASS** (2.65ms · 167 BPE tok) |
| `ADR-0012`: WAL-first durability with Parquet checkpoints | `engine` | `ADR-0014` | **FAIL · missed replacement (vocabulary drift)** | **PASS** (2.4ms · 209 BPE tok) |

## Bi-Temporal Evolution of Neo4j Relate ADRs (Queried Live via Cypher 25)

| As-Of Date | Published ADRs | Active ADRs | Superseded ADRs Blocked |
| :--- | ---: | ---: | ---: |
| `2026-09-15` | 45 | **38** | 7 |
| `2026-10-15` | 311 | **262** | 49 |
| `2026-11-15` | 563 | **474** | 89 |
| `2026-12-10` | 788 | **694** | 94 |

