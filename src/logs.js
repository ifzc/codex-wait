import { createReadStream } from "node:fs";
import { access, readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { createInterface } from "node:readline";

function eventTimeMs(event, fallbackSeconds) {
  const timestamp = Date.parse(event.timestamp);
  if (Number.isFinite(timestamp)) return timestamp;
  const seconds = Number(fallbackSeconds);
  return Number.isFinite(seconds) ? seconds * 1000 : undefined;
}

async function exists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function walkJsonlFiles(root) {
  if (!(await exists(root))) return [];
  const files = [];
  const pending = [root];

  while (pending.length > 0) {
    const directory = pending.pop();
    const entries = await readdir(directory, { withFileTypes: true });
    for (const entry of entries) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) pending.push(path);
      else if (entry.isFile() && entry.name.endsWith(".jsonl")) files.push(path);
    }
  }

  return files;
}

const TOKEN_FIELDS = [
  "inputTokens",
  "cachedInputTokens",
  "outputTokens",
  "reasoningOutputTokens",
  "totalTokens",
];

function normalizeTokenUsage(value) {
  if (!value || typeof value !== "object") return undefined;
  const usage = {
    cachedInputTokens: Number(value.cached_input_tokens) || 0,
    inputTokens: Number(value.input_tokens) || 0,
    outputTokens: Number(value.output_tokens) || 0,
    reasoningOutputTokens: Number(value.reasoning_output_tokens) || 0,
    totalTokens: Number(value.total_tokens) || 0,
  };
  for (const field of TOKEN_FIELDS) usage[field] = Math.max(0, Math.trunc(usage[field]));
  if (usage.totalTokens === 0) usage.totalTokens = usage.inputTokens + usage.outputTokens;
  return usage;
}

function mergeStart(turns, event, file, isAutomation) {
  const payload = event.payload;
  if (!payload?.turn_id) return;
  const startMs = eventTimeMs(event, payload.started_at);
  if (!Number.isFinite(startMs)) return;

  const existing = turns.get(payload.turn_id);
  if (existing) {
    existing.isAutomation ||= isAutomation;
    if (!Number.isFinite(existing.observedStartMs) || startMs < existing.observedStartMs) {
      existing.observedStartMs = startMs;
      if (existing.status !== "completed") existing.startMs = startMs;
    }
    return;
  }

  turns.set(payload.turn_id, {
    file,
    isAutomation,
    session: basename(file, ".jsonl"),
    startMs,
    observedStartMs: startMs,
    status: "active",
    turnId: payload.turn_id,
  });
}

function mergeCompletion(turns, event, file, isAutomation) {
  const payload = event.payload;
  if (!payload?.turn_id) return;
  const endMs = eventTimeMs(event, payload.completed_at);
  const durationMs = Number(payload.duration_ms);
  const existing = turns.get(payload.turn_id) ?? {
    file,
    isAutomation,
    session: basename(file, ".jsonl"),
    status: "completed",
    turnId: payload.turn_id,
  };

  existing.isAutomation ||= isAutomation;

  if (existing.status === "completed" && Number.isFinite(existing.endMs)) return;

  existing.status = "completed";
  existing.endMs = endMs;
  existing.timeToFirstTokenMs = Number.isFinite(Number(payload.time_to_first_token_ms))
    ? Number(payload.time_to_first_token_ms)
    : undefined;

  if (Number.isFinite(durationMs) && durationMs >= 0 && Number.isFinite(endMs)) {
    existing.durationMs = durationMs;
    existing.startMs = endMs - durationMs;
  } else if (Number.isFinite(existing.observedStartMs) && Number.isFinite(endMs)) {
    existing.startMs = existing.observedStartMs;
    existing.durationMs = Math.max(0, endMs - existing.startMs);
  } else {
    const startSeconds = Number(payload.started_at);
    if (Number.isFinite(startSeconds) && Number.isFinite(endMs)) {
      existing.startMs = startSeconds * 1000;
      existing.durationMs = Math.max(0, endMs - existing.startMs);
    }
  }

  turns.set(payload.turn_id, existing);
}

function tokenUsageDelta(current, previous) {
  if (!current) return undefined;
  if (!previous || current.totalTokens < previous.totalTokens) return current;
  return Object.fromEntries(
    TOKEN_FIELDS.map((field) => [field, Math.max(0, current[field] - previous[field])]),
  );
}

function mergeTokenCount(turns, turnId, event, usage) {
  if (!turnId) return;
  const turn = turns.get(turnId);
  const timestampMs = eventTimeMs(event);
  if (!turn || !Number.isFinite(timestampMs) || !usage) return;
  if (TOKEN_FIELDS.every((field) => usage[field] === 0)) return;

  const key = `${timestampMs}:${TOKEN_FIELDS.map((field) => usage[field]).join(":")}`;
  turn.tokenEventKeys ??= new Set();
  if (turn.tokenEventKeys.has(key)) return;
  turn.tokenEventKeys.add(key);
  turn.tokenEvents ??= [];
  turn.tokenEvents.push({ timestampMs, usage });
}

function mergeAbort(turns, event) {
  const turnId = event.payload?.turn_id;
  if (!turnId) return;
  const existing = turns.get(turnId);
  if (existing && existing.status !== "completed") existing.status = "aborted";
}

function timestampFromLine(line) {
  const match = line.slice(0, 96).match(/"timestamp":"([^"]+)"/);
  if (!match) return undefined;
  const timestamp = Date.parse(match[1]);
  return Number.isFinite(timestamp) ? timestamp : undefined;
}

async function parseFile(file, turns, diagnostics, nowMs, archived, includeTokens) {
  const input = createReadStream(file, { encoding: "utf8" });
  const lines = createInterface({ input, crlfDelay: Infinity });
  let openTurnId;
  let isAutomation = false;
  let previousTokenUsage;

  try {
    for await (const line of lines) {
      if (openTurnId) {
        const observedMs = timestampFromLine(line);
        const openTurn = turns.get(openTurnId);
        if (openTurn && Number.isFinite(observedMs)) openTurn.lastObservedMs = observedMs;
      }
      if (
        !line.includes("task_started") &&
        !line.includes("task_complete") &&
        !line.includes("task_aborted") &&
        !line.includes("turn_aborted") &&
        (!includeTokens || !line.includes("token_count")) &&
        !line.includes("session_meta")
      ) {
        continue;
      }

      let event;
      try {
        event = JSON.parse(line);
      } catch {
        diagnostics.invalidLines += 1;
        continue;
      }

      if (event.type === "session_meta") {
        isAutomation = event.payload?.thread_source === "automation";
        continue;
      }
      if (event.type !== "event_msg") continue;
      diagnostics.matchedEvents += 1;
      switch (event.payload?.type) {
        case "task_started": {
          if (openTurnId && openTurnId !== event.payload.turn_id) {
            const previous = turns.get(openTurnId);
            if (previous?.status === "active") previous.status = "incomplete";
          }
          mergeStart(turns, event, file, isAutomation);
          openTurnId = event.payload.turn_id;
          break;
        }
        case "token_count": {
          const cumulative = normalizeTokenUsage(event.payload?.info?.total_token_usage);
          const cumulativeHasUsage =
            cumulative && TOKEN_FIELDS.some((field) => cumulative[field] > 0);
          const usage = cumulativeHasUsage
            ? tokenUsageDelta(cumulative, previousTokenUsage)
            : normalizeTokenUsage(event.payload?.info?.last_token_usage);
          previousTokenUsage = cumulativeHasUsage ? cumulative : undefined;
          mergeTokenCount(turns, openTurnId, event, usage);
          break;
        }
        case "task_complete":
          mergeCompletion(turns, event, file, isAutomation);
          if (openTurnId === event.payload.turn_id) openTurnId = undefined;
          break;
        case "task_aborted":
        case "turn_aborted":
          mergeAbort(turns, event);
          if (openTurnId === event.payload.turn_id) openTurnId = undefined;
          break;
        default:
          break;
      }
    }

    if (openTurnId) {
      const openTurn = turns.get(openTurnId);
      if (openTurn?.status === "active") {
        const lastObservedMs = openTurn.lastObservedMs ?? openTurn.startMs;
        const recentlyObserved = nowMs - lastObservedMs <= 30 * 60 * 1000;
        if (archived || !recentlyObserved) openTurn.status = "incomplete";
      }
    }
  } catch (error) {
    diagnostics.fileErrors.push({ file, message: error.message });
  }
}

export function resolveCodexHome(explicitPath, environment = process.env) {
  return resolve(explicitPath || environment.CODEX_HOME || join(homedir(), ".codex"));
}

export async function readCodexTurns(codexHome, options = {}) {
  const includeTokens = options.includeTokens ?? false;
  const nowMs = options.nowMs ?? Date.now();
  const roots = [join(codexHome, "sessions"), join(codexHome, "archived_sessions")];
  const nested = await Promise.all(roots.map(walkJsonlFiles));
  const files = [
    ...nested[0].map((path) => ({ archived: false, path })),
    ...nested[1].map((path) => ({ archived: true, path })),
  ].sort((left, right) => left.path.localeCompare(right.path));
  if (files.length === 0) {
    throw new Error(`在 ${codexHome} 中没有找到 sessions 或 archived_sessions 下的 JSONL 会话`);
  }

  const diagnostics = {
    fileErrors: [],
    filesScanned: files.length,
    invalidLines: 0,
    matchedEvents: 0,
  };
  const turns = new Map();

  for (const file of files) {
    await parseFile(file.path, turns, diagnostics, nowMs, file.archived, includeTokens);
  }

  return {
    diagnostics,
    turns: [...turns.values()].filter(
      (turn) =>
        Number.isFinite(turn.startMs) &&
        (turn.status !== "completed" || Number.isFinite(turn.endMs)),
    ),
  };
}
