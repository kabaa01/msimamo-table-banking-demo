/* ============================================================
   data.js — default demo dataset. Loaded once, on first run, into
   localStorage; after that the browser copy is the source of truth.
   Names below are generic placeholders for demo purposes only.
   ============================================================ */
(function (root) {
  'use strict';

  const today = new Date('2026-07-18'); // fixed "today" so the demo is reproducible

  function monthsAgo(n) {
    const d = new Date(today);
    d.setMonth(d.getMonth() - n);
    return d.toISOString().slice(0, 10);
  }

  const seed = {
    schemaVersion: 1,
    group: {
      name: 'Mwangaza Table Banking Group',
      currency: 'KES',
      shareValue: 2000,
      maxMembers: 30,
      meetingDay: 'Second Sunday of the month, 2:00 PM',
      contributionAmount: 2000,
      lateFine: 200,
      absentFine: 500,
      apologyFee: 200,
      welfareContribution: 500,
      loanGraceMonths: 4,
      loanGraceMonthlyRate: 0.0125, // ~5% spread over 4 months, reducing balance
      loanPostGraceRate: 0.10,
      minMonthlyRepaymentPct: 0.10,
      minLoansPerYear: 3,
      scoringWeights: { paymentHistory: 0.35, creditUtilization: 0.30, lengthOfMembership: 0.20, qualitative: 0.15 },
      scoringBenchmarkMembershipMonths: 36,
      scoringBenchmarkFinesForZeroCredit: 10
    },
    members: [
      { id: 'm1', name: 'Grace Wanjiru', role: 'Chairperson', joinedOn: monthsAgo(41), shares: 2, status: 'active', phone: '+254 7XX XXX 001' },
      { id: 'm2', name: 'Peter Otieno', role: 'Treasurer', joinedOn: monthsAgo(41), shares: 3, status: 'active', phone: '+254 7XX XXX 002' },
      { id: 'm3', name: 'Amina Hassan', role: 'Secretary', joinedOn: monthsAgo(38), shares: 1, status: 'active', phone: '+254 7XX XXX 003' },
      { id: 'm4', name: 'Samuel Kiptoo', role: 'Member', joinedOn: monthsAgo(30), shares: 2, status: 'active', phone: '+254 7XX XXX 004' },
      { id: 'm5', name: 'Faith Njeri', role: 'Member', joinedOn: monthsAgo(24), shares: 1, status: 'active', phone: '+254 7XX XXX 005' },
      { id: 'm6', name: 'Brian Mutua', role: 'Member', joinedOn: monthsAgo(18), shares: 2, status: 'active', phone: '+254 7XX XXX 006' },
      { id: 'm7', name: 'Josephine Achieng', role: 'Member', joinedOn: monthsAgo(12), shares: 1, status: 'active', phone: '+254 7XX XXX 007' },
      { id: 'm8', name: 'Daniel Kamau', role: 'Member', joinedOn: monthsAgo(6), shares: 1, status: 'active', phone: '+254 7XX XXX 008' },
      { id: 'm9', name: 'Mercy Chebet', role: 'Member', joinedOn: monthsAgo(3), shares: 1, status: 'active', phone: '+254 7XX XXX 009' }
    ],
    meetings: [
      { id: 'meet1', date: monthsAgo(5), attendance: { m1: 'present', m2: 'present', m3: 'present', m4: 'present', m5: 'apology', m6: 'present', m7: 'present', m8: 'present', m9: 'present' } },
      { id: 'meet2', date: monthsAgo(4), attendance: { m1: 'present', m2: 'present', m3: 'present', m4: 'present', m5: 'present', m6: 'present', m7: 'absent', m8: 'present', m9: 'present' } },
      { id: 'meet3', date: monthsAgo(3), attendance: { m1: 'present', m2: 'present', m3: 'late', m4: 'present', m5: 'present', m6: 'present', m7: 'present', m8: 'present', m9: 'apology' } },
      { id: 'meet4', date: monthsAgo(2), attendance: { m1: 'present', m2: 'present', m3: 'present', m4: 'present', m5: 'present', m6: 'apology', m7: 'present', m8: 'present', m9: 'present' } },
      { id: 'meet5', date: monthsAgo(1), attendance: { m1: 'present', m2: 'present', m3: 'present', m4: 'present', m5: 'present', m6: 'present', m7: 'present', m8: 'present', m9: 'present' } }
    ],
    contributions: buildContributions(),
    loans: [
      { id: 'l1', memberId: 'm4', principal: 20000, issuedOn: monthsAgo(5), status: 'completed', repayments: [
        { date: monthsAgo(4), amount: 5250, note: 'Month 1' },
        { date: monthsAgo(3), amount: 5188, note: 'Month 2' },
        { date: monthsAgo(2), amount: 5125, note: 'Month 3' },
        { date: monthsAgo(1), amount: 10500, note: 'Final settlement' }
      ]},
      { id: 'l2', memberId: 'm6', principal: 15000, issuedOn: monthsAgo(3), status: 'active', repayments: [
        { date: monthsAgo(2), amount: 4000, note: 'Month 1' },
        { date: monthsAgo(1), amount: 3800, note: 'Month 2' }
      ]},
      { id: 'l3', memberId: 'm7', principal: 10000, issuedOn: monthsAgo(6), status: 'overdue', repayments: [
        { date: monthsAgo(5), amount: 1200, note: 'Partial' }
      ]},
      { id: 'l4', memberId: 'm1', principal: 30000, issuedOn: monthsAgo(1), status: 'active', repayments: [] }
    ],
    fines: [
      { id: 'f1', memberId: 'm7', amount: 500, reason: 'Absent without apology', date: monthsAgo(4) },
      { id: 'f2', memberId: 'm3', amount: 200, reason: 'Late arrival', date: monthsAgo(3) },
      { id: 'f3', memberId: 'm7', amount: 200, reason: 'Phone rang during meeting', date: monthsAgo(2) }
    ]
  };

  function buildContributions() {
    const list = [];
    const ids = ['m1','m2','m3','m4','m5','m6','m7','m8','m9'];
    for (let i = 5; i >= 1; i--) {
      ids.forEach(function (id, idx) {
        list.push({ id: 'c' + i + '_' + id, memberId: id, meetingOffset: i, amount: 2000, date: monthsAgo(i) });
      });
    }
    return list;
  }

  root.TBSeedData = seed;
})(typeof window !== 'undefined' ? window : this);
