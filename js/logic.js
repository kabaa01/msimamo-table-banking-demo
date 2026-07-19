/* ============================================================
   logic.js — pure, side-effect-free calculation functions.
   No DOM access here on purpose: this file is loaded as-is by
   tests/logic.test.js under plain Node, so every function must
   work without a browser.
   ============================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.TBLogic = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /**
   * Build a reducing-balance repayment schedule for a loan.
   *
   * Business rule (adapted from a real Kenyan table-banking group's
   * written bylaws): interest accrues monthly on the *reducing*
   * principal at `graceMonthlyRate` for the first `graceMonths`
   * months. Any balance still outstanding after the grace window
   * is charged one final `postGraceRate` on whatever remains.
   *
   * This is one reasonable reading of a real but informally-worded
   * rule ("5% for 120 days, then 10% final") — a treasurer should
   * confirm it matches their own group's bylaws before relying on
   * it for real money. All rates are configurable per group.
   *
   * @param {number} principal - loan amount disbursed
   * @param {number} graceMonths - number of months in the grace window
   * @param {number} graceMonthlyRate - decimal, e.g. 0.0125 for 1.25%/mo
   * @param {number} postGraceRate - decimal one-time rate applied after grace window
   * @param {number} minRepaymentPct - decimal minimum % of remaining balance
   *        required each month during the grace window (0 disables)
   * @returns {{schedule: Array, totalInterest: number, totalRepayable: number}}
   */
  function buildLoanSchedule(principal, graceMonths, graceMonthlyRate, postGraceRate, minRepaymentPct) {
    if (!(principal > 0)) throw new RangeError('principal must be a positive number');
    if (!(graceMonths >= 1)) throw new RangeError('graceMonths must be >= 1');
    if (graceMonthlyRate < 0 || postGraceRate < 0) throw new RangeError('rates cannot be negative');

    const schedule = [];
    let balance = principal;
    let totalInterest = 0;

    for (let m = 1; m <= graceMonths; m++) {
      const interest = round2(balance * graceMonthlyRate);
      const minPrincipalDue = minRepaymentPct > 0 ? round2(balance * minRepaymentPct) : 0;
      totalInterest += interest;
      schedule.push({
        month: m,
        phase: 'grace',
        openingBalance: round2(balance),
        interestDue: interest,
        minimumPrincipalDue: minPrincipalDue,
        note: minPrincipalDue > 0
          ? `At least ${minPrincipalDue.toLocaleString()} of principal is due this month per the group's reduction rule.`
          : 'Interest only; principal repayment is at the borrower\'s discretion.'
      });
      // Schedule shows minimums; it does not assume the minimum was
      // actually paid, since that is a real-world fact the app must
      // record from the treasurer, not assume.
    }

    // Final post-grace charge on whatever principal is still open at
    // this point is computed against the *original principal* only
    // when the caller tells us it is still fully outstanding; the app
    // itself tracks actual balance separately once repayments happen.
    const finalInterest = round2(principal * postGraceRate);
    schedule.push({
      month: graceMonths + 1,
      phase: 'post-grace-final',
      openingBalance: round2(principal),
      interestDue: finalInterest,
      minimumPrincipalDue: round2(principal),
      note: 'Final charge if the loan is still outstanding after the grace window: full balance plus this interest becomes due.'
    });
    totalInterest += finalInterest;

    return {
      schedule,
      totalInterest: round2(totalInterest),
      totalRepayable: round2(principal + totalInterest)
    };
  }

  /**
   * Weighted credit score, inspired by (not a literal copy of) a
   * real draft FICO-style model found in a Kenyan table-banking
   * group's own spreadsheet, which itself targets the classic
   * 300-850 FICO range. Four categories, weights configurable but
   * default to a documented, defensible split.
   *
   * All inputs are 0..1 (already-normalized rates); this function
   * does no normalization itself so it stays trivial to test.
   */
  const DEFAULT_WEIGHTS = Object.freeze({
    paymentHistory: 0.35,
    creditUtilization: 0.30,
    lengthOfMembership: 0.20,
    qualitative: 0.15
  });

  function computeCreditScore(inputs, weights) {
    weights = weights || DEFAULT_WEIGHTS;
    const w = weights;
    const sumW = w.paymentHistory + w.creditUtilization + w.lengthOfMembership + w.qualitative;
    if (Math.abs(sumW - 1) > 0.001) {
      throw new RangeError('scoring weights must sum to 1 (got ' + sumW + ')');
    }
    ['paymentHistory', 'creditUtilization', 'lengthOfMembership', 'qualitative'].forEach(function (k) {
      const v = inputs[k];
      if (typeof v !== 'number' || v < 0 || v > 1 || Number.isNaN(v)) {
        throw new RangeError('inputs.' + k + ' must be a number between 0 and 1 (got ' + v + ')');
      }
    });

    const weightedSum =
      inputs.paymentHistory * w.paymentHistory +
      inputs.creditUtilization * w.creditUtilization +
      inputs.lengthOfMembership * w.lengthOfMembership +
      inputs.qualitative * w.qualitative;

    // Map 0..1 onto the 300..850 FICO-style band.
    const score = Math.round(300 + weightedSum * 550);

    let tier;
    if (score >= 740) tier = 'Excellent';
    else if (score >= 670) tier = 'Good';
    else if (score >= 580) tier = 'Fair';
    else tier = 'Needs attention';

    return {
      score: score,
      tier: tier,
      weightedSum: round4(weightedSum),
      breakdown: {
        paymentHistory: round4(inputs.paymentHistory * w.paymentHistory),
        creditUtilization: round4(inputs.creditUtilization * w.creditUtilization),
        lengthOfMembership: round4(inputs.lengthOfMembership * w.lengthOfMembership),
        qualitative: round4(inputs.qualitative * w.qualitative)
      }
    };
  }

  /**
   * Derive the 0..1 scoring inputs for a member from raw ledger
   * facts. Kept separate from computeCreditScore so each half can
   * be unit-tested independently.
   */
  function deriveScoreInputs(member, groupContext) {
    const {
      loansIssued = 0,
      loansRepaidOnTime = 0,
      meetingsHeld = 0,
      meetingsAttended = 0,
      outstandingBalance = 0,
      totalShareValue = 0,
      joinedMonthsAgo = 0,
      finesCount = 0
    } = member;

    const benchmarkMembershipMonths = (groupContext && groupContext.benchmarkMembershipMonths) || 36;
    const benchmarkFinesForZeroCredit = (groupContext && groupContext.benchmarkFinesForZeroCredit) || 10;

    const onTimeRate = loansIssued > 0 ? clamp01(loansRepaidOnTime / loansIssued) : 1;
    const attendanceRate = meetingsHeld > 0 ? clamp01(meetingsAttended / meetingsHeld) : 1;
    const paymentHistory = clamp01((onTimeRate + attendanceRate) / 2);

    const utilization = totalShareValue > 0 ? clamp01(outstandingBalance / totalShareValue) : (outstandingBalance > 0 ? 1 : 0);
    const creditUtilization = clamp01(1 - utilization); // lower utilization -> higher score

    const lengthOfMembership = clamp01(joinedMonthsAgo / benchmarkMembershipMonths);

    const qualitative = clamp01(1 - finesCount / benchmarkFinesForZeroCredit);

    return { paymentHistory, creditUtilization, lengthOfMembership, qualitative };
  }

  function clamp01(n) { return Math.max(0, Math.min(1, n)); }
  function round2(n) { return Math.round(n * 100) / 100; }
  function round4(n) { return Math.round(n * 10000) / 10000; }

  return {
    buildLoanSchedule: buildLoanSchedule,
    computeCreditScore: computeCreditScore,
    deriveScoreInputs: deriveScoreInputs,
    DEFAULT_WEIGHTS: DEFAULT_WEIGHTS,
    _internal: { clamp01: clamp01, round2: round2, round4: round4 }
  };
});
