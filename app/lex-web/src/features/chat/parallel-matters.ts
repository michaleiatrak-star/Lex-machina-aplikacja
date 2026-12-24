/** What a matter window opens with: the matter ("" = none yet) and a message sent as soon as it is ready. */
export type MatterStart = { caseId: string; firstMessage?: string };

/** Matters worked on at once (test report of 0.2.61: one running matter locked all the others); the next ones wait. */
export const PARALLEL_LIMIT = 3;
/** Matters working or waiting: each keeps a window of its own. */
export const WINDOW_LIMIT = 8;

/** Whose turn it is: at most PARALLEL_LIMIT messages in work, the others in the order they were sent. */
export function createTurnQueue(limit = PARALLEL_LIMIT) {
  let running = 0;
  const waiting: Array<() => void> = [];
  const release = () => {
    running -= 1;
    waiting.shift()?.();
  };
  const once = () => {
    let done = false;
    return () => {
      if (done) return;
      done = true;
      release();
    };
  };
  return {
    full: () => running >= limit,
    /** Resolves to what gives the place back; a cancelled wait rejects with EXECUTION_CANCELLED. */
    take(signal?: AbortSignal): Promise<() => void> {
      if (running < limit) {
        running += 1;
        return Promise.resolve(once());
      }
      return new Promise((resolve, reject) => {
        const start = () => {
          signal?.removeEventListener("abort", cancel);
          running += 1;
          resolve(once());
        };
        const cancel = () => {
          waiting.splice(waiting.indexOf(start), 1);
          reject(new Error("EXECUTION_CANCELLED"));
        };
        waiting.push(start);
        signal?.addEventListener("abort", cancel, { once: true });
      });
    }
  };
}
export type TurnQueue = ReturnType<typeof createTurnQueue>;

/** One open matter window: what it opened with (the first one: nothing), and what it reports of itself. */
export type MatterWindow = { key: string; start?: MatterStart; caseId: string; working: boolean };
export type Matters = { windows: MatterWindow[]; visible: string };

export const firstMatter = (): Matters => ({ windows: [{ key: "m1", caseId: "", working: false }], visible: "m1" });

export function reportMatter(state: Matters, key: string, caseId: string, working: boolean): Matters {
  const known = state.windows.find((item) => item.key === key);
  if (!known || (known.caseId === caseId && known.working === working)) return state;
  return { ...state, windows: state.windows.map((item) => (item === known ? { ...item, caseId, working } : item)) };
}

/** The window left behind stays only while it works: its answer lands in its own matter. */
function leave(state: Matters, windows: MatterWindow[], visible: string): Matters {
  return { windows: windows.filter((item) => item.key === visible || item.key !== state.visible || item.working), visible };
}

/** The other window that already holds the matter, working or finished. */
export function heldElsewhere(state: Matters, caseId: string): MatterWindow | undefined {
  return caseId ? state.windows.find((item) => item.key !== state.visible && item.caseId === caseId) : undefined;
}

export function showMatter(state: Matters, key: string): Matters {
  return state.visible === key || !state.windows.some((item) => item.key === key) ? state : leave(state, state.windows, key);
}

export function mayOpenBeside(state: Matters): boolean {
  return state.windows.filter((item) => item.working).length < WINDOW_LIMIT;
}

export function openBeside(state: Matters, start: MatterStart, key: string): Matters {
  if (!mayOpenBeside(state)) return state;
  return leave(state, [...state.windows, { key, start, caseId: start.caseId, working: false }], key);
}

/** For the list of matters: working now, or finished while the user was elsewhere. */
export function matterStates(state: Matters): Map<string, "working" | "ready"> {
  return new Map(state.windows.filter((item) => item.caseId && (item.working || item.key !== state.visible)).map((item) => [item.caseId, item.working ? "working" as const : "ready" as const]));
}
