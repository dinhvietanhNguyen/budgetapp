import * as store from './store.js';
import * as sync from './sync.js';

store.init();

const $ = sel => document.querySelector(sel);
const view = $('#view');
const sheet = $('#sheet');

const TYPES = {
  expense: { label: 'Expense', sign: -1, cls: 'expense' },
  income: { label: 'Income', sign: 1, cls: 'income' },
  saving: { label: 'Save', sign: -1, cls: 'saving' },
  withdraw: { label: 'Withdraw', sign: 1, cls: 'saving' },
  transfer: { label: 'Transfer', sign: 0, cls: 'transfer' },
};
const ACCOUNT_TYPES = {
  chequing: { label: 'Chequing', emoji: '🏦' },
  savings: { label: 'Savings account', emoji: '💰' },
  credit: { label: 'Credit card', emoji: '💳' },
  cash: { label: 'Cash', emoji: '💵' },
  other: { label: 'Other', emoji: '👛' },
};
const CAD = new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' });

const ui = { tab: 'home', month: monthKey(new Date()), txFilter: 'all', person: '', account: '', day: null };

// ---------- helpers ----------
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function monthKey(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; }
function today() { const d = new Date(); return `${monthKey(d)}-${String(d.getDate()).padStart(2, '0')}`; }
function shiftMonth(key, delta) {
  const [y, m] = key.split('-').map(Number);
  return monthKey(new Date(y, m - 1 + delta, 1));
}
function monthLabel(key) {
  const [y, m] = key.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}
function dayLabel(date) {
  if (date === today()) return 'Today';
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
}
function money(n) { return CAD.format(n || 0); }
function parseAmount(s) {
  const n = parseFloat(String(s).replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN;
}
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove('show'), 2200);
}
function sum(arr, f = x => x.amount) { return arr.reduce((a, x) => a + (Number(f(x)) || 0), 0); }

// ---------- derived numbers ----------
function allTx() {
  return store.list('tx').sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.createdAt || 0) - (a.createdAt || 0));
}
function totals(txs) {
  const by = t => txs.filter(x => x.type === t);
  const income = sum(by('income')), expense = sum(by('expense'));
  const saved = sum(by('saving')) - sum(by('withdraw'));
  return { income, expense, saved };
}
function catMap() { return Object.fromEntries(store.list('cat').map(c => [c.id, c])); }
function goalMap() { return Object.fromEntries(store.list('goal').map(g => [g.id, g])); }
function people() { return store.list('member').sort((a, b) => a.name.localeCompare(b.name)); }
function personMap() { return Object.fromEntries(people().map(p => [p.id, p])); }
function personName(id) { const p = store.get(id); return p ? `${p.emoji || '🙂'} ${p.name}` : ''; }
function accounts() { return store.list('account').sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.name.localeCompare(b.name)); }
function accountMap() { return Object.fromEntries(accounts().map(a => [a.id, a])); }
function accountLabel(a) { return a ? `${a.emoji || ACCOUNT_TYPES[a.type]?.emoji || '🏦'} ${a.name}` : ''; }
// Balance = starting balance + income in − expenses out ± transfers. ("Save" only earmarks money, it stays in the account.)
function accountBalance(id, txs) {
  const a = store.get(id);
  let bal = Number(a?.startBalance) || 0;
  for (const t of txs) {
    if (t.type === 'income' && t.accountId === id) bal += t.amount;
    else if (t.type === 'expense' && t.accountId === id) bal -= t.amount;
    else if (t.type === 'transfer') {
      if (t.accountId === id) bal -= t.amount;
      if (t.toAccountId === id) bal += t.amount;
    }
  }
  return Math.round(bal * 100) / 100;
}
function startingTotal() { return sum(accounts(), a => a.startBalance); }
function matchesAccount(t, id) {
  return id === 'none' ? !t.accountId : (t.accountId === id || t.toAccountId === id);
}

function goalSaved(goalId, txs) {
  return sum(txs.filter(t => t.goalId === goalId && t.type === 'saving')) - sum(txs.filter(t => t.goalId === goalId && t.type === 'withdraw'));
}

// ---------- rendering ----------
function render() {
  document.querySelectorAll('.tabbar button').forEach(b => b.classList.toggle('active', b.dataset.tab === ui.tab));
  const titles = { home: 'Budget', tx: 'History', cats: 'Budget plan', goals: 'Savings', settings: 'Settings' };
  $('#title').textContent = titles[ui.tab];
  $('#fab').style.display = ui.tab === 'settings' ? 'none' : '';
  ({ home: renderHome, tx: renderHistory, cats: renderCats, goals: renderGoals, settings: renderSettings })[ui.tab]();
}

function monthNav() {
  return `<div class="month-nav">
    <button data-month="-1" aria-label="Previous month">‹</button>
    <strong>${ui.month === monthKey(new Date()) ? 'This Month' : esc(monthLabel(ui.month))}</strong>
    <button data-month="1" aria-label="Next month">›</button>
  </div>`;
}

// Row: category (or savings goal) as the title, note + person underneath,
// amount on the right with the time (in History) or the day (elsewhere) under it.
function txRow(t, cats, goals, { showTime = false } = {}) {
  const type = TYPES[t.type] || TYPES.expense;
  const accs = accountMap();
  let icon, title, extra = '';
  if (t.type === 'transfer') {
    icon = '🔁';
    title = 'Transfer';
    extra = `${accs[t.accountId]?.name || '?'} → ${accs[t.toAccountId]?.name || '?'}`;
  } else if (t.type === 'expense' || t.type === 'income') {
    const c = cats[t.categoryId];
    icon = c?.emoji || (t.type === 'income' ? '💵' : '📦');
    title = c?.name || 'Uncategorized';
  } else {
    const g = goals[t.goalId];
    icon = t.type === 'saving' ? '🐷' : '↩️';
    title = g ? `${t.type === 'saving' ? 'To' : 'From'} ${g.name}` : (t.type === 'saving' ? 'Moved to savings' : 'Taken from savings');
  }
  const sub = [extra, t.note, personName(t.memberId)].filter(Boolean).join(' · ');
  const time = showTime
    ? (t.createdAt ? new Date(t.createdAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : '')
    : dayLabel(t.date);
  const acc = t.type !== 'transfer' && accs[t.accountId];
  const when = [time, acc ? accountLabel(acc) : ''].filter(Boolean).join(' · ');
  const sign = type.sign > 0 ? '+' : type.sign < 0 ? '−' : '';
  return `<li data-tx="${esc(t.id)}">
    <div class="ico">${esc(icon)}</div>
    <div class="main"><div class="t">${esc(title)}</div>${sub ? `<div class="s">${esc(sub)}</div>` : ''}</div>
    <div class="right"><div class="amt ${type.cls}">${sign}${esc(money(t.amount))}</div>${when ? `<div class="when">${esc(when)}</div>` : ''}</div>
  </li>`;
}

function budgetBar(spent, budget) {
  if (!budget) return '';
  const pct = Math.min(100, (spent / budget) * 100);
  const cls = spent > budget ? 'over' : pct >= 85 ? 'near' : '';
  return `<div class="bar ${cls}"><i style="width:${pct.toFixed(1)}%"></i></div>`;
}

function renderHome() {
  const txs = allTx();
  const all = totals(txs);
  const total = startingTotal() + all.income - all.expense;
  const available = total - all.saved;
  const month = txs.filter(t => t.date?.startsWith(ui.month));
  const m = totals(month);
  const cats = catMap(), goals = goalMap();
  const expenseCats = Object.values(cats).filter(c => c.type !== 'income');
  const budgetTotal = sum(expenseCats, c => c.budget);
  const left = budgetTotal ? budgetTotal - m.expense : m.income - m.expense - m.saved;

  const byCat = expenseCats.map(c => ({ ...c, spent: sum(month.filter(t => t.type === 'expense' && t.categoryId === c.id)) }))
    .filter(c => c.spent > 0 || c.budget > 0).sort((a, b) => b.spent - a.spent);
  const uncategorized = sum(month.filter(t => t.type === 'expense' && !cats[t.categoryId]));

  view.innerHTML = `
    <section class="card hero">
      <div class="label">Total balance</div>
      <div class="big">${esc(money(total))}</div>
      <div class="row">
        <div><div class="l">Available</div><div class="v">${esc(money(available))}</div></div>
        <div><div class="l">Savings</div><div class="v">${esc(money(all.saved))}</div></div>
      </div>
    </section>

    ${accountsCard(txs)}

    ${monthNav()}
    <section class="card">
      <div class="stats">
        <div class="stat"><div class="v income">${esc(money(m.income))}</div><div class="l">Income</div></div>
        <div class="stat"><div class="v expense">${esc(money(m.expense))}</div><div class="l">Spent</div></div>
        <div class="stat"><div class="v saving">${esc(money(m.saved))}</div><div class="l">Saved</div></div>
      </div>
      <div style="margin-top:16px">
        <div class="setting-row" style="padding:0">
          <span class="muted small">${budgetTotal ? 'Left in budget' : 'Remaining this month'}</span>
          <strong class="${left < 0 ? 'expense' : ''}">${esc(money(left))}</strong>
        </div>
        ${budgetBar(m.expense, budgetTotal)}
        ${budgetTotal ? '' : '<div class="muted small" style="margin-top:6px">Tip: set monthly limits in the Budget tab.</div>'}
      </div>
    </section>

    <section class="card">
      <h2>Spending by category</h2>
      ${byCat.length || uncategorized ? `<ul class="list">${byCat.map(c => `
        <li data-cat="${esc(c.id)}">
          <div class="ico">${esc(c.emoji || '📦')}</div>
          <div class="main">
            <div class="t">${esc(c.name)}</div>
            <div class="s">${esc(money(c.spent))}${c.budget ? ` of ${esc(money(c.budget))}` : ''}</div>
            ${budgetBar(c.spent, c.budget)}
          </div>
        </li>`).join('')}
        ${uncategorized ? `<li><div class="ico">❔</div><div class="main"><div class="t">Uncategorized</div><div class="s">${esc(money(uncategorized))}</div></div></li>` : ''}
      </ul>` : '<div class="empty">No spending this month yet.</div>'}
    </section>

    ${byPersonCard(month)}

    <section class="card">
      <div class="setting-row" style="padding:0 0 4px"><h2 style="margin:0">Recent</h2><button class="link-btn" data-goto="tx">See all</button></div>
      ${txs.length ? `<ul class="list">${txs.slice(0, 5).map(t => txRow(t, cats, goals)).join('')}</ul>`
        : '<div class="empty">Tap <strong>+</strong> to add your first transaction.</div>'}
    </section>`;
}

function accountsCard(txs) {
  const list = accounts();
  return `<section class="card">
    <div class="setting-row" style="padding:0 0 4px"><h2 style="margin:0">Accounts</h2>
      <button class="link-btn" data-action="new-account">+ Add</button></div>
    ${list.length ? `<ul class="list">${list.map(a => {
      const bal = accountBalance(a.id, txs);
      const owed = a.type === 'credit';
      return `<li data-account="${esc(a.id)}">
        <div class="ico">${esc(a.emoji || ACCOUNT_TYPES[a.type]?.emoji || '🏦')}</div>
        <div class="main"><div class="t">${esc(a.name)}</div><div class="s">${esc(ACCOUNT_TYPES[a.type]?.label || 'Account')}</div></div>
        <div class="right">
          <div class="amt ${bal < 0 ? 'expense' : ''}">${esc(money(bal))}</div>
          ${owed ? `<div class="when">${bal < 0 ? `owed ${esc(money(-bal))}` : 'paid off'}</div>` : ''}
        </div>
      </li>`;
    }).join('')}</ul>`
      : '<div class="empty">Add your bank accounts, credit cards and cash to see a balance for each.</div>'}
  </section>`;
}

function byPersonCard(month) {
  const ps = people();
  if (!ps.length) return '';
  const rows = ps.map(p => {
    const mine = month.filter(t => t.memberId === p.id);
    return { p, spent: sum(mine.filter(t => t.type === 'expense')), earned: sum(mine.filter(t => t.type === 'income')), count: mine.length };
  });
  return `<section class="card">
    <h2>By person this month</h2>
    <ul class="list">${rows.map(r => `<li data-person="${esc(r.p.id)}">
      <div class="ico">${esc(r.p.emoji || '🙂')}</div>
      <div class="main"><div class="t">${esc(r.p.name)}</div><div class="s">${r.count} transaction${r.count === 1 ? '' : 's'}</div></div>
      <div style="text-align:right"><div class="amt expense">−${esc(money(r.spent))}</div>${r.earned ? `<div class="small income">+${esc(money(r.earned))}</div>` : ''}</div>
    </li>`).join('')}</ul>
  </section>`;
}

function peopleCard() {
  const ps = people();
  const me = store.getMeta('me') || '';
  return `<section class="card">
    <h2>People</h2>
    ${ps.length ? `<ul class="list">${ps.map(p => `<li data-member="${esc(p.id)}">
      <div class="ico">${esc(p.emoji || '🙂')}</div><div class="main"><div class="t">${esc(p.name)}</div></div>
      <span class="muted">›</span></li>`).join('')}</ul>
      <label class="field" style="margin-top:10px"><span>This device belongs to (used as default "Made by")</span>
        <select id="me"><option value="">— Ask each time —</option>${ps.map(p => `<option value="${esc(p.id)}" ${p.id === me ? 'selected' : ''}>${esc(p.emoji || '🙂')} ${esc(p.name)}</option>`).join('')}</select>
      </label>`
      : '<p class="muted small">Add the people who share this budget so every transaction shows who made it.</p>'}
    <button class="btn secondary" data-action="new-member">+ Add person</button>
  </section>`;
}

function renderHistory() {
  const cats = catMap(), goals = goalMap();
  let all = allTx();
  if (ui.person) all = all.filter(t => (t.memberId || 'none') === ui.person);
  const accList = accounts();
  const selAcc = ui.account && ui.account !== 'none' ? store.get(ui.account) : null;
  if (ui.account && ui.account !== 'none' && !selAcc) ui.account = '';
  const accBalance = selAcc ? accountBalance(selAcc.id, allTx()) : 0;
  if (ui.account) all = all.filter(t => matchesAccount(t, ui.account));
  const summary = totals(all.filter(t => t.date?.startsWith(ui.month))); // Income / Expense / Balance for the month
  if (ui.txFilter !== 'all') all = all.filter(t => ui.txFilter === 'saving' ? (t.type === 'saving' || t.type === 'withdraw') : t.type === ui.txFilter);
  if (ui.day && !ui.day.startsWith(ui.month)) ui.day = null;
  const txs = all.filter(t => ui.day ? t.date === ui.day : t.date?.startsWith(ui.month));
  const ps = people();
  const groups = {};
  for (const t of txs) (groups[t.date] ||= []).push(t);
  const filters = [['all', 'All'], ['expense', 'Expenses'], ['income', 'Income'], ['saving', 'Savings']];
  const balance = summary.income - summary.expense - summary.saved; // "Available": what's left after spending and saving

  view.innerHTML = `
    ${selAcc ? `<section class="card acc-banner">
      <div class="ico">${esc(selAcc.emoji || '🏦')}</div>
      <div class="main"><div class="t">${esc(selAcc.name)}</div><div class="s">Balance ${esc(money(accBalance))}</div></div>
      <button class="link-btn" data-edit-account="${esc(selAcc.id)}">Edit</button>
      <button class="link-btn" data-action="clear-account" aria-label="Show all accounts">✕</button>
    </section>` : ''}
    ${monthNav()}
    <section class="card cal">
      ${calendar(all)}
      <div class="cal-sum">
        <div><div class="l">Income</div><div class="v income">${esc(money(summary.income))}</div></div>
        <div class="mid"><div class="l">Expense</div><div class="v expense">${esc(money(summary.expense))}</div></div>
        <div class="end"><div class="l">Available</div><div class="v ${balance < 0 ? 'expense' : ''}">${esc(money(balance))}</div></div>
      </div>
    </section>
    <div class="seg">${filters.map(([v, l]) => `
      <label><input type="radio" name="txFilter" value="${v}" ${ui.txFilter === v ? 'checked' : ''}><span>${l}</span></label>`).join('')}
    </div>
    ${ps.length || accList.length ? `<div class="row2">
      ${accList.length ? `<label class="field"><select id="accountFilter">
        <option value="">All accounts</option>
        ${accList.map(a => `<option value="${esc(a.id)}" ${ui.account === a.id ? 'selected' : ''}>${esc(accountLabel(a))}</option>`).join('')}
        <option value="none" ${ui.account === 'none' ? 'selected' : ''}>No account</option>
      </select></label>` : ''}
      ${ps.length ? `<label class="field"><select id="personFilter">
        <option value="">Everyone</option>
        ${ps.map(p => `<option value="${esc(p.id)}" ${ui.person === p.id ? 'selected' : ''}>${esc(p.emoji || '🙂')} ${esc(p.name)}</option>`).join('')}
        <option value="none" ${ui.person === 'none' ? 'selected' : ''}>Not set</option>
      </select></label>` : ''}
    </div>` : ''}
    ${ui.day ? `<div class="setting-row" style="padding:0 4px 8px">
        <span class="muted small">Showing one day</span>
        <button class="link-btn" data-action="clear-day">Show whole month</button>
      </div>` : ''}
    ${txs.length ? Object.entries(groups).map(([date, list]) => {
      const out = sum(list.filter(t => t.type === 'expense'));
      const inc = sum(list.filter(t => t.type === 'income'));
      return `<section class="card day-card">
        <div class="day-top">
          <strong>${esc(longDay(date))}</strong>
          <span>${inc ? `<span class="tag income">IN</span> <b>${esc(money(inc))}</b>` : ''}${inc && out ? '&nbsp;&nbsp;' : ''}${out ? `<span class="tag expense">OUT</span> <b>${esc(money(out))}</b>` : ''}</span>
        </div>
        <ul class="list">${list.map(t => txRow(t, cats, goals, { showTime: true })).join('')}</ul>
      </section>`;
    }).join('')
      : `<section class="card"><div class="empty">${ui.day ? 'No transactions on this day.<br>Tap <strong>+</strong> to add one.' : 'No transactions in this month.'}</div></section>`}`;
}

function longDay(date) {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

// Amount inside a calendar tile: $205.91, $1,101, $12k
function cellMoney(n) {
  if (n >= 10000) return `$${Math.round(n / 1000)}k`;
  if (n >= 1000) return `$${Math.round(n).toLocaleString('en-CA')}`;
  return `$${n.toFixed(2)}`;
}

function calendar(txs) {
  const [y, m] = ui.month.split('-').map(Number);
  const first = new Date(y, m - 1, 1);
  const offset = (first.getDay() + 6) % 7; // weeks start on Monday
  const daysInMonth = new Date(y, m, 0).getDate();
  const cellCount = Math.ceil((offset + daysInMonth) / 7) * 7;
  const byDay = {};
  for (const t of txs) {
    const d = byDay[t.date] ||= { out: 0, inc: 0, other: 0 };
    if (t.type === 'expense') d.out += t.amount;
    else if (t.type === 'income') d.inc += t.amount;
    else d.other += 1;
  }
  const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  let cells = '';
  for (let i = 0; i < cellCount; i++) {
    const day = new Date(y, m - 1, 1 - offset + i); // includes faded days from the previous/next month
    const date = `${monthKey(day)}-${String(day.getDate()).padStart(2, '0')}`;
    const info = byDay[date];
    const cls = ['cal-day', date.startsWith(ui.month) ? '' : 'other', date === today() ? 'today' : '', date === ui.day ? 'selected' : ''].join(' ');
    cells += `<button class="${cls}" data-day="${date}" aria-label="${esc(dayLabel(date))}">
      <span class="n">${day.getDate()}</span>
      ${info?.inc ? `<span class="v income">${cellMoney(info.inc)}</span>` : ''}
      ${info?.out ? `<span class="v expense">${cellMoney(info.out)}</span>` : ''}
      ${info?.other && !info.inc && !info.out ? '<span class="v saving">•</span>' : ''}
    </button>`;
  }
  return `<div class="cal-grid">${weekdays.map(w => `<div class="cal-wd">${w}</div>`).join('')}${cells}</div>`;
}

function renderCats() {
  const month = allTx().filter(t => t.date?.startsWith(ui.month));
  const cats = store.list('cat').sort((a, b) => a.name.localeCompare(b.name));
  const exp = cats.filter(c => c.type !== 'income');
  const inc = cats.filter(c => c.type === 'income');
  const spentOf = c => sum(month.filter(t => t.type === 'expense' && t.categoryId === c.id));
  const earnedOf = c => sum(month.filter(t => t.type === 'income' && t.categoryId === c.id));
  const budgetTotal = sum(exp, c => c.budget);
  const spentTotal = sum(month.filter(t => t.type === 'expense'));

  view.innerHTML = `
    ${monthNav()}
    <section class="card">
      <div class="setting-row" style="padding:0"><span class="muted">Monthly budget</span><strong>${esc(money(budgetTotal))}</strong></div>
      <div class="setting-row" style="padding:4px 0 0"><span class="muted">Spent</span><strong class="expense">${esc(money(spentTotal))}</strong></div>
      ${budgetBar(spentTotal, budgetTotal)}
    </section>
    <section class="card">
      <h2>Expense categories</h2>
      <ul class="list">${exp.map(c => {
        const s = spentOf(c);
        return `<li data-cat="${esc(c.id)}">
          <div class="ico">${esc(c.emoji || '📦')}</div>
          <div class="main">
            <div class="t">${esc(c.name)}</div>
            <div class="s">${c.budget ? `${esc(money(s))} of ${esc(money(c.budget))} · ${esc(money(c.budget - s))} left` : `${esc(money(s))} spent · no limit`}</div>
            ${budgetBar(s, c.budget)}
          </div></li>`;
      }).join('')}</ul>
    </section>
    <section class="card">
      <h2>Income categories</h2>
      <ul class="list">${inc.map(c => `<li data-cat="${esc(c.id)}">
        <div class="ico">${esc(c.emoji || '💵')}</div>
        <div class="main"><div class="t">${esc(c.name)}</div></div>
        <div class="amt income">${esc(money(earnedOf(c)))}</div></li>`).join('')}</ul>
    </section>
    <button class="btn secondary" data-action="new-cat">+ Add category</button>`;
}

function renderGoals() {
  const txs = allTx();
  const { saved } = totals(txs);
  const goals = store.list('goal').sort((a, b) => a.name.localeCompare(b.name));
  const inGoals = sum(goals, g => goalSaved(g.id, txs));

  view.innerHTML = `
    <section class="card hero">
      <div class="label">Total savings</div>
      <div class="big">${esc(money(saved))}</div>
      <div class="row">
        <div><div class="l">In goals</div><div class="v">${esc(money(inGoals))}</div></div>
        <div><div class="l">General</div><div class="v">${esc(money(saved - inGoals))}</div></div>
      </div>
    </section>
    <section class="card">
      <h2>Goals</h2>
      ${goals.length ? `<ul class="list">${goals.map(g => {
        const s = goalSaved(g.id, txs);
        const pct = g.target ? Math.min(100, (s / g.target) * 100) : 0;
        return `<li data-goal="${esc(g.id)}">
          <div class="ico">${esc(g.emoji || '🎯')}</div>
          <div class="main">
            <div class="t">${esc(g.name)}</div>
            <div class="s">${esc(money(s))}${g.target ? ` of ${esc(money(g.target))} · ${pct.toFixed(0)}%` : ''}</div>
            ${g.target ? `<div class="bar"><i style="width:${pct.toFixed(1)}%"></i></div>` : ''}
          </div></li>`;
      }).join('')}</ul>` : '<div class="empty">No goals yet — e.g. "Emergency fund" or "Holiday".</div>'}
    </section>
    <div class="btn-row">
      <button class="btn secondary" data-action="new-goal">+ New goal</button>
      <button class="btn" data-action="save-money">Add to savings</button>
    </div>`;
}

function renderSettings() {
  const s = sync.getState();
  const cfg = sync.getConfig();
  const statusText = { local: 'Not syncing', syncing: 'Syncing…', synced: 'Synced', offline: 'Offline — will sync later', error: 'Sync error' }[s.status];

  let account;
  if (!cfg) {
    account = `
      <p class="muted small">To sync between devices, create a free Supabase project and paste its URL and anon key (see README).</p>
      <form id="cfgForm">
        <label class="field"><span>Supabase URL</span><input name="url" placeholder="https://xxxx.supabase.co" required autocomplete="off"></label>
        <label class="field"><span>Anon public key</span><input name="key" required autocomplete="off"></label>
        <button class="btn">Connect</button>
      </form>`;
  } else if (!s.email) {
    account = `
      <form id="authForm">
        <label class="field"><span>Email</span><input name="email" type="email" required autocomplete="email"></label>
        <label class="field"><span>Password</span><input name="password" type="password" minlength="6" required autocomplete="current-password"></label>
        <div class="btn-row">
          <button class="btn" name="mode" value="in">Sign in</button>
          <button class="btn secondary" name="mode" value="up">Create account</button>
        </div>
      </form>
      ${cfg.fromFile ? '' : '<button class="btn danger small" data-action="reset-cfg">Change Supabase project</button>'}`;
  } else {
    account = `
      <div class="setting-row"><span class="muted">Signed in as</span><strong>${esc(s.email)}</strong></div>
      <div class="setting-row"><span class="muted">Status</span><span class="${s.status === 'error' ? 'expense' : ''}">${esc(statusText)}</span></div>
      ${s.error ? `<div class="small expense">${esc(s.error)}</div>` : ''}
      <div class="setting-row"><span class="muted">Last sync</span><span>${s.lastSync ? esc(new Date(s.lastSync).toLocaleString()) : '—'}</span></div>
      <div class="btn-row">
        <button class="btn secondary" data-action="sync">Sync now</button>
        <button class="btn danger" data-action="signout">Sign out</button>
      </div>`;
  }

  const theme = window.budgetTheme?.get() || 'system';
  view.innerHTML = `
    <section class="card">
      <h2>Appearance</h2>
      <div class="seg" style="margin:0">${[['system', 'Automatic'], ['light', '☀️ Light'], ['dark', '🌙 Dark']].map(([v, l]) => `
        <label><input type="radio" name="theme" value="${v}" ${theme === v ? 'checked' : ''}><span>${l}</span></label>`).join('')}
      </div>
      <p class="muted small" style="margin:8px 0 0">Automatic follows your phone's setting. You can also tap ${window.budgetTheme?.isDark() ? '☀️' : '🌙'} at the top.</p>
    </section>
    ${peopleCard()}
    <section class="card"><h2>Sync account</h2>${account}</section>
    <section class="card">
      <h2>Backup</h2>
      <div class="btn-row">
        <button class="btn secondary" data-action="export">Export JSON</button>
        <button class="btn secondary" data-action="csv">Export CSV</button>
      </div>
      <button class="btn secondary" data-action="import">Import JSON</button>
      <input type="file" id="importFile" accept="application/json,.json" hidden>
    </section>
    <p class="muted small" style="text-align:center">On iPhone: open in Safari → Share → <strong>Add to Home Screen</strong>.</p>`;
}

// ---------- forms (bottom sheet) ----------
function openSheet(html, onSubmit, onAction) {
  sheet.innerHTML = html;
  const form = sheet.querySelector('form');
  form.addEventListener('submit', e => {
    e.preventDefault();
    const ok = onSubmit(new FormData(form), e.submitter);
    if (ok !== false) sheet.close();
  });
  form.addEventListener('click', e => {
    const a = e.target.closest('[data-sheet]');
    if (!a) return;
    e.preventDefault();
    if (a.dataset.sheet === 'cancel') sheet.close();
    else if (onAction && onAction(a.dataset.sheet, form) !== false) sheet.close();
  });
  sheet.showModal();
}
sheet.addEventListener('click', e => { if (e.target === sheet) sheet.close(); });

function catOptions(type, selected) {
  return store.list('cat').filter(c => (c.type === 'income') === (type === 'income'))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(c => `<option value="${esc(c.id)}" ${c.id === selected ? 'selected' : ''}>${esc(c.emoji)} ${esc(c.name)}</option>`).join('');
}
function goalOptions(selected) {
  return `<option value="">General savings</option>` + store.list('goal')
    .map(g => `<option value="${esc(g.id)}" ${g.id === selected ? 'selected' : ''}>${esc(g.emoji || '🎯')} ${esc(g.name)}</option>`).join('');
}

function memberOptions(selected) {
  return `<option value="">— Not set —</option>` + people()
    .map(p => `<option value="${esc(p.id)}" ${p.id === selected ? 'selected' : ''}>${esc(p.emoji || '🙂')} ${esc(p.name)}</option>`).join('')
    + `<option value="__new">➕ Add person…</option>`;
}

function openMemberForm(m = {}) {
  const isNew = !m.id;
  openSheet(`
    <form>
      <h3>${isNew ? 'Add person' : 'Edit person'}</h3>
      <div class="row2">
        <label class="field" style="flex:0 0 80px"><span>Icon</span><input name="emoji" maxlength="4" value="${esc(m.emoji || '🙂')}"></label>
        <label class="field"><span>Name</span><input name="name" required maxlength="30" value="${esc(m.name || '')}"></label>
      </div>
      <button class="btn">${isNew ? 'Add' : 'Save'}</button>
      ${isNew ? '' : '<button class="btn danger" data-sheet="delete">Remove person</button>'}
    </form>`,
    fd => {
      const id = store.save('member', { id: m.id, name: fd.get('name').trim(), emoji: fd.get('emoji').trim() || '🙂' });
      if (!store.getMeta('me')) store.setMeta('me', id);
      toast('Saved');
    },
    action => {
      if (action === 'delete' && confirm(`Remove ${m.name}? Their transactions will show no person.`)) {
        store.remove(m.id);
        if (store.getMeta('me') === m.id) store.setMeta('me', null);
        return true;
      }
      return false;
    });
}

function accountOptions(selected, { none = true } = {}) {
  return `<option value="">${none ? '— No account —' : '— Choose —'}</option>` + accounts()
    .map(a => `<option value="${esc(a.id)}" ${a.id === selected ? 'selected' : ''}>${esc(accountLabel(a))}</option>`).join('')
    + `<option value="__new">➕ Add account…</option>`;
}

// Quick add from inside the transaction form (full details can be edited later on Home → Accounts).
function quickAddAccount(select, keepSelected) {
  const name = (prompt('Account name (e.g. TD Chequing, Visa):') || '').trim();
  const id = name ? store.save('account', { name, type: 'chequing', emoji: '🏦', startBalance: 0, order: accounts().length }) : keepSelected;
  select.innerHTML = accountOptions(id, { none: select.name === 'accountId' });
  if (name) toast('Account added — set its balance later on Home');
}

function openTxForm(tx = {}) {
  const isNew = !tx.id;
  let type = tx.type || 'expense';
  const defAccount = isNew ? (tx.accountId ?? store.getMeta('lastAccount') ?? '') : tx.accountId;
  openSheet(`
    <form>
      <h3>${isNew ? 'New transaction' : 'Edit transaction'}</h3>
      <div class="seg seg-sm">${Object.entries(TYPES).map(([k, v]) => `
        <label><input type="radio" name="type" value="${k}" ${k === type ? 'checked' : ''}><span>${v.label}</span></label>`).join('')}
      </div>
      <label class="field"><span>Amount</span>
        <input class="amount" name="amount" inputmode="decimal" placeholder="0.00" required autocomplete="off"
          value="${tx.amount != null ? esc(tx.amount) : ''}"></label>
      <label class="field" id="catField"><span>Category</span><select name="categoryId"></select></label>
      <label class="field" id="goalField"><span>Savings goal</span><select name="goalId">${goalOptions(tx.goalId)}</select></label>
      <label class="field" id="accField"><span id="accLabel">Account</span><select name="accountId">${accountOptions(defAccount)}</select></label>
      <label class="field" id="toField"><span>To account</span><select name="toAccountId">${accountOptions(tx.toAccountId, { none: false })}</select></label>
      <div class="row2">
        <label class="field"><span>Made by</span><select name="memberId">${memberOptions(isNew ? (tx.memberId ?? store.getMeta('me')) : tx.memberId)}</select></label>
        <label class="field"><span>Date</span><input type="date" name="date" value="${esc(tx.date || today())}" required></label>
      </div>
      <label class="field"><span>Note</span><input name="note" maxlength="120" placeholder="Optional" value="${esc(tx.note || '')}"></label>
      <button class="btn">${isNew ? 'Add' : 'Save'}</button>
      ${isNew ? '' : '<button class="btn danger" data-sheet="delete">Delete</button>'}
    </form>`,
    fd => {
      const amount = parseAmount(fd.get('amount'));
      if (!(amount > 0)) { toast('Enter an amount above 0'); return false; }
      const t = fd.get('type');
      const rec = {
        id: tx.id, type: t, amount, date: fd.get('date') || today(),
        note: fd.get('note').trim(), createdAt: tx.createdAt || Date.now(),
        memberId: fd.get('memberId') || null,
      };
      const acc = fd.get('accountId') === '__new' ? null : (fd.get('accountId') || null);
      if (t === 'expense' || t === 'income') { rec.categoryId = fd.get('categoryId') || null; rec.accountId = acc; }
      else if (t === 'transfer') {
        rec.accountId = acc;
        rec.toAccountId = fd.get('toAccountId') || null;
        if (!rec.accountId || !rec.toAccountId || rec.toAccountId === '__new') { toast('Pick both accounts'); return false; }
        if (rec.accountId === rec.toAccountId) { toast('From and To must be different accounts'); return false; }
      } else rec.goalId = fd.get('goalId') || null;
      if (acc) store.setMeta('lastAccount', acc);
      store.save('tx', rec);
      toast(isNew ? 'Added' : 'Saved');
    },
    action => {
      if (action === 'delete' && confirm('Delete this transaction?')) { store.remove(tx.id); toast('Deleted'); return true; }
      return false;
    });

  const form = sheet.querySelector('form');
  const update = () => {
    type = form.type.value;
    const withCat = type === 'expense' || type === 'income';
    const isTransfer = type === 'transfer';
    form.querySelector('#catField').hidden = !withCat;
    form.querySelector('#goalField').hidden = withCat || isTransfer;
    form.querySelector('#accField').hidden = !(withCat || isTransfer);
    form.querySelector('#toField').hidden = !isTransfer;
    form.querySelector('#accLabel').textContent = isTransfer ? 'From account' : type === 'income' ? 'Received into' : 'Paid from';
    if (withCat) form.categoryId.innerHTML = catOptions(type, tx.categoryId);
  };
  form.querySelectorAll('input[name=type]').forEach(r => r.addEventListener('change', update));
  for (const sel of [form.accountId, form.toAccountId]) {
    let prev = sel.value;
    sel.addEventListener('change', () => {
      if (sel.value === '__new') quickAddAccount(sel, prev);
      prev = sel.value;
    });
  }
  form.memberId.addEventListener('change', () => {
    if (form.memberId.value !== '__new') return;
    const name = (prompt('Name of the person:') || '').trim();
    const id = name ? store.save('member', { name, emoji: '🙂' }) : '';
    if (id && !store.getMeta('me')) store.setMeta('me', id);
    form.memberId.innerHTML = memberOptions(id);
  });
  update();
  if (isNew) setTimeout(() => form.amount.focus(), 50);
}

function openAccountForm(acc = {}) {
  const isNew = !acc.id;
  const type = acc.type || 'chequing';
  const start = Number(acc.startBalance) || 0;
  openSheet(`
    <form>
      <h3>${isNew ? 'Add account' : 'Edit account'}</h3>
      <label class="field"><span>Type</span><select name="type">${Object.entries(ACCOUNT_TYPES)
        .map(([k, v]) => `<option value="${k}" ${k === type ? 'selected' : ''}>${v.emoji} ${v.label}</option>`).join('')}</select></label>
      <div class="row2">
        <label class="field" style="flex:0 0 80px"><span>Icon</span><input name="emoji" maxlength="4" value="${esc(acc.emoji || ACCOUNT_TYPES[type].emoji)}"></label>
        <label class="field"><span>Name</span><input name="name" required maxlength="30" placeholder="e.g. TD Chequing" value="${esc(acc.name || '')}"></label>
      </div>
      <label class="field"><span id="startLabel"></span>
        <input name="start" inputmode="decimal" placeholder="0.00" value="${start ? esc(Math.abs(start)) : ''}"></label>
      <p class="muted small" id="startHint" style="margin-top:-4px"></p>
      <button class="btn">${isNew ? 'Add' : 'Save'}</button>
      ${isNew ? '' : `<button class="btn secondary" data-sheet="history">See transactions</button>
        <button class="btn danger" data-sheet="delete">Delete account</button>`}
    </form>`,
    fd => {
      const t = fd.get('type');
      let startBalance = parseAmount(fd.get('start') || 0);
      if (!Number.isFinite(startBalance)) startBalance = 0;
      if (t === 'credit') startBalance = -Math.abs(startBalance); // money owed counts against your balance
      store.save('account', {
        id: acc.id, name: fd.get('name').trim(), type: t,
        emoji: fd.get('emoji').trim() || ACCOUNT_TYPES[t].emoji, startBalance,
        order: acc.order ?? accounts().length,
      });
      toast('Saved');
    },
    action => {
      if (action === 'history') { ui.account = acc.id; ui.tab = 'tx'; ui.day = null; return true; }
      if (action === 'delete' && confirm(`Delete "${acc.name}"? Its transactions stay, but won't belong to an account.`)) {
        store.remove(acc.id);
        if (ui.account === acc.id) ui.account = '';
        return true;
      }
      return false;
    });
  const form = sheet.querySelector('form');
  const update = () => {
    const credit = form.type.value === 'credit';
    form.querySelector('#startLabel').textContent = credit ? 'Amount owed right now' : (isNew ? 'Current balance' : 'Starting balance');
    form.querySelector('#startHint').textContent = credit
      ? 'Enter what you owe as a positive number. Card purchases add to it; transfers (payments) reduce it.'
      : 'What the account has right now, before the transactions you add here.';
    if (isNew) form.emoji.value = ACCOUNT_TYPES[form.type.value].emoji;
  };
  form.type.addEventListener('change', update);
  update();
}

function openCatForm(cat = {}) {
  const isNew = !cat.id;
  openSheet(`
    <form>
      <h3>${isNew ? 'New category' : 'Edit category'}</h3>
      <div class="seg">
        <label><input type="radio" name="type" value="expense" ${cat.type !== 'income' ? 'checked' : ''}><span>Expense</span></label>
        <label><input type="radio" name="type" value="income" ${cat.type === 'income' ? 'checked' : ''}><span>Income</span></label>
      </div>
      <div class="row2">
        <label class="field" style="flex:0 0 80px"><span>Icon</span><input name="emoji" maxlength="4" value="${esc(cat.emoji || '📦')}"></label>
        <label class="field"><span>Name</span><input name="name" required maxlength="40" value="${esc(cat.name || '')}"></label>
      </div>
      <label class="field"><span>Monthly limit (expense only, 0 = none)</span>
        <input name="budget" inputmode="decimal" value="${esc(cat.budget || '')}" placeholder="0"></label>
      <button class="btn">${isNew ? 'Add' : 'Save'}</button>
      ${isNew ? '' : '<button class="btn danger" data-sheet="delete">Delete category</button>'}
    </form>`,
    fd => {
      const budget = parseAmount(fd.get('budget') || 0);
      store.save('cat', {
        id: cat.id, name: fd.get('name').trim(), emoji: fd.get('emoji').trim() || '📦',
        type: fd.get('type'), budget: fd.get('type') === 'income' || !(budget > 0) ? 0 : budget,
      });
      toast('Saved');
    },
    action => {
      if (action === 'delete' && confirm(`Delete "${cat.name}"? Its transactions become Uncategorized.`)) { store.remove(cat.id); return true; }
      return false;
    });
}

function openGoalForm(goal = {}) {
  const isNew = !goal.id;
  openSheet(`
    <form>
      <h3>${isNew ? 'New savings goal' : 'Edit goal'}</h3>
      <div class="row2">
        <label class="field" style="flex:0 0 80px"><span>Icon</span><input name="emoji" maxlength="4" value="${esc(goal.emoji || '🎯')}"></label>
        <label class="field"><span>Name</span><input name="name" required maxlength="40" value="${esc(goal.name || '')}"></label>
      </div>
      <label class="field"><span>Target amount (optional)</span><input name="target" inputmode="decimal" value="${esc(goal.target || '')}"></label>
      <button class="btn">${isNew ? 'Create' : 'Save'}</button>
      ${isNew ? '' : `<button class="btn secondary" data-sheet="add">Add money to this goal</button>
        <button class="btn danger" data-sheet="delete">Delete goal</button>`}
    </form>`,
    fd => {
      const target = parseAmount(fd.get('target') || 0);
      store.save('goal', { id: goal.id, name: fd.get('name').trim(), emoji: fd.get('emoji').trim() || '🎯', target: target > 0 ? target : 0 });
      toast('Saved');
    },
    action => {
      if (action === 'add') { setTimeout(() => openTxForm({ type: 'saving', goalId: goal.id }), 0); return true; }
      if (action === 'delete' && confirm(`Delete goal "${goal.name}"? Money in it stays in general savings.`)) { store.remove(goal.id); return true; }
      return false;
    });
}

// ---------- backup ----------
function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function exportCsv() {
  const cats = catMap(), goals = goalMap();
  const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const ppl = personMap(), accs = accountMap();
  const rows = [['Date', 'Type', 'Amount (CAD)', 'Category', 'Goal', 'Account', 'To account', 'Made by', 'Note']].concat(allTx().map(t => [
    t.date, t.type, t.amount, cats[t.categoryId]?.name || '', goals[t.goalId]?.name || '',
    accs[t.accountId]?.name || '', accs[t.toAccountId]?.name || '', ppl[t.memberId]?.name || '', t.note || '',
  ]));
  download(`budget-${today()}.csv`, rows.map(r => r.map(q).join(',')).join('\n'), 'text/csv');
}

// ---------- events ----------
document.querySelector('.tabbar').addEventListener('click', e => {
  const b = e.target.closest('button[data-tab]');
  if (!b) return;
  ui.tab = b.dataset.tab;
  render();
  window.scrollTo(0, 0);
});
$('#fab').addEventListener('click', () => openTxForm(
  ui.tab === 'goals' ? { type: 'saving' } : ui.tab === 'tx' && ui.day ? { date: ui.day } : {}));
$('#syncBadge').addEventListener('click', () => { ui.tab = 'settings'; render(); });

function updateThemeBtn() {
  const dark = window.budgetTheme?.isDark();
  $('#themeBtn').textContent = dark ? '☀️' : '🌙';
  $('#themeBtn').setAttribute('aria-label', dark ? 'Switch to light mode' : 'Switch to dark mode');
}
$('#themeBtn').addEventListener('click', () => {
  window.budgetTheme.toggle();
  updateThemeBtn();
  if (ui.tab === 'settings') render();
});
window.matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', updateThemeBtn);
updateThemeBtn();

view.addEventListener('click', async e => {
  const el = e.target.closest('[data-day],[data-month],[data-tx],[data-cat],[data-goal],[data-member],[data-person],[data-account],[data-edit-account],[data-goto],[data-action]');
  if (!el) return;
  const d = el.dataset;
  if (d.account) { ui.account = d.account; ui.tab = 'tx'; ui.day = null; render(); window.scrollTo(0, 0); }
  else if (d.editAccount) openAccountForm(store.get(d.editAccount));
  else if (d.action === 'new-account') openAccountForm();
  else if (d.action === 'clear-account') { ui.account = ''; render(); }
  else if (d.day) {
    if (!d.day.startsWith(ui.month)) { ui.month = d.day.slice(0, 7); ui.day = d.day; } // tapped a faded day of another month
    else ui.day = ui.day === d.day ? null : d.day;
    render();
  }
  else if (d.action === 'clear-day') { ui.day = null; render(); }
  else if (d.month) { ui.month = shiftMonth(ui.month, Number(d.month)); ui.day = null; render(); }
  else if (d.member) openMemberForm(store.get(d.member));
  else if (d.person) { ui.person = d.person; ui.tab = 'tx'; render(); }
  else if (d.action === 'new-member') openMemberForm();
  else if (d.tx) openTxForm(store.get(d.tx));
  else if (d.cat) openCatForm(store.get(d.cat));
  else if (d.goal) openGoalForm(store.get(d.goal));
  else if (d.goto) { ui.tab = d.goto; render(); }
  else if (d.action === 'new-cat') openCatForm();
  else if (d.action === 'new-goal') openGoalForm();
  else if (d.action === 'save-money') openTxForm({ type: 'saving' });
  else if (d.action === 'sync') { await sync.syncNow(); toast(sync.getState().status === 'synced' ? 'Synced' : 'Sync problem — see status'); }
  else if (d.action === 'signout') { if (await sync.signOut()) toast('Signed out'); render(); }
  else if (d.action === 'reset-cfg') { store.setMeta('sbUrl', ''); store.setMeta('sbKey', ''); await sync.setConfig('', ''); render(); }
  else if (d.action === 'export') download(`budget-backup-${today()}.json`, JSON.stringify(store.exportAll(), null, 2), 'application/json');
  else if (d.action === 'csv') exportCsv();
  else if (d.action === 'import') $('#importFile').click();
});

view.addEventListener('change', async e => {
  if (e.target.id === 'me') { store.setMeta('me', e.target.value || null); toast('Saved'); }
  if (e.target.id === 'personFilter') { ui.person = e.target.value; render(); }
  if (e.target.id === 'accountFilter') { ui.account = e.target.value; render(); }
  if (e.target.name === 'theme') { window.budgetTheme.set(e.target.value); updateThemeBtn(); render(); }
  if (e.target.name === 'txFilter') { ui.txFilter = e.target.value; render(); }
  if (e.target.id === 'importFile' && e.target.files[0]) {
    try {
      const n = store.importAll(JSON.parse(await e.target.files[0].text()));
      toast(`Imported ${n} records`);
    } catch { toast('That file is not a valid backup'); }
  }
});

view.addEventListener('submit', async e => {
  e.preventDefault();
  const form = e.target;
  const fd = new FormData(form);
  const buttons = form.querySelectorAll('button');
  buttons.forEach(b => (b.disabled = true));
  try {
    if (form.id === 'cfgForm') {
      await sync.setConfig(fd.get('url'), fd.get('key'));
      toast('Connected — now sign in');
    } else if (form.id === 'authForm') {
      const email = fd.get('email').trim(), password = fd.get('password');
      if (e.submitter?.value === 'up') {
        const r = await sync.signUp(email, password);
        toast(r === 'confirm' ? 'Check your email, tap the link, then come back here and sign in' : 'Account created');
      } else {
        await sync.signIn(email, password);
        toast('Signed in');
      }
    }
  } catch (err) {
    toast(err.message || 'Something went wrong');
  } finally {
    buttons.forEach(b => (b.disabled = false));
    render();
  }
});

// ---------- sync badge ----------
sync.onStatus(s => {
  const b = $('#syncBadge');
  const map = {
    local: ['● Local', ''], syncing: ['↻ Syncing', ''], synced: ['✓ Synced', 'ok'],
    offline: ['○ Offline', ''], error: ['! Sync error', 'err'],
  };
  const [text, cls] = map[s.status];
  b.textContent = text;
  b.className = `sync-badge ${cls}`;
  if (ui.tab === 'settings' && !sheet.open && !view.contains(document.activeElement?.closest('form'))) render();
});

store.onChange(() => { if (!sheet.open) render(); else sheet.addEventListener('close', render, { once: true }); });
sheet.addEventListener('close', () => render());

render();
sync.init();

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(err => console.warn('SW registration failed', err));
}
