const formatterCache = new Map();
const TOKEN_FIELDS = [
  "inputTokens",
  "cachedInputTokens",
  "outputTokens",
  "reasoningOutputTokens",
  "totalTokens",
];

function createTokenUsage() {
  return Object.fromEntries(TOKEN_FIELDS.map((field) => [field, 0]));
}

function addTokenUsage(target, usage) {
  for (const field of TOKEN_FIELDS) target[field] += Number(usage?.[field]) || 0;
}

function getFormatter(timeZone) {
  if (!formatterCache.has(timeZone)) {
    formatterCache.set(
      timeZone,
      new Intl.DateTimeFormat("en-CA", {
        day: "2-digit",
        hour: "2-digit",
        hourCycle: "h23",
        minute: "2-digit",
        month: "2-digit",
        second: "2-digit",
        timeZone,
        year: "numeric",
      }),
    );
  }
  return formatterCache.get(timeZone);
}

function zonedParts(epochMs, timeZone) {
  const values = {};
  for (const part of getFormatter(timeZone).formatToParts(epochMs)) {
    if (part.type !== "literal") values[part.type] = Number(part.value);
  }
  return values;
}

export function dateKeyAt(epochMs, timeZone) {
  const parts = zonedParts(epochMs, timeZone);
  return `${String(parts.year).padStart(4, "0")}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
}

export function addDays(dateKey, count) {
  const [year, month, day] = dateKey.split("-").map(Number);
  const value = new Date(Date.UTC(year, month - 1, day + count));
  return `${value.getUTCFullYear()}-${String(value.getUTCMonth() + 1).padStart(2, "0")}-${String(value.getUTCDate()).padStart(2, "0")}`;
}

export function zonedMidnightMs(dateKey, timeZone) {
  const [year, month, day] = dateKey.split("-").map(Number);
  const desired = Date.UTC(year, month - 1, day);
  let guess = desired;

  for (let iteration = 0; iteration < 6; iteration += 1) {
    const actual = zonedParts(guess, timeZone);
    const represented = Date.UTC(
      actual.year,
      actual.month - 1,
      actual.day,
      actual.hour,
      actual.minute,
      actual.second,
    );
    const adjustment = desired - represented;
    guess += adjustment;
    if (adjustment === 0) break;
  }

  return guess;
}

function percentile(values, ratio) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.max(0, Math.ceil(sorted.length * ratio) - 1)];
}

function createDay(date) {
  return {
    activeTurnIds: new Set(),
    completed: 0,
    date,
    firstResponseCount: 0,
    firstResponseTotalMs: 0,
    longestMs: 0,
    started: 0,
    tokens: createTokenUsage(),
    turnIds: new Set(),
    waitMs: 0,
  };
}

function resolveRange(options, nowMs) {
  const today = dateKeyAt(nowMs, options.timeZone);
  if (options.all) return { endMs: Infinity, since: undefined, startMs: -Infinity, until: undefined };
  if (options.today) {
    return {
      endMs: zonedMidnightMs(addDays(today, 1), options.timeZone),
      since: today,
      startMs: zonedMidnightMs(today, options.timeZone),
      until: today,
    };
  }
  if (options.days !== undefined) {
    const since = addDays(today, -(options.days - 1));
    return {
      endMs: zonedMidnightMs(addDays(today, 1), options.timeZone),
      since,
      startMs: zonedMidnightMs(since, options.timeZone),
      until: today,
    };
  }

  const since = options.since;
  const until = options.until ?? (since ? today : undefined);
  return {
    endMs: until ? zonedMidnightMs(addDays(until, 1), options.timeZone) : Infinity,
    since,
    startMs: since ? zonedMidnightMs(since, options.timeZone) : -Infinity,
    until,
  };
}

function splitInterval(startMs, endMs, timeZone, visit) {
  let cursor = startMs;
  while (cursor < endMs) {
    const date = dateKeyAt(cursor, timeZone);
    let boundary = zonedMidnightMs(addDays(date, 1), timeZone);
    if (boundary <= cursor) boundary = cursor + 24 * 60 * 60 * 1000;
    const segmentEnd = Math.min(endMs, boundary);
    visit(date, segmentEnd - cursor);
    cursor = segmentEnd;
  }
}

export function buildReport(turns, options, nowMs = Date.now()) {
  const range = resolveRange(options, nowMs);
  const tokensEnabled = Boolean(options.tokens);
  const days = new Map();
  const includedTurns = new Set();
  const clippedDurations = [];
  const details = [];
  let activeExcluded = 0;
  let activeIncluded = 0;
  let incompleteExcluded = 0;
  const automationExcluded = new Set();

  const dayFor = (date) => {
    if (!days.has(date)) days.set(date, createDay(date));
    return days.get(date);
  };

  for (const turn of turns) {
    const tokenEventsInRange = tokensEnabled
      ? (turn.tokenEvents ?? []).filter(
          (event) => event.timestampMs >= range.startMs && event.timestampMs < range.endMs,
        )
      : [];
    const observedEndMs =
      turn.status === "completed"
        ? turn.endMs
        : turn.status === "active"
          ? nowMs
          : (turn.lastObservedMs ?? turn.startMs);
    const waitOverlapsRange =
      Number.isFinite(turn.startMs) &&
      Number.isFinite(observedEndMs) &&
      observedEndMs >= range.startMs &&
      turn.startMs < range.endMs;

    if (turn.isAutomation && !options.includeAutomations) {
      if (waitOverlapsRange || tokenEventsInRange.length > 0) automationExcluded.add(turn.turnId);
      continue;
    }

    const turnTokens = createTokenUsage();
    for (const event of tokenEventsInRange) {
      addTokenUsage(dayFor(dateKeyAt(event.timestampMs, options.timeZone)).tokens, event.usage);
      addTokenUsage(turnTokens, event.usage);
    }

    if (turn.status === "incomplete") {
      const observedEnd = turn.lastObservedMs ?? turn.startMs;
      if (observedEnd >= range.startMs && turn.startMs < range.endMs) incompleteExcluded += 1;
      continue;
    }
    if (turn.status === "aborted") continue;
    const isActive = turn.status === "active";
    const naturalEndMs = isActive ? nowMs : turn.endMs;
    if (!Number.isFinite(turn.startMs) || !Number.isFinite(naturalEndMs) || naturalEndMs < turn.startMs) {
      continue;
    }
    if (naturalEndMs <= range.startMs || turn.startMs >= range.endMs) continue;

    if (isActive && !options.includeActive) {
      activeExcluded += 1;
      continue;
    }

    const clippedStart = Math.max(turn.startMs, range.startMs);
    const clippedEnd = Math.min(naturalEndMs, range.endMs, nowMs);
    if (!(clippedEnd > clippedStart)) continue;

    includedTurns.add(turn.turnId);
    clippedDurations.push(clippedEnd - clippedStart);
    if (isActive) activeIncluded += 1;

    splitInterval(clippedStart, clippedEnd, options.timeZone, (date, durationMs) => {
      const day = dayFor(date);
      day.waitMs += durationMs;
      day.longestMs = Math.max(day.longestMs, durationMs);
      day.turnIds.add(turn.turnId);
      if (isActive) day.activeTurnIds.add(turn.turnId);
    });

    const startDate = dateKeyAt(turn.startMs, options.timeZone);
    if (turn.startMs >= range.startMs && turn.startMs < range.endMs) {
      const day = dayFor(startDate);
      day.started += 1;
      if (Number.isFinite(turn.timeToFirstTokenMs)) {
        day.firstResponseCount += 1;
        day.firstResponseTotalMs += turn.timeToFirstTokenMs;
      }
    }

    if (!isActive && turn.endMs >= range.startMs && turn.endMs < range.endMs) {
      dayFor(dateKeyAt(turn.endMs, options.timeZone)).completed += 1;
    }

    details.push({
      durationMs: naturalEndMs - turn.startMs,
      end: isActive ? null : new Date(turn.endMs).toISOString(),
      file: turn.file,
      firstResponseMs: turn.timeToFirstTokenMs ?? null,
      includedMs: clippedEnd - clippedStart,
      isAutomation: Boolean(turn.isAutomation),
      session: turn.session,
      start: new Date(turn.startMs).toISOString(),
      status: turn.status,
      ...(tokensEnabled ? { tokens: turnTokens } : {}),
      turnId: turn.turnId,
    });
  }

  if (range.since && range.until) {
    for (let date = range.since; date <= range.until; date = addDays(date, 1)) dayFor(date);
  }

  const serializedDays = [...days.values()]
    .sort((left, right) => left.date.localeCompare(right.date))
    .map((day) => ({
      active: day.activeTurnIds.size,
      averageMs: day.turnIds.size === 0 ? 0 : day.waitMs / day.turnIds.size,
      completed: day.completed,
      date: day.date,
      firstResponseAverageMs:
        day.firstResponseCount === 0 ? null : day.firstResponseTotalMs / day.firstResponseCount,
      longestMs: day.longestMs,
      started: day.started,
      ...(tokensEnabled ? { tokens: { ...day.tokens } } : {}),
      turns: day.turnIds.size,
      waitMs: day.waitMs,
    }));

  const totalWaitMs = serializedDays.reduce((sum, day) => sum + day.waitMs, 0);
  const totalTokens = createTokenUsage();
  if (tokensEnabled) {
    for (const day of serializedDays) addTokenUsage(totalTokens, day.tokens);
  }
  return {
    days: serializedDays,
    definition: {
      automation: options.includeAutomations ? "包含定时任务" : "默认排除 thread_source=automation 的定时任务",
      ...(tokensEnabled
        ? {
            tokens:
              "可选实验统计：按 token_count.total_token_usage 累计快照的增量归入事件发生的自然日；归档历史可能不完整",
          }
        : {}),
      wait: "task_started 到 task_complete 的墙钟时间；跨午夜按统计时区切分",
    },
    details: details.sort((left, right) => left.start.localeCompare(right.start)),
    generatedAt: new Date(nowMs).toISOString(),
    range: {
      since: range.since ?? (serializedDays[0]?.date ?? null),
      until: range.until ?? (serializedDays.at(-1)?.date ?? null),
    },
    summary: {
      activeExcluded,
      activeIncluded,
      automationExcluded: automationExcluded.size,
      averageMs: includedTurns.size === 0 ? 0 : totalWaitMs / includedTurns.size,
      completedTurns: details.filter((turn) => turn.status === "completed").length,
      incompleteExcluded,
      longestMs: clippedDurations.length === 0 ? 0 : Math.max(...clippedDurations),
      p95Ms: percentile(clippedDurations, 0.95),
      ...(tokensEnabled ? { tokens: totalTokens } : {}),
      totalTurns: includedTurns.size,
      totalWaitMs,
    },
    timeZone: options.timeZone,
    tokensEnabled,
  };
}
