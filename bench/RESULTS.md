# fkskyo Benchmark Results

Generated reproducibly via `npm run bench` with **100% live `@relate/relate-wasm v1.5.0`** execution (`engineSource: relate-wasm`) across Part 1 (120 scenarios), Part 2 (60N/96E latency), and Part 3 (connected multi-path indexed scale ladder up to **50,000 nodes / 150,020 bi-temporal edges** + iterative Deletion-Minimal Causal Witness contraction).

## 1. 120-Scenario Seeded Bi-Temporal Accuracy Suite (Okapi BM25 Flat RAG vs. fkskyo on Relate WASM)

Each PRNG seed generates 40 randomized multi-cluster bi-temporal graphs (18–27 nodes) synced into `@relate/relate-wasm v1.5.0` and queried with parameterized bi-temporal Cypher 25 (`valid_from`, `valid_until`, `ingested_at`, `invalidated_at`), feeding Cypher-materialized relationship rows directly into Directed PPR and exact-ceiling TOON packing (compared apples-to-apples against minified 5-field JSON).

| Seed | Scenarios | Avg Graph | fkskyo Clean Pass | BM25 Clean Pass | fkskyo Stale Leaks | BM25 Stale Leaks | fkskyo Bridge Recall | BM25 Bridge Recall | Avg TOON vs. Compact JSON |
| ---: | ---: | :---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 7 | 40 | 21.9N / 19.9E | **40/40** | 5/40 | **0** | 30 | **40/40** | 14/40 | −12% |
| 11 | 40 | 20.8N / 19E | **40/40** | 2/40 | **0** | 33 | **40/40** | 12/40 | −12% |
| 202 | 40 | 23.5N / 21.2E | **40/40** | 2/40 | **0** | 31 | **40/40** | 14/40 | −12% |

**Overall (120 live Relate WASM scenarios in 3372.7ms):**
- **Clean Pass Rate:** fkskyo **100%** vs. Okapi BM25 Flat RAG **8%**
- **Stale Hallucination Rate:** fkskyo **0%** vs. Okapi BM25 Flat RAG **78%**
- **Multi-Hop Bridge Recall:** fkskyo **100%** vs. Okapi BM25 Flat RAG **33%**
- **Average TOON vs. Compact 5-Field JSON Savings:** **−12% tokens**

## 2. Live `@relate/relate-wasm v1.5.0` Latency on 60-Node / 96-Edge Enterprise Mesh

- **Initial Cypher MERGE Seed (60N / 96E):** `82.33ms`
- **Bi-Temporal Active Subgraph Query (30 runs):** p50 = `3.73ms`, p95 = `5.17ms`
- **Directed Cypher 25 `SHORTEST 1` Causal Path (30 runs):** p50 = `1.83ms`, p95 = `2.28ms`
- **Counterfactual Truth-Flip Diff (2x Cypher, 30 runs):** p50 = `7.58ms`, p95 = `10.73ms`

## 3. Connected Multi-Path Live `@relate/relate-wasm v1.5.0` Scale Ladder (Up to 50,000N / 150,020E) & Iterative Deletion-Minimal Witness

Uses native Relate index `CREATE INDEX entity_id_idx FOR (n:Entity) ON (n.id)`, cross-cluster bridges connecting the operational DAG directly into the scaled background mesh, a superseded 2-hop shortcut trap (blocked by bi-temporal Cypher 25), O(local neighborhood) 3-hop ego extraction -> Directed PPR -> exact-ceiling TOON, and real **greedy iterative deletion-minimization** over the multi-path active causal DAG (`r.id IN $keptIds`).

| Scale Tier | Live Graph Size | Stale Edges | Batch Seed | 3-Hop Ego p50 / p95 | `SHORTEST 1` p50 / p95 | Truth-Flip Diff p50 / p95 | TOON Tokens (Leaks) | Iterative Minimal Witness |
| :--- | :---: | ---: | ---: | :---: | :---: | :---: | :---: | :---: |
| Mid-Scale Connected Mesh | **1,000N / 3,020E** | 753 | 543.2ms | 1.31ms / 5ms | 10.5ms / 14.79ms | 1.72ms / 4.7ms | 124 tok (**0** leaks) | **3E** (6 DAG -> −3 pruned, 99.90066% cut, VERIFIED) |
| Enterprise Connected Mesh | **10,000N / 30,020E** | 7,503 | 6169.94ms | 1.33ms / 3.2ms | 10.06ms / 11.1ms | 1.6ms / 2.52ms | 124 tok (**0** leaks) | **3E** (6 DAG -> −3 pruned, 99.99001% cut, VERIFIED) |
| Hyperscale Connected Stress | **50,000N / 150,020E** | 37,503 | 30366.14ms | 1.36ms / 10.52ms | 10.61ms / 15.1ms | 1.58ms / 2.48ms | 124 tok (**0** leaks) | **3E** (6 DAG -> −3 pruned, 99.998% cut, VERIFIED) |

### Live Iterative Deletion-Minimal Causal Witness Proof at 50,000 Nodes / 150,020 Edges
- **Connected Operational Cluster:** Wired with **32 live cross-cluster bridges** directly into the 50,000-node mesh (zero isolated islands).
- **Adversarial Stale Shortcut Trap Blocked:** `1` retired 2-hop `FAST_FALLBACK` shortcut rejected by bi-temporal Cypher 25 (non-temporal shortest-path engines hallucinate this retired route).
- **Iterative Multi-Path Contraction:** Active candidate causal DAG contained **6 edges** across overlapping 3-hop & 4-hop paths -> greedy deletion pruned **3 redundant active edges** -> **3 strictly necessary witness edges** (**99.998% total graph reduction**).
- **Causal Chain:** `GlobalCheckoutStorm -> PaymentOrchestrator -> EnforceHSMQuorumCap -> ZeroDowntimeFailoverRunbook` (`IMPACTS -> GOVERNED_BY -> ACTIVATES`)
- **Exhaustive Necessity Proof (`isDeletionMinimal: true`, verified in 13.04ms):**
  - Excluding `se_imp`: `pathStillExists = false` (`0.64ms`)
  - Excluding `se_gov`: `pathStillExists = false` (`0.64ms`)
  - Excluding `se_act`: `pathStillExists = false` (`0.66ms`)
- **Scoped Retroactive Audit (Dec 5 valid: Dec 5 known vs. Dec 8 known):** `2` retracted belief(s), `1` newly discovered causal edge(s) inside a 150,020-edge graph.

## 4. Reproducible Local Relate CLI Seed & 600,000-Edge Hyperscale Command

The 60-node / 96-edge single-statement idempotent Cypher 25 seed is committed at `data/fkskyo_enterprise.cypher`:

```bash
relate query --database fkskyo_enterprise.rl -f data/fkskyo_enterprise.cypher
npm run cli -- query --scenario enterprise-mesh --valid 2026-12-08 --known 2026-12-08
npm run cli -- scale --nodes 50000 --deg 3 --runs 8
npm run bench:hyperscale   # 100,000 nodes / 600,000+ bi-temporal edges (>10x larger than 57.6K-edge baseline)
npm run cli -- import-git .
```
