# fkskyo — Unprecedented Scale & Long-Duration Endurance Stress Report

Measured live on `@relate/relate-wasm@1.6.0` (Node.js v22.23.5, 4 vCPU, 4.0 GiB RAM, 0 swap) via `npm run bench:endurance` (`scripts/endurance-stress.ts`) with **zero mocks, zero WASM traps, zero OOM kills, and zero stale leaks**.

---

## 1. Multi-Million-Edge Hyperscale Ceiling Ladder (Up to 2,000,000 Bi-Temporal Edges)

Single in-process `@relate/relate-wasm` database instance (`bench/endurance-hyperscale.json` + `bench/endurance-2m.json`):

| Live Graph Scale | Stale Edges | Seed Time | Peak RSS (JS Heap) | 3-Hop Ego p50 (p95) | Truth-Flip Diff p50 (p95) | Random Cold 2-Hop p50 | Cypher 25 `SHORTEST 1` p50 (p95) | Deletion-Minimal Witness | Stale Leaks |
|---|---:|---:|---:|---:|---:|---:|---:|---|---:|
| **250,000N / 260,015E** | 65,002 | 43.74s | 820.3 MB (36.1 MB) | 13.85ms (cold) | 4.91ms | — | 28.15ms | 3E (`99.99885%` cut, minimal) | **0** |
| **250,000N / 519,989E** | 129,995 | 87.04s | 1,014.5 MB (9.8 MB) | 2.20ms | 1.90ms | — | 54.63ms | 3E (`99.99942%` cut, minimal) | **0** |
| **250,000N / 1,019,939E** | 254,983 | 174.91s | 1,413.8 MB (9.8 MB) | 1.82ms | 2.00ms | — | 77.18ms | 3E (`99.99971%` cut, minimal) | **0** |
| **250,000N / 1,499,999E** | 374,998 | 277.07s | 1,709.1 MB (24.7 MB) | **1.47ms** (1.76ms) | **1.90ms** (2.16ms) | **1.26ms** | 79.73ms (89.68ms) | 3E (`99.99980%` cut, minimal) | **0 / 30** |
| **250,000N / 1,999,985E** | **499,995** | **371.01s** | **2,129.1 MB** (43.6 MB) | **1.46ms** (1.88ms) | **1.88ms** (2.53ms) | **1.74ms** | 205.91ms (258.03ms) | **3E (`99.99985%` cut, minimal)** | **0 / 30** |

**Key Scaling Finding**:
- **Indexed 3-hop bi-temporal ego extraction (`1.46ms` p50)** and **indexed Counterfactual Truth-Flip Diff (`1.88ms` p50)** remained **strictly O(1) / flat** all the way from 50,000 edges to **1,999,985 edges (~2.0M edges)**!
- Memory efficiency averaged **`1,116 bytes/edge`** total RSS (including all 250,000 nodes, property index, and full bi-temporal edge properties).
- **Real Performance Bug Discovered & Fixed During Testing**: Initially querying `WHERE s.id IN $clusterIds` caused `@relate/relate-wasm` to fall back to a full edge scan (`7,078ms` at 1.26M edges). Rewriting to indexed `MATCH (s:Entity {id: $seed})` dropped latency from **`7,078ms` → `1.88ms`** (**3,765x speedup**).

---

## 2. Sustained Multi-Minute Live Mutation & Query Endurance Soak (`bench/endurance-soak.json`)

Seeded **100,000 nodes / 599,999 edges** (`104.98s`), then hammered continuously for **240.09 seconds (4 full minutes nonstop, 345s total)** with rotating live bi-temporal mutations & supersessions, ego PPR/TOON compilations, `SHORTEST 1` causal proofs, iterative Deletion-Minimal Witnesses, counterfactual diffs, and cold random 2-hop mesh probes:

- **Total Cypher 25 Queries Executed**: **`15,091`** across **`2,395` cycles** (`62.9 queries/sec` sustained)
- **Live Non-Destructive Bi-Temporal Supersessions**: **`479` rotations** on the hot `scale_svc` slot — **`479 / 479` (`100%`)** immediately excluded superseded edges (`mutationVerificationFailures: 0`)
- **Full Iterative Deletion-Minimal Witness Proofs**: **`120 / 120` (`100%`)** strictly minimal (`witnessFailures: 0`)
- **Stale Shortcut Traps Blocked**: **`2,395 / 2,395` (`100%`)** (`trapFailures: 0`)
- **Stale Context Leaks**: **`0`**, **WASM Traps**: **`0`**
- **Memory Leak Check**: Start RSS **`1,042.1 MB`** → End RSS **`1,046.5 MB`** (`+4.4 MB` total over 15,091 queries and 479 new nodes/edges; V8 JS heap dropped from `34.7 MB` to `21.4 MB`)
- **Append-Only Adjacency Observation**: Accumulating 479 non-destructively superseded historical edges on a single hot node grew its ego-extraction p50 smoothly from `1.89ms` → `7.16ms` (~`0.011ms` per historical version), while random cold-node 2-hop lookups stayed flat at **`1.16ms` p50 / `1.34ms` p95**.

---

## 3. 1,000-Scenario Live Relate WASM Accuracy Suite & 2,000-Call MCP Chaos Soak (`bench/endurance-chaos.json`)

- **1,000 Seeded Adversarial Bi-Temporal Scenarios** (25 distinct PRNG seeds × 40 scenarios, every scenario synced & queried live on `@relate/relate-wasm` in `17.54s`):
  - **`fkskyo` (Relate WASM + Directed PPR + TOON)**: **`100%` clean pass**, **`0%` stale leaks**, **`100%` multi-hop bridge recall**, **`-58%` token savings** vs. compact 5-field JSON.
  - **Okapi BM25 Flat RAG Baseline**: **`7%` clean pass**, **`76%` stale leaks**, **`31%` bridge recall**.
- **2,000 Sequential Live MCP JSON-RPC 2.0 Tool Calls** (`15.59s`, **`128.3 calls/sec`**):
  - **`1,800 / 1,800`** valid tool calls succeeded (`compile_bitemporal_context`, `shortest_causal_path`, `counterfactual_truth_flip_diff`, `prove_minimal_causal_witness`)
  - **`200 / 200`** hostile inputs (impossible calendar date `2026-02-30`, negative `token_budget: -5`) cleanly rejected with JSON-RPC **`-32602`**
  - **`0`** unexpected errors · **`p50 = 9.14ms`**, **`p95 = 13.40ms`**, **`p99 = 14.98ms`**
