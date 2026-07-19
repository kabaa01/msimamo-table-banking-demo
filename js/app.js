/* ============================================================
   app.js — state, rendering and event wiring for the Msimamo demo.
   Key objects are exposed on window.TBApp so the Playwright QA
   suite (tests/e2e.spec.js) can inspect state directly, not just
   scrape the DOM.
   ============================================================ */
(function () {
  'use strict';

  const $ = (sel, root) => (root || document).querySelector(sel);
  const $all = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  function esc(str) {
    return String(str == null ? '' : str).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function uid(prefix) {
    return prefix + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
  }

  function todayISO() {
    return new Date().toISOString().slice(0, 10);
  }

  function monthsBetween(fromISO, toDate) {
    const from = new Date(fromISO);
    const to = toDate || new Date();
    return Math.max(0, (to.getFullYear() - from.getFullYear()) * 12 + (to.getMonth() - from.getMonth()));
  }

  function deepClone(obj) { return JSON.parse(JSON.stringify(obj)); }

  // ---------------- State ----------------
  let State = TBStorage.load() || deepClone(TBSeedData);
  let CurrentView = 'dashboard';
  let CurrentMemberId = null;

  function persist(showToast) {
    const ok = TBStorage.save(State);
    if (!ok) toast('Could not save — your browser storage may be full or private-browsing may be blocking it.', 'error');
    else if (showToast) toast('Saved.', 'success');
  }

  function money(amount) {
    const n = Number(amount) || 0;
    const cur = (State.group && State.group.currency) || 'KES';
    return cur + ' ' + n.toLocaleString(undefined, { maximumFractionDigits: 2, minimumFractionDigits: 0 });
  }

  function fmtDate(iso) {
    if (!iso) return '—';
    const d = new Date(iso + 'T00:00:00');
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  }

  // ---------------- Toasts ----------------
  function toast(message, type) {
    const region = $('#toast-region');
    const el = document.createElement('div');
    el.className = 'toast' + (type === 'error' ? ' toast-error' : type === 'success' ? ' toast-success' : '');
    el.textContent = message;
    region.appendChild(el);
    setTimeout(() => el.remove(), 4200);
  }

  // ---------------- Domain calculations ----------------
  function groupRules() {
    const g = State.group;
    return {
      graceMonths: g.loanGraceMonths,
      graceMonthlyRate: g.loanGraceMonthlyRate,
      postGraceRate: g.loanPostGraceRate,
      minRepaymentPct: g.minMonthlyRepaymentPct
    };
  }

  function loanTotals(loan) {
    const r = groupRules();
    let sched;
    try {
      sched = TBLogic.buildLoanSchedule(loan.principal, r.graceMonths, r.graceMonthlyRate, r.postGraceRate, r.minRepaymentPct);
    } catch (err) {
      console.error('loanTotals: bad loan or group rules', err, loan);
      sched = { totalInterest: 0, totalRepayable: loan.principal, schedule: [] };
    }
    const repaid = (loan.repayments || []).reduce((s, r2) => s + (Number(r2.amount) || 0), 0);
    const outstanding = Math.max(0, round2(sched.totalRepayable - repaid));
    const monthsSinceIssue = monthsBetween(loan.issuedOn);
    let status = 'active';
    if (outstanding <= 0) status = 'completed';
    else if (monthsSinceIssue > r.graceMonths + 1) status = 'overdue';
    return { totalInterest: sched.totalInterest, totalRepayable: sched.totalRepayable, repaid: round2(repaid), outstanding, status, schedule: sched.schedule };
  }

  function round2(n) { return Math.round(n * 100) / 100; }

  function memberById(id) { return State.members.find(m => m.id === id); }

  function memberAggregates(memberId) {
    const loans = State.loans.filter(l => l.memberId === memberId);
    const loanCalcs = loans.map(l => Object.assign({}, l, loanTotals(l)));
    const loansIssued = loans.length;
    const loansRepaidOnTime = loanCalcs.filter(l => l.status === 'completed').length;

    const meetingsHeld = State.meetings.length;
    const meetingsAttended = State.meetings.filter(m => {
      const a = m.attendance && m.attendance[memberId];
      return a === 'present' || a === 'late';
    }).length;

    const outstandingBalance = loanCalcs.reduce((s, l) => s + (l.status === 'completed' ? 0 : l.outstanding), 0);

    const member = memberById(memberId);
    const contribTotal = State.contributions.filter(c => c.memberId === memberId).reduce((s, c) => s + (Number(c.amount) || 0), 0);
    const totalShareValue = (member ? member.shares : 0) * State.group.shareValue + contribTotal;

    const joinedMonthsAgo = member ? monthsBetween(member.joinedOn) : 0;
    const finesCount = State.fines.filter(f => f.memberId === memberId).length;

    return {
      loansIssued, loansRepaidOnTime, meetingsHeld, meetingsAttended,
      outstandingBalance, totalShareValue, joinedMonthsAgo, finesCount,
      contribTotal, loanCalcs
    };
  }

  function memberScore(memberId) {
    const agg = memberAggregates(memberId);
    const weights = normalizedWeights();
    const inputs = TBLogic.deriveScoreInputs(agg, {
      benchmarkMembershipMonths: State.group.scoringBenchmarkMembershipMonths,
      benchmarkFinesForZeroCredit: State.group.scoringBenchmarkFinesForZeroCredit
    });
    return TBLogic.computeCreditScore(inputs, weights);
  }

  function normalizedWeights() {
    const w = State.group.scoringWeights;
    const sum = w.paymentHistory + w.creditUtilization + w.lengthOfMembership + w.qualitative;
    if (Math.abs(sum - 1) < 0.001) return w;
    // defensively re-normalize so a slightly-off saved config never throws
    return {
      paymentHistory: w.paymentHistory / sum,
      creditUtilization: w.creditUtilization / sum,
      lengthOfMembership: w.lengthOfMembership / sum,
      qualitative: w.qualitative / sum
    };
  }

  function groupTotals() {
    const totalContributions = State.contributions.reduce((s, c) => s + (Number(c.amount) || 0), 0);
    const totalFines = State.fines.reduce((s, f) => s + (Number(f.amount) || 0), 0);
    const loanCalcs = State.loans.map(l => Object.assign({}, l, loanTotals(l)));
    const totalOutstanding = loanCalcs.reduce((s, l) => s + l.outstanding, 0);
    const totalPrincipalIssued = State.loans.reduce((s, l) => s + (Number(l.principal) || 0), 0);
    const overdueCount = loanCalcs.filter(l => l.status === 'overdue').length;
    const activeMembers = State.members.filter(m => m.status === 'active').length;
    const scores = State.members.filter(m => m.status === 'active').map(m => memberScore(m.id).score);
    const avgScore = scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null;
    return { totalContributions, totalFines, totalOutstanding, totalPrincipalIssued, overdueCount, activeMembers, avgScore, loanCalcs };
  }

  function monthLabel(d) { return d.toLocaleDateString(undefined, { month: 'short', year: '2-digit' }); }

  function monthlySeries(monthsBack) {
    const now = new Date();
    const buckets = [];
    for (let i = monthsBack - 1; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      buckets.push({ y: d.getFullYear(), m: d.getMonth(), label: monthLabel(d), taken: 0, repaid: 0, inflow: 0 });
    }
    function bucketFor(iso) {
      const d = new Date(iso);
      return buckets.find(b => b.y === d.getFullYear() && b.m === d.getMonth());
    }
    State.loans.forEach(l => {
      const b = bucketFor(l.issuedOn);
      if (b) b.taken += Number(l.principal) || 0;
      (l.repayments || []).forEach(r => {
        const rb = bucketFor(r.date);
        if (rb) rb.repaid += Number(r.amount) || 0;
      });
    });
    State.contributions.forEach(c => { const b = bucketFor(c.date); if (b) b.inflow += Number(c.amount) || 0; });
    State.fines.forEach(f => { const b = bucketFor(f.date); if (b) b.inflow += Number(f.amount) || 0; });

    let running = 0;
    const trend = buckets.map(b => { running += b.inflow + b.repaid - b.taken; return round2(running); });

    return { labels: buckets.map(b => b.label), taken: buckets.map(b => b.taken), repaid: buckets.map(b => b.repaid), trend };
  }

  // ---------------- Navigation ----------------
  function showView(name, opts, focusMain) {
    CurrentView = name;
    $all('.view').forEach(v => v.classList.remove('active'));
    const target = $('#view-' + name);
    if (target) target.classList.add('active');
    $all('.nav-btn').forEach(b => {
      if (b.dataset.view === name) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    });
    // Move focus to the new view's content on navigation (screen-reader users
    // need to know the view changed) — but NOT on the very first render at
    // page load, or it pre-empts the skip-link as the first Tab stop before
    // the person has done anything yet.
    if (focusMain !== false) $('#main-content').focus({ preventScroll: false });
    render(name, opts);
  }

  function render(name, opts) {
    renderMasthead();
    switch (name) {
      case 'dashboard': renderDashboard(); break;
      case 'members': renderMembers(); break;
      case 'member-detail': renderMemberDetail((opts && opts.memberId) || CurrentMemberId); break;
      case 'meetings': renderMeetings(); break;
      case 'contributions': renderContributions(); break;
      case 'loans': renderLoans(); break;
      case 'scoring': renderScoring(); break;
      case 'rules': renderRulesForm(); break;
      case 'reports': renderReports(); break;
    }
  }

  function renderMasthead() {
    $('#group-name-label').textContent = State.group.name || 'Unnamed group';
    $('#group-meta-label').textContent = State.members.length + ' members · ' + State.group.currency;
  }

  // ---------------- Dashboard ----------------
  let chartLoans, chartTrend;

  function renderDashboard() {
    const t = groupTotals();
    const cards = [
      { label: 'Total contributions to date', value: money(t.totalContributions) },
      { label: 'Total fines collected', value: money(t.totalFines) },
      { label: 'Loans outstanding', value: money(t.totalOutstanding), cls: t.totalOutstanding > 0 ? 'warn' : '' },
      { label: 'Overdue loans', value: String(t.overdueCount), cls: t.overdueCount > 0 ? 'danger' : '' },
      { label: 'Active members', value: String(t.activeMembers) },
      { label: 'Average credit score', value: t.avgScore == null ? '—' : String(t.avgScore), cls: 'gold' }
    ];
    $('#dashboard-stats').innerHTML = cards.map(c => (
      '<div class="stat-card ' + (c.cls || '') + '"><div class="stat-label">' + esc(c.label) + '</div><div class="stat-value">' + esc(c.value) + '</div></div>'
    )).join('');

    const attention = t.loanCalcs.filter(l => l.status !== 'completed').sort((a, b) => (b.status === 'overdue') - (a.status === 'overdue'));
    if (!attention.length) {
      $('#dashboard-attention').innerHTML = '<div class="empty-state"><div class="display">All clear</div>No active loans need attention right now.</div>';
    } else {
      $('#dashboard-attention').innerHTML = renderLoansTableRows(attention, true);
    }

    drawCharts();
  }

  function drawCharts() {
    const series = monthlySeries(6);
    const canvasLoans = $('#chart-loans');
    const canvasTrend = $('#chart-trend');
    if (!canvasLoans || !canvasTrend || typeof Chart === 'undefined') return; // Chart.js failed to load — degrade gracefully

    if (chartLoans) chartLoans.destroy();
    if (chartTrend) chartTrend.destroy();

    chartLoans = new Chart(canvasLoans, {
      type: 'bar',
      data: {
        labels: series.labels,
        datasets: [
          { label: 'Taken', data: series.taken, backgroundColor: '#A6431F' },
          { label: 'Repaid', data: series.repaid, backgroundColor: '#2F5D3A' }
        ]
      },
      options: { responsive: true, plugins: { legend: { position: 'bottom' } }, scales: { y: { beginAtZero: true } } }
    });

    chartTrend = new Chart(canvasTrend, {
      type: 'line',
      data: { labels: series.labels, datasets: [{ label: 'Fund balance', data: series.trend, borderColor: '#B9872F', backgroundColor: 'rgba(185,135,47,0.15)', fill: true, tension: 0.25 }] },
      options: { responsive: true, plugins: { legend: { display: false } } }
    });
  }

  // ---------------- Members ----------------
  function renderMembers() {
    $('#members-tbody').innerHTML = State.members.map(m => (
      '<tr>' +
        '<td><a href="#" data-action="view-member" data-id="' + esc(m.id) + '">' + esc(m.name) + '</a></td>' +
        '<td>' + esc(m.role) + '</td>' +
        '<td>' + fmtDate(m.joinedOn) + '</td>' +
        '<td class="num">' + esc(m.shares) + '</td>' +
        '<td>' + statusBadge(m.status) + '</td>' +
        '<td><button class="btn btn-small btn-danger" data-action="remove-member" data-id="' + esc(m.id) + '">Remove</button></td>' +
      '</tr>'
    )).join('') || '<tr><td colspan="6"><div class="empty-state">No members yet. Add your first member to get started.</div></td></tr>';
  }

  function statusBadge(status) {
    if (status === 'active') return '<span class="badge badge-ok">Active</span>';
    if (status === 'suspended') return '<span class="badge badge-danger">Suspended</span>';
    return '<span class="badge badge-warn">' + esc(status) + '</span>';
  }

  function renderMemberDetail(memberId) {
    const m = memberById(memberId);
    if (!m) { showView('members'); return; }
    CurrentMemberId = memberId;
    $('#h-member-detail').textContent = m.name;
    const agg = memberAggregates(memberId);
    const score = memberScore(memberId);

    $('#member-detail-stats').innerHTML = [
      { label: 'Shares', value: String(m.shares) },
      { label: 'Total contributed', value: money(agg.contribTotal) },
      { label: 'Loans taken', value: String(agg.loansIssued) },
      { label: 'Outstanding balance', value: money(agg.outstandingBalance), cls: agg.outstandingBalance > 0 ? 'warn' : '' },
      { label: 'Meetings attended', value: agg.meetingsAttended + ' / ' + agg.meetingsHeld },
      { label: 'Fines on record', value: String(agg.finesCount) }
    ].map(c => '<div class="stat-card ' + (c.cls || '') + '"><div class="stat-label">' + esc(c.label) + '</div><div class="stat-value">' + esc(c.value) + '</div></div>').join('');

    $('#member-detail-score').innerHTML = scoreGaugeHTML(score);

    const loanRows = agg.loanCalcs.map(l => (
      '<tr><td>' + fmtDate(l.issuedOn) + '</td><td class="num">' + esc(money(l.principal)) + '</td><td class="num">' + esc(money(l.repaid)) + '</td>' +
      '<td class="num">' + esc(money(l.outstanding)) + '</td><td>' + statusBadgeLoan(l.status) + '</td></tr>'
    )).join('');
    $('#member-detail-loans').innerHTML = agg.loanCalcs.length
      ? '<table class="ledger"><thead><tr><th scope="col">Issued</th><th scope="col" class="num">Principal</th><th scope="col" class="num">Repaid</th><th scope="col" class="num">Outstanding</th><th scope="col">Status</th></tr></thead><tbody>' + loanRows + '</tbody></table>'
      : '<div class="empty-state">No loans yet for this member.</div>';
  }

  function scoreGaugeHTML(score) {
    const rows = [
      ['Payment history', score.breakdown.paymentHistory, normalizedWeights().paymentHistory],
      ['Credit utilisation', score.breakdown.creditUtilization, normalizedWeights().creditUtilization],
      ['Length of membership', score.breakdown.lengthOfMembership, normalizedWeights().lengthOfMembership],
      ['Qualitative', score.breakdown.qualitative, normalizedWeights().qualitative]
    ];
    return (
      '<div class="score-wrap">' +
        '<div class="score-dial" style="border-color:' + tierColor(score.tier) + '"><span class="num">' + score.score + '</span><span class="lbl">' + esc(score.tier) + '</span></div>' +
        '<div class="score-bars">' +
          rows.map(r => {
            const pct = r[2] > 0 ? Math.round((r[1] / r[2]) * 100) : 0;
            return '<div class="score-bar-row"><span>' + esc(r[0]) + '</span><span class="score-bar-track"><span class="score-bar-fill" style="width:' + Math.min(100, Math.max(0, pct)) + '%"></span></span><span class="numeric">' + pct + '%</span></div>';
          }).join('') +
        '</div>' +
      '</div>'
    );
  }

  function tierColor(tier) {
    if (tier === 'Excellent') return '#2F5D3A';
    if (tier === 'Good') return '#B9872F';
    if (tier === 'Fair') return '#A6431F';
    return '#A23B3B';
  }

  // ---------------- Meetings ----------------
  function renderMeetings() {
    $('#meetings-tbody').innerHTML = State.meetings.slice().reverse().map(mt => {
      const counts = { present: 0, apology: 0, absent: 0, late: 0 };
      Object.values(mt.attendance || {}).forEach(v => { if (counts[v] !== undefined) counts[v]++; });
      return '<tr><td>' + fmtDate(mt.date) + '</td><td class="num">' + counts.present + '</td><td class="num">' + counts.apology + '</td>' +
        '<td class="num">' + counts.absent + '</td><td class="num">' + counts.late + '</td>' +
        '<td><button class="btn btn-small btn-danger" data-action="remove-meeting" data-id="' + esc(mt.id) + '">Remove</button></td></tr>';
    }).join('') || '<tr><td colspan="6"><div class="empty-state">No meetings recorded yet.</div></td></tr>';
  }

  // ---------------- Contributions ----------------
  function renderContributions() {
    const rows = State.contributions.slice().sort((a, b) => b.date.localeCompare(a.date));
    $('#contributions-tbody').innerHTML = rows.map(c => {
      const m = memberById(c.memberId);
      return '<tr><td>' + fmtDate(c.date) + '</td><td>' + esc(m ? m.name : 'Unknown member') + '</td><td class="num">' + esc(money(c.amount)) + '</td></tr>';
    }).join('') || '<tr><td colspan="3"><div class="empty-state">No contributions recorded yet.</div></td></tr>';
  }

  // ---------------- Loans ----------------
  function statusBadgeLoan(status) {
    if (status === 'completed') return '<span class="badge badge-ok">Completed</span>';
    if (status === 'overdue') return '<span class="badge badge-danger">Overdue</span>';
    return '<span class="badge badge-warn">Active</span>';
  }

  function renderLoansTableRows(loanCalcs, compact) {
    const rows = loanCalcs.map(l => {
      const m = memberById(l.memberId);
      return '<tr><td>' + esc(m ? m.name : 'Unknown') + '</td><td>' + fmtDate(l.issuedOn) + '</td>' +
        '<td class="num">' + esc(money(l.principal)) + '</td><td class="num">' + esc(money(l.repaid)) + '</td>' +
        '<td class="num">' + esc(money(l.outstanding)) + '</td><td>' + statusBadgeLoan(l.status) + '</td>' +
        (compact ? '<td></td>' : '<td>' + (l.status !== 'completed' ? '<button class="btn btn-small btn-primary" data-action="open-repay-loan" data-id="' + esc(l.id) + '">Record repayment</button>' : '—') + '</td>') +
      '</tr>';
    }).join('');
    return '<table class="ledger"><thead><tr><th scope="col">Member</th><th scope="col">Issued</th><th scope="col" class="num">Principal</th><th scope="col" class="num">Repaid</th><th scope="col" class="num">Outstanding</th><th scope="col">Status</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead><tbody>' + rows + '</tbody></table>';
  }

  function renderLoans() {
    const t = groupTotals();
    $('#loans-tbody').innerHTML = t.loanCalcs.length ? t.loanCalcs.map(l => {
      const m = memberById(l.memberId);
      return '<tr><td>' + esc(m ? m.name : 'Unknown') + '</td><td>' + fmtDate(l.issuedOn) + '</td>' +
        '<td class="num">' + esc(money(l.principal)) + '</td><td class="num">' + esc(money(l.repaid)) + '</td>' +
        '<td class="num">' + esc(money(l.outstanding)) + '</td><td>' + statusBadgeLoan(l.status) + '</td>' +
        '<td>' + (l.status !== 'completed' ? '<button class="btn btn-small btn-primary" data-action="open-repay-loan" data-id="' + esc(l.id) + '">Record repayment</button>' : '<span class="stamp">Cleared</span>') + '</td></tr>';
    }).join('') : '<tr><td colspan="7"><div class="empty-state">No loans issued yet.</div></td></tr>';
  }

  // ---------------- Scoring ----------------
  function renderScoring() {
    $('#scoring-tbody').innerHTML = State.members.map(m => {
      const s = memberScore(m.id);
      return '<tr><td><a href="#" data-action="view-member" data-id="' + esc(m.id) + '">' + esc(m.name) + '</a></td>' +
        '<td class="num">' + s.score + '</td><td>' + esc(s.tier) + '</td>' +
        '<td><button class="btn btn-small" data-action="view-member" data-id="' + esc(m.id) + '">View breakdown</button></td></tr>';
    }).join('') || '<tr><td colspan="4"><div class="empty-state">No members yet.</div></td></tr>';
  }

  // ---------------- Rules ----------------
  function renderRulesForm() {
    const g = State.group;
    const f = $('#rules-form');
    f.name.value = g.name;
    f.currency.value = g.currency;
    f.maxMembers.value = g.maxMembers;
    f.meetingDay.value = g.meetingDay;
    f.shareValue.value = g.shareValue;
    f.contributionAmount.value = g.contributionAmount;
    f.lateFine.value = g.lateFine;
    f.absentFine.value = g.absentFine;
    f.apologyFee.value = g.apologyFee;
    f.welfareContribution.value = g.welfareContribution;
    f.loanGraceMonths.value = g.loanGraceMonths;
    f.loanGraceMonthlyRatePct.value = round2(g.loanGraceMonthlyRate * 100);
    f.loanPostGraceRatePct.value = round2(g.loanPostGraceRate * 100);
    f.minMonthlyRepaymentPct.value = round2(g.minMonthlyRepaymentPct * 100);
    f.wPayment.value = round2(g.scoringWeights.paymentHistory * 100);
    f.wUtilization.value = round2(g.scoringWeights.creditUtilization * 100);
    f.wLength.value = round2(g.scoringWeights.lengthOfMembership * 100);
    f.wQualitative.value = round2(g.scoringWeights.qualitative * 100);
    updateWeightsHint();
  }

  function updateWeightsHint() {
    const f = $('#rules-form');
    const sum = [f.wPayment, f.wUtilization, f.wLength, f.wQualitative].reduce((s, el) => s + (Number(el.value) || 0), 0);
    const hint = $('#weights-sum-hint');
    hint.textContent = 'These four must add up to 100%. Current total: ' + round2(sum) + '%.';
    hint.style.color = Math.abs(sum - 100) < 0.01 ? '' : 'var(--danger)';
  }

  // ---------------- Reports ----------------
  function renderReports() {
    const t = groupTotals();
    $('#statement-body').innerHTML =
      '<p><strong>' + esc(State.group.name) + '</strong> — statement generated ' + fmtDate(todayISO()) + '</p>' +
      '<div class="stat-grid">' +
        statCardHTML('Total contributions', money(t.totalContributions)) +
        statCardHTML('Total fines', money(t.totalFines)) +
        statCardHTML('Total loans issued', money(t.totalPrincipalIssued)) +
        statCardHTML('Loans outstanding', money(t.totalOutstanding)) +
        statCardHTML('Active members', String(t.activeMembers)) +
        statCardHTML('Average credit score', t.avgScore == null ? '—' : String(t.avgScore)) +
      '</div>';
  }
  function statCardHTML(label, value) {
    return '<div class="stat-card"><div class="stat-label">' + esc(label) + '</div><div class="stat-value">' + esc(value) + '</div></div>';
  }

  // ---------------- Modals ----------------
  function openModal(id) {
    const dlg = $('#' + id);
    if (dlg && typeof dlg.showModal === 'function') dlg.showModal();
  }
  function closeModal(dlg) {
    if (dlg && typeof dlg.close === 'function') dlg.close();
  }

  function populateMemberSelect(select) {
    select.innerHTML = State.members.filter(m => m.status === 'active').map(m => '<option value="' + esc(m.id) + '">' + esc(m.name) + '</option>').join('');
  }

  function markInvalid(fieldEl, message) {
    const wrap = fieldEl.closest('.field') || fieldEl.parentElement;
    wrap.classList.add('invalid');
    fieldEl.setAttribute('aria-invalid', 'true');
    let err = wrap.querySelector('.field-error');
    if (!err) {
      err = document.createElement('div');
      err.className = 'field-error';
      err.id = err.id || (fieldEl.id ? fieldEl.id + '-error' : uid('err'));
      wrap.appendChild(err);
    }
    err.textContent = message;
    fieldEl.setAttribute('aria-describedby', err.id);
  }
  function clearInvalid(formEl) {
    $all('.field.invalid', formEl).forEach(f => {
      f.classList.remove('invalid');
      $all('[aria-invalid]', f).forEach(el => el.removeAttribute('aria-invalid'));
    });
  }

  // ---------------- Event wiring ----------------
  function wireNav() {
    $all('.nav-btn').forEach(btn => btn.addEventListener('click', () => showView(btn.dataset.view)));
  }

  function wireGlobalClicks() {
    document.addEventListener('click', function (e) {
      const actionEl = e.target.closest('[data-action]');
      if (!actionEl) return;
      const action = actionEl.dataset.action;

      if (action === 'open-add-member') { $('#am-joined').value = todayISO(); openModal('modal-add-member'); }
      else if (action === 'open-quick-contribution') { populateMemberSelect($('#qc-member')); $('#qc-date').value = todayISO(); openModal('modal-quick-contribution'); }
      else if (action === 'open-issue-loan') { populateMemberSelect($('#il-member')); $('#il-date') ; $('#il-date') ; $('#il-principal').value=''; $('#il-schedule-preview').textContent=''; $('#form-issue-loan').issuedOn.value = todayISO(); openModal('modal-issue-loan'); }
      else if (action === 'open-add-meeting') { $('#mt-date').value = todayISO(); buildAttendanceList(); openModal('modal-add-meeting'); }
      else if (action === 'open-repay-loan') { $('#rl-loan-id').value = actionEl.dataset.id; $('#rl-date').value = todayISO(); $('#rl-amount').value=''; $('#rl-note').value=''; openModal('modal-repay-loan'); }
      else if (action === 'close-modal') { closeModal(actionEl.closest('dialog')); }
      else if (action === 'view-member') { e.preventDefault(); showView('member-detail', { memberId: actionEl.dataset.id }); }
      else if (action === 'back-to-members') { showView('members'); }
      else if (action === 'remove-member') {
        e.preventDefault();
        if (confirm('Remove this member? Their historical contributions and loans stay on record, but they will disappear from the active roster.')) {
          const mm = memberById(actionEl.dataset.id);
          if (mm) mm.status = 'removed';
          persist(true);
          renderMembers();
        }
      }
      else if (action === 'remove-meeting') {
        if (confirm('Remove this meeting record? This also removes its effect on attendance-based credit scores.')) {
          State.meetings = State.meetings.filter(mt => mt.id !== actionEl.dataset.id);
          persist(true);
          renderMeetings();
        }
      }
      else if (action === 'reset-demo-data') {
        if (confirm('This replaces everything with the original demo dataset. This cannot be undone. Continue?')) {
          TBStorage.reset();
          State = deepClone(TBSeedData);
          persist(false);
          toast('Demo data restored.', 'success');
          showView(CurrentView);
        }
      }
      else if (action === 'export-json') { downloadFile(State.group.name.replace(/\s+/g, '_') + '_backup.json', TBStorage.exportJSON(State), 'application/json'); }
      else if (action === 'export-csv') { downloadFile(State.group.name.replace(/\s+/g, '_') + '_contributions.csv', contributionsCSV(), 'text/csv'); }
      else if (action === 'print-statement') { window.print(); }
    });
  }

  function contributionsCSV() {
    const header = 'Date,Member,Amount\n';
    const rows = State.contributions.slice().sort((a, b) => a.date.localeCompare(b.date)).map(c => {
      const m = memberById(c.memberId);
      return [c.date, '"' + (m ? m.name.replace(/"/g, '""') : 'Unknown') + '"', c.amount].join(',');
    });
    return header + rows.join('\n');
  }

  function downloadFile(filename, content, mime) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    toast('Downloaded ' + filename, 'success');
  }

  function buildAttendanceList() {
    const wrap = $('#mt-attendance-list');
    wrap.innerHTML = '<fieldset><legend>Attendance</legend>' + State.members.filter(m => m.status === 'active').map(m => (
      '<div class="field" style="display:flex;align-items:center;gap:0.6em;">' +
        '<label style="flex:1;margin:0;" for="att-' + esc(m.id) + '">' + esc(m.name) + '</label>' +
        '<select id="att-' + esc(m.id) + '" data-member="' + esc(m.id) + '" style="width:auto;">' +
          '<option value="present">Present</option><option value="late">Late</option><option value="apology">Apology</option><option value="absent">Absent</option>' +
        '</select>' +
      '</div>'
    )).join('') + '</fieldset>';
  }

  function wireForms() {
    // Add member
    $('#form-add-member').addEventListener('submit', function (e) {
      e.preventDefault();
      const f = e.target;
      clearInvalid(f);
      let valid = true;
      if (!f.name.value.trim()) { markInvalid(f.name, 'Enter a name.'); valid = false; }
      if (!(Number(f.shares.value) >= 1)) { markInvalid(f.shares, 'Enter at least 1 share.'); valid = false; }
      if (!f.joinedOn.value) { markInvalid(f.joinedOn, 'Pick a join date.'); valid = false; }
      if (!valid) return;
      const member = { id: uid('m'), name: f.name.value.trim(), role: f.role.value, shares: Number(f.shares.value), joinedOn: f.joinedOn.value, phone: f.phone.value.trim(), status: 'active' };
      State.members.push(member);
      persist(true);
      toast('Added ' + member.name + '.', 'success');
      f.reset();
      closeModal(f.closest('dialog'));
      renderMembers();
      if (CurrentView === 'dashboard') renderDashboard();
    });

    // Quick contribution
    $('#form-quick-contribution').addEventListener('submit', function (e) {
      e.preventDefault();
      const f = e.target;
      clearInvalid(f);
      let valid = true;
      if (!f.memberId.value) { markInvalid(f.memberId, 'Choose a member.'); valid = false; }
      if (!(Number(f.amount.value) > 0)) { markInvalid(f.amount, 'Enter an amount greater than zero.'); valid = false; }
      if (!f.date.value) { markInvalid(f.date, 'Pick a date.'); valid = false; }
      if (!valid) return;
      State.contributions.push({ id: uid('c'), memberId: f.memberId.value, amount: Number(f.amount.value), date: f.date.value });
      persist(true);
      toast('Contribution recorded.', 'success');
      f.reset();
      closeModal(f.closest('dialog'));
      render(CurrentView);
    });

    // Issue loan — live schedule preview
    ['il-principal'].forEach(id => {
      $('#' + id).addEventListener('input', updateLoanPreview);
    });
    function updateLoanPreview() {
      const principal = Number($('#il-principal').value);
      const preview = $('#il-schedule-preview');
      if (!(principal > 0)) { preview.textContent = ''; return; }
      const r = groupRules();
      try {
        const sched = TBLogic.buildLoanSchedule(principal, r.graceMonths, r.graceMonthlyRate, r.postGraceRate, r.minRepaymentPct);
        preview.textContent = 'Estimated total interest ' + money(sched.totalInterest) + ' → total repayable ' + money(sched.totalRepayable) + ' over ' + r.graceMonths + ' months plus a final charge if unpaid.';
      } catch (err) {
        preview.textContent = 'Could not calculate a preview: ' + err.message;
      }
    }

    $('#form-issue-loan').addEventListener('submit', function (e) {
      e.preventDefault();
      const f = e.target;
      clearInvalid(f);
      let valid = true;
      if (!f.memberId.value) { markInvalid(f.memberId, 'Choose a member.'); valid = false; }
      if (!(Number(f.principal.value) > 0)) { markInvalid(f.principal, 'Enter a loan amount greater than zero.'); valid = false; }
      if (!f.issuedOn.value) { markInvalid(f.issuedOn, 'Pick an issue date.'); valid = false; }
      if (!valid) return;
      State.loans.push({ id: uid('l'), memberId: f.memberId.value, principal: Number(f.principal.value), issuedOn: f.issuedOn.value, status: 'active', repayments: [] });
      persist(true);
      toast('Loan issued.', 'success');
      f.reset();
      closeModal(f.closest('dialog'));
      render(CurrentView);
    });

    // Repay loan
    $('#form-repay-loan').addEventListener('submit', function (e) {
      e.preventDefault();
      const f = e.target;
      clearInvalid(f);
      let valid = true;
      const loan = State.loans.find(l => l.id === f.loanId.value);
      if (!loan) { toast('That loan could not be found.', 'error'); closeModal(f.closest('dialog')); return; }
      if (!(Number(f.amount.value) > 0)) { markInvalid(f.amount, 'Enter an amount greater than zero.'); valid = false; }
      if (!f.date.value) { markInvalid(f.date, 'Pick a date.'); valid = false; }
      if (!valid) return;
      loan.repayments = loan.repayments || [];
      loan.repayments.push({ date: f.date.value, amount: Number(f.amount.value), note: f.note.value.trim() });
      persist(true);
      toast('Repayment recorded.', 'success');
      f.reset();
      closeModal(f.closest('dialog'));
      render(CurrentView);
    });

    // Add meeting
    $('#form-add-meeting').addEventListener('submit', function (e) {
      e.preventDefault();
      const f = e.target;
      clearInvalid(f);
      if (!f.date.value) { markInvalid(f.date, 'Pick a date.'); return; }
      const attendance = {};
      $all('#mt-attendance-list select').forEach(sel => { attendance[sel.dataset.member] = sel.value; });
      State.meetings.push({ id: uid('meet'), date: f.date.value, attendance: attendance });
      persist(true);
      toast('Meeting recorded.', 'success');
      f.reset();
      closeModal(f.closest('dialog'));
      render(CurrentView);
    });

    // Rules form
    $('#rules-form').addEventListener('input', function (e) {
      if (['wPayment', 'wUtilization', 'wLength', 'wQualitative'].includes(e.target.name)) updateWeightsHint();
    });
    $('#rules-form').addEventListener('submit', function (e) {
      e.preventDefault();
      const f = e.target;
      const sum = [f.wPayment, f.wUtilization, f.wLength, f.wQualitative].reduce((s, el) => s + (Number(el.value) || 0), 0);
      if (Math.abs(sum - 100) > 0.01) {
        toast('Credit score weights must add up to 100% before saving (currently ' + round2(sum) + '%).', 'error');
        return;
      }
      const g = State.group;
      g.name = f.name.value.trim() || g.name;
      g.currency = f.currency.value.trim().toUpperCase() || g.currency;
      g.maxMembers = Number(f.maxMembers.value) || g.maxMembers;
      g.meetingDay = f.meetingDay.value.trim();
      g.shareValue = Number(f.shareValue.value) || 0;
      g.contributionAmount = Number(f.contributionAmount.value) || 0;
      g.lateFine = Number(f.lateFine.value) || 0;
      g.absentFine = Number(f.absentFine.value) || 0;
      g.apologyFee = Number(f.apologyFee.value) || 0;
      g.welfareContribution = Number(f.welfareContribution.value) || 0;
      g.loanGraceMonths = Math.max(1, Number(f.loanGraceMonths.value) || 1);
      g.loanGraceMonthlyRate = (Number(f.loanGraceMonthlyRatePct.value) || 0) / 100;
      g.loanPostGraceRate = (Number(f.loanPostGraceRatePct.value) || 0) / 100;
      g.minMonthlyRepaymentPct = (Number(f.minMonthlyRepaymentPct.value) || 0) / 100;
      g.scoringWeights = {
        paymentHistory: (Number(f.wPayment.value) || 0) / 100,
        creditUtilization: (Number(f.wUtilization.value) || 0) / 100,
        lengthOfMembership: (Number(f.wLength.value) || 0) / 100,
        qualitative: (Number(f.wQualitative.value) || 0) / 100
      };
      persist(true);
      toast('Group setup saved.', 'success');
      renderMasthead();
    });

    // Import
    $('#import-file').addEventListener('change', function (e) {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = function () {
        try {
          const imported = TBStorage.importJSON(reader.result);
          State = imported;
          persist(false);
          toast('Backup imported.', 'success');
          showView(CurrentView);
        } catch (err) {
          toast('Import failed: ' + err.message, 'error');
        }
      };
      reader.onerror = function () { toast('Could not read that file.', 'error'); };
      reader.readAsText(file);
      e.target.value = '';
    });
  }

  // ---------------- Init ----------------
  function init() {
    wireNav();
    wireGlobalClicks();
    wireForms();
    showView('dashboard', null, false);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  // Expose for QA / tests
  window.TBApp = {
    get state() { return State; },
    set state(v) { State = v; },
    showView, render, memberAggregates, memberScore, groupTotals, monthlySeries,
    loanTotals, money, fmtDate, persist
  };
})();
