// Run with: npm test   (or: node --test tests/*.test.js)
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../web/ledger.js');
const Charts = require('../web/charts.js');

const ex = (amount, category, date, note = '', created = 0) => ({ id: `${date}-${amount}-${created}`, amount, category, date, note, created });

test('parseAmount accepts normal amounts as whole paise', () => {
  assert.equal(L.parseAmount('120'), 12000);
  assert.equal(L.parseAmount('45.5'), 4550);
  assert.equal(L.parseAmount('45.50'), 4550);
  assert.equal(L.parseAmount(' 1,200.75 '), 120075);
  assert.equal(L.parseAmount('0.01'), 1);
  assert.equal(L.parseAmount('7.'), 700);
});

test('parseAmount rejects bad input', () => {
  for (const bad of ['', '   ', 'abc', '-5', '0', '0.00', '1.234', '1e5', '12abc', '.5', '1234567890', null, undefined]) {
    assert.equal(L.parseAmount(bad), null, `should reject ${JSON.stringify(bad)}`);
  }
});

test('money sums are exact (no floating point drift)', () => {
  const total = ['0.10', '0.20', '0.30'].map(L.parseAmount).reduce((a, b) => a + b, 0);
  assert.equal(total, 60);
  assert.equal(L.toDecimal(total), '0.60');
});

test('formatMoney uses the currency and Indian digit grouping', () => {
  assert.equal(L.formatMoney(12000000, 'INR'), '₹1,20,000');
  assert.equal(L.formatMoney(4550, 'INR'), '₹45.50');
  assert.equal(L.formatMoney(12000000, 'USD'), '$120,000');
  assert.equal(L.formatMoney(-2500, 'GBP'), '-£25');
  assert.equal(L.formatMoney(100, 'XXX'), '₹1');
});

test('toDecimal pads paise', () => {
  assert.equal(L.toDecimal(5), '0.05');
  assert.equal(L.toDecimal(120050), '1200.50');
  assert.equal(L.toDecimal(-150), '-1.50');
});

test('dateStr uses the local calendar date', () => {
  assert.equal(L.dateStr(new Date(2026, 0, 5, 23, 59)), '2026-01-05');
  assert.equal(L.dateStr(new Date(2026, 11, 31, 0, 1)), '2026-12-31');
});

test('isValidDate rejects impossible dates', () => {
  assert.ok(L.isValidDate('2024-02-29'));
  assert.ok(!L.isValidDate('2026-02-29'));
  assert.ok(!L.isValidDate('2026-13-01'));
  assert.ok(!L.isValidDate('26-1-1'));
});

test('month helpers', () => {
  assert.equal(L.shiftMonth('2026-12', 1), '2027-01');
  assert.equal(L.shiftMonth('2026-01', -1), '2025-12');
  assert.equal(L.daysInMonth('2024-02'), 29);
  assert.equal(L.daysInMonth('2026-02'), 28);
  assert.equal(L.daysInMonth('2026-12'), 31);
  assert.equal(L.monthLabel('2026-12'), 'DEC 2026');
});

test('validateExpense', () => {
  const ok = ex(100, 'food', '2026-12-01');
  assert.equal(L.validateExpense(ok), null);
  assert.match(L.validateExpense({ ...ok, amount: 0 }), /amount/);
  assert.match(L.validateExpense({ ...ok, amount: 1.5 }), /amount/);
  assert.match(L.validateExpense({ ...ok, category: 'yachts' }), /category/);
  assert.match(L.validateExpense({ ...ok, date: '2026-02-30' }), /date/);
  assert.match(L.validateExpense({ ...ok, note: 'x'.repeat(121) }), /note/);
});

test('summarize totals one month by category and day', () => {
  const s = L.summarize([
    ex(10000, 'food', '2026-12-01'), ex(2550, 'food', '2026-12-01'), ex(5000, 'fun', '2026-12-31'),
    ex(99999, 'food', '2026-11-30'), ex(77777, 'fun', '2027-12-01'),
  ], '2026-12');
  assert.equal(s.total, 17550);
  assert.equal(s.count, 3);
  assert.deepEqual(s.byCategory, { food: 12550, fun: 5000 });
  assert.equal(s.byDay.length, 31);
  assert.equal(s.byDay[0], 12550);
  assert.equal(s.byDay[30], 5000);
});

test('budgetStatus levels', () => {
  assert.equal(L.budgetStatus(100, 0).level, 'none');
  assert.equal(L.budgetStatus(799, 1000).level, 'ok');
  assert.equal(L.budgetStatus(800, 1000).level, 'warn');
  assert.equal(L.budgetStatus(1000, 1000).level, 'warn');
  assert.equal(L.budgetStatus(1001, 1000).level, 'over');
});

test('alerts list broken budgets first, then low ones by how close they are', () => {
  const s = L.summarize([
    ex(850, 'food', '2026-12-02'), ex(1200, 'fun', '2026-12-02'), ex(950, 'study', '2026-12-02'), ex(100, 'bills', '2026-12-02'),
  ], '2026-12');
  const a = L.alerts(s, { food: 1000, fun: 1000, study: 1000, bills: 1000, other: 500 });
  assert.deepEqual(a.map((x) => [x.category, x.level]), [['fun', 'over'], ['study', 'warn'], ['food', 'warn']]);
});

test('allowance: money left and a daily limit for the current month', () => {
  const s = L.summarize([ex(100000, 'food', '2026-12-05')], '2026-12');
  const a = L.allowance(s, { food: 300000, fun: 100000 }, '2026-12-11');
  assert.equal(a.totalBudget, 400000);
  assert.equal(a.remaining, 300000);
  assert.equal(a.daysLeft, 21); // 11th to 31st inclusive
  assert.equal(a.perDay, Math.floor(300000 / 21));
});

test('allowance: past month has no daily limit; overspent gives zero per day; no budgets gives null', () => {
  const s = L.summarize([ex(500000, 'food', '2026-12-05')], '2026-12');
  assert.equal(L.allowance(s, { food: 100000 }, '2027-01-02').perDay, null);
  const over = L.allowance(s, { food: 100000 }, '2026-12-20');
  assert.equal(over.remaining, -400000);
  assert.equal(over.perDay, 0);
  assert.equal(L.allowance(s, {}, '2026-12-20'), null);
});

test('toCSV sorts rows, escapes text and blocks spreadsheet formulas', () => {
  const csv = L.toCSV([
    ex(4550, 'fun', '2026-12-03', 'cinema, "Dune"', 2),
    ex(12000, 'food', '2026-12-01', '=HYPERLINK("x")', 1),
  ], 'INR');
  const lines = csv.trim().split('\r\n');
  assert.equal(lines[0], 'date,category,amount,currency,note');
  assert.equal(lines[1], `2026-12-01,Food,120.00,INR,"'=HYPERLINK(""x"")"`);
  assert.equal(lines[2], '2026-12-03,Fun,45.50,INR,"cinema, ""Dune"""');
});

test('donut draws one ring segment per category with spending', () => {
  const svg = Charts.donut([
    { value: 300, color: '#f00', label: 'A' }, { value: 0, color: '#0f0', label: 'B' }, { value: 100, color: '#00f', label: 'C' },
  ], 'TOTAL');
  const segs = [...svg.matchAll(/class="seg"[^>]*stroke-dasharray="([\d.]+) ([\d.]+)"/g)];
  assert.equal(segs.length, 2);
  const C = 2 * Math.PI * 42;
  assert.ok(Math.abs(Number(segs[0][1]) - C * 0.75) < 0.01);
  assert.ok(Math.abs(Number(segs[1][1]) - C * 0.25) < 0.01);
  assert.match(svg, />TOTAL</);
});

test('donut with no spending draws only the empty ring', () => {
  assert.equal((Charts.donut([{ value: 0, color: '#f00', label: 'A' }], 'NO DATA').match(/class="seg"/g) || []).length, 0);
});

test('bars: one bar per day, tallest is full height, today highlighted', () => {
  const svg = Charts.bars([0, 50, 100, 0], 3, (i, v) => `day ${i + 1}: ${v}`);
  const rects = [...svg.matchAll(/<rect class="([^"]+)"[^>]*height="(\d+)"/g)];
  assert.equal(rects.length, 4);
  assert.equal(rects[2][2], '80');
  assert.equal(rects[1][2], '40');
  assert.equal(rects[3][1], 'bar today');
  assert.equal(rects[0][1], 'bar empty');
  assert.match(svg, /<title>day 2: 50<\/title>/);
});
