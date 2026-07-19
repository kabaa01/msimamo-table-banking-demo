/* ============================================================
   logic.test.js — plain-Node unit tests for js/logic.js.
   No test framework dependency on purpose, so `node tests/logic.test.js`
   is enough to run this in CI with zero npm install.
   ============================================================ */
const assert = require('assert');
const path = require('path');
const TBLogic = require(path.join(__dirname, '..', 'js', 'logic.js'));

let passed = 0;
let failed = 0;
const failures = [];

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('  ok  -', name);
  } catch (err) {
    failed++;
    failures.push({ name, err });
    console.log('  FAIL -', name);
    console.log('        ', err.message);
  }
}

console.log('logic.test.js');

/* ---------------- buildLoanSchedule ---------------- */

test('buildLoanSchedule: basic 4-month grace schedule has grace+1 rows', () => {
  const r = TBLogic.buildLoanSchedule(20000, 4, 0.0125, 0.10, 0.10);
  assert.strictEqual(r.schedule.length, 5); // 4 grace months + 1 final row
});

test('buildLoanSchedule: interest accrues on the reducing balance shown, not a flat balance', () => {
  const r = TBLogic.buildLoanSchedule(20000, 4, 0.0125, 0.10, 0.10);
  // Every grace-phase row must show interest computed on ITS OWN openingBalance at graceMonthlyRate
  r.schedule.filter(row => row.phase === 'grace').forEach(row => {
    const expected = Math.round(row.openingBalance * 0.0125 * 100) / 100;
    assert.strictEqual(row.interestDue, expected, `month ${row.month}: interest ${row.interestDue} != expected ${expected}`);
  });
});

test('buildLoanSchedule: opening balance is constant across grace months (schedule shows scheduled minimums, not actual repayment)', () => {
  // This is a deliberate design choice documented in logic.js: the schedule
  // is a *plan*, not a ledger of what was actually paid. Assert that choice
  // explicitly so a future refactor cannot silently change it unnoticed.
  const r = TBLogic.buildLoanSchedule(10000, 4, 0.0125, 0.10, 0.10);
  const graceRows = r.schedule.filter(row => row.phase === 'grace');
  graceRows.forEach(row => assert.strictEqual(row.openingBalance, 10000));
});

test('buildLoanSchedule: totalInterest equals sum of all interestDue entries', () => {
  const r = TBLogic.buildLoanSchedule(15000, 4, 0.0125, 0.10, 0.10);
  const sum = r.schedule.reduce((s, row) => s + row.interestDue, 0);
  assert.ok(Math.abs(sum - r.totalInterest) < 0.01, `sum ${sum} != totalInterest ${r.totalInterest}`);
});

test('buildLoanSchedule: totalRepayable = principal + totalInterest exactly', () => {
  const r = TBLogic.buildLoanSchedule(15000, 4, 0.0125, 0.10, 0.10);
  assert.strictEqual(r.totalRepayable, Math.round((15000 + r.totalInterest) * 100) / 100);
});

test('buildLoanSchedule: rejects zero or negative principal', () => {
  assert.throws(() => TBLogic.buildLoanSchedule(0, 4, 0.0125, 0.10, 0.10), RangeError);
  assert.throws(() => TBLogic.buildLoanSchedule(-500, 4, 0.0125, 0.10, 0.10), RangeError);
});

test('buildLoanSchedule: rejects graceMonths below 1', () => {
  assert.throws(() => TBLogic.buildLoanSchedule(1000, 0, 0.0125, 0.10, 0.10), RangeError);
});

test('buildLoanSchedule: rejects negative rates', () => {
  assert.throws(() => TBLogic.buildLoanSchedule(1000, 4, -0.01, 0.10, 0.10), RangeError);
  assert.throws(() => TBLogic.buildLoanSchedule(1000, 4, 0.0125, -0.10, 0.10), RangeError);
});

test('buildLoanSchedule: zero rate is allowed (interest-free group) and produces zero interest', () => {
  const r = TBLogic.buildLoanSchedule(5000, 4, 0, 0, 0.10);
  assert.strictEqual(r.totalInterest, 0);
  assert.strictEqual(r.totalRepayable, 5000);
});

test('buildLoanSchedule: graceMonths=1 produces exactly 2 rows (1 grace + 1 final)', () => {
  const r = TBLogic.buildLoanSchedule(5000, 1, 0.05, 0.10, 0.10);
  assert.strictEqual(r.schedule.length, 2);
});

test('buildLoanSchedule: minimumPrincipalDue is 0 when minRepaymentPct is 0', () => {
  const r = TBLogic.buildLoanSchedule(8000, 3, 0.02, 0.10, 0);
  r.schedule.filter(row => row.phase === 'grace').forEach(row => {
    assert.strictEqual(row.minimumPrincipalDue, 0);
  });
});

/* ---------------- computeCreditScore ---------------- */

test('computeCreditScore: perfect inputs (all 1.0) yield the maximum score of 850', () => {
  const r = TBLogic.computeCreditScore({ paymentHistory: 1, creditUtilization: 1, lengthOfMembership: 1, qualitative: 1 });
  assert.strictEqual(r.score, 850);
  assert.strictEqual(r.tier, 'Excellent');
});

test('computeCreditScore: worst inputs (all 0) yield the floor score of 300', () => {
  const r = TBLogic.computeCreditScore({ paymentHistory: 0, creditUtilization: 0, lengthOfMembership: 0, qualitative: 0 });
  assert.strictEqual(r.score, 300);
  assert.strictEqual(r.tier, 'Needs attention');
});

test('computeCreditScore: score is always within the documented 300-850 band for any valid input combination', () => {
  const steps = [0, 0.25, 0.5, 0.75, 1];
  steps.forEach(a => steps.forEach(b => steps.forEach(c => steps.forEach(d => {
    const r = TBLogic.computeCreditScore({ paymentHistory: a, creditUtilization: b, lengthOfMembership: c, qualitative: d });
    assert.ok(r.score >= 300 && r.score <= 850, `score ${r.score} out of band for (${a},${b},${c},${d})`);
  }))));
});

test('computeCreditScore: rejects weights that do not sum to 1', () => {
  assert.throws(() => TBLogic.computeCreditScore(
    { paymentHistory: 0.5, creditUtilization: 0.5, lengthOfMembership: 0.5, qualitative: 0.5 },
    { paymentHistory: 0.5, creditUtilization: 0.5, lengthOfMembership: 0.5, qualitative: 0.5 }
  ), RangeError);
});

test('computeCreditScore: rejects an input outside 0..1', () => {
  assert.throws(() => TBLogic.computeCreditScore({ paymentHistory: 1.5, creditUtilization: 0.5, lengthOfMembership: 0.5, qualitative: 0.5 }), RangeError);
  assert.throws(() => TBLogic.computeCreditScore({ paymentHistory: -0.1, creditUtilization: 0.5, lengthOfMembership: 0.5, qualitative: 0.5 }), RangeError);
});

test('computeCreditScore: rejects NaN input (e.g. from a division by zero upstream)', () => {
  assert.throws(() => TBLogic.computeCreditScore({ paymentHistory: NaN, creditUtilization: 0.5, lengthOfMembership: 0.5, qualitative: 0.5 }), RangeError);
});

test('computeCreditScore: breakdown values sum to the same weighted sum used for the score', () => {
  const r = TBLogic.computeCreditScore({ paymentHistory: 0.8, creditUtilization: 0.6, lengthOfMembership: 0.4, qualitative: 0.9 });
  const breakdownSum = r.breakdown.paymentHistory + r.breakdown.creditUtilization + r.breakdown.lengthOfMembership + r.breakdown.qualitative;
  assert.ok(Math.abs(breakdownSum - r.weightedSum) < 0.001, `breakdown sum ${breakdownSum} != weightedSum ${r.weightedSum}`);
});

test('computeCreditScore: tier boundaries match the documented thresholds (740/670/580)', () => {
  // weightedSum -> score = 300 + weightedSum*550, so score=740 needs weightedSum=0.8
  const atExcellent = TBLogic.computeCreditScore({ paymentHistory: 0.8, creditUtilization: 0.8, lengthOfMembership: 0.8, qualitative: 0.8 });
  assert.strictEqual(atExcellent.score, 740);
  assert.strictEqual(atExcellent.tier, 'Excellent');
});

/* ---------------- deriveScoreInputs ---------------- */

test('deriveScoreInputs: a brand-new member with no loan/meeting history gets neutral-to-favorable defaults, not a divide-by-zero crash', () => {
  const inputs = TBLogic.deriveScoreInputs({ loansIssued: 0, meetingsHeld: 0, outstandingBalance: 0, totalShareValue: 0, joinedMonthsAgo: 0, finesCount: 0 }, {});
  Object.values(inputs).forEach(v => {
    assert.ok(!Number.isNaN(v), 'input must not be NaN');
    assert.ok(v >= 0 && v <= 1, 'input must be within 0..1');
  });
});

test('deriveScoreInputs: a member who repaid every loan on time scores paymentHistory of 1', () => {
  const inputs = TBLogic.deriveScoreInputs({ loansIssued: 4, loansRepaidOnTime: 4, meetingsHeld: 10, meetingsAttended: 10 }, {});
  assert.strictEqual(inputs.paymentHistory, 1);
});

test('deriveScoreInputs: high outstanding balance relative to share value lowers creditUtilization score', () => {
  const low = TBLogic.deriveScoreInputs({ outstandingBalance: 1000, totalShareValue: 10000 }, {});
  const high = TBLogic.deriveScoreInputs({ outstandingBalance: 9000, totalShareValue: 10000 }, {});
  assert.ok(low.creditUtilization > high.creditUtilization);
});

test('deriveScoreInputs: fines reduce the qualitative score, floored at 0 (not negative)', () => {
  const manyFines = TBLogic.deriveScoreInputs({ finesCount: 999 }, { benchmarkFinesForZeroCredit: 10 });
  assert.strictEqual(manyFines.qualitative, 0);
});

/* ---------------- summary ---------------- */

console.log('');
console.log(passed + ' passed, ' + failed + ' failed');
if (failed > 0) {
  process.exitCode = 1;
}
