import type { NudgeRow } from "../shared/nudge";

type Schedule = (callback: () => void, delayMs: number) => () => void;

const defaultSchedule: Schedule = (callback, delayMs) => {
  const timer = setTimeout(callback, delayMs);
  return () => clearTimeout(timer);
};

export interface NudgeRequest {
  agentId: string;
  pattern: string;
  followUp: string;
  delayMs: number;
  /** Shows the nudge's current state in the agent's timeline. */
  publish(row: NudgeRow): Promise<void>;
  /** Sends the follow-up. Called at most once, after the row says "sent". */
  deliver(): Promise<void>;
  /** False when the agent moved on or Juke settings changed since the verdict. */
  stillCurrent(): Promise<boolean>;
}

interface Pending { request: NudgeRequest; row: NudgeRow; cancelTimer: () => void; settled: Promise<void>; resolveSettled: () => void }

/**
 * Holds each agent's latest "continue" verdict for a visible, cancellable delay. A new turn, a
 * pause, Cancel, or a newer verdict withdraws it; Now sends it early.
 */
export class NudgeQueue {
  private readonly pending = new Map<string, Pending>();
  private readonly settling = new Map<string, Set<Pending>>();
  private readonly options: { now?: () => number; schedule?: Schedule; log?: (message: string, detail: object) => void };

  constructor(options: { now?: () => number; schedule?: Schedule; log?: (message: string, detail: object) => void } = {}) {
    this.options = options;
  }

  private get now() { return this.options.now ?? Date.now; }

  async enqueue(request: NudgeRequest): Promise<void> {
    await this.withdraw(request.agentId, "superseded");
    if (request.delayMs <= 0) {
      const row: NudgeRow = { state: "pending", deadline: this.now(), pattern: request.pattern, followUp: request.followUp };
      await this.fire(request, row);
      return;
    }
    const row: NudgeRow = { state: "pending", deadline: this.now() + request.delayMs, pattern: request.pattern, followUp: request.followUp };
    let resolveSettled!: () => void;
    const settled = new Promise<void>(resolve => { resolveSettled = resolve; });
    const entry: Pending = { request, row, cancelTimer: () => {}, settled, resolveSettled };
    this.pending.set(request.agentId, entry);
    const settling = this.settling.get(request.agentId) ?? new Set<Pending>();
    settling.add(entry);
    this.settling.set(request.agentId, settling);
    entry.cancelTimer = (this.options.schedule ?? defaultSchedule)(() => { void this.fireIfPending(request.agentId, entry); }, request.delayMs);
    await request.publish(row);
  }

  has(agentId: string): boolean { return this.pending.has(agentId); }

  /** Wait until the current countdown has been withdrawn or its delivery has finished. */
  async waitForSettlement(agentId: string): Promise<void> {
    while (this.settling.has(agentId)) await Promise.all([...this.settling.get(agentId)!].map(entry => entry.settled));
  }

  private finish(entry: Pending): void {
    const settling = this.settling.get(entry.request.agentId);
    settling?.delete(entry);
    if (settling?.size === 0) this.settling.delete(entry.request.agentId);
    entry.resolveSettled();
  }

  /** Withdraws the agent's pending nudge, recording why. Returns whether one was pending. */
  async withdraw(agentId: string, state: "canceled" | "superseded" | "paused", pauseOnCancel = false): Promise<boolean> {
    const entry = this.pending.get(agentId);
    if (!entry) return false;
    this.pending.delete(agentId);
    entry.cancelTimer();
    try { await entry.request.publish({ ...entry.row, state, ...(pauseOnCancel ? { pauseOnCancel: true } : {}) }); }
    finally { this.finish(entry); }
    return true;
  }

  /** Sends the agent's pending nudge now. Returns whether one was sent. */
  async sendNow(agentId: string): Promise<boolean> {
    const entry = this.pending.get(agentId);
    if (!entry) return false;
    entry.cancelTimer();
    return this.fireIfPending(agentId, entry);
  }

  async clear(): Promise<void> {
    await Promise.all([...this.pending.keys()].map(agentId => this.withdraw(agentId, "canceled")));
  }

  private async fireIfPending(agentId: string, entry: Pending): Promise<boolean> {
    if (this.pending.get(agentId) !== entry) return false;
    this.pending.delete(agentId);
    try { return await this.fire(entry.request, entry.row); }
    finally { this.finish(entry); }
  }

  private async fire(request: NudgeRequest, row: NudgeRow): Promise<boolean> {
    try {
      if (!(await request.stillCurrent())) {
        await request.publish({ ...row, state: "superseded" });
        return false;
      }
      // Mark it sent first: the delivered prompt starts a turn, which withdraws pending nudges.
      await request.publish({ ...row, state: "sent" });
      await request.deliver();
      return true;
    } catch (error) {
      this.options.log?.("[juke] nudge delivery failed", { agentId: request.agentId, error });
      return false;
    }
  }
}

/**
 * Per-agent pauses from /juke-pause. With auto-resume on, a pause lifts after `minutes` of silence:
 * no turn running or starting for that agent, from the user or the model. Any activity restarts the count.
 */
export class PauseBook {
  private readonly pausedAt = new Map<string, { at: number; timed: boolean }>();
  private readonly lastActiveAt = new Map<string, number>();
  private readonly now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  pause(agentId: string, timed = false): void { this.pausedAt.set(agentId, { at: this.now(), timed }); }

  resume(agentId: string): boolean { return this.pausedAt.delete(agentId); }

  /**
   * A turn is starting. A pause that already saw `minutes` of silence lifts first; the turn itself
   * is then activity. `at` is when the turn started, since settings may be read after it.
   */
  noteTurnStart(agentId: string, autoResume: { enabled: boolean; minutes: number }, at: number = this.now()): void {
    this.isPaused(agentId, autoResume, at);
    this.touch(agentId, at);
  }

  /** A turn ended: the whole turn, however long, counts as activity. */
  noteTurnEnd(agentId: string): void { this.touch(agentId, this.now()); }

  private touch(agentId: string, at: number): void {
    this.lastActiveAt.set(agentId, Math.max(this.lastActiveAt.get(agentId) ?? at, at));
  }

  /** Whether Juke should leave the agent alone. Lifts the pause once it has been silent long enough. */
  isPaused(agentId: string, autoResume: { enabled: boolean; minutes: number }, at: number = this.now()): boolean {
    const pausedAt = this.pausedAt.get(agentId);
    if (pausedAt === undefined) return false;
    if (!autoResume.enabled && !pausedAt.timed) return true;
    const since = Math.max(pausedAt.at, this.lastActiveAt.get(agentId) ?? pausedAt.at);
    if (at < since + autoResume.minutes * 60_000) return true;
    this.pausedAt.delete(agentId);
    return false;
  }
}
