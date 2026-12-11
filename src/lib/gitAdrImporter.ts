import type { EntityKind, TemporalEdge, TemporalNode } from '../data/fkskyoScenarios';
import { ingestFactEpisode, isValidIsoDate } from './fkskyoEngine';

export interface ParsedGitAdrFact {
  sourceName: string;
  sourceKind: EntityKind;
  predicate: string;
  targetName: string;
  targetKind: EntityKind;
  validFrom: string;
  ingestedAt: string;
  author: string;
  evidence: string;
  origin: 'git-commit' | 'adr-markdown';
  /** Exact epoch ms parsed from ISO/RFC git timestamps when available (preserves same-day commit order) */
  timestampMs?: number;
  /** Original 0-based commit index in git log output (newest-first tie-breaker when only YYYY-MM-DD is present) */
  gitLogIndex?: number;
}

export interface GitAdrParseSummary {
  commitsParsed: number;
  adrsParsed: number;
  facts: ParsedGitAdrFact[];
  warnings: string[];
}

export interface GitAdrImportResult {
  ok: boolean;
  nodes: TemporalNode[];
  edges: TemporalEdge[];
  commitsParsed: number;
  adrsParsed: number;
  addedCount: number;
  supersededCount: number;
  warnings: string[];
  errors: string[];
}

export const SAMPLE_GIT_ADR_LOG = `# ADR-012: Single-Region Redis Session Store
Date: 2026-12-02
Status: Accepted
Service: CheckoutAPI
Predicate: USES_CACHE
Decision: RedisWriteThroughV1
Author: PlatformArch
Summary: Initial low-latency Redis write-through cache for EU checkout sessions.

---

# ADR-019: Adaptive Edge Cache with Coalesced Retries
Date: 2026-12-08
Status: Accepted
Supersedes: ADR-012
Service: CheckoutAPI
Predicate: USES_CACHE
Decision: AdaptiveEdgeCacheV2
Author: PrincipalSRE
Summary: Replaces RedisWriteThroughV1 after lock-wait storms by coalescing duplicate retry writes at the edge.

---

COMMIT|a91f3c2|2026-12-04|Elena Vance|feat(checkout): wire RedisWriteThroughV1 retry handler
src/checkout/cachePolicy.ts
src/checkout/retryGuard.ts

COMMIT|d48e7b1|2026-12-08|Marcus Chen|fix(checkout): switch to AdaptiveEdgeCacheV2 and add CanaryLatencyGuard
src/checkout/cachePolicy.ts
src/checkout/canaryGuard.ts`;

function sanitizeEntityName(raw: string, fallback = 'Entity'): string {
  const cleaned = raw
    .trim()
    .replace(/\.[^/.]+$/, '') // strip file extension for clean entity labels
    .replace(/[^A-Za-z0-9/_-]+/g, ' ')
    .trim()
    .split(/[\s/_-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');

  if (!cleaned) return fallback;
  return cleaned.slice(0, 30);
}

function normalizeIsoDate(raw: string | undefined, fallback: string): string {
  const safeFallback = isValidIsoDate(fallback) ? fallback : '2026-12-08';
  if (!raw) return safeFallback;
  const match = raw.match(/(\d{4}-\d{2}-\d{2})/);
  if (match) {
    return isValidIsoDate(match[1]) ? match[1] : safeFallback;
  }
  const parsedMs = Date.parse(raw.trim());
  if (Number.isFinite(parsedMs)) {
    const iso = new Date(parsedMs).toISOString().slice(0, 10);
    if (isValidIsoDate(iso)) return iso;
  }
  return safeFallback;
}

function parseExactTimestampMs(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const cleaned = raw.trim();
  // Only treat as exact timestamp when a time component (HH:MM) is present; bare YYYY-MM-DD uses tie-breaking
  if (!/\d{1,2}:\d{2}/.test(cleaned)) return undefined;
  const ms = Date.parse(cleaned);
  return Number.isFinite(ms) ? ms : undefined;
}

function normalizePredicate(raw: string | undefined, fallback: string): string {
  if (!raw) return fallback;
  const cleaned = raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!cleaned || !/^[A-Z]/.test(cleaned)) return fallback;
  return cleaned.slice(0, 32);
}

function deriveModuleFromFilePath(filePath: string): string {
  const trimmed = filePath.trim().replace(/\\/g, '/').replace(/^["']|["']$/g, '');
  const parts = trimmed.split('/').filter(Boolean);
  if (parts.length === 0) return 'RepositoryRoot';
  // Prefer the last 2 meaningful segments (e.g. src/checkout/cachePolicy.ts -> CheckoutCachePolicy)
  const tail = parts.length >= 2 ? parts.slice(-2) : parts;
  return sanitizeEntityName(tail.join('_'), 'CodeModule');
}

function parseAdrSection(section: string, defaultDate: string): ParsedGitAdrFact[] {
  const lines = section.split(/\r?\n/);
  const titleLine = lines.find((l) => /^#{1,3}\s+/.test(l.trim()));
  if (!titleLine) return [];

  const rawTitle = titleLine.replace(/^#{1,3}\s+/, '').trim();
  const adrIdMatch = rawTitle.match(/\b(ADR[-_\s]?\d+)\b/i);
  const adrCode = adrIdMatch ? adrIdMatch[1].toUpperCase().replace(/[\s-]+/g, '_') : null;

  const meta: Record<string, string> = {};
  for (const line of lines) {
    const kv = line.match(/^\s*(?:\*\*|-\s*)?([A-Za-z][A-Za-z\s_-]{1,24})(?:\*\*)?\s*:\s*(.+?)\s*$/);
    if (kv) {
      meta[kv[1].trim().toLowerCase()] = kv[2].replace(/^\*\*|\*\*$/g, '').trim();
    }
  }

  const validFrom = normalizeIsoDate(meta.date ?? meta['valid from'] ?? meta['effective'], defaultDate);
  const ingestedAt = normalizeIsoDate(meta.ingested ?? meta['recorded'] ?? validFrom, validFrom);
  const author = (meta.author ?? meta.owner ?? 'ADRParser').slice(0, 40);
  const status = (meta.status ?? 'Accepted').trim();
  const serviceRaw = meta.service ?? meta.component ?? meta.affects ?? meta.module ?? meta.system;
  const decisionRaw =
    meta.decision ??
    meta.policy ??
    meta.target ??
    rawTitle.replace(/^ADR[-_\s]?\d+\s*[:—-]\s*/i, '').trim();
  const predicate = normalizePredicate(
    meta.predicate ?? (meta.policy ? 'USES_POLICY' : 'GOVERNED_BY'),
    'GOVERNED_BY',
  );
  const summary = meta.summary ?? meta.context ?? meta.rationale ?? `${rawTitle} (${status})`;

  const sourceName = serviceRaw
    ? sanitizeEntityName(serviceRaw, 'PlatformService')
    : sanitizeEntityName(adrCode ?? rawTitle, 'ArchitectureComponent');
  const targetName = sanitizeEntityName(decisionRaw, adrCode ?? 'ArchitectureDecision');

  const facts: ParsedGitAdrFact[] = [
    {
      sourceName,
      sourceKind: 'Service',
      predicate,
      targetName,
      targetKind: meta.policy ? 'Policy' : 'Decision',
      validFrom,
      ingestedAt,
      author,
      evidence: `${adrCode ? `[${adrCode}] ` : ''}${summary}`.slice(0, 180),
      origin: 'adr-markdown',
    },
  ];

  // If the ADR explicitly declares "Supersedes: ADR-012", record a provenance supersession edge (blocking self-loops)
  const supersedesRaw = meta.supersedes ?? meta.replaces;
  if (supersedesRaw) {
    const oldAdr = sanitizeEntityName(supersedesRaw, 'PriorADR');
    if (oldAdr.toLowerCase() !== targetName.toLowerCase() && oldAdr !== (adrCode ? sanitizeEntityName(adrCode) : '')) {
      facts.push({
        sourceName: targetName,
        sourceKind: meta.policy ? 'Policy' : 'Decision',
        predicate: 'SUPERSEDES_ADR',
        targetName: oldAdr,
        targetKind: 'Decision',
        validFrom,
        ingestedAt,
        author,
        evidence: `${adrCode ?? targetName} explicitly supersedes ${supersedesRaw.trim()} on ${validFrom}.`,
        origin: 'adr-markdown',
      });
    }
  }

  return facts;
}

/**
 * Parses real `git log` outputs (both structured `COMMIT|hash|YYYY-MM-DD|author|subject`
 * and standard `commit <hash> / Author: / Date:` logs) as well as ADR Markdown files
 * into chronologically ordered bi-temporal graph facts.
 */
export function parseGitOrAdrText(rawText: string, defaultDate = '2026-12-08'): GitAdrParseSummary {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return {
      commitsParsed: 0,
      adrsParsed: 0,
      facts: [],
      warnings: ['Paste git log output or ADR Markdown to import.'],
    };
  }

  const facts: ParsedGitAdrFact[] = [];
  const warnings: string[] = [];
  let commitsParsed = 0;
  let adrsParsed = 0;

  // 1. Parse ADR Markdown sections (delimited by --- or top-level `# ADR...` headings)
  const blocks = trimmed
    .split(/\n\s*---+\s*\n/)
    .map((b) => b.trim())
    .filter(Boolean);

  const nonAdrLines: string[] = [];
  for (const block of blocks) {
    const looksLikeAdr =
      /^#{1,3}\s+.*(ADR|Decision|RFC|Architecture)/im.test(block) ||
      (/^\s*(?:Date|Status|Service|Decision|Policy)\s*:/im.test(block) && /^#{1,3}\s+/m.test(block));
    if (looksLikeAdr) {
      const adrFacts = parseAdrSection(block, defaultDate);
      if (adrFacts.length > 0) {
        adrsParsed += 1;
        facts.push(...adrFacts);
      }
    } else {
      nonAdrLines.push(...block.split(/\r?\n/));
    }
  }

  // 2. Parse structured `COMMIT|hash|YYYY-MM-DD[THH:MM:SS]|author|subject` git log format
  const remainingForStdGit: string[] = [];
  let activeStructuredCommit: {
    hash: string;
    date: string;
    timestampMs?: number;
    gitLogIndex: number;
    author: string;
    subject: string;
    files: string[];
  } | null = null;

  const flushStructuredCommit = () => {
    if (!activeStructuredCommit) return;
    commitsParsed += 1;
    const c = activeStructuredCommit;
    const shortHash = c.hash.slice(0, 7);
    const isRevertOrFix = /\b(revert|rollback|hotfix|incident|outage|fix)\b/i.test(c.subject);
    const commitNodeName = sanitizeEntityName(`Commit_${shortHash}_${c.subject.split(/\s+/).slice(0, 3).join('_')}`, `Commit_${shortHash}`);
    const commitKind: EntityKind = isRevertOrFix ? 'Incident' : 'Decision';

    if (c.files.length === 0) {
      facts.push({
        sourceName: 'RepositoryMain',
        sourceKind: 'Service',
        predicate: 'LAST_COMMIT',
        targetName: commitNodeName,
        targetKind: commitKind,
        validFrom: c.date,
        ingestedAt: c.date,
        author: c.author,
        evidence: `[git ${shortHash}] ${c.subject}`.slice(0, 180),
        origin: 'git-commit',
        timestampMs: c.timestampMs,
        gitLogIndex: c.gitLogIndex,
      });
    } else {
      // Cap per-commit fan-out to 6 most significant files so large merges stay crisp
      const selectedFiles = c.files.slice(0, 6);
      for (const filePath of selectedFiles) {
        const modName = deriveModuleFromFilePath(filePath);
        facts.push({
          sourceName: modName,
          sourceKind: 'Artifact',
          predicate: 'ACTIVE_REVISION',
          targetName: commitNodeName,
          targetKind: commitKind,
          validFrom: c.date,
          ingestedAt: c.date,
          author: c.author,
          evidence: `[git ${shortHash}] ${c.subject} (${filePath})`.slice(0, 180),
          origin: 'git-commit',
          timestampMs: c.timestampMs,
          gitLogIndex: c.gitLogIndex,
        });
      }
    }
    activeStructuredCommit = null;
  };

  let gitCommitCursor = 0;
  for (const rawLine of nonAdrLines) {
    const line = rawLine.trim();
    if (line.startsWith('COMMIT|')) {
      flushStructuredCommit();
      const parts = line.split('|');
      const hash = (parts[1] ?? 'head').trim();
      const date = normalizeIsoDate(parts[2], defaultDate);
      const timestampMs = parseExactTimestampMs(parts[2]);
      const author = (parts[3] ?? 'GitAuthor').trim() || 'GitAuthor';
      const subject = parts.slice(4).join('|').trim() || `Commit ${hash}`;
      activeStructuredCommit = {
        hash,
        date,
        timestampMs,
        gitLogIndex: gitCommitCursor++,
        author,
        subject,
        files: [],
      };
      continue;
    }

    if (activeStructuredCommit) {
      if (!line) {
        continue;
      }
      // File line from `git log --name-only` or `--stat`
      if (/^[A-Za-z0-9._/@-]+(?:\s*\|.*)?$/.test(line) && !line.startsWith('commit ')) {
        const cleanFile = line.split('|')[0].trim();
        if (cleanFile && !/^\d+\s+files?\s+changed/i.test(cleanFile)) {
          activeStructuredCommit.files.push(cleanFile);
        }
        continue;
      }
      flushStructuredCommit();
    }

    remainingForStdGit.push(rawLine);
  }
  flushStructuredCommit();

  // 3. Parse standard `git log --date=short --name-only` / `git log --stat` output
  const stdText = remainingForStdGit.join('\n').trim();
  if (/^commit\s+[0-9a-f]{7,40}\b/im.test(stdText)) {
    const commitChunks = stdText.split(/(?=^commit\s+[0-9a-f]{7,40}\b)/im).filter((c) => c.trim().length > 0);
    for (const chunk of commitChunks) {
      const lines = chunk.split(/\r?\n/);
      const hashMatch = lines[0]?.match(/^commit\s+([0-9a-f]{7,40})/i);
      if (!hashMatch) continue;
      const shortHash = hashMatch[1].slice(0, 7);
      const gitLogIndex = gitCommitCursor++;
      let author = 'GitAuthor';
      let date = defaultDate;
      let timestampMs: number | undefined;
      let subject = '';
      const files: string[] = [];

      for (let i = 1; i < lines.length; i++) {
        const l = lines[i];
        const trimmedLine = l.trim();
        if (/^Author:\s*/i.test(trimmedLine)) {
          author = trimmedLine.replace(/^Author:\s*/i, '').replace(/<[^>]+>/g, '').trim() || 'GitAuthor';
        } else if (/^Date:\s*/i.test(trimmedLine)) {
          const rawDateVal = trimmedLine.replace(/^Date:\s*/i, '').trim();
          date = normalizeIsoDate(rawDateVal, defaultDate);
          timestampMs = parseExactTimestampMs(rawDateVal);
        } else if (trimmedLine && !subject && (/^\s{2,}/.test(l) || !trimmedLine.includes('/'))) {
          subject = trimmedLine;
        } else if (
          trimmedLine &&
          subject &&
          !trimmedLine.startsWith('Merge:') &&
          !/^\d+\s+files?\s+changed/i.test(trimmedLine)
        ) {
          const cleanFile = trimmedLine.split('|')[0].trim();
          if (cleanFile.includes('/') || /\.[a-z0-9]{1,6}$/i.test(cleanFile)) {
            files.push(cleanFile);
          }
        }
      }

      commitsParsed += 1;
      const finalSubject = subject || `Commit ${shortHash}`;
      const commitNodeName = sanitizeEntityName(
        `Commit_${shortHash}_${finalSubject.split(/\s+/).slice(0, 3).join('_')}`,
        `Commit_${shortHash}`,
      );
      const commitKind: EntityKind = /\b(revert|rollback|hotfix|incident|fix)\b/i.test(finalSubject)
        ? 'Incident'
        : 'Decision';

      if (files.length === 0) {
        facts.push({
          sourceName: 'RepositoryMain',
          sourceKind: 'Service',
          predicate: 'LAST_COMMIT',
          targetName: commitNodeName,
          targetKind: commitKind,
          validFrom: date,
          ingestedAt: date,
          author,
          evidence: `[git ${shortHash}] ${finalSubject}`.slice(0, 180),
          origin: 'git-commit',
          timestampMs,
          gitLogIndex,
        });
      } else {
        for (const filePath of files.slice(0, 6)) {
          facts.push({
            sourceName: deriveModuleFromFilePath(filePath),
            sourceKind: 'Artifact',
            predicate: 'ACTIVE_REVISION',
            targetName: commitNodeName,
            targetKind: commitKind,
            validFrom: date,
            ingestedAt: date,
            author,
            evidence: `[git ${shortHash}] ${finalSubject} (${filePath})`.slice(0, 180),
            origin: 'git-commit',
            timestampMs,
            gitLogIndex,
          });
        }
      }
    }
  }

  // Chronologically sort facts oldest -> newest so supersession ALWAYS flows forward in time,
  // including same-day git commits (using exact ISO timestamps or reversing newest-first git log order).
  facts.sort((a, b) => {
    const dayCmp = a.validFrom.localeCompare(b.validFrom);
    if (dayCmp !== 0) return dayCmp;
    if (a.timestampMs !== undefined && b.timestampMs !== undefined && a.timestampMs !== b.timestampMs) {
      return a.timestampMs - b.timestampMs;
    }
    if (a.origin === 'git-commit' && b.origin === 'git-commit') {
      const idxA = a.gitLogIndex ?? 0;
      const idxB = b.gitLogIndex ?? 0;
      if (idxA !== idxB) return idxB - idxA; // git log is newest-first -> reverse to ingest oldest first
    }
    return a.ingestedAt.localeCompare(b.ingestedAt);
  });

  if (facts.length === 0) {
    warnings.push(
      'No git commits or ADR Markdown sections detected. Use `git log --format="COMMIT|%h|%ad|%an|%s" --date=iso-strict --name-only` or `# ADR-012: ...` headings.',
    );
  }

  return { commitsParsed, adrsParsed, facts, warnings };
}

function findGridSlot(existingNodes: TemporalNode[]): { x: number; y: number } {
  const idx = existingNodes.length;
  const col = idx % 5;
  const row = Math.floor(idx / 5);
  return {
    x: 110 + col * 165,
    y: 95 + row * 125,
  };
}

/**
 * Parses Git history and/or ADR Markdown and ingests every extracted bi-temporal fact
 * into `(nodes, edges)` with automatic non-destructive supersession.
 */
export function ingestGitOrAdrHistory(
  nodes: TemporalNode[],
  edges: TemporalEdge[],
  rawText: string,
  defaultDate = '2026-12-08',
): GitAdrImportResult {
  const parsed = parseGitOrAdrText(rawText, defaultDate);
  if (parsed.facts.length === 0) {
    return {
      ok: false,
      nodes,
      edges,
      commitsParsed: parsed.commitsParsed,
      adrsParsed: parsed.adrsParsed,
      addedCount: 0,
      supersededCount: 0,
      warnings: parsed.warnings,
      errors: parsed.warnings.length > 0 ? parsed.warnings : ['No parseable git commits or ADRs found.'],
    };
  }

  let curNodes = [...nodes];
  let curEdges = [...edges];
  let addedCount = 0;
  let supersededCount = 0;
  const errors: string[] = [];

  for (let i = 0; i < parsed.facts.length; i++) {
    const fact = parsed.facts[i];
    let srcNode = curNodes.find((n) => n.name.toLowerCase() === fact.sourceName.toLowerCase());
    if (!srcNode) {
      const slot = findGridSlot(curNodes);
      srcNode = {
        id: `git_n_${curNodes.length + 1}_${i}`,
        label: fact.sourceKind,
        name: fact.sourceName,
        summary: `Imported from ${fact.origin === 'adr-markdown' ? 'ADR Markdown' : 'Git history'}: ${fact.sourceName}.`,
        keywords: fact.sourceName
          .replace(/([a-z])([A-Z])/g, '$1 $2')
          .toLowerCase()
          .split(/[^a-z0-9]+/)
          .filter(Boolean),
        x: slot.x,
        y: slot.y,
      };
      curNodes = [...curNodes, srcNode];
    }

    const res = ingestFactEpisode(curNodes, curEdges, {
      sourceId: srcNode.id,
      predicate: fact.predicate,
      targetName: fact.targetName,
      targetKind: fact.targetKind,
      validFrom: fact.validFrom,
      ingestedAt: fact.ingestedAt,
      author: fact.author,
      evidence: fact.evidence,
    });

    if (!res.ok) {
      errors.push(`Fact #${i + 1} (${fact.sourceName} -> ${fact.predicate}): ${res.error}`);
    } else {
      curNodes = res.nodes;
      curEdges = res.edges;
      addedCount += 1;
      supersededCount += res.supersededEdgeIds.length;
    }
  }

  return {
    ok: addedCount > 0,
    nodes: curNodes,
    edges: curEdges,
    commitsParsed: parsed.commitsParsed,
    adrsParsed: parsed.adrsParsed,
    addedCount,
    supersededCount,
    warnings: parsed.warnings,
    errors,
  };
}
