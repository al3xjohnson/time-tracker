import type { DatabaseSync } from 'node:sqlite';
import { billingSchema, type BillingChange, type BillingData } from './billing-model';
import { dateKey, budgetPeriod } from './billing';
import { allowanceStart, budgetAlertPrefix } from './budget';
import { requestDigest } from './connections';
import type { Data } from './model';

export const billingTables = [
  'billing_defaults',
  'billing_overrides',
  'billing_policies',
  'billing_reviews',
] as const;

export function createBillingTables(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS billing_overrides(
      entryId INTEGER PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
      minutes INTEGER NOT NULL CHECK(minutes BETWEEN 0 AND 60000000)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS billing_defaults(
      effective TEXT PRIMARY KEY, rounding TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS billing_policies(
      projectId INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      effective TEXT NOT NULL, terms TEXT NOT NULL, PRIMARY KEY(projectId,effective)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS billing_reviews(
      projectId INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      key TEXT NOT NULL, decision TEXT NOT NULL CHECK(decision IN ('bill','exclude')),
      PRIMARY KEY(projectId,key)
    ) STRICT;
  `);
}

// An upgrade safety copy or legacy backup has none of these tables. A partial
// schema must fail to load instead of discarding the remaining billing data.
export function hasBillingTables(db: DatabaseSync) {
  return !!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name GLOB 'billing_*'").get();
}

export function readBilling(db: DatabaseSync, hideAmounts: boolean): BillingData | undefined {
  const defaults = db.prepare('SELECT effective, rounding FROM billing_defaults ORDER BY effective').all();
  const policies = db
    .prepare('SELECT projectId, effective, terms FROM billing_policies ORDER BY projectId,effective')
    .all();
  const reviews = db
    .prepare('SELECT projectId, key, decision FROM billing_reviews ORDER BY projectId,key')
    .all();
  if (!defaults.length && !policies.length && !reviews.length && !hideAmounts) return;
  return billingSchema.parse({
    defaults: defaults.map((row) => ({ ...row, rounding: JSON.parse(String(row.rounding)) })),
    policies: policies.map((row) => ({ ...row, terms: JSON.parse(String(row.terms)) })),
    reviews,
    hideAmounts,
  });
}

export function savePolicy(db: DatabaseSync, id: number, change: BillingChange) {
  db.prepare('INSERT OR REPLACE INTO billing_policies(projectId,effective,terms) VALUES(?,?,?)').run(
    id,
    change.effective,
    JSON.stringify(change.terms),
  );
}

// A new limit starts a fresh set of crossings, even if the project used
// that same allowance earlier in this period. Leave future and superseded
// policies alone. This runs inside the project update transaction.
export function updatePolicy(db: DatabaseSync, id: number, change: BillingChange, now: number) {
  const today = dateKey(now);
  const budget = change.terms.budget;
  if (budget && change.effective <= today) {
    const policies: BillingChange[] = db
      .prepare(
        'SELECT effective, terms FROM billing_policies WHERE projectId=? AND effective<=? ORDER BY effective',
      )
      .all(id, today)
      .map((row) => ({ effective: String(row.effective), terms: JSON.parse(String(row.terms)) }));
    const current = policies.at(-1);
    if (
      current &&
      current.effective <= change.effective &&
      current.terms.budget?.minutes !== budget.minutes
    ) {
      const sunday = db.prepare("SELECT value FROM preferences WHERE key='sundayStart'").get();
      const period = budgetPeriod(budget, now, !!sunday?.value);
      if (period) {
        if (current.effective === change.effective) policies.pop();
        const allowanceSince = allowanceStart([...policies, change], budget.minutes);
        const prefix = budgetAlertPrefix({ projectId: id, ...period, budget, allowanceSince });
        const clear = db.prepare('DELETE FROM budget_alerts WHERE digest=?');
        for (const key of [...budget.thresholds, 'step', 'over']) clear.run(requestDigest(prefix + key));
      }
    }
  }
  savePolicy(db, id, change);
}

export function saveDefault(db: DatabaseSync, change: BillingData['defaults'][number]) {
  db.prepare('INSERT OR REPLACE INTO billing_defaults(effective,rounding) VALUES(?,?)').run(
    change.effective,
    JSON.stringify(change.rounding),
  );
}

export function saveReview(db: DatabaseSync, change: BillingData['reviews'][number]) {
  db.prepare('INSERT OR REPLACE INTO billing_reviews(projectId,key,decision) VALUES(?,?,?)').run(
    change.projectId,
    change.key,
    change.decision,
  );
}

// Restoring a verified snapshot has already deleted the previous projects, entries
// and preferences (and cascaded to their policies, reviews and overrides).
export function restoreBilling(db: DatabaseSync, data: Pick<Data, 'billing'>) {
  db.exec('DELETE FROM billing_defaults; DELETE FROM budget_alerts;');
  if (!data.billing) return;
  for (const change of data.billing.defaults) saveDefault(db, change);
  for (const change of data.billing.policies) savePolicy(db, change.projectId, change);
  for (const change of data.billing.reviews) saveReview(db, change);
  if (data.billing.hideAmounts) db.exec("INSERT INTO preferences(key,value) VALUES('hideAmounts',1)");
}
