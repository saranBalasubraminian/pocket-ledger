/* Pocket Ledger UI. State lives in memory and is saved to IndexedDB on every change. */
(async function () {
  'use strict';
  const L = window.Ledger, Charts = window.Charts;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));

  /* 8x8 pixel-art icons for the log buttons. */
  const pixelIcon = (rows) => '<svg viewBox="0 0 8 8" width="12" height="12" shape-rendering="crispEdges" aria-hidden="true">' +
    rows.flatMap((r, y) => [...r].map((c, x) => (c === '#' ? `<rect x="${x}" y="${y}" width="1" height="1"/>` : ''))).join('') + '</svg>';
  const ICON_EDIT = pixelIcon(['.....##.', '....#..#', '...#..#.', '..#..#..', '.#..#...', '#..#....', '##.#....', '###.....']);
  const ICON_DEL = pixelIcon(['##....##', '###..###', '.######.', '..####..', '..####..', '.######.', '###..###', '##....##']);

  const DEFAULTS ={ currency: 'INR', budgets: {}, sound: true };
  const state = {
    expenses: [], settings: { ...DEFAULTS }, month: L.monthKey(L.dateStr()),
    category: 'food', editing: null, undo: null,
  };
  const money = (minor) => L.formatMoney(minor, state.settings.currency);

  /* ---------- sound: tiny square-wave chiptune blips ---------- */
  let audio = null;
  const SFX = {
    coin: [[988, 0.07, 0], [1319, 0.22, 0.07]],
    over: [[262, 0.15, 0], [196, 0.15, 0.15], [147, 0.35, 0.3]],
    del: [[523, 0.07, 0], [392, 0.12, 0.07]],
    click: [[660, 0.04, 0]],
  };
  function play(name) {
    if (!state.settings.sound) return;
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      const t0 = audio.currentTime;
      for (const [freq, dur, start] of SFX[name]) {
        const osc = audio.createOscillator(), gain = audio.createGain();
        osc.type = 'square';
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.05, t0 + start);
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + start + dur);
        osc.connect(gain).connect(audio.destination);
        osc.start(t0 + start);
        osc.stop(t0 + start + dur);
      }
    } catch (e) { /* audio unavailable: stay silent */ }
  }

  /* ---------- storage ---------- */
  const db = await window.DB.open();
  if (!db.persistent) $('storage-warning').hidden = false;
  try {
    state.expenses = (await db.allExpenses()) || [];
    const saved = await db.getSettings();
    if (saved) state.settings = { ...DEFAULTS, ...saved, budgets: { ...(saved.budgets || {}) } };
  } catch (e) {
    $('storage-warning').hidden = false;
  }
  async function save(fn) {
    try { await fn(); } catch (e) { toast('Could not save. Is storage full or blocked?'); throw e; }
  }

  /* ---------- category buttons ---------- */
  $('cats').innerHTML = L.CATEGORIES.map((c) =>
    `<button type="button" class="cat" role="radio" data-id="${c.id}" style="--c:${c.color}" aria-checked="false">` +
    `<span class="ic" aria-hidden="true">${c.icon}</span>${c.name}</button>`).join('');
  function selectCategory(id) {
    state.category = id;
    document.querySelectorAll('.cat').forEach((b) => {
      const on = b.dataset.id === id;
      b.setAttribute('aria-checked', on);
      b.tabIndex = on ? 0 : -1;
    });
  }
  $('cats').addEventListener('click', (e) => {
    const b = e.target.closest('.cat');
    if (b) { selectCategory(b.dataset.id); play('click'); }
  });
  $('cats').addEventListener('keydown', (e) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const i = L.CATEGORIES.findIndex((c) => c.id === state.category);
    const next = L.CATEGORIES[(i + step + L.CATEGORIES.length) % L.CATEGORIES.length].id;
    selectCategory(next);
    document.querySelector(`.cat[data-id="${next}"]`).focus();
  });

  /* ---------- render ---------- */
  function render() {
    const s = L.summarize(state.expenses, state.month);
    const today = L.dateStr();
    const budgets = state.settings.budgets;
    const sym = L.CURRENCIES[state.settings.currency].symbol;

    $('month-label').textContent = L.monthLabel(state.month);
    $('next').disabled = state.month >= L.monthKey(today);
    $('form-sym').textContent = sym;
    $('sound-btn').setAttribute('aria-pressed', state.settings.sound);
    $('sound-btn').setAttribute('aria-label', state.settings.sound ? 'Sound on' : 'Sound off');

    // HUD
    $('hud-spent').textContent = money(s.total);
    $('hud-count').textContent = s.count;
    const a = L.allowance(s, budgets, today);
    const leftBox = $('hud-left').parentElement, dayBox = $('hud-day').parentElement;
    leftBox.classList.remove('good', 'over');
    dayBox.classList.remove('good', 'over');
    if (!a) {
      $('hud-left-k').textContent = 'LEFT';
      $('hud-left').textContent = '--';
      $('hud-left-s').textContent = 'no budget set';
      $('hud-day').textContent = '--';
      $('hud-day-s').textContent = '';
    } else {
      const over = a.remaining < 0;
      $('hud-left-k').textContent = over ? 'OVER BUDGET' : 'LEFT';
      $('hud-left').textContent = money(Math.abs(a.remaining));
      $('hud-left-s').textContent = `of ${money(a.totalBudget)}`;
      leftBox.classList.add(over ? 'over' : 'good');
      if (a.perDay === null) {
        $('hud-day').textContent = '--';
        $('hud-day-s').textContent = 'past month';
      } else {
        $('hud-day').textContent = money(a.perDay);
        $('hud-day-s').textContent = `for ${a.daysLeft} day${a.daysLeft === 1 ? '' : 's'} left`;
        dayBox.classList.add(a.perDay > 0 ? 'good' : 'over');
      }
    }

    // Alerts
    const al = L.alerts(s, budgets);
    $('alerts-panel').hidden = al.length === 0;
    $('alerts').innerHTML = al.map((x) => {
      const c = L.CATEGORY[x.category];
      const msg = x.level === 'over'
        ? `${c.icon} ${c.name}: ${money(x.spent - x.budget)} over the ${money(x.budget)} budget`
        : `${c.icon} ${c.name}: ${Math.round(x.pct * 100)}% used, ${money(x.budget - x.spent)} left`;
      return `<li class="${x.level}"><span class="tag">${x.level === 'over' ? 'BROKEN' : 'LOW HP'}</span><span>${esc(msg)}</span></li>`;
    }).join('');

    // Budget HP bars
    const withBudget = L.CATEGORIES.filter((c) => budgets[c.id] > 0);
    $('budgets').innerHTML = withBudget.length === 0
      ? '<p class="empty-note">No budgets yet. Press EDIT to give each category a monthly limit.</p>'
      : withBudget.map((c) => {
        const spent = s.byCategory[c.id] || 0, budget = budgets[c.id];
        const st = L.budgetStatus(spent, budget);
        const hp = Math.max(0, 1 - st.pct) * 100; // health left, like a game HP bar
        return `<li><span class="ic" aria-hidden="true">${c.icon}</span>` +
          `<div class="hp-top"><span>${c.name}</span><span class="amt">${esc(money(spent))} / ${esc(money(budget))}</span></div>` +
          `<div class="hp ${st.level}" role="meter" aria-label="${c.name} budget left" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(hp)}">` +
          `<i style="width:${st.level === 'over' ? 100 : hp}%"></i></div></li>`;
      }).join('');

    // Donut + legend
    const segs = L.CATEGORIES.map((c) => ({ value: s.byCategory[c.id] || 0, color: c.color, label: `${c.name}: ${esc(money(s.byCategory[c.id] || 0))}` }));
    $('donut').innerHTML = Charts.donut(segs, s.total ? esc(money(s.total)) : 'NO DATA');
    const used = L.CATEGORIES.filter((c) => s.byCategory[c.id]).sort((x, y) => s.byCategory[y.id] - s.byCategory[x.id]);
    $('legend').innerHTML = used.length === 0
      ? '<li class="empty-note">Add an expense to see the breakdown.</li>'
      : used.map((c) => `<li><span class="sw" style="background:${c.color}"></span>${c.icon} ${c.name}` +
        `<span class="amt">${esc(money(s.byCategory[c.id]))} · ${Math.round((s.byCategory[c.id] / s.total) * 100)}%</span></li>`).join('');

    // Daily bars
    const todayIdx = L.monthKey(today) === state.month ? Number(today.slice(8, 10)) - 1 : -1;
    $('bars').innerHTML = Charts.bars(s.byDay, todayIdx, (i, v) => `${i + 1} ${L.monthLabel(state.month)}: ${esc(money(v))}`);
    $('bars-last').textContent = s.byDay.length;

    // Log
    const rows = state.expenses.filter((e) => L.monthKey(e.date) === state.month)
      .sort((x, y) => y.date.localeCompare(x.date) || y.created - x.created);
    if (rows.length === 0) {
      $('log').innerHTML = '<p class="empty-note">No entries this month. INSERT EXPENSE above to start.</p>';
    } else {
      let html = '', day = null;
      for (const e of rows) {
        if (e.date !== day) {
          if (day) html += '</div>';
          day = e.date;
          html += `<div class="day"><div class="day-head"><span>${dayLabel(day)}</span><span>${esc(money(s.byDay[Number(day.slice(8, 10)) - 1]))}</span></div>`;
        }
        const c = L.CATEGORY[e.category] || L.CATEGORY.other;
        html += `<div class="entry${state.editing === e.id ? ' editing' : ''}">` +
          `<span class="ic" aria-hidden="true">${c.icon}</span>` +
          `<span class="what">${esc(e.note || c.name)}${e.note ? `<small>${c.name}</small>` : ''}</span>` +
          `<span class="amt">${esc(money(e.amount))}</span>` +
          `<span class="btns"><button class="px-btn small" data-edit="${e.id}" aria-label="Edit">${ICON_EDIT}</button>` +
          `<button class="px-btn small" data-del="${e.id}" aria-label="Delete">${ICON_DEL}</button></span></div>`;
      }
      $('log').innerHTML = html + '</div>';
    }
  }

  function dayLabel(date) {
    const today = L.dateStr();
    const y = new Date(); y.setDate(y.getDate() - 1);
    if (date === today) return 'TODAY';
    if (date === L.dateStr(y)) return 'YESTERDAY';
    const [yy, mm, dd] = date.split('-').map(Number);
    return new Date(yy, mm - 1, dd).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }).toUpperCase();
  }

  /* ---------- add / edit ---------- */
  function resetForm() {
    state.editing = null;
    $('form').reset();
    $('date').value = L.dateStr();
    $('form-title').textContent = 'INSERT EXPENSE';
    $('submit').textContent = '+ ADD';
    $('cancel-edit').hidden = true;
    $('form-error').textContent = '';
  }

  function fail(msg, field) {
    $('form-error').textContent = msg;
    const el = field || $('form');
    el.classList.remove('shake');
    void el.offsetWidth; // restart the animation
    el.classList.add('shake');
    if (field) field.focus();
  }

  $('form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const amount = L.parseAmount($('amount').value);
    if (amount === null) return fail('Enter an amount like 120 or 45.50', $('amount').closest('.amount-row'));
    const old = state.editing ? state.expenses.find((x) => x.id === state.editing) : null;
    const e = {
      id: old ? old.id : uid(),
      amount, category: state.category, note: $('note').value.trim(), date: $('date').value,
      created: old ? old.created : Date.now(),
    };
    const err = L.validateExpense(e);
    if (err) return fail(err, err.includes('date') ? $('date') : null);

    const before = L.alerts(L.summarize(state.expenses, L.monthKey(e.date)), state.settings.budgets);
    await save(() => db.putExpense(e));
    state.expenses = state.expenses.filter((x) => x.id !== e.id).concat(e);
    const after = L.alerts(L.summarize(state.expenses, L.monthKey(e.date)), state.settings.budgets);
    const newlyBroken = after.some((x) => x.level === 'over' && !before.some((b) => b.category === x.category && b.level === 'over'));
    play(newlyBroken ? 'over' : 'coin');

    state.month = L.monthKey(e.date);
    const keepDate = e.date, keepCat = e.category;
    resetForm();
    $('date').value = keepDate;
    selectCategory(keepCat);
    render();
    $('amount').focus();
  });

  $('cancel-edit').addEventListener('click', () => { resetForm(); render(); });

  $('log').addEventListener('click', async (ev) => {
    const editId = ev.target.closest('[data-edit]')?.dataset.edit;
    const delId = ev.target.closest('[data-del]')?.dataset.del;
    if (editId) {
      const e = state.expenses.find((x) => x.id === editId);
      if (!e) return;
      state.editing = e.id;
      $('amount').value = L.toDecimal(e.amount).replace(/\.00$/, '');
      $('note').value = e.note;
      $('date').value = e.date;
      selectCategory(e.category);
      $('form-title').textContent = 'EDIT EXPENSE';
      $('submit').textContent = 'SAVE';
      $('cancel-edit').hidden = false;
      $('form-error').textContent = '';
      render();
      $('form').scrollIntoView({ behavior: 'smooth', block: 'start' });
      $('amount').focus({ preventScroll: true });
    } else if (delId) {
      const e = state.expenses.find((x) => x.id === delId);
      if (!e) return;
      await save(() => db.deleteExpense(delId));
      state.expenses = state.expenses.filter((x) => x.id !== delId);
      if (state.editing === delId) resetForm();
      play('del');
      render();
      toast(`Deleted ${money(e.amount)} ${(L.CATEGORY[e.category] || L.CATEGORY.other).name}`, async () => {
        await save(() => db.putExpense(e));
        state.expenses = state.expenses.concat(e);
        render();
      });
    }
  });

  /* ---------- toast with undo ---------- */
  let toastTimer = null;
  function toast(text, undo) {
    $('toast-text').textContent = text;
    $('toast-undo').hidden = !undo;
    state.undo = undo || null;
    $('toast').hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { $('toast').hidden = true; state.undo = null; }, 6000);
  }
  $('toast-undo').addEventListener('click', async () => {
    const fn = state.undo;
    state.undo = null;
    $('toast').hidden = true;
    if (fn) { await fn(); play('coin'); }
  });

  /* ---------- month navigation ---------- */
  $('prev').addEventListener('click', () => { state.month = L.shiftMonth(state.month, -1); play('click'); render(); });
  $('next').addEventListener('click', () => { state.month = L.shiftMonth(state.month, 1); play('click'); render(); });

  /* ---------- budgets dialog ---------- */
  $('edit-budgets').addEventListener('click', () => {
    $('budget-fields').innerHTML = L.CATEGORIES.map((c) => {
      const v = state.settings.budgets[c.id];
      return `<label><span aria-hidden="true">${c.icon}</span>${c.name}` +
        `<input inputmode="decimal" data-cat="${c.id}" placeholder="no limit" value="${v ? L.toDecimal(v).replace(/\.00$/, '') : ''}" aria-label="${c.name} monthly budget"></label>`;
    }).join('');
    $('budget-error').textContent = '';
    $('budget-dialog').showModal();
  });
  $('budget-form').addEventListener('submit', async (ev) => {
    if (ev.submitter && ev.submitter.value === 'cancel') return;
    const budgets = {};
    for (const input of $('budget-fields').querySelectorAll('input')) {
      if (!input.value.trim()) continue;
      const v = L.parseAmount(input.value);
      if (v === null) {
        ev.preventDefault();
        $('budget-error').textContent = `${L.CATEGORY[input.dataset.cat].name}: enter an amount like 3000, or leave it empty.`;
        input.focus();
        return;
      }
      budgets[input.dataset.cat] = v;
    }
    state.settings.budgets = budgets;
    await save(() => db.putSettings(state.settings));
    play('coin');
    render();
  });

  /* ---------- settings dialog ---------- */
  $('settings-btn').addEventListener('click', () => {
    $('currency').value = state.settings.currency;
    $('sound').checked = state.settings.sound;
    $('settings-dialog').showModal();
  });
  $('currency').addEventListener('change', async () => {
    state.settings.currency = $('currency').value;
    await save(() => db.putSettings(state.settings));
    render();
  });
  $('sound').addEventListener('change', async () => {
    state.settings.sound = $('sound').checked;
    await save(() => db.putSettings(state.settings));
    render();
  });
  $('sound-btn').addEventListener('click', async () => {
    state.settings.sound = !state.settings.sound;
    await save(() => db.putSettings(state.settings));
    play('click');
    render();
  });
  $('erase').addEventListener('click', async () => {
    if (!confirm(`Erase all ${state.expenses.length} entries? This cannot be undone. Export a CSV first if you want a copy.`)) return;
    await save(() => db.clearExpenses());
    state.expenses = [];
    resetForm();
    $('settings-dialog').close();
    play('del');
    render();
  });

  /* ---------- CSV export ---------- */
  $('export').addEventListener('click', () => {
    if (state.expenses.length === 0) return toast('Nothing to export yet.');
    const blob = new Blob(['﻿' + L.toCSV(state.expenses, state.settings.currency)], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `pocket-ledger-${L.dateStr()}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    play('coin');
  });

  /* ---------- start ---------- */
  resetForm();
  selectCategory('food');
  render();
  $('amount').focus();

  // Re-render after midnight so TODAY, PER DAY and the highlighted bar stay correct.
  let lastDay = L.dateStr();
  setInterval(() => { if (L.dateStr() !== lastDay) { lastDay = L.dateStr(); render(); } }, 60000);

  const local = ['localhost', '127.0.0.1'].includes(location.hostname);
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || local)) {
    navigator.serviceWorker.register('sw.js').catch(() => { /* offline mode unavailable */ });
  }
})();
