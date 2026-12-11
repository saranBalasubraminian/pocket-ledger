/* Pocket Ledger core logic: money parsing and formatting, monthly summaries, budgets, CSV.
   Money is always an integer number of minor units (paise, cents) so sums never drift.
   Pure functions, no DOM: used by the app (window.Ledger) and by the Node tests. */
(function (root) {
  'use strict';

  const CATEGORIES = [
    { id: 'food', name: 'Food', icon: '🍔', color: '#ffe14d' },
    { id: 'transport', name: 'Travel', icon: '🚌', color: '#2de2ff' },
    { id: 'shopping', name: 'Shopping', icon: '🛍️', color: '#ff3fa4' },
    { id: 'fun', name: 'Fun', icon: '🎮', color: '#a66bff' },
    { id: 'study', name: 'Study', icon: '📚', color: '#39d98a' },
    { id: 'bills', name: 'Bills', icon: '💡', color: '#ff8a1f' },
    { id: 'health', name: 'Health', icon: '💊', color: '#ff5c6c' },
    { id: 'other', name: 'Other', icon: '🪙', color: '#8a93ad' },
  ];
  const CATEGORY = Object.fromEntries(CATEGORIES.map((c) => [c.id, c]));

  const CURRENCIES = {
    INR: { symbol: '₹', locale: 'en-IN' },
    USD: { symbol: '$', locale: 'en-US' },
    EUR: { symbol: '€', locale: 'en-IE' },
    GBP: { symbol: '£', locale: 'en-GB' },
  };

  const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const WARN_AT = 0.8;
  const MAX_NOTE = 120;

  /* "120", "45.5", "1,200.75" -> minor units. Anything else (negative, 3 decimals, zero,
     text, more than 9 whole digits) -> null. */
  function parseAmount(text) {
    const s = String(text == null ? '' : text).trim().replace(/[,\s]/g, '');
    const m = /^(\d{1,9})(?:\.(\d{0,2}))?$/.exec(s);
    if (!m) return null;
    const minor = Number(m[1]) * 100 + Number((m[2] || '').padEnd(2, '0'));
    return minor > 0 ? minor : null;
  }

  function formatMoney(minor, code) {
    const c = CURRENCIES[code] || CURRENCIES.INR;
    const abs = Math.abs(minor), digits = abs % 100 === 0 ? 0 : 2;
    const num = new Intl.NumberFormat(c.locale, { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(abs / 100);
    return (minor < 0 ? '-' : '') + c.symbol + num;
  }

  /* Plain decimal for CSV: 12050 -> "120.50". */
  function toDecimal(minor) {
    const abs = Math.abs(minor);
    return (minor < 0 ? '-' : '') + Math.floor(abs / 100) + '.' + String(abs % 100).padStart(2, '0');
  }

  /* Local calendar date as YYYY-MM-DD (not toISOString, which is UTC and can be "yesterday"). */
  function dateStr(d) {
    d = d || new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function isValidDate(s) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    const [y, m, d] = s.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
  }

  const monthKey = (date) => date.slice(0, 7);

  function shiftMonth(key, delta) {
    const [y, m] = key.split('-').map(Number);
    const d = new Date(y, m - 1 + delta, 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  }

  function daysInMonth(key) {
    const [y, m] = key.split('-').map(Number);
    return new Date(y, m, 0).getDate();
  }

  function monthLabel(key) {
    const [y, m] = key.split('-').map(Number);
    return `${MONTHS[m - 1]} ${y}`;
  }

  /* Returns an error message, or null when the expense is valid. */
  function validateExpense(e) {
    if (!Number.isSafeInteger(e.amount) || e.amount <= 0) return 'Enter an amount like 120 or 45.50';
    if (!CATEGORY[e.category]) return 'Pick a category';
    if (!isValidDate(e.date)) return 'Pick a valid date';
    if (typeof e.note !== 'string' || e.note.length > MAX_NOTE) return `Keep the note under ${MAX_NOTE} characters`;
    return null;
  }

  function summarize(expenses, key) {
    const byDay = new Array(daysInMonth(key)).fill(0);
    const byCategory = {};
    let total = 0, count = 0;
    for (const e of expenses) {
      if (monthKey(e.date) !== key) continue;
      total += e.amount;
      count++;
      byCategory[e.category] = (byCategory[e.category] || 0) + e.amount;
      byDay[Number(e.date.slice(8, 10)) - 1] += e.amount;
    }
    return { key, total, count, byCategory, byDay };
  }

  /* level: none (no budget) | ok | warn (80% or more) | over (spent more than the budget) */
  function budgetStatus(spent, budget) {
    if (!budget || budget <= 0) return { level: 'none', pct: 0 };
    const pct = spent / budget;
    return { level: spent > budget ? 'over' : pct >= WARN_AT ? 'warn' : 'ok', pct };
  }

  function alerts(summary, budgets) {
    return CATEGORIES
      .map((c) => {
        const spent = summary.byCategory[c.id] || 0, budget = budgets[c.id] || 0;
        return { category: c.id, spent, budget, ...budgetStatus(spent, budget) };
      })
      .filter((a) => a.level === 'warn' || a.level === 'over')
      .sort((a, b) => (a.level === b.level ? b.pct - a.pct : a.level === 'over' ? -1 : 1));
  }

  /* Money left for the month and, for the current month, how much can be spent per day
     (today included) to stay on budget. Null when no budgets are set. */
  function allowance(summary, budgets, today) {
    const totalBudget = Object.values(budgets).reduce((s, v) => s + (v > 0 ? v : 0), 0);
    if (!totalBudget) return null;
    const remaining = totalBudget - summary.total;
    let daysLeft = null, perDay = null;
    if (monthKey(today) === summary.key) {
      daysLeft = daysInMonth(summary.key) - Number(today.slice(8, 10)) + 1;
      perDay = remaining > 0 ? Math.floor(remaining / daysLeft) : 0;
    }
    return { totalBudget, remaining, daysLeft, perDay };
  }

  function csvCell(value) {
    let s = String(value);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // stop spreadsheets running it as a formula
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function toCSV(expenses, code) {
    const rows = [...expenses].sort((a, b) => a.date.localeCompare(b.date) || a.created - b.created);
    const lines = ['date,category,amount,currency,note'];
    for (const e of rows) {
      const cat = CATEGORY[e.category] ? CATEGORY[e.category].name : e.category;
      lines.push([e.date, cat, toDecimal(e.amount), code, e.note].map(csvCell).join(','));
    }
    return lines.join('\r\n') + '\r\n';
  }

  const api = {
    CATEGORIES, CATEGORY, CURRENCIES, WARN_AT, MAX_NOTE,
    parseAmount, formatMoney, toDecimal, dateStr, isValidDate, monthKey, shiftMonth, daysInMonth,
    monthLabel, validateExpense, summarize, budgetStatus, alerts, allowance, toCSV,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Ledger = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
