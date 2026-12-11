#!/usr/bin/env npx tsx
/**
 * fkskyo CLI — Bi-Temporal Context Compiler backed live by @relate/relate-wasm (Cypher 25)
 *
 * Examples:
 *   npx tsx scripts/fkskyo-cli.ts query --scenario enterprise-mesh --valid 2026-12-08 --known 2026-12-08 --budget 160
 *   npx tsx scripts/fkskyo-cli.ts diff --scenario incident-triage --valid 2026-12-05 --earlier 2026-12-05 --later 2026-12-08
 *   npx tsx scripts/fkskyo-cli.ts shortest --scenario enterprise-mesh --src ent_pay_inc --dst ent_pay_rb
 *   npx tsx scripts/fkskyo-cli.ts cypher --scenario incident-triage "MATCH (n) RETURN labels(n)[0] AS kind, count(n) AS total"
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { SCENARIO_PRESETS, type EntityKind } from '../src/data/fkskyoScenarios';
import { compileAgentContext, isValidIsoDate } from '../src/lib/fkskyoEngine';
import { ingestGitOrAdrHistory, SAMPLE_GIT_ADR_LOG } from '../src/lib/gitAdrImporter';
import {
  queryNativeRlFile,
  runTransactionalWhatIfOnRl,
  saveGraphToRlFile,
} from '../src/lib/relateNativeStore';
import {
  executeRelateCypher,
  initRelateWasmSync,
  queryActiveEdgeIdsFromRelate,
  queryCounterfactualDiff,
  queryShortestCausalPath,
  syncGraphToRelate,
} from '../src/lib/relateWasm';
import { runRelateScaleTierBenchmark } from '../src/lib/scaleBenchmark';

const KNOWN_VALUE_FLAGS = new Set([
  'scenario',
  'valid',
  'known',
  'budget',
  'task',
  'earlier',
  'later',
  'src',
  'dst',
  'nodes',
  'deg',
  'runs',
  'file',
  'limit',
  'db',
  'out',
  'pred',
  'target',
  'kind',
]);

function parseFlags(args: string[]): { positional: string[]; flags: Record<string, string> } {
  const positional: string[] = [];
  const flags: Record<string, string> = {};
  let stopFlags = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (!stopFlags && a === '--') {
      stopFlags = true;
      continue;
    }
    if (!stopFlags && a.startsWith('--')) {
      const key = a.slice(2);
      if (KNOWN_VALUE_FLAGS.has(key)) {
        const next = args[i + 1];
        if (next === undefined || next.startsWith('--')) {
          console.error(`Flag --${key} requires a value.`);
          process.exit(1);
        }
        flags[key] = next;
        i += 1;
        continue;
      }
    }
    positional.push(a);
  }
  return { positional, flags };
}

const SCENARIO_ALIASES: Record<string, string> = {
  'architecture-drift': 'arch-drift',
};

function resolveNodeId(nodes: ReadonlyArray<{ id: string; name: string }>, idOrName: string): string {
  const raw = idOrName.trim();
  if (!raw) return raw;
  const exactId = nodes.find((n) => n.id === raw);
  if (exactId) return exactId.id;
  const byName = nodes.find((n) => n.name.toLowerCase() === raw.toLowerCase());
  return byName ? byName.id : raw;
}

function collectRepoAdrMarkdown(repoDir: string, maxFiles = 100): { files: string[]; chunks: string[] } {
  const candidateDirs = [
    path.join(repoDir, 'docs', 'adr'),
    path.join(repoDir, 'docs', 'adrs'),
    path.join(repoDir, 'adr'),
    path.join(repoDir, 'adrs'),
  ];
  const filesFound: string[] = [];
  const chunks: string[] = [];

  const scanDir = (dir: string) => {
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return;
    const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const ent of entries) {
      if (filesFound.length >= maxFiles) break;
      if (ent.name.startsWith('.') || ent.name === 'node_modules' || ent.name === 'dist') continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        scanDir(full);
      } else if (ent.isFile() && ent.name.toLowerCase().endsWith('.md')) {
        filesFound.push(full);
        chunks.push(fs.readFileSync(full, 'utf8'));
      }
    }
  };

  for (const dir of candidateDirs) {
    scanDir(dir);
  }
  // If user pointed directly at a docs/adr folder (or custom folder with .md files), scan it directly
  if (filesFound.length === 0) {
    scanDir(repoDir);
  }
  return { files: filesFound, chunks };
}

async function main() {
  const require = createRequire(import.meta.url);
  const wasmPath = require.resolve('@relate/relate-wasm/relate_bg.wasm');
  const relatePkg = JSON.parse(
    fs.readFileSync(path.join(path.dirname(wasmPath), 'package.json'), 'utf8'),
  ) as { version?: string };
  const relateVersion = relatePkg.version ? `v${relatePkg.version}` : '';
  const [command = 'help', ...rest] = process.argv.slice(2);
  const { positional, flags } = parseFlags(rest);

  if (command === 'help' || command === '--help' || command === '-h') {
    console.log(`fkskyo CLI (powered by @relate/relate-wasm ${relateVersion})
Commands:
  query      Compile bi-temporal TOON context via Relate WASM + Directed PPR
             [--scenario incident-triage|arch-drift|compliance-swarm|enterprise-mesh|personal-ai|real-git-history]
             [--valid YYYY-MM-DD] [--known YYYY-MM-DD] [--budget 160] [--task "..."]
  diff       Compute live Relate WASM Counterfactual Truth-Flip Diff
             [--scenario ...] [--valid 2026-12-05] [--earlier 2026-12-05] [--later 2026-12-08]
  shortest   Execute directed Cypher 25 SHORTEST 1 causal proof path
             [--scenario ...] [--src id|name] [--dst id|name] [--valid 2026-12-08] [--known 2026-12-08]
  cypher     Execute arbitrary Cypher 25 query directly on the seeded scenario
             [--scenario ...] "<CYPHER>"
  query-rl   Execute read-only Cypher 25 directly against any native .rl store via @relate/relate
             [--db data/relate_full_adrs.rl] "<CYPHER>"
  what-if    Run rollback-safe ACID BEGIN/ROLLBACK supersession simulation via @relate/relate
             [--scenario ...] --src <id|name> --pred <PREDICATE> --target <Name> [--kind Policy]
  scale      Run live Relate WASM massive-scale benchmark + Deletion-Minimal Witness proof
             [--nodes 20000] [--deg 3] [--runs 8]
  ingest-repo Scan any repo or ADR markdown directory and build a durable native .rl store via @relate/relate
             <path-or-docs-dir> --out <file.rl> [--limit 50]
  import-git Ingest real git log + ADR Markdown from a repo (or --file / built-in sample) into Relate WASM
             [repoPath] [--file path/to/adrs.md] [--limit 30] [--budget 160] [--task "..."]`);
    return;
  }

  if (command === 'ingest-repo') {
    const targetInput = positional[0];
    if (!targetInput) {
      console.error('Usage: npx tsx scripts/fkskyo-cli.ts ingest-repo <path-or-docs-dir> --out <file.rl>');
      process.exit(1);
    }
    const targetDir = path.resolve(targetInput);
    if (!fs.existsSync(targetDir)) {
      console.error(`Path not found: ${targetDir}`);
      process.exit(1);
    }
    const outPath = path.resolve(flags.out ?? 'data/ingested_repo.rl');
    const commitLimit = flags.limit !== undefined ? Number(flags.limit) : 50;
    const sources: string[] = [];
    let markdownFilesScanned = 0;

    if (fs.statSync(targetDir).isFile()) {
      sources.push(fs.readFileSync(targetDir, 'utf8'));
      markdownFilesScanned = 1;
    } else {
      const scanned = collectRepoAdrMarkdown(targetDir, 150);
      markdownFilesScanned = scanned.files.length;
      sources.push(...scanned.chunks);
      try {
        const gitLog = execFileSync(
          'git',
          [
            '-C',
            targetDir,
            'log',
            '-n',
            String(Math.max(1, Math.min(200, Math.floor(commitLimit)))),
            '--date=iso-strict',
            '--format=COMMIT|%h|%ad|%an|%s',
            '--name-only',
          ],
          { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
        );
        if (gitLog.trim()) sources.push(gitLog);
      } catch {
        // Optional git log: directory may contain standalone ADR markdown without .git
      }
    }

    if (sources.length === 0) {
      console.error(`No markdown ADRs or git commits found under: ${targetDir}`);
      process.exit(1);
    }

    const today = new Date().toISOString().slice(0, 10);
    const imported = ingestGitOrAdrHistory([], [], sources.join('\n\n---\n\n'), today);
    if (!imported.ok) {
      console.error(`ingest-repo failed: ${imported.errors.join(' ')}`);
      process.exit(1);
    }

    saveGraphToRlFile(outPath, 'ingested-repo', imported.nodes, imported.edges);
    const verified = queryNativeRlFile(
      outPath,
      'MATCH (n) WHERE NOT n:FkskyoMeta WITH count(n) AS nodes OPTIONAL MATCH ()-[r]->() RETURN nodes, count(r) AS edges',
    );
    const relOut = path.relative(process.cwd(), outPath);
    const storeBytes = fs.statSync(outPath).size;

    console.log(
      JSON.stringify(
        {
          ok: true,
          engine: '@relate/relate',
          sourcePath: targetDir,
          outputStore: relOut,
          storeSizeBytes: storeBytes,
          markdownFilesScanned,
          adrsParsed: imported.adrsParsed,
          commitsParsed: imported.commitsParsed,
          nodesWritten: imported.nodes.length,
          edgesWritten: imported.edges.length,
          supersededEdges: imported.supersededCount,
          verifiedOnDisk: verified.rows[0] ?? null,
          nextCommands: [
            `relate -d ${relOut} --read-only "MATCH (s)-[r]->(t) RETURN s.name, type(r), t.name, r.valid_from, r.valid_until LIMIT 15"`,
            `npx tsx scripts/fkskyo-cli.ts query-rl --db ${relOut} "MATCH (s)-[r]->(t) WHERE r.valid_until IS NULL RETURN s.name, type(r), t.name LIMIT 15"`,
          ],
        },
        null,
        2,
      ),
    );
    return;
  }

  if (command === 'query-rl') {
    const dbPath = flags.db ?? 'data/relate_full_adrs.rl';
    const q = positional.join(' ').trim();
    if (!q) {
      console.error('query-rl requires a Cypher query string.');
      process.exit(1);
    }
    const res = queryNativeRlFile(dbPath, q);
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  initRelateWasmSync(fs.readFileSync(wasmPath));

  if (command === 'scale') {
    const targetNodes = flags.nodes !== undefined ? Number(flags.nodes) : 20000;
    const edgesPerBgNode = flags.deg !== undefined ? Number(flags.deg) : 3;
    const queryIterations = flags.runs !== undefined ? Number(flags.runs) : 8;
    if (!Number.isFinite(targetNodes) || targetNodes < 10) {
      console.error(`Invalid --nodes "${flags.nodes}". Expected an integer >= 10.`);
      process.exit(1);
    }
    if (!Number.isFinite(edgesPerBgNode) || edgesPerBgNode < 1 || edgesPerBgNode > 12) {
      console.error(`Invalid --deg "${flags.deg}". Expected an integer between 1 and 12.`);
      process.exit(1);
    }
    if (!Number.isFinite(queryIterations) || queryIterations < 1 || queryIterations > 100) {
      console.error(`Invalid --runs "${flags.runs}". Expected an integer between 1 and 100.`);
      process.exit(1);
    }
    const result = runRelateScaleTierBenchmark({
      tierName: `CLI Scale (${targetNodes.toLocaleString()}N)`,
      targetNodes: Math.floor(targetNodes),
      edgesPerBgNode: Math.floor(edgesPerBgNode),
      queryIterations: Math.floor(queryIterations),
    });
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  if (command === 'import-git') {
    const budget = flags.budget !== undefined ? Number(flags.budget) : 160;
    if (!Number.isFinite(budget) || budget <= 0) {
      console.error(`Invalid --budget "${flags.budget}". Expected a positive number.`);
      process.exit(1);
    }
    const commitLimit = flags.limit !== undefined ? Number(flags.limit) : 30;
    if (!Number.isFinite(commitLimit) || commitLimit < 1 || commitLimit > 200) {
      console.error(`Invalid --limit "${flags.limit}". Expected an integer between 1 and 200.`);
      process.exit(1);
    }

    const sources: string[] = [];
    let inputSource = 'sample';

    if (flags.file) {
      const absFile = path.resolve(flags.file);
      if (!fs.existsSync(absFile)) {
        console.error(`File not found: ${absFile}`);
        process.exit(1);
      }
      sources.push(fs.readFileSync(absFile, 'utf8'));
      inputSource = `file:${absFile}`;
    } else {
      const targetDir = path.resolve(positional[0] ?? '.');
      if (fs.existsSync(targetDir) && fs.statSync(targetDir).isDirectory()) {
        const scanned = collectRepoAdrMarkdown(targetDir, 40);
        sources.push(...scanned.chunks);
        try {
          const gitLog = execFileSync(
            'git',
            [
              '-C',
              targetDir,
              'log',
              '-n',
              String(Math.floor(commitLimit)),
              '--date=iso-strict',
              '--format=COMMIT|%h|%ad|%an|%s',
              '--name-only',
            ],
            { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
          );
          if (gitLog.trim()) {
            sources.push(gitLog);
          }
          inputSource = `git-repo:${targetDir}`;
        } catch {
          if (scanned.chunks.length > 0) {
            inputSource = `adr-dir:${targetDir}`;
          }
        }
      }
    }

    if (sources.length === 0) {
      sources.push(SAMPLE_GIT_ADR_LOG);
      inputSource = 'builtin-git-adr-sample';
    }

    const today = new Date().toISOString().slice(0, 10);
    const imported = ingestGitOrAdrHistory([], [], sources.join('\n\n---\n\n'), today);
    if (!imported.ok) {
      console.error(`Git/ADR import failed: ${imported.errors.join(' ')}`);
      process.exit(1);
    }

    const sync = await syncGraphToRelate(imported.nodes, imported.edges);
    if (!sync.ok) {
      console.error(`Relate WASM sync failed: ${sync.error}`);
      process.exit(1);
    }

    const latestDate = imported.edges
      .map((e) => e.validFrom)
      .sort()
      .slice(-1)[0] ?? today;
    const valid = flags.valid ?? latestDate;
    const known = flags.known ?? latestDate;
    if (!isValidIsoDate(valid) || !isValidIsoDate(known)) {
      console.error(`Invalid date flag (--valid "${valid}", --known "${known}"). Expected valid YYYY-MM-DD calendar date.`);
      process.exit(1);
    }
    const active = await queryActiveEdgeIdsFromRelate(valid, known);
    if (!active) {
      console.error('Relate WASM bi-temporal query failed; refusing silent in-memory fallback.');
      process.exit(1);
    }
    const compiled = compileAgentContext({
      nodes: imported.nodes,
      edges: imported.edges,
      taskQuery: flags.task ?? `Active architecture decisions and latest module revisions as of ${valid}`,
      fallbackSeedIds: imported.nodes.slice(0, 3).map((n) => n.id),
      validAsOf: valid,
      knownAsOf: known,
      tokenBudget: budget,
      wasmActiveEdges: active.edges,
    });

    console.log(
      JSON.stringify(
        {
          inputSource,
          engine: '@relate/relate-wasm',
          engineSource: compiled.engineSource,
          commitsParsed: imported.commitsParsed,
          adrsParsed: imported.adrsParsed,
          nodesCreated: sync.nodesCreated,
          edgesCreated: sync.relationshipsCreated,
          supersededEdges: imported.supersededCount,
          validAsOf: valid,
          knownAsOf: known,
          activeEdges: compiled.activeEdgeCount,
          toonTokens: compiled.toonTokens,
          equivalentJsonTokens: compiled.equivalentJsonTokens,
          formatSavingsPercent: compiled.formatSavingsPercent,
          toonPayload: compiled.toonPayload,
        },
        null,
        2,
      ),
    );
    return;
  }

  const rawScenarioId = flags.scenario ?? 'real-git-history';
  const scenarioId = SCENARIO_ALIASES[rawScenarioId] ?? rawScenarioId;
  const scenario = SCENARIO_PRESETS.find((s) => s.id === scenarioId);
  if (!scenario) {
    console.error(
      `Unknown scenario "${rawScenarioId}". Available: ${SCENARIO_PRESETS.map((s) => s.id).join(', ')}`,
    );
    process.exit(1);
  }

  const sync = await syncGraphToRelate(scenario.nodes, scenario.edges);
  if (!sync.ok) {
    console.error(`Relate WASM seed failed: ${sync.error}`);
    process.exit(1);
  }

  const valid = flags.valid ?? scenario.defaultValidAsOf;
  const known = flags.known ?? scenario.defaultKnownAsOf;
  if (!isValidIsoDate(valid) || !isValidIsoDate(known)) {
    console.error(`Invalid date flag (--valid "${valid}", --known "${known}"). Expected valid YYYY-MM-DD calendar date.`);
    process.exit(1);
  }

  if (command === 'query') {
    const budget = flags.budget !== undefined ? Number(flags.budget) : scenario.defaultTokenBudget;
    if (!Number.isFinite(budget) || budget <= 0) {
      console.error(`Invalid --budget "${flags.budget}". Expected a positive number (e.g. --budget 160).`);
      process.exit(1);
    }
    const active = await queryActiveEdgeIdsFromRelate(valid, known);
    if (!active) {
      console.error('Relate WASM bi-temporal query failed; refusing silent in-memory fallback.');
      process.exit(1);
    }
    const compiled = compileAgentContext({
      nodes: scenario.nodes,
      edges: scenario.edges,
      taskQuery: flags.task ?? scenario.agentTask,
      fallbackSeedIds: scenario.seedNodeIds,
      validAsOf: valid,
      knownAsOf: known,
      tokenBudget: budget,
      wasmActiveEdges: active.edges,
    });

    console.log(
      JSON.stringify(
        {
          scenario: scenario.id,
          engine: '@relate/relate-wasm',
          engineSource: compiled.engineSource,
          relateWasmSyncMs: sync.elapsedMs,
          relateActiveQueryMs: active.elapsedMs,
          nodes: scenario.nodes.length,
          edges: scenario.edges.length,
          activeEdges: compiled.activeEdgeCount,
          supersededBlocked: compiled.staleFactsBlocked,
          packedFacts: compiled.packedFacts.length,
          toonTokens: compiled.toonTokens,
          equivalentJsonTokens: compiled.equivalentJsonTokens,
          formatSavingsPercent: compiled.formatSavingsPercent,
          toonPayload: compiled.toonPayload,
        },
        null,
        2,
      ),
    );
    return;
  }

  if (command === 'diff') {
    const fallbackValid = scenario.timelineDates.includes('2026-12-05')
      ? '2026-12-05'
      : scenario.defaultValidAsOf;
    const validDate = flags.valid ?? fallbackValid;
    const earlier = flags.earlier ?? validDate;
    const later = flags.later ?? scenario.defaultKnownAsOf;
    if (!isValidIsoDate(validDate) || !isValidIsoDate(earlier) || !isValidIsoDate(later)) {
      console.error(
        `Invalid diff date flag (--valid "${validDate}", --earlier "${earlier}", --later "${later}"). Expected valid YYYY-MM-DD calendar dates.`,
      );
      process.exit(1);
    }
    const diff = await queryCounterfactualDiff(validDate, earlier, later);
    console.log(JSON.stringify(diff, null, 2));
    return;
  }

  if (command === 'shortest') {
    const src = resolveNodeId(scenario.nodes, flags.src ?? scenario.seedNodeIds[0]);
    const dst = resolveNodeId(scenario.nodes, flags.dst ?? scenario.causalTargetNodeId);
    const result = await queryShortestCausalPath(src, dst, valid, known);
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  if (command === 'what-if') {
    const srcRaw = flags.src ?? scenario.seedNodeIds[0];
    const srcId = resolveNodeId(scenario.nodes, srcRaw);
    const pred = flags.pred ?? 'GOVERNED_BY';
    const targetName = flags.target ?? 'HypotheticalNextGenPolicy';
    const targetKind = (flags.kind ?? 'Policy') as EntityKind;
    const sim = runTransactionalWhatIfOnRl({
      nodes: scenario.nodes,
      edges: scenario.edges,
      sourceId: srcId,
      predicate: pred,
      targetName,
      targetKind,
      validFrom: valid,
      ingestedAt: known,
      validAsOf: valid,
      knownAsOf: known,
      causalSrcId: scenario.seedNodeIds[0],
      causalDstId: scenario.causalTargetNodeId,
    });
    console.log(JSON.stringify(sim, null, 2));
    return;
  }

  if (command === 'cypher') {
    const q = positional.join(' ').trim();
    const result = await executeRelateCypher(q);
    console.log(JSON.stringify(result, null, 2));
    if (!result.ok) {
      process.exit(1);
    }
    return;
  }

  console.error(`Unknown command "${command}". Run with --help for usage.`);
  process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
