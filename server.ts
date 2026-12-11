import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  getFullRelateAdrLineage,
  runTransactionalWhatIfOnRl,
  searchFullRelateAdrs,
  simulateAdrSupersessionOnFullRl,
  warmFullRelateAdrIndex,
} from './src/lib/relateNativeStore.ts';
import type { EntityKind, TemporalEdge, TemporalNode } from './src/data/fkskyoScenarios.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const MODEL_NAME = process.env.GEMINI_MODEL?.trim() || 'gemini-3.5-flash-lite';
const GEMINI_TIMEOUT_MS = 45_000;
const SUPPORTS_THINKING_LEVEL = /^gemini-[34]/i.test(MODEL_NAME);

function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function withTimeout<T>(promise: Promise<T>, ms = GEMINI_TIMEOUT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise.finally(() => {
      if (timer) clearTimeout(timer);
    }),
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`GEMINI_TIMEOUT: Request exceeded ${ms}ms.`)), ms);
    }),
  ]);
}

function createGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY is not configured in the server environment.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function getErrorStatusAndMessage(err: unknown): { status: number; message: string } {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes('GEMINI_API_KEY')) {
    return { status: 503, message: msg };
  }
  if (msg.includes('GEMINI_TIMEOUT')) {
    return { status: 504, message: 'Gemini API request timed out. Please retry.' };
  }
  if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')) {
    return { status: 429, message: 'Gemini API rate limit reached. Please retry in a moment.' };
  }
  if (msg.includes('404') || msg.includes('NOT_FOUND')) {
    return {
      status: 404,
      message: `Gemini model "${MODEL_NAME}" was not found for this API key. Set GEMINI_MODEL in .env to an available model (e.g. gemini-2.5-flash).`,
    };
  }
  if (msg.includes('403') || msg.includes('PERMISSION_DENIED') || msg.includes('API_KEY_INVALID')) {
    return { status: 403, message: 'Gemini API key rejected. Verify GEMINI_API_KEY in Settings > Secrets.' };
  }
  return { status: 500, message: msg };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  // Zero-API-key Live 788-ADR Native @relate/relate Explorer (data/relate_full_adrs.rl, readOnly: true)
  app.get('/api/relate-adrs/search', (req: Request, res: Response) => {
    try {
      const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
      if (!q || q.length > 300) {
        res.status(400).json({ error: 'Query parameter "q" (1–300 chars) is required.' });
        return;
      }
      const validAsOf =
        typeof req.query.validAsOf === 'string' && req.query.validAsOf.trim()
          ? req.query.validAsOf.trim()
          : '2026-12-10';
      if (!isValidIsoDate(validAsOf)) {
        res.status(400).json({ error: 'Invalid validAsOf date. Expected YYYY-MM-DD.' });
        return;
      }
      const area = typeof req.query.area === 'string' ? req.query.area.trim().slice(0, 40) : 'all';
      const limit = req.query.limit ? Number(req.query.limit) : 5;
      const result = searchFullRelateAdrs({
        query: q,
        validAsOf,
        area,
        limit: Number.isFinite(limit) ? limit : 5,
      });
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: msg });
    }
  });

  // Zero-API-key Live ADR Lineage Inspector over data/relate_full_adrs.rl
  app.get('/api/relate-adrs/lineage/:id', (req: Request, res: Response) => {
    try {
      const adrId = String(req.params.id ?? '').trim().toUpperCase();
      if (!/^ADR-\d{4}$/.test(adrId)) {
        res.status(400).json({ error: 'ADR id must match ADR-0000 format.' });
        return;
      }
      const lineage = getFullRelateAdrLineage(adrId);
      if (!lineage) {
        res.status(404).json({ error: `ADR "${adrId}" not found in data/relate_full_adrs.rl.` });
        return;
      }
      res.json(lineage);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: msg });
    }
  });

  // Zero-API-key Native @relate/relate ACID BEGIN -> SIMULATE -> ROLLBACK Blast-Radius on data/relate_full_adrs.rl
  app.post('/api/relate-adrs/what-if', (req: Request, res: Response) => {
    try {
      const body = req.body ?? {};
      const adrId = typeof body.adrId === 'string' ? body.adrId.trim().toUpperCase() : '';
      if (!/^ADR-\d{4}$/.test(adrId)) {
        res.status(400).json({ error: 'adrId must match ADR-0000 format (e.g. ADR-0555).' });
        return;
      }
      const replacementTitle =
        typeof body.replacementTitle === 'string' ? body.replacementTitle.trim().slice(0, 180) : undefined;
      const asOfDate =
        typeof body.asOfDate === 'string' && isValidIsoDate(body.asOfDate) ? body.asOfDate : '2026-12-10';
      const result = simulateAdrSupersessionOnFullRl(adrId, replacementTitle, asOfDate);
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(400).json({ error: msg });
    }
  });

  // Zero-API-key Native @relate/relate ACID BEGIN -> SIMULATE -> ROLLBACK What-If Proof
  app.post('/api/what-if-acid', (req: Request, res: Response) => {
    try {
      const body = req.body ?? {};
      const {
        nodes,
        edges,
        sourceId,
        predicate,
        targetName,
        targetKind,
        validFrom,
        validAsOf,
        knownAsOf,
        evidence,
        causalSrcId,
        causalDstId,
      } = body;

      if (!Array.isArray(nodes) || !Array.isArray(edges) || nodes.length === 0 || nodes.length > 500) {
        res.status(400).json({ error: 'Valid nodes (1–500) and edges arrays are required.' });
        return;
      }
      if (typeof sourceId !== 'string' || typeof predicate !== 'string' || typeof targetName !== 'string') {
        res.status(400).json({ error: 'sourceId, predicate, and targetName are required strings.' });
        return;
      }
      const vf = typeof validFrom === 'string' && isValidIsoDate(validFrom) ? validFrom : '2026-12-09';
      const va = typeof validAsOf === 'string' && isValidIsoDate(validAsOf) ? validAsOf : '2026-12-08';
      const ka = typeof knownAsOf === 'string' && isValidIsoDate(knownAsOf) ? knownAsOf : va;

      const result = runTransactionalWhatIfOnRl({
        nodes: nodes as TemporalNode[],
        edges: edges as TemporalEdge[],
        sourceId,
        predicate,
        targetName: targetName.slice(0, 120),
        targetKind: typeof targetKind === 'string' ? (targetKind as EntityKind) : 'Policy',
        validFrom: vf,
        ingestedAt: vf,
        validAsOf: va,
        knownAsOf: ka,
        evidence: typeof evidence === 'string' ? evidence.slice(0, 400) : undefined,
        causalSrcId: typeof causalSrcId === 'string' ? causalSrcId : undefined,
        causalDstId: typeof causalDstId === 'string' ? causalDstId : undefined,
      });
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(400).json({ error: msg });
    }
  });

  // Controlled A/B Live AI Agent Showdown:
  // Feeds IDENTICAL system instructions + user question to Gemini twice in parallel:
  // Agent A gets Flat Vector/Keyword RAG JSON; Agent B gets fkskyo's Relate WASM TOON pack.
  app.post('/api/agent-showdown', async (req: Request, res: Response) => {
    try {
      const { taskQuery, flatRagJson, fkskyoToon, validAsOf, knownAsOf } = req.body ?? {};
      if (
        typeof taskQuery !== 'string' ||
        typeof flatRagJson !== 'string' ||
        typeof fkskyoToon !== 'string' ||
        !taskQuery.trim()
      ) {
        res.status(400).json({ error: 'taskQuery, flatRagJson, and fkskyoToon are required strings.' });
        return;
      }
      if (taskQuery.length > 2000 || flatRagJson.length > 100000 || fkskyoToon.length > 100000) {
        res.status(400).json({ error: 'Input exceeds maximum allowed payload size.' });
        return;
      }

      const ai = createGeminiClient();
      const systemInstruction =
        'You are an autonomous production engineering agent. Answer the task concisely in 2 to 4 crisp sentences using ONLY the retrieved context provided. Cite exact entity, policy, decision, and runbook names from the context. Never invent facts not present in the context.';

      const flatPrompt = `Evaluation date: valid=${String(validAsOf ?? '')}, known=${String(knownAsOf ?? '')}\n\nTask: ${taskQuery}\n\nRetrieved Context (Flat RAG JSON):\n${flatRagJson}`;
      const fkskyoPrompt = `Evaluation date: valid=${String(validAsOf ?? '')}, known=${String(knownAsOf ?? '')}\n\nTask: ${taskQuery}\n\nRetrieved Context (fkskyo Relate TOON):\n${fkskyoToon}`;

      const showdownConfig = {
        systemInstruction,
        ...(SUPPORTS_THINKING_LEVEL ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : {}),
      };

      const t0Flat = performance.now();
      const flatPromise = withTimeout(
        ai.models.generateContent({
          model: MODEL_NAME,
          contents: flatPrompt,
          config: showdownConfig,
        }),
      ).then((r) => ({
        response: r,
        latencyMs: Math.round(performance.now() - t0Flat),
      }));

      const t0Fk = performance.now();
      const fkPromise = withTimeout(
        ai.models.generateContent({
          model: MODEL_NAME,
          contents: fkskyoPrompt,
          config: showdownConfig,
        }),
      ).then((r) => ({
        response: r,
        latencyMs: Math.round(performance.now() - t0Fk),
      }));

      const [flatOut, fkOut] = await Promise.all([flatPromise, fkPromise]);

      res.json({
        model: MODEL_NAME,
        flatAnswer: (flatOut.response.text ?? '').trim(),
        flatLatencyMs: flatOut.latencyMs,
        flatPromptTokens: flatOut.response.usageMetadata?.promptTokenCount ?? null,
        fkskyoAnswer: (fkOut.response.text ?? '').trim(),
        fkskyoLatencyMs: fkOut.latencyMs,
        fkskyoPromptTokens: fkOut.response.usageMetadata?.promptTokenCount ?? null,
      });
    } catch (err) {
      const { status, message } = getErrorStatusAndMessage(err);
      res.status(status).json({ error: message });
    }
  });

  // Raw Prose -> Structured Bi-Temporal Relate Fact Extractor
  app.post('/api/extract-facts', async (req: Request, res: Response) => {
    try {
      const { rawText, defaultDate } = req.body ?? {};
      if (typeof rawText !== 'string' || rawText.trim().length < 10) {
        res.status(400).json({ error: 'Provide at least a sentence of incident notes, ADR prose, or logs.' });
        return;
      }

      const fallbackDate =
        typeof defaultDate === 'string' && isValidIsoDate(defaultDate)
          ? defaultDate
          : '2026-12-08';

      const ai = createGeminiClient();
      const response = await withTimeout(
        ai.models.generateContent({
          model: MODEL_NAME,
          contents: `Extract structured bi-temporal knowledge graph relationships from the following engineering notes. Use PascalCase single-token entity names (e.g. CheckoutAPI, AdaptiveEdgeCache) and UPPER_SNAKE_CASE relationship predicates (e.g. USES_CACHE, MITIGATED_BY, GOVERNED_BY). Default missing dates to ${fallbackDate}.\n\nNotes:\n${rawText.slice(0, 6000)}`,
          config: {
            ...(SUPPORTS_THINKING_LEVEL ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : {}),
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  source: { type: Type.STRING, description: 'PascalCase subject entity name' },
                  predicate: { type: Type.STRING, description: 'UPPER_SNAKE_CASE relationship predicate' },
                  target: { type: Type.STRING, description: 'PascalCase target entity name' },
                  targetKind: {
                    type: Type.STRING,
                    description: 'One of: Agent, Service, Decision, Incident, Policy, Artifact',
                  },
                  validFrom: { type: Type.STRING, description: 'YYYY-MM-DD when fact became true in reality' },
                  ingestedAt: { type: Type.STRING, description: 'YYYY-MM-DD when fact was recorded/discovered' },
                  evidence: { type: Type.STRING, description: 'Concise 1-sentence provenance summary' },
                },
                required: ['source', 'predicate', 'target', 'targetKind', 'validFrom', 'ingestedAt', 'evidence'],
              },
            },
          },
        }),
      );

      const rawJson = (response.text ?? '[]').trim();
      let parsed: unknown;
      try {
        parsed = JSON.parse(rawJson);
      } catch {
        res.status(502).json({ error: 'Model returned malformed JSON fact output.' });
        return;
      }
      if (!Array.isArray(parsed)) {
        res.status(502).json({ error: 'Model returned non-array fact output.' });
        return;
      }

      res.json({ model: MODEL_NAME, facts: parsed });
    } catch (err) {
      const { status, message } = getErrorStatusAndMessage(err);
      res.status(status).json({ error: message });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`fkskyo server running on http://0.0.0.0:${port}`);
    setImmediate(() => {
      try {
        warmFullRelateAdrIndex();
      } catch {
        // Lazy-load on first request if store is unavailable
      }
    });
  });
}

startServer();
