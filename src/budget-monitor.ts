import { claimAlerts, nextBudgetCheck, type BudgetUpdate, type LiveMeter } from './budget';
import { dayStart, type State } from './model';

type Source = {
  snapshot: () => State;
  load: (now: number) => Promise<LiveMeter[] | undefined>;
  claim: (keys: string[]) => string[];
  publish: (update: BudgetUpdate) => void;
  schedule?: (delay?: number) => void;
  clock: () => number;
};
export class BudgetMonitor {
  private seen = new Set<string>();
  private loading = false;
  private closed = false;
  current?: BudgetUpdate;
  constructor(private source: Source) {}
  close() {
    this.closed = true;
  }
  async tick() {
    if (this.closed || this.loading) return;
    const { clock, snapshot, load, claim, publish } = this.source;
    const { revision, billing } = snapshot();
    const now = clock(),
      day = dayStart(now);
    if (!billing?.policies.some((p) => p.terms.budget)) {
      this.current = undefined;
      this.source.schedule?.();
      return;
    }
    const refresh = this.current?.revision !== revision || this.current.day !== day || this.current.failed;
    let meters = this.current?.meters ?? [];
    let nextCheck = Infinity;
    this.loading = true;
    try {
      if (refresh) {
        const result = await load(now);
        if (this.closed || revision !== snapshot().revision || day !== dayStart(clock())) return;
        if (!result) throw Error('Budget calculation failed.');
        meters = result;
        this.seen.clear();
      }
      const evaluated = clock();
      const alerts = claimAlerts(meters, evaluated, this.seen, claim);
      nextCheck = evaluated + nextBudgetCheck(meters, evaluated);
      if (refresh || alerts.length) {
        this.current = { revision, day, meters, alerts };
        publish(this.current);
      }
    } catch {
      if (!this.closed && revision === snapshot().revision && !this.current?.failed) {
        this.current = { revision, day, meters: [], alerts: [], failed: true };
        publish(this.current);
      }
    } finally {
      this.loading = false;
      // Several edits may commit while the worker is reading. Coalesce
      // them and never notify from a superseded version of the ledger.
      if (revision !== snapshot().revision || day !== dayStart(clock())) void this.tick();
      else if (!this.closed) this.source.schedule?.(Math.min(5000, Math.max(1, nextCheck - clock())));
    }
  }
}
