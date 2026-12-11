#!/usr/bin/env npx tsx
/**
 * fkskyo MCP Server (JSON-RPC 2.0 over stdio)
 * Backed directly by embedded @relate/relate-wasm (Cypher 25) and @relate/relate (native .rl + ACID rollback).
 *
 * Exposes 7 live tools for Claude Code / Cursor / Codex / AI agents:
 *   1. compile_bitemporal_context
 *   2. shortest_causal_path
 *   3. counterfactual_truth_flip_diff
 *   4. ingest_fact_with_supersession
 *   5. prove_minimal_causal_witness
 *   6. import_git_adr_history
 *   7. simulate_what_if_supersession (ACID BEGIN -> SIMULATE -> ROLLBACK)
 */
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { SCENARIO_PRESETS, type EntityKind, type TemporalEdge, type TemporalNode } from '../src/data/fkskyoScenarios';
import {
  compileAgentContext,
  ingestFactEpisode,
  isValidIsoDate,
  validateSnapshotPayload,
} from '../src/lib/fkskyoEngine';
import { ingestGitOrAdrHistory } from '../src/lib/gitAdrImporter';
import {
  initRelateWasmSync,
  proveMinimalCausalWitness,
  queryActiveEdgeIdsFromRelate,
  queryCounterfactualDiff,
  queryShortestCausalPath,
  syncGraphToRelate,
} from '../src/lib/relateWasm';
import {
  appendFactToRlFile,
  loadGraphFromRlFile,
  runTransactionalWhatIfOnRl,
  saveGraphToRlFile,
} from '../src/lib/relateNativeStore';

export interface McpRuntimeState {
  scenarioId: string;
  nodes: TemporalNode[];
  edges: TemporalEdge[];
  fallbackSeedIds: string[];
  causalTargetNodeId: string;
  synced: boolean;
  persistPath?: string;
}

const MCP_SCENARIO_ALIASES: Record<string, string> = {
  'architecture-drift': 'arch-drift',
};

function isNativeRlPath(filePath: string): boolean {
  return filePath.toLowerCase().endsWith('.rl');
}

function persistMcpState(state: McpRuntimeState): void {
  if (!state.persistPath) return;
  const resolved = path.resolve(state.persistPath);
  if (isNativeRlPath(resolved)) {
    saveGraphToRlFile(resolved, state.scenarioId, state.nodes, state.edges);
    return;
  }
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  const payload = JSON.stringify(
    {
      format: 'fkskyo-snapshot-v1',
      savedAt: new Date().toISOString(),
      scenarioId: state.scenarioId,
      nodes: state.nodes,
      edges: state.edges,
    },
    null,
    2,
  );
  const tmpPath = `${resolved}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, payload, 'utf8');
  fs.renameSync(tmpPath, resolved);
}

export function createMcpRuntime(
  scenarioId = 'enterprise-mesh',
  persistPath?: string,
): McpRuntimeState {
  const canonicalId = MCP_SCENARIO_ALIASES[scenarioId] ?? scenarioId;
  const sc = SCENARIO_PRESETS.find((s) => s.id === canonicalId) ?? SCENARIO_PRESETS[0];
  const resolvedPersistPath = persistPath?.trim() ? path.resolve(persistPath.trim()) : undefined;

  if (resolvedPersistPath && fs.existsSync(resolvedPersistPath)) {
    let loadedScenarioId: string | undefined;
    let loadedNodes: TemporalNode[];
    let loadedEdges: TemporalEdge[];

    if (isNativeRlPath(resolvedPersistPath)) {
      const loaded = loadGraphFromRlFile(resolvedPersistPath);
      if (loaded.nodes.length === 0) {
        throw new Error(`Native Relate store at ${resolvedPersistPath} contains 0 entity nodes.`);
      }
      loadedScenarioId = loaded.scenarioId;
      loadedNodes = loaded.nodes;
      loadedEdges = loaded.edges;
    } else {
      const raw = fs.readFileSync(resolvedPersistPath, 'utf8');
      const validated = validateSnapshotPayload(raw);
      if (!validated.ok || !validated.data) {
        throw new Error(`Invalid persisted snapshot at ${resolvedPersistPath}: ${validated.message}`);
      }
      loadedScenarioId = validated.data.scenarioId;
      loadedNodes = validated.data.nodes;
      loadedEdges = validated.data.edges;
    }

    const persistedScenarioId = loadedScenarioId ?? sc.id;
    const matchedScenario = SCENARIO_PRESETS.find((s) => s.id === persistedScenarioId) ?? sc;
    const nodeIdSet = new Set(loadedNodes.map((n) => n.id));
    const validSeeds = matchedScenario.seedNodeIds.filter((id) => nodeIdSet.has(id));
    const fallbackSeedIds =
      validSeeds.length > 0 ? validSeeds : loadedNodes.slice(0, 3).map((n) => n.id);
    const causalTargetNodeId = nodeIdSet.has(matchedScenario.causalTargetNodeId)
      ? matchedScenario.causalTargetNodeId
      : loadedNodes[loadedNodes.length - 1].id;

    return {
      scenarioId: persistedScenarioId,
      nodes: loadedNodes,
      edges: loadedEdges,
      fallbackSeedIds,
      causalTargetNodeId,
      synced: false,
      persistPath: resolvedPersistPath,
    };
  }

  return {
    scenarioId: sc.id,
    nodes: [...sc.nodes],
    edges: [...sc.edges],
    fallbackSeedIds: [...sc.seedNodeIds],
    causalTargetNodeId: sc.causalTargetNodeId,
    synced: false,
    persistPath: resolvedPersistPath,
  };
}

export const FKSKYO_MCP_TOOLS = [
  {
    name: 'compile_bitemporal_context',
    description:
      'Execute a bi-temporal Cypher 25 query in embedded Relate WASM, rank active facts with Directed PPR, and pack compact TOON under a strict token ceiling.',
    inputSchema: {
      type: 'object',
      properties: {
        task_query: { type: 'string' },
        valid_as_of: { type: 'string', description: 'YYYY-MM-DD real-world valid time' },
        known_as_of: { type: 'string', description: 'YYYY-MM-DD system knowledge time' },
        token_budget: { type: 'number', default: 160 },
      },
      required: ['task_query'],
    },
  },
  {
    name: 'shortest_causal_path',
    description:
      'Run Cypher 25 Quantified Path Pattern SHORTEST 1 inside Relate WASM to prove the shortest active bi-temporal causal chain between two entities.',
    inputSchema: {
      type: 'object',
      properties: {
        src_id: { type: 'string' },
        dst_id: { type: 'string' },
        valid_as_of: { type: 'string' },
        known_as_of: { type: 'string' },
      },
      required: ['src_id', 'dst_id'],
    },
  },
  {
    name: 'counterfactual_truth_flip_diff',
    description:
      'Run parameterized bi-temporal Cypher 25 queries in Relate WASM to diff what agents believed on earlier_known vs. retroactive truth on later_known for valid_as_of, plus a 1-3 hop downstreamRipple repair queue of impacted services and runbooks.',
    inputSchema: {
      type: 'object',
      properties: {
        valid_as_of: { type: 'string' },
        earlier_known: { type: 'string' },
        later_known: { type: 'string' },
      },
      required: ['valid_as_of', 'earlier_known', 'later_known'],
    },
  },
  {
    name: 'ingest_fact_with_supersession',
    description:
      'Non-destructively ingest a new bi-temporal fact into Relate WASM, automatically superseding conflicting active edges while preserving full audit history.',
    inputSchema: {
      type: 'object',
      properties: {
        source_id: { type: 'string' },
        predicate: { type: 'string' },
        target_name: { type: 'string' },
        target_kind: {
          type: 'string',
          enum: ['Agent', 'Service', 'Decision', 'Incident', 'Policy', 'Artifact'],
          default: 'Policy',
        },
        valid_from: { type: 'string' },
        ingested_at: { type: 'string' },
        author: { type: 'string', default: 'MCPAgent' },
        evidence: { type: 'string' },
      },
      required: ['source_id', 'predicate', 'target_name', 'valid_from', 'evidence'],
    },
  },
  {
    name: 'prove_minimal_causal_witness',
    description:
      'Extract all active bi-temporal causal paths between two entities inside Relate WASM, run iterative deletion-minimization to prune redundant edges, and mathematically verify every remaining witness edge is necessary.',
    inputSchema: {
      type: 'object',
      properties: {
        src_id: { type: 'string' },
        dst_id: { type: 'string' },
        valid_as_of: { type: 'string' },
        known_as_of: { type: 'string' },
      },
      required: ['src_id', 'dst_id'],
    },
  },
  {
    name: 'import_git_adr_history',
    description:
      'Parse raw git log output and/or ADR Markdown documents into chronological bi-temporal graph facts with automatic non-destructive supersession and sync them into live Relate WASM.',
    inputSchema: {
      type: 'object',
      properties: {
        raw_text: { type: 'string' },
        default_date: { type: 'string', default: '2026-12-08' },
      },
      required: ['raw_text'],
    },
  },
  {
    name: 'simulate_what_if_supersession',
    description:
      'Run a rollback-safe ACID counterfactual simulation inside @relate/relate (conn.begin() -> hypothetical supersession + SHORTEST 1 & 1-3 hop impact diff -> conn.rollback()), proving zero permanent mutation to the graph.',
    inputSchema: {
      type: 'object',
      properties: {
        source_id: { type: 'string', description: 'Entity ID or human-readable name' },
        predicate: { type: 'string', description: 'Relationship type in UPPER_SNAKE_CASE' },
        target_name: { type: 'string', description: 'Hypothetical replacement target entity name' },
        target_kind: {
          type: 'string',
          enum: ['Agent', 'Service', 'Decision', 'Incident', 'Policy', 'Artifact'],
          default: 'Policy',
        },
        valid_from: { type: 'string', default: '2026-12-09' },
        valid_as_of: { type: 'string', default: '2026-12-08' },
        known_as_of: { type: 'string', default: '2026-12-08' },
        causal_src_id: { type: 'string' },
        causal_dst_id: { type: 'string' },
        evidence: { type: 'string' },
      },
      required: ['source_id', 'predicate', 'target_name'],
    },
  },
];

async function ensureSynced(state: McpRuntimeState) {
  if (!state.synced) {
    const sync = await syncGraphToRelate(state.nodes, state.edges);
    if (!sync.ok) throw new Error(sync.error ?? 'Relate WASM sync failed');
    state.synced = true;
  }
}

function resolveNodeId(state: McpRuntimeState, idOrName: string): string {
  const raw = idOrName.trim();
  if (!raw) return raw;
  const exactId = state.nodes.find((n) => n.id === raw);
  if (exactId) return exactId.id;
  const byName = state.nodes.find((n) => n.name.toLowerCase() === raw.toLowerCase());
  return byName ? byName.id : raw;
}

export async function handleMcpJsonRpc(
  req: { jsonrpc?: string; id?: string | number | null; method: string; params?: Record<string, unknown> },
  state: McpRuntimeState,
): Promise<Record<string, unknown> | null> {
  const id = req.id ?? null;

  if (req.method === 'notifications/initialized') {
    return null;
  }

  if (req.method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2024-11-05',
        serverInfo: { name: 'fkskyo-relate-mcp', version: '1.0.0' },
        capabilities: { tools: {} },
      },
    };
  }

  if (req.method === 'tools/list') {
    return {
      jsonrpc: '2.0',
      id,
      result: { tools: FKSKYO_MCP_TOOLS },
    };
  }

  if (req.method === 'tools/call') {
    try {
      await ensureSynced(state);
      if (!req.params || typeof req.params !== 'object' || Array.isArray(req.params)) {
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32602, message: 'Invalid params: expected JSON object.' },
        };
      }
      const name = typeof req.params.name === 'string' ? req.params.name : '';
      const rawArgs = req.params.arguments;
      if (rawArgs !== undefined && (typeof rawArgs !== 'object' || rawArgs === null || Array.isArray(rawArgs))) {
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32602, message: 'Invalid tool arguments: expected JSON object.' },
        };
      }
      const args = (rawArgs ?? {}) as Record<string, unknown>;

      const invalidDateError = (label: string, val: string) => ({
        jsonrpc: '2.0',
        id,
        error: {
          code: -32602,
          message: `Invalid ${label} "${val}". Expected a valid calendar YYYY-MM-DD date.`,
        },
      });
      const invalidParamError = (message: string) => ({
        jsonrpc: '2.0',
        id,
        error: { code: -32602, message },
      });

      if (name === 'compile_bitemporal_context') {
        if (typeof args.task_query !== 'string' || !args.task_query.trim()) {
          return invalidParamError('Missing or empty required parameter "task_query".');
        }
        const valid = String(args.valid_as_of ?? '2026-12-08');
        const known = String(args.known_as_of ?? valid);
        if (!isValidIsoDate(valid)) return invalidDateError('valid_as_of', valid);
        if (!isValidIsoDate(known)) return invalidDateError('known_as_of', known);
        const budget = args.token_budget !== undefined ? Number(args.token_budget) : 160;
        if (!Number.isFinite(budget) || budget <= 0) {
          return invalidParamError(
            `Invalid token_budget "${String(args.token_budget)}". Expected a positive finite number.`,
          );
        }
        const active = await queryActiveEdgeIdsFromRelate(valid, known);
        if (!active) {
          throw new Error('Relate WASM bi-temporal query returned null; refusing silent in-memory fallback.');
        }
        const compiled = compileAgentContext({
          nodes: state.nodes,
          edges: state.edges,
          taskQuery: String(args.task_query ?? ''),
          fallbackSeedIds: state.fallbackSeedIds,
          validAsOf: valid,
          knownAsOf: known,
          tokenBudget: budget,
          wasmActiveEdges: active.edges,
        });
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  engine: '@relate/relate-wasm',
                  engineSource: compiled.engineSource,
                  toonTokens: compiled.toonTokens,
                  formatSavingsPercent: compiled.formatSavingsPercent,
                  staleFactsBlocked: compiled.staleFactsBlocked,
                  toonPayload: compiled.toonPayload,
                }),
              },
            ],
          },
        };
      }

      if (name === 'shortest_causal_path') {
        const valid = String(args.valid_as_of ?? '2026-12-08');
        const known = String(args.known_as_of ?? valid);
        if (!isValidIsoDate(valid)) return invalidDateError('valid_as_of', valid);
        if (!isValidIsoDate(known)) return invalidDateError('known_as_of', known);
        const srcId = resolveNodeId(state, String(args.src_id ?? state.fallbackSeedIds[0]));
        const dstId = resolveNodeId(state, String(args.dst_id ?? state.causalTargetNodeId));
        const pathRes = await queryShortestCausalPath(srcId, dstId, valid, known);
        return {
          jsonrpc: '2.0',
          id,
          result: { content: [{ type: 'text', text: JSON.stringify(pathRes) }] },
        };
      }

      if (name === 'counterfactual_truth_flip_diff') {
        const valid = String(args.valid_as_of ?? '2026-12-05');
        const earlier = String(args.earlier_known ?? '2026-12-05');
        const later = String(args.later_known ?? '2026-12-08');
        if (!isValidIsoDate(valid)) return invalidDateError('valid_as_of', valid);
        if (!isValidIsoDate(earlier)) return invalidDateError('earlier_known', earlier);
        if (!isValidIsoDate(later)) return invalidDateError('later_known', later);
        const diff = await queryCounterfactualDiff(valid, earlier, later);
        return {
          jsonrpc: '2.0',
          id,
          result: { content: [{ type: 'text', text: JSON.stringify(diff) }] },
        };
      }

      if (name === 'ingest_fact_with_supersession') {
        if (
          typeof args.source_id !== 'string' ||
          !args.source_id.trim() ||
          typeof args.predicate !== 'string' ||
          !args.predicate.trim() ||
          typeof args.target_name !== 'string' ||
          !args.target_name.trim() ||
          typeof args.evidence !== 'string' ||
          !args.evidence.trim()
        ) {
          return invalidParamError(
            'Missing required string parameters: source_id, predicate, target_name, valid_from, and evidence are required.',
          );
        }
        const validFrom = String(args.valid_from ?? '');
        const ingestedAt = String(args.ingested_at ?? validFrom);
        if (!isValidIsoDate(validFrom)) return invalidDateError('valid_from', validFrom);
        if (!isValidIsoDate(ingestedAt)) return invalidDateError('ingested_at', ingestedAt);

        const resolvedSourceId = resolveNodeId(state, args.source_id);
        const res = ingestFactEpisode(state.nodes, state.edges, {
          sourceId: resolvedSourceId,
          predicate: args.predicate,
          targetName: args.target_name,
          targetKind: (String(args.target_kind ?? 'Policy') as EntityKind),
          validFrom,
          ingestedAt,
          author: String(args.author ?? 'MCPAgent'),
          evidence: args.evidence,
        });
        if (!res.ok) {
          return {
            jsonrpc: '2.0',
            id,
            result: { isError: true, content: [{ type: 'text', text: res.error ?? 'Ingest rejected' }] },
          };
        }
        state.nodes = res.nodes;
        state.edges = res.edges;
        state.synced = false;
        await ensureSynced(state);

        let persistMode: string | null = null;
        if (state.persistPath) {
          const resolved = path.resolve(state.persistPath);
          const createdEdge = state.edges.find((e) => e.id === res.newEdgeId);
          if (isNativeRlPath(resolved) && createdEdge) {
            const targetNode = state.nodes.find((n) => n.id === createdEdge.target);
            if (targetNode) {
              const txInfo = appendFactToRlFile(resolved, {
                scenarioId: state.scenarioId,
                allNodesForInit: state.nodes,
                allEdgesForInit: state.edges,
                targetNode,
                newEdge: createdEdge,
                supersededEdgeIds: res.supersededEdgeIds,
              });
              persistMode = txInfo.mode;
            } else {
              persistMcpState(state);
              persistMode = 'full_snapshot';
            }
          } else {
            persistMcpState(state);
            persistMode = 'json_snapshot';
          }
        }

        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  ok: true,
                  supersededEdgeIds: res.supersededEdgeIds,
                  totalNodes: state.nodes.length,
                  totalEdges: state.edges.length,
                  persistedTo: state.persistPath ?? null,
                  persistMode,
                }),
              },
            ],
          },
        };
      }

      if (name === 'prove_minimal_causal_witness') {
        const valid = String(args.valid_as_of ?? '2026-12-08');
        const known = String(args.known_as_of ?? valid);
        if (!isValidIsoDate(valid)) return invalidDateError('valid_as_of', valid);
        if (!isValidIsoDate(known)) return invalidDateError('known_as_of', known);
        const srcId = resolveNodeId(state, String(args.src_id ?? state.fallbackSeedIds[0]));
        const dstId = resolveNodeId(state, String(args.dst_id ?? state.causalTargetNodeId));
        const proof = await proveMinimalCausalWitness(srcId, dstId, valid, known);
        return {
          jsonrpc: '2.0',
          id,
          result: { content: [{ type: 'text', text: JSON.stringify(proof) }] },
        };
      }

      if (name === 'import_git_adr_history') {
        if (typeof args.raw_text !== 'string' || !args.raw_text.trim()) {
          return invalidParamError('Missing or empty required parameter "raw_text".');
        }
        const rawText = args.raw_text;
        const defaultDate = String(args.default_date ?? '2026-12-08');
        if (!isValidIsoDate(defaultDate)) return invalidDateError('default_date', defaultDate);
        const res = ingestGitOrAdrHistory(state.nodes, state.edges, rawText, defaultDate);
        if (!res.ok) {
          return {
            jsonrpc: '2.0',
            id,
            result: { isError: true, content: [{ type: 'text', text: res.errors.join(' ') || 'Import failed' }] },
          };
        }
        state.nodes = res.nodes;
        state.edges = res.edges;
        state.synced = false;
        await ensureSynced(state);
        persistMcpState(state);
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  ok: true,
                  commitsParsed: res.commitsParsed,
                  adrsParsed: res.adrsParsed,
                  addedCount: res.addedCount,
                  supersededCount: res.supersededCount,
                  totalNodes: state.nodes.length,
                  totalEdges: state.edges.length,
                  persistedTo: state.persistPath ?? null,
                }),
              },
            ],
          },
        };
      }

      if (name === 'simulate_what_if_supersession') {
        if (
          typeof args.source_id !== 'string' ||
          !args.source_id.trim() ||
          typeof args.predicate !== 'string' ||
          !args.predicate.trim() ||
          typeof args.target_name !== 'string' ||
          !args.target_name.trim()
        ) {
          return invalidParamError('Missing required parameters: source_id, predicate, and target_name are required.');
        }
        const validFrom = String(args.valid_from ?? '2026-12-09');
        const validAsOf = String(args.valid_as_of ?? '2026-12-08');
        const knownAsOf = String(args.known_as_of ?? validAsOf);
        if (!isValidIsoDate(validFrom)) return invalidDateError('valid_from', validFrom);
        if (!isValidIsoDate(validAsOf)) return invalidDateError('valid_as_of', validAsOf);
        if (!isValidIsoDate(knownAsOf)) return invalidDateError('known_as_of', knownAsOf);

        const resolvedSourceId = resolveNodeId(state, args.source_id);
        const causalSrcId = resolveNodeId(
          state,
          String(args.causal_src_id ?? state.fallbackSeedIds[0] ?? ''),
        );
        const causalDstId = resolveNodeId(
          state,
          String(args.causal_dst_id ?? state.causalTargetNodeId ?? ''),
        );

        let sim;
        try {
          sim = runTransactionalWhatIfOnRl({
            nodes: state.nodes,
            edges: state.edges,
            sourceId: resolvedSourceId,
            predicate: args.predicate,
            targetName: args.target_name,
            targetKind: String(args.target_kind ?? 'Policy') as EntityKind,
            validFrom,
            ingestedAt: validFrom,
            validAsOf,
            knownAsOf,
            evidence: args.evidence ? String(args.evidence) : undefined,
            causalSrcId: causalSrcId || undefined,
            causalDstId: causalDstId || undefined,
          });
        } catch (simErr) {
          return invalidParamError(simErr instanceof Error ? simErr.message : String(simErr));
        }

        return {
          jsonrpc: '2.0',
          id,
          result: { content: [{ type: 'text', text: JSON.stringify(sim) }] },
        };
      }

      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Unknown tool: ${name}` },
      };
    } catch (err) {
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32000, message: err instanceof Error ? err.message : String(err) },
      };
    }
  }

  return {
    jsonrpc: '2.0',
    id,
    error: { code: -32601, message: `Method not found: ${req.method}` },
  };
}

function parseMcpCliOptions(argv: string[]): { scenarioId: string; persistPath?: string } {
  let scenarioId = process.env.FKSKYO_SCENARIO ?? 'enterprise-mesh';
  let persistPath = process.env.FKSKYO_PERSIST_PATH;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--scenario' && argv[i + 1]) {
      scenarioId = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--scenario=')) {
      scenarioId = arg.slice('--scenario='.length);
    } else if (arg === '--persist' && argv[i + 1]) {
      persistPath = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--persist=')) {
      persistPath = arg.slice('--persist='.length);
    }
  }
  return { scenarioId, persistPath };
}

async function runStdioServer(): Promise<void> {
  const require = createRequire(import.meta.url);
  const wasmPath = require.resolve('@relate/relate-wasm/relate_bg.wasm');
  initRelateWasmSync(fs.readFileSync(wasmPath));

  const { scenarioId, persistPath } = parseMcpCliOptions(process.argv.slice(2));
  const state = createMcpRuntime(scenarioId, persistPath);
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

  // Process JSON-RPC lines strictly sequentially so RelateDb queries and
  // ingest_fact_with_supersession writes never race on singleton state or db.reset().
  for await (const line of rl) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const req = JSON.parse(trimmed);
      if (!req || typeof req !== 'object' || Array.isArray(req) || typeof (req as { method?: unknown }).method !== 'string') {
        const reqId = req && typeof req === 'object' && 'id' in req ? (req as { id?: string | number | null }).id ?? null : null;
        process.stdout.write(
          `${JSON.stringify({ jsonrpc: '2.0', id: reqId, error: { code: -32600, message: 'Invalid Request: expected JSON-RPC 2.0 object with string method.' } })}\n`,
        );
        continue;
      }
      const res = await handleMcpJsonRpc(
        req as { jsonrpc?: string; id?: string | number | null; method: string; params?: Record<string, unknown> },
        state,
      );
      if (res) {
        process.stdout.write(`${JSON.stringify(res)}\n`);
      }
    } catch (err) {
      process.stdout.write(
        `${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: String(err) } })}\n`,
      );
    }
  }
}

// Run stdio JSON-RPC server when executed directly (Windows + POSIX safe via fileURLToPath)
const isMain =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  runStdioServer().catch((err) => {
    process.stderr.write(`fkskyo-mcp fatal error: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
}
