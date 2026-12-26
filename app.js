
    (function () {
      'use strict';

      const STORAGE_KEY = 'mybank_data_v2';
      const LEGACY_KEYS = ['kotakTabungState_v3', 'kotakTabungData_v2', 'kotak_tabung'];
      const THEME_NAMES = {
        default: 'Default (Kotak-Kotak)',
        profesional: 'Profesional (Mewah)',
        google: 'Google (Material 3)',
        cute: 'Cute (Menggemaskan)'
      };
      const DAYS_ID = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];
      const MONTHS_ID = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
      const PERIOD_LABEL = { '7d': '7 Hari Terakhir', '1m': '1 Bulan Terakhir', '1y': '1 Tahun Terakhir', 'all': 'Semua Waktu' };

      // Formatters
      const rpFmt = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', minimumFractionDigits: 0, maximumFractionDigits: 0 });
      const numFmt = new Intl.NumberFormat('id-ID');
      const formatRp = (n) => rpFmt.format(Math.round(n || 0)).replace(/\u00A0/g, ' ');
      const formatCompact = (v) => {
        const abs = Math.abs(v), s = v < 0 ? '-' : '';
        if (abs >= 1e9) return `${s}${(abs / 1e9).toFixed(1).replace(/\.0$/, '')}M`;
        if (abs >= 1e6) return `${s}${(abs / 1e6).toFixed(1).replace(/\.0$/, '')}jt`;
        if (abs >= 1e3) return `${s}${Math.round(abs / 1e3)}rb`;
        return `${s}${Math.round(abs)}`;
      };
      const parseNum = (s) => { const c = String(s || '').replace(/[^\d]/g, ''); return c ? parseInt(c, 10) : 0; };
      const bindMoneyInput = (el) => el.addEventListener('input', () => { const n = parseNum(el.value); el.value = n > 0 ? numFmt.format(n) : ''; });
      const escapeHtml = (s) => { const d = document.createElement('div'); d.textContent = String(s || ''); return d.innerHTML; };

      // Local Date Helpers (tanpa bug UTC)
      const localDayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const localMonthKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const startOfLocalDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
      const parseLocalDateKey = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d, 0, 0, 0, 0); };
      const formatDateTimeId = (iso) => {
        const d = new Date(iso);
        return `${d.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })}, ${d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}`;
      };
      const addDaysKey = (days) => { const d = new Date(); d.setDate(d.getDate() + days); return localDayKey(d); };

      // Default State
      function getDefaultState(theme = 'default') {
        return {
          activeGoalId: 'goal-default',
          goals: [{ id: 'goal-default', name: 'Tabungan Utama', target: 2000000 }],
          transactions: [],
          debts: [],
          prefs: {
            theme,
            hideBalance: false,
            chartType: 'line',
            chartPeriod: '1m',
            allAgg: 'day',
            donutMode: 'flow',
            syncHistoryPeriod: true,
          }
        };
      }

      function loadState() {
        try {
          let raw = localStorage.getItem(STORAGE_KEY);
          if (!raw) {
            for (const k of LEGACY_KEYS) {
              const old = localStorage.getItem(k);
              if (old) { raw = old; break; }
            }
          }
          if (!raw) return getDefaultState();
          const p = JSON.parse(raw);
          const def = getDefaultState();
          const goals = Array.isArray(p.goals) && p.goals.length ? p.goals : def.goals;
          const theme = THEME_NAMES[p.prefs?.theme] ? p.prefs.theme : 'default';
          return {
            activeGoalId: goals.some((g) => g.id === p.activeGoalId) ? p.activeGoalId : goals[0].id,
            goals,
            transactions: Array.isArray(p.transactions) ? p.transactions : [],
            debts: Array.isArray(p.debts) ? p.debts : [],
            prefs: { ...def.prefs, ...(p.prefs || {}), theme }
          };
        } catch {
          return getDefaultState();
        }
      }

      function saveState() {
        try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); }
        catch { showToast('Gagal menyimpan ke memori browser.', 'error'); }
      }

      // Runtime State
      let state = loadState();
      let activeTab = 'home';
      let currentTxType = 'in';
      let txFilter = 'all';
      let txSearch = '';
      let debtFilter = 'all';
      let debtSearch = '';
      let goalModalMode = 'edit';
      let editingDebtId = null;
      let debtFormType = 'mine';
      let payingDebtId = null;
      let expandedDebtIds = new Set();
      let confirmCallback = null;
      let lastHeroBal = null;
      let countFrame = null;
      let hoverIdx = -1;
      let lastBuckets = [];
      let lastPlot = null;

      // Helper DOM
      const $ = (id) => document.getElementById(id);

      // Apply Theme
      function applyTheme(theme, notify = false) {
        if (!THEME_NAMES[theme]) return;
        state.prefs.theme = theme;
        document.documentElement.setAttribute('data-theme', theme);
        saveState();

        // Update Active Cards in Tab Menu
        document.querySelectorAll('.theme-option-card').forEach((card) => {
          const active = card.getAttribute('data-select-theme') === theme;
          card.style.borderColor = active ? 'var(--accent)' : 'var(--border-color)';
          card.style.boxShadow = active ? '0 0 0 2px var(--accent)' : '';
          card.querySelector('.theme-active-pill').classList.toggle('hidden', !active);
        });

        // Recalculate dock pill & re-render chart colors
        requestAnimationFrame(() => {
          updateDockPill(activeTab);
          if (activeTab === 'history') renderChart();
        });

        if (notify) {
          const flash = $('themeFlash');
          flash.classList.remove('is-flashing');
          void flash.offsetWidth;
          flash.classList.add('is-flashing');
          showToast(`Tema berubah ke ${THEME_NAMES[theme]}!`);
          spawnParticles($('tabMenu'), 12);
        }
      }

      // Ripple Effect helper
      function spawnRipple(el, cx, cy) {
        const r = el.getBoundingClientRect();
        const dot = document.createElement('span');
        const size = Math.max(r.width, r.height) * 0.45;
        dot.className = 'ripple-fx';
        dot.style.width = `${size}px`;
        dot.style.height = `${size}px`;
        dot.style.left = `${cx - r.left}px`;
        dot.style.top = `${cy - r.top}px`;
        el.appendChild(dot);
        dot.addEventListener('animationend', () => dot.remove());
      }
      document.addEventListener('pointerdown', (e) => {
        const target = e.target.closest('.ui-btn, .ui-chip, .dock-btn');
        if (target) spawnRipple(target, e.clientX, e.clientY);
      });

      // Toast
      function showToast(msg, type = 'success') {
        const t = document.createElement('div');
        t.className = 'ui-box px-4 py-2.5 text-xs font-extrabold pointer-events-auto shadow-lg';
        t.style.background = type === 'error' ? 'var(--danger)' : 'var(--surface-elevated)';
        t.style.color = type === 'error' ? '#FFFFFF' : 'var(--text-main)';
        t.style.borderColor = type === 'error' ? 'var(--danger)' : 'var(--accent)';
        t.textContent = msg;
        $('toastContainer').appendChild(t);
        setTimeout(() => {
          t.style.opacity = '0';
          t.style.transition = 'opacity 0.25s ease';
          setTimeout(() => t.remove(), 260);
        }, 2500);
      }

      // Theme-aware Particles
      function spawnParticles(container, count = 14, mode = 'normal') {
        if (!container || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
        const theme = state.prefs.theme;
        const rect = container.getBoundingClientRect();
        const ox = rect.width * 0.5, oy = rect.height * 0.42;
        const palette = mode === 'out'
          ? ['#FF5A5F', '#FCA5A5', '#FFFFFF']
          : theme === 'profesional' ? ['#D4AF64', '#F3DCA0', '#34D399', '#FFFFFF']
          : theme === 'google' ? ['#4285F4', '#EA4335', '#FBBC04', '#34A853']
          : theme === 'cute' ? ['#FF7EB3', '#FDE68A', '#A78BFA', '#6EE7B7']
          : ['#A3E635', '#FDE047', '#7DD3FC', '#FFFFFF'];

        for (let i = 0; i < count; i++) {
          const p = document.createElement('div');
          const sz = 7 + Math.random() * 6;
          p.style.cssText = `position:absolute;left:${ox}px;top:${oy}px;width:${sz}px;height:${sz}px;background:${palette[i % palette.length]};pointer-events:none;z-index:30;`;
          if (theme === 'default') { p.style.border = '1.5px solid #111'; p.style.borderRadius = '2px'; }
          else if (theme === 'profesional') { p.style.transform = 'rotate(45deg)'; p.style.borderRadius = '1px'; }
          else { p.style.borderRadius = '999px'; }
          container.appendChild(p);

          const ang = Math.random() * Math.PI * 2;
          const dist = mode === 'celebrate' ? 80 + Math.random() * 120 : 45 + Math.random() * 75;
          if (typeof p.animate === 'function') {
            p.animate([
              { transform: 'translate(0,0) scale(1) rotate(0deg)', opacity: 1 },
              { transform: `translate(${Math.cos(ang) * dist}px, ${Math.sin(ang) * dist - 24}px) scale(0.2) rotate(${Math.random() * 240}deg)`, opacity: 0 }
            ], { duration: 560 + Math.random() * 280, easing: 'cubic-bezier(0.22,1,0.36,1)' }).onfinish = () => p.remove();
          } else p.remove();
        }
      }

      // Data helpers
      const getActiveGoal = () => state.goals.find((g) => g.id === state.activeGoalId) || state.goals[0];
      const getGoalTxs = (gid) => state.transactions.filter((t) => t.goalId === gid);
      function getGoalStats(gid) {
        let totalIn = 0, totalOut = 0, count = 0;
        state.transactions.forEach((tx) => {
          if (tx.goalId === gid) { count++; if (tx.type === 'in') totalIn += tx.amount; else totalOut += tx.amount; }
        });
        return { totalIn, totalOut, balance: totalIn - totalOut, count };
      }
      function getDebtPaid(d) { return (d.payments || []).reduce((a, p) => a + (p.amount || 0), 0); }

      // Confirm Modal helper
      function openConfirm(title, body, cb) {
        $('confirmModalTitle').textContent = title;
        $('confirmModalBody').textContent = body;
        confirmCallback = cb;
        $('confirmModal').classList.remove('hidden');
        $('confirmModal').classList.add('flex');
      }
      const closeConfirm = () => { confirmCallback = null; $('confirmModal').classList.add('hidden'); $('confirmModal').classList.remove('flex'); };
      $('btnCancelConfirm').addEventListener('click', closeConfirm);
      $('btnOkConfirm').addEventListener('click', () => { const fn = confirmCallback; closeConfirm(); if (fn) fn(); });

      // Animated Balance Counter
      function animateBalance(from, to) {
        if (countFrame) cancelAnimationFrame(countFrame);
        const el = $('displayActiveBalance');
        if (state.prefs.hideBalance) { el.textContent = 'Rp ••••••'; return; }
        if (from === to) { el.textContent = formatRp(to); return; }
        const start = performance.now(), dur = 380;
        const step = (now) => {
          const t = Math.min(1, (now - start) / dur);
          el.textContent = formatRp(Math.round(from + (to - from) * (1 - Math.pow(1 - t, 3))));
          if (t < 1) countFrame = requestAnimationFrame(step);
          else { el.textContent = formatRp(to); countFrame = null; }
        };
        countFrame = requestAnimationFrame(step);
      }

      // ===================================================================
      // RENDER UTAMA
      // ===================================================================
      function render() {
        const goal = getActiveGoal();
        const st = getGoalStats(goal.id);
        const pct = Math.max(0, Math.min(100, Math.floor((st.balance / Math.max(1, goal.target)) * 100)));
        const rem = Math.max(0, goal.target - st.balance);
        const done = pct >= 100;

        // Eye icons
        $('iconEyeOpen').classList.toggle('hidden', state.prefs.hideBalance);
        $('iconEyeClosed').classList.toggle('hidden', !state.prefs.hideBalance);

        // Hero
        animateBalance(lastHeroBal === null ? 0 : lastHeroBal, st.balance);
        lastHeroBal = st.balance;
        $('heroGoalName').textContent = goal.name;
        $('heroCompleteBadge').classList.toggle('hidden', !done);
        $('heroCard').classList.toggle('is-complete', done);
        $('heroMiniBar').style.width = `${pct}%`;
        $('heroMiniPct').textContent = `${pct}%`;

        // Summary 3 cards
        $('displayTargetAmount').textContent = formatRp(goal.target);
        $('displayRemainingAmount').textContent = rem === 0 ? 'Tercapai!' : formatRp(rem);
        $('displaySummaryPercent').textContent = `${pct}%`;
        $('formGoalLabel').textContent = goal.name;
        $('historyActiveGoalPill').textContent = `Pos: ${goal.name}`;
        $('resetGoalHint').textContent = `Mengosongkan saldo & riwayat "${goal.name}".`;

        // Dock Badges
        const bh = $('badgeHistoryCount');
        bh.classList.toggle('hidden', st.count === 0);
        bh.textContent = st.count > 99 ? '99+' : String(st.count);

        const today = startOfLocalDay(new Date());
        let unpaidDebts = 0, hasOverdue = false;
        state.debts.forEach((d) => {
          const left = d.amount - getDebtPaid(d);
          if (left > 0) {
            unpaidDebts++;
            if (d.dueDate && parseLocalDateKey(d.dueDate) < today) hasOverdue = true;
          }
        });
        const bd = $('badgeDebtCount');
        bd.classList.toggle('hidden', unpaidDebts === 0);
        bd.classList.toggle('is-overdue', hasOverdue);
        bd.textContent = unpaidDebts > 99 ? '99+' : String(unpaidDebts);

        // Render Goals Bar (Beranda only)
        const gc = $('goalsListContainer');
        gc.innerHTML = '';
        state.goals.forEach((g) => {
          const active = g.id === state.activeGoalId;
          const gst = getGoalStats(g.id);
          const gpct = Math.max(0, Math.min(100, Math.floor((gst.balance / Math.max(1, g.target)) * 100)));
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = `ui-chip shrink-0 min-w-[155px] p-2.5 text-left ${active ? 'is-active' : ''}`;
          btn.style.borderRadius = 'var(--radius-box)';
          btn.innerHTML = `
            <div class="flex items-center justify-between gap-2">
              <span class="text-xs font-extrabold truncate">${escapeHtml(g.name)}</span>
              <span class="font-mono-num text-[10px] font-extrabold opacity-85">${gpct}%</span>
            </div>
            <div class="font-mono-num text-sm font-extrabold mt-1">${formatRp(gst.balance)}</div>
          `;
          btn.addEventListener('click', () => {
            state.activeGoalId = g.id;
            hoverIdx = -1;
            saveState();
            render();
          });
          gc.appendChild(btn);
        });

        // Render 20 Blocks Progress
        const perBlock = goal.target / 20;
        const fullBlocks = Math.min(20, Math.floor((st.balance / Math.max(1, goal.target)) * 20));
        $('displayBlockUnit').textContent = `5% · ${formatCompact(perBlock)}/blok`;
        $('displayProgressPercent').textContent = `${pct}%`;
        $('displayBoxesCount').textContent = `${fullBlocks} / 20 blok penuh`;
        const bar = $('segmentedProgressBar');
        bar.innerHTML = '';
        for (let i = 0; i < 20; i++) {
          const minV = Math.round(i * perBlock), maxV = Math.round((i + 1) * perBlock);
          const bPct = Math.max(0, Math.min(100, Math.round(((st.balance - minV) / Math.max(1, maxV - minV)) * 100)));
          const col = i % 10;
          const b = document.createElement('div');
          b.className = `prog-block ${bPct >= 60 ? 'is-filled' : ''} ${col <= 1 ? 'tip-left' : col >= 8 ? 'tip-right' : ''}`;
          b.innerHTML = `
            <div class="prog-block-inner">
              <div class="prog-block-fill" style="width:${bPct}%"></div>
              <span class="prog-block-label">${i + 1}</span>
            </div>
            <div class="prog-tip">Blok #${i + 1} · ${i * 5}%-${(i + 1) * 5}% · ${formatCompact(minV)}-${formatCompact(maxV)}</div>
          `;
          b.addEventListener('click', (e) => {
            e.stopPropagation();
            const open = b.classList.contains('is-tip-open');
            bar.querySelectorAll('.is-tip-open').forEach((n) => n.classList.remove('is-tip-open'));
            if (!open) b.classList.add('is-tip-open');
          });
          bar.appendChild(b);
        }

        renderTransactions();
        renderDebts();
        if (activeTab === 'history') renderChart();
      }

      document.addEventListener('click', () => {
        $('segmentedProgressBar').querySelectorAll('.is-tip-open').forEach((n) => n.classList.remove('is-tip-open'));
      });

      // ===================================================================
      // CHARTS (6 GAYA SVG MURNI, ADAPTIF TEMA)
      // ===================================================================
      function getPeriodWindow(period) {
        const now = new Date(), ts = startOfLocalDay(now);
        if (period === '7d') return { start: new Date(ts.getFullYear(), ts.getMonth(), ts.getDate() - 6), end: new Date(ts.getFullYear(), ts.getMonth(), ts.getDate(), 23, 59, 59, 999) };
        if (period === '1m') return { start: new Date(ts.getFullYear(), ts.getMonth(), ts.getDate() - 29), end: new Date(ts.getFullYear(), ts.getMonth(), ts.getDate(), 23, 59, 59, 999) };
        if (period === '1y') return { start: new Date(now.getFullYear(), now.getMonth() - 11, 1), end: new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999) };
        return null;
      }

      function buildPeriodData(gid, period) {
        const chrono = getGoalTxs(gid).slice().sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
        const win = getPeriodWindow(period);
        let periodTxs = chrono, openBal = 0, rangeLabel = 'Semua waktu';
        if (win) {
          periodTxs = [];
          chrono.forEach((tx) => {
            const d = new Date(tx.createdAt);
            if (d < win.start) openBal += (tx.type === 'in' ? tx.amount : -tx.amount);
            else if (d <= win.end) periodTxs.push(tx);
          });
          rangeLabel = period === '1y'
            ? `${MONTHS_ID[win.start.getMonth()]} ${win.start.getFullYear()} – ${MONTHS_ID[win.end.getMonth()]} ${win.end.getFullYear()}`
            : `${win.start.getDate()} ${MONTHS_ID[win.start.getMonth()]} – ${win.end.getDate()} ${MONTHS_ID[win.end.getMonth()]} ${win.end.getFullYear()}`;
        }
        let totalIn = 0, totalOut = 0;
        periodTxs.forEach((tx) => { if (tx.type === 'in') totalIn += tx.amount; else totalOut += tx.amount; });

        const buckets = [];
        let run = openBal;
        const pushBucket = (key, label, full, list) => {
          const open = run; let high = open, low = open, dep = 0, wd = 0;
          list.forEach((tx) => {
            if (tx.type === 'in') { run += tx.amount; dep += tx.amount; } else { run -= tx.amount; wd += tx.amount; }
            if (run > high) high = run; if (run < low) low = run;
          });
          buckets.push({ key, label, full, open, high, low, close: run, dep, wd, count: list.length });
        };

        if (period === '7d' || period === '1m') {
          const n = period === '7d' ? 7 : 30, map = new Map();
          periodTxs.forEach((tx) => { const k = localDayKey(new Date(tx.createdAt)); (map.get(k) || map.set(k, []).get(k)).push(tx); });
          for (let i = 0; i < n; i++) {
            const d = new Date(win.start.getFullYear(), win.start.getMonth(), win.start.getDate() + i);
            const k = localDayKey(d);
            pushBucket(k, period === '7d' ? `${DAYS_ID[d.getDay()]} ${d.getDate()}` : `${d.getDate()} ${MONTHS_ID[d.getMonth()]}`, `${d.getDate()} ${MONTHS_ID[d.getMonth()]} ${d.getFullYear()}`, map.get(k) || []);
          }
        } else if (period === '1y') {
          const map = new Map();
          periodTxs.forEach((tx) => { const k = localMonthKey(new Date(tx.createdAt)); (map.get(k) || map.set(k, []).get(k)).push(tx); });
          for (let i = 0; i < 12; i++) {
            const d = new Date(win.start.getFullYear(), win.start.getMonth() + i, 1);
            const k = localMonthKey(d);
            pushBucket(k, MONTHS_ID[d.getMonth()], `${MONTHS_ID[d.getMonth()]} ${d.getFullYear()}`, map.get(k) || []);
          }
        } else {
          if (state.prefs.allAgg === 'tx') {
            periodTxs.forEach((tx, idx) => pushBucket(tx.id, `#${idx + 1}`, formatDateTimeId(tx.createdAt), [tx]));
          } else {
            const map = new Map();
            periodTxs.forEach((tx) => { const k = localDayKey(new Date(tx.createdAt)); (map.get(k) || map.set(k, []).get(k)).push(tx); });
            Array.from(map.keys()).sort().forEach((k) => { const d = parseLocalDateKey(k); pushBucket(k, `${d.getDate()} ${MONTHS_ID[d.getMonth()]}`, `${d.getDate()} ${MONTHS_ID[d.getMonth()]} ${d.getFullYear()}`, map.get(k)); });
          }
        }
        return { buckets, periodTxs, totalIn, totalOut, net: totalIn - totalOut, count: periodTxs.length, rangeLabel };
      }

      function renderChart() {
        const goal = getActiveGoal(), period = state.prefs.chartPeriod, type = state.prefs.chartType;
        const data = buildPeriodData(goal.id, period);
        lastBuckets = data.buckets;

        $('chartPeriodBadge').textContent = PERIOD_LABEL[period];
        $('chartRangeLabel').textContent = data.rangeLabel;
        document.querySelectorAll('.period-btn').forEach((b) => b.classList.toggle('is-active', b.getAttribute('data-period') === period));
        document.querySelectorAll('.chart-type-btn').forEach((b) => b.classList.toggle('is-active', b.getAttribute('data-chart-type') === type));
        document.querySelectorAll('.donut-mode-btn').forEach((b) => b.classList.toggle('is-active', b.getAttribute('data-donut-mode') === state.prefs.donutMode));
        document.querySelectorAll('.all-agg-btn').forEach((b) => b.classList.toggle('is-active', b.getAttribute('data-all-agg') === state.prefs.allAgg));

        const isCandle = type === 'candle', isDonut = type === 'donut', isAll = period === 'all';
        $('chartStage').classList.toggle('is-terminal', isCandle);
        const showInfo = isCandle || isDonut || isAll;
        $('chartInfoBar').classList.toggle('hidden', !showInfo);
        $('chartInfoBar').classList.toggle('flex', showInfo);
        $('ohlcReadout').classList.toggle('hidden', !isCandle);
        $('ohlcReadout').classList.toggle('flex', isCandle);
        $('donutToggleWrap').classList.toggle('hidden', !isDonut);
        $('donutToggleWrap').classList.toggle('flex', isDonut);
        $('allAggWrap').classList.toggle('hidden', !(isAll && !isDonut));
        $('allAggWrap').classList.toggle('flex', isAll && !isDonut);

        const hasData = isDonut && state.prefs.donutMode === 'goals' ? state.transactions.length > 0 : data.count > 0;
        $('chartEmpty').classList.toggle('hidden', hasData);
        if (!hasData) { $('chartSvgMount').innerHTML = ''; return; }

        const cs = getComputedStyle(document.documentElement);
        const colGrid = isCandle ? 'rgba(255,255,255,0.12)' : cs.getPropertyValue('--chart-grid').trim();
        const colAxis = isCandle ? '#94A3B8' : cs.getPropertyValue('--chart-axis').trim();
        const colLine = cs.getPropertyValue('--chart-line').trim();
        const colAreaT = cs.getPropertyValue('--chart-area-top').trim();
        const colAreaB = cs.getPropertyValue('--chart-area-bottom').trim();
        const colBarIn = cs.getPropertyValue('--chart-bar-in').trim();
        const colBarOut = cs.getPropertyValue('--chart-bar-out').trim();
        const colStep = cs.getPropertyValue('--chart-step').trim();
        const colUp = cs.getPropertyValue('--candle-up').trim();
        const colDn = cs.getPropertyValue('--candle-down').trim();

        const rect = $('chartStage').getBoundingClientRect();
        const W = Math.max(260, Math.floor(rect.width)), H = Math.max(200, Math.floor(rect.height));

        if (isDonut) {
          lastPlot = null;
          let slices = state.prefs.donutMode === 'flow'
            ? [{ l: 'Setor', v: data.totalIn, c: colBarIn }, { l: 'Tarik', v: data.totalOut, c: colBarOut }].filter((s) => s.v > 0)
            : state.goals.map((g, i) => ({ l: g.name, v: Math.max(0, getGoalStats(g.id).balance), c: ['#4285F4', '#34A853', '#FBBC04', '#EA4335', '#A78BFA', '#FF7EB3'][i % 6] })).filter((s) => s.v > 0);
          const total = slices.reduce((a, s) => a + s.v, 0);
          if (total <= 0) { $('chartSvgMount').innerHTML = ''; return; }
          const cx = W >= 440 ? W * 0.33 : W * 0.5, cy = W >= 440 ? H * 0.5 : H * 0.4, r = Math.min(W, H) * 0.28, sw = r * 0.4, circ = 2 * Math.PI * r;
          let off = 0, svg = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">`;
          slices.forEach((s) => { const len = (s.v / total) * circ; svg += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${s.c}" stroke-width="${sw}" stroke-dasharray="${len} ${circ}" stroke-dashoffset="${-off}" transform="rotate(-90 ${cx} ${cy})"/>`; off += len; });
          svg += `<text x="${cx}" y="${cy + 5}" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="13" font-weight="800" fill="${colAxis}">${formatCompact(total)}</text>`;
          slices.slice(0, 6).forEach((s, i) => {
            const lx = W >= 440 ? W * 0.6 : 20 + (i % 2) * (W / 2 - 16), ly = W >= 440 ? H * 0.28 + i * 26 : H * 0.78 + Math.floor(i / 2) * 18;
            svg += `<rect x="${lx}" y="${ly - 9}" width="11" height="11" rx="3" fill="${s.c}"/><text x="${lx + 16}" y="${ly + 1}" font-size="11" font-weight="700" fill="${colAxis}">${escapeHtml(s.l)} (${Math.round(s.v / total * 100)}%)</text>`;
          });
          $('chartSvgMount').innerHTML = svg + `</svg>`;
          return;
        }

        const buckets = data.buckets;
        const padL = 50, padR = isCandle ? 54 : 16, padT = 18, padB = 30;
        const plotW = Math.max(60, W - padL - padR), plotH = Math.max(60, H - padT - padB);
        let minY = type === 'bar' ? 0 : Infinity, maxY = -Infinity;
        buckets.forEach((b) => {
          if (type === 'bar') maxY = Math.max(maxY, b.dep, b.wd);
          else { minY = Math.min(minY, b.low); maxY = Math.max(maxY, b.high); }
        });
        if (type !== 'bar') minY = Math.min(0, minY);
        if (minY === maxY) maxY = minY + 10000;
        const yMin = type === 'bar' ? 0 : minY, yMax = maxY * 1.12;
        const yPx = (v) => padT + plotH - ((v - yMin) / Math.max(1, yMax - yMin)) * plotH;
        const stepX = plotW / Math.max(1, buckets.length);
        const xC = (i) => padL + stepX * i + stepX / 2;
        lastPlot = { W, H, padL, stepX, count: buckets.length };

        if (isCandle) {
          const b = buckets[hoverIdx >= 0 && hoverIdx < buckets.length ? hoverIdx : buckets.length - 1];
          $('ohlcO').textContent = formatCompact(b.open);
          $('ohlcH').textContent = formatCompact(b.high);
          $('ohlcL').textContent = formatCompact(b.low);
          $('ohlcC').textContent = formatCompact(b.close);
        }

        let svg = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">`;
        if (type === 'area') svg += `<defs><linearGradient id="mbArea" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="${colAreaT}"/><stop offset="100%" stop-color="${colAreaB}"/></linearGradient></defs>`;
        for (let g = 0; g <= 4; g++) {
          const v = yMin + ((yMax - yMin) * g) / 4, y = yPx(v);
          svg += `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="${colGrid}" stroke-dasharray="4 4"/>`;
          svg += `<text x="${padL - 8}" y="${y + 3}" text-anchor="end" font-family="JetBrains Mono, monospace" font-size="9.5" font-weight="700" fill="${colAxis}">${formatCompact(v)}</text>`;
        }
        const skip = Math.max(1, Math.ceil(buckets.length / (W < 420 ? 5 : 8)));
        buckets.forEach((b, i) => {
          if (i % skip === 0 || i === buckets.length - 1) svg += `<text x="${xC(i)}" y="${H - 10}" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="9" font-weight="700" fill="${colAxis}">${escapeHtml(b.label)}</text>`;
        });

        if (type === 'line' || type === 'area') {
          const d = buckets.map((b, i) => `${i === 0 ? 'M' : 'L'}${xC(i).toFixed(1)},${yPx(b.close).toFixed(1)}`).join(' ');
          if (type === 'area') svg += `<path d="${d} L${xC(buckets.length - 1)},${padT + plotH} L${xC(0)},${padT + plotH} Z" fill="url(#mbArea)"/>`;
          svg += `<path d="${d}" fill="none" stroke="${colLine}" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/>`;
          buckets.forEach((b, i) => { if (b.count > 0 || i === hoverIdx || buckets.length <= 12) svg += `<circle cx="${xC(i)}" cy="${yPx(b.close)}" r="${i === hoverIdx ? 5 : 3}" fill="${colLine}"/>`; });
        } else if (type === 'step') {
          let d = '';
          buckets.forEach((b, i) => { d += i === 0 ? `M${xC(i)},${yPx(b.close)}` : ` L${xC(i)},${yPx(buckets[i - 1].close)} L${xC(i)},${yPx(b.close)}`; });
          svg += `<path d="${d}" fill="none" stroke="${colStep}" stroke-width="2.8"/>`;
        } else if (type === 'bar') {
          const bw = Math.max(3, Math.min(18, stepX * 0.34)), by = yPx(0);
          buckets.forEach((b, i) => {
            if (b.dep > 0) svg += `<rect x="${xC(i) - bw - 0.5}" y="${yPx(b.dep)}" width="${bw}" height="${Math.max(2, by - yPx(b.dep))}" rx="3" fill="${colBarIn}"/>`;
            if (b.wd > 0) svg += `<rect x="${xC(i) + 0.5}" y="${yPx(b.wd)}" width="${bw}" height="${Math.max(2, by - yPx(b.wd))}" rx="3" fill="${colBarOut}"/>`;
          });
        } else if (type === 'candle') {
          const bw = Math.max(4, Math.min(18, stepX * 0.55));
          buckets.forEach((b, i) => {
            const cx = xC(i);
            if (b.count === 0) svg += `<line x1="${cx - bw / 2}" y1="${yPx(b.close)}" x2="${cx + bw / 2}" y2="${yPx(b.close)}" stroke="#64748B" stroke-width="1.6"/>`;
            else {
              const col = b.close >= b.open ? colUp : colDn;
              svg += `<line x1="${cx}" y1="${yPx(b.high)}" x2="${cx}" y2="${yPx(b.low)}" stroke="${col}" stroke-width="1.8"/>`;
              const yO = yPx(b.open), yC = yPx(b.close);
              svg += `<rect x="${cx - bw / 2}" y="${Math.min(yO, yC)}" width="${bw}" height="${Math.max(3, Math.abs(yC - yO))}" fill="${col}" rx="1.5"/>`;
            }
          });
        }
        if (hoverIdx >= 0 && hoverIdx < buckets.length) svg += `<line x1="${xC(hoverIdx)}" y1="${padT}" x2="${xC(hoverIdx)}" y2="${padT + plotH}" stroke="${colAxis}" stroke-dasharray="3 3"/>`;
        $('chartSvgMount').innerHTML = svg + `</svg>`;
      }

      const handleChartPtr = (cx, cy) => {
        if (!lastPlot || state.prefs.chartType === 'donut' || !lastBuckets.length) return;
        const r = $('chartStage').getBoundingClientRect(), mx = cx - r.left;
        const idx = Math.max(0, Math.min(lastPlot.count - 1, Math.floor((mx - lastPlot.padL) / lastPlot.stepX)));
        if (idx !== hoverIdx) { hoverIdx = idx; renderChart(); }
        const b = lastBuckets[idx];
        const tip = $('chartTooltip');
        tip.innerHTML = `<div class="font-extrabold">${escapeHtml(b.full)}</div><div class="font-mono-num">${formatRp(b.close)}</div><div class="text-[10px] opacity-80">+${formatCompact(b.dep)} / -${formatCompact(b.wd)}</div>`;
        tip.style.left = `${mx > lastPlot.W / 2 ? Math.max(8, mx - 160) : Math.min(lastPlot.W - 160, mx + 10)}px`;
        tip.style.top = `${Math.max(8, cy - r.top - 52)}px`;
        tip.style.opacity = '1';
      };
      $('chartStage').addEventListener('mousemove', (e) => handleChartPtr(e.clientX, e.clientY));
      $('chartStage').addEventListener('mouseleave', () => { hoverIdx = -1; $('chartTooltip').style.opacity = '0'; renderChart(); });
      $('chartStage').addEventListener('touchmove', (e) => { if (e.touches[0]) handleChartPtr(e.touches[0].clientX, e.touches[0].clientY); }, { passive: true });
      $('chartStage').addEventListener('touchend', () => { hoverIdx = -1; $('chartTooltip').style.opacity = '0'; renderChart(); });

      // ===================================================================
      // RENDER DAFTAR TRANSAKSI
      // ===================================================================
      function renderTransactions() {
        const goal = getActiveGoal(), win = state.prefs.syncHistoryPeriod ? getPeriodWindow(state.prefs.chartPeriod) : null;
        $('btnToggleHistorySync').textContent = state.prefs.syncHistoryPeriod ? `Sesuai periode (${PERIOD_LABEL[state.prefs.chartPeriod]})` : 'Semua waktu';
        const q = txSearch.trim().toLowerCase();
        const list = state.transactions
          .filter((tx) => {
            if (tx.goalId !== goal.id) return false;
            if (win) { const d = new Date(tx.createdAt); if (d < win.start || d > win.end) return false; }
            if (txFilter !== 'all' && tx.type !== txFilter) return false;
            if (q && !(tx.note || '').toLowerCase().includes(q) && !String(tx.amount).includes(q)) return false;
            return true;
          })
          .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

        const c = $('txListContainer');
        c.innerHTML = '';
        if (!list.length) {
          c.innerHTML = `<div class="ui-box p-6 text-center text-xs font-bold" style="color:var(--text-muted);">Belum ada transaksi yang cocok.</div>`;
          return;
        }
        list.forEach((tx) => {
          const isIn = tx.type === 'in';
          const row = document.createElement('div');
          row.className = 'ui-box p-3 flex items-center justify-between gap-3';
          row.innerHTML = `
            <div class="flex items-center gap-3 min-w-0">
              <div class="w-9 h-9 rounded-full flex items-center justify-center font-mono-num font-extrabold shrink-0" style="background:${isIn ? 'var(--success-soft)' : 'var(--danger-soft)'};color:${isIn ? 'var(--success)' : 'var(--danger)'};">${isIn ? '+' : '-'}</div>
              <div class="min-w-0">
                <div class="text-xs sm:text-sm font-extrabold truncate">${escapeHtml(tx.note || (isIn ? 'Setor Tabungan' : 'Tarik Tunai'))}</div>
                <div class="text-[10.5px] font-mono-num font-bold" style="color:var(--text-muted);">${formatDateTimeId(tx.createdAt)}</div>
              </div>
            </div>
            <div class="flex items-center gap-2 shrink-0">
              <span class="font-mono-num text-xs sm:text-sm font-extrabold" style="color:${isIn ? 'var(--success)' : 'var(--danger)'};">${isIn ? '+' : '-'}${formatRp(tx.amount)}</span>
              <button type="button" data-del-tx="${tx.id}" class="ui-btn ui-btn-soft w-7 h-7 flex items-center justify-center text-[11px] font-extrabold">X</button>
            </div>
          `;
          row.querySelector('[data-del-tx]').addEventListener('click', () => {
            openConfirm('Hapus Transaksi?', `Hapus catatan ${formatRp(tx.amount)}?`, () => {
              state.transactions = state.transactions.filter((t) => t.id !== tx.id);
              saveState(); render(); showToast('Transaksi dihapus.');
            });
          });
          c.appendChild(row);
        });
      }

      // ===================================================================
      // RENDER CATAT HUTANG & CICILAN (DI TAB MENU)
      // ===================================================================
      function renderDebts() {
        let sumMine = 0, sumOwed = 0;
        const today = startOfLocalDay(new Date());
        state.debts.forEach((d) => {
          const left = Math.max(0, d.amount - getDebtPaid(d));
          if (d.type === 'mine') sumMine += left; else sumOwed += left;
        });
        const net = sumOwed - sumMine;
        $('debtStatMine').textContent = formatRp(sumMine);
        $('debtStatOwed').textContent = formatRp(sumOwed);
        $('debtStatNet').textContent = `${net >= 0 ? '+' : ''}${formatRp(net)}`;
        $('debtStatNet').style.color = net >= 0 ? 'var(--success)' : 'var(--danger)';

        const q = debtSearch.trim().toLowerCase();
        const list = state.debts.filter((d) => {
          const left = Math.max(0, d.amount - getDebtPaid(d)), isPaid = left === 0;
          if (debtFilter === 'unpaid' && isPaid) return false;
          if (debtFilter === 'paid' && !isPaid) return false;
          if (debtFilter === 'mine' && d.type !== 'mine') return false;
          if (debtFilter === 'owed' && d.type !== 'owed') return false;
          if (q && !d.person.toLowerCase().includes(q) && !(d.note || '').toLowerCase().includes(q)) return false;
          return true;
        });

        const c = $('debtListContainer');
        c.innerHTML = '';
        if (!list.length) {
          c.innerHTML = `
            <div class="ui-box p-6 text-center space-y-2">
              <p class="text-xs font-bold" style="color:var(--text-muted);">Belum ada catatan hutang yang sesuai.</p>
              <button type="button" id="btnEmptyAddDebt" class="ui-btn ui-btn-accent px-3.5 py-1.5 text-xs font-extrabold">+ Tambah Catatan Pertama</button>
            </div>`;
          $('btnEmptyAddDebt')?.addEventListener('click', () => openDebtModal());
          return;
        }

        list.forEach((d) => {
          const paid = getDebtPaid(d), left = Math.max(0, d.amount - paid), pct = Math.min(100, Math.round((paid / Math.max(1, d.amount)) * 100));
          const isPaid = left === 0, isMine = d.type === 'mine';
          let dueLabel = 'Tanpa target', dueColor = 'var(--surface-alt)', dueText = 'var(--text-main)';
          if (isPaid) { dueLabel = 'Lunas ✓'; dueColor = 'var(--success-soft)'; dueText = 'var(--success)'; }
          else if (d.dueDate) {
            const diff = Math.round((parseLocalDateKey(d.dueDate) - today) / 86400000);
            if (diff < 0) { dueLabel = `Lewat ${Math.abs(diff)} hr`; dueColor = 'var(--danger-soft)'; dueText = 'var(--danger)'; }
            else if (diff === 0) { dueLabel = 'Hari ini'; dueColor = 'var(--warning)'; dueText = '#111827'; }
            else { dueLabel = `H-${diff}`; }
          }

          const isOpen = expandedDebtIds.has(d.id);
          const card = document.createElement('div');
          card.className = 'ui-box p-3.5 space-y-2.5';
          card.innerHTML = `
            <div class="flex items-start justify-between gap-2">
              <div class="min-w-0">
                <div class="flex items-center gap-1.5 flex-wrap">
                  <span class="ui-badge text-[9.5px] px-2 py-0.5" style="background:${isMine ? 'var(--danger-soft)' : 'var(--success-soft)'};color:${isMine ? 'var(--danger)' : 'var(--success)'};">
                    ${isMine ? 'Saya Berhutang' : 'Orang Berhutang'}
                  </span>
                  <span class="ui-badge text-[9.5px] px-2 py-0.5" style="background:${dueColor};color:${dueText};">${dueLabel}</span>
                </div>
                <div class="text-sm font-extrabold mt-1 truncate">${escapeHtml(d.person)}</div>
                ${d.note ? `<div class="text-[11px] font-semibold truncate" style="color:var(--text-muted);">${escapeHtml(d.note)}</div>` : ''}
              </div>
              <div class="text-right shrink-0">
                <div class="font-mono-num text-sm font-extrabold">${formatRp(left)}</div>
                <div class="font-mono-num text-[10px] font-bold" style="color:var(--text-muted);">dari ${formatRp(d.amount)}</div>
              </div>
            </div>

            <div class="space-y-1">
              <div class="debt-progress-track"><div class="debt-progress-fill ${isMine ? 'is-mine' : ''}" style="width:${pct}%"></div></div>
              <div class="flex justify-between text-[10px] font-mono-num font-bold" style="color:var(--text-muted);">
                <span>Terbayar: ${formatRp(paid)}</span>
                <span>${pct}%</span>
              </div>
            </div>

            <div class="flex flex-wrap gap-1.5 pt-0.5">
              ${!isPaid ? `<button type="button" data-pay-debt="${d.id}" class="ui-btn ui-btn-accent px-3 py-1.5 text-[11px] font-extrabold">Bayar / Cicil</button>` : ''}
              <button type="button" data-toggle-hist="${d.id}" class="ui-chip px-2.5 py-1 text-[10.5px] font-extrabold">Riwayat (${(d.payments || []).length})</button>
              <button type="button" data-edit-debt="${d.id}" class="ui-chip px-2.5 py-1 text-[10.5px] font-extrabold">Edit</button>
              <button type="button" data-del-debt="${d.id}" class="ui-chip px-2.5 py-1 text-[10.5px] font-extrabold" style="color:var(--danger);">Hapus</button>
            </div>

            ${isOpen ? `
              <div class="pt-2 border-t space-y-1.5" style="border-color:var(--border-color);">
                ${(d.payments || []).length === 0 ? `<div class="text-[11px] font-semibold" style="color:var(--text-muted);">Belum ada cicilan tercatat.</div>` :
                  (d.payments || []).map((p) => `
                    <div class="flex items-center justify-between text-[11px] font-mono-num">
                      <span>${escapeHtml(p.note || 'Pembayaran')} · ${formatDateTimeId(p.date)}</span>
                      <div class="flex items-center gap-1.5">
                        <strong style="color:var(--success);">${formatRp(p.amount)}</strong>
                        <button type="button" data-undo-pay="${p.id}" data-debt-id="${d.id}" class="text-[10px] font-extrabold px-1.5 rounded" style="background:var(--danger-soft);color:var(--danger);">Batal</button>
                      </div>
                    </div>
                  `).join('')}
              </div>` : ''}
          `;

          card.querySelector('[data-pay-debt]')?.addEventListener('click', () => openPayModal(d));
          card.querySelector('[data-toggle-hist]')?.addEventListener('click', () => {
            if (expandedDebtIds.has(d.id)) expandedDebtIds.delete(d.id); else expandedDebtIds.add(d.id);
            renderDebts();
          });
          card.querySelector('[data-edit-debt]')?.addEventListener('click', () => openDebtModal(d));
          card.querySelector('[data-del-debt]')?.addEventListener('click', () => {
            openConfirm('Hapus Catatan Hutang?', `Hapus catatan "${d.person}"?`, () => {
              state.debts = state.debts.filter((x) => x.id !== d.id);
              saveState(); render(); showToast('Catatan hutang dihapus.');
            });
          });
          card.querySelectorAll('[data-undo-pay]').forEach((btn) => {
            btn.addEventListener('click', () => {
              const pid = btn.getAttribute('data-undo-pay');
              d.payments = (d.payments || []).filter((p) => p.id !== pid);
              saveState(); render(); showToast('Cicilan dibatalkan.');
            });
          });
          c.appendChild(card);
        });
      }

      // ===================================================================
      // FLOATING BOTTOM DOCK (3 TAB + SLIDING PILL + SPOTLIGHT + DRAG SCRUB)
      // ===================================================================
      const TAB_ORDER = ['home', 'history', 'menu'];
      function updateDockPill(tab) {
        const idx = TAB_ORDER.indexOf(tab);
        const pill = $('dockPill');
        pill.classList.remove('is-dragging');
        pill.style.transform = `translateX(calc(${idx * 100}% + ${idx * 4}px))`;
      }

      function switchTab(tab) {
        activeTab = tab;
        const map = { home: $('tabHome'), history: $('tabHistory'), menu: $('tabMenu') };
        Object.entries(map).forEach(([k, sec]) => {
          const on = k === tab;
          sec.classList.toggle('hidden', !on);
          if (on) { sec.classList.remove('tab-enter'); void sec.offsetWidth; sec.classList.add('tab-enter'); }
        });
        document.querySelectorAll('.dock-btn').forEach((b) => b.setAttribute('aria-current', b.getAttribute('data-tab') === tab ? 'page' : 'false'));
        updateDockPill(tab);
        window.scrollTo({ top: 0, behavior: 'smooth' });
        if (tab === 'history') requestAnimationFrame(renderChart);
      }

      const dock = $('bottomDock');
      let dockDragging = false, dockStartX = 0;
      dock.addEventListener('pointermove', (e) => {
        const r = dock.getBoundingClientRect();
        const x = e.clientX - r.left, y = e.clientY - r.top;
        dock.classList.add('is-active-ptr');
        dock.style.setProperty('--dk-x', `${x}px`);
        dock.style.setProperty('--dk-y', `${y}px`);
        dock.style.transform = `rotateX(${(-((y / r.height) - 0.5) * 4).toFixed(2)}deg) rotateY(${(((x / r.width) - 0.5) * 4).toFixed(2)}deg)`;
        if (dockDragging) {
          const w = r.width / 3;
          const clamped = Math.max(0, Math.min(r.width - w - 12, x - w / 2));
          const pill = $('dockPill');
          pill.classList.add('is-dragging');
          pill.style.transform = `translateX(${clamped}px)`;
        }
      });
      dock.addEventListener('pointerdown', (e) => { dockDragging = true; dockStartX = e.clientX; });
      const endDock = (e) => {
        if (dockDragging && e) {
          const r = dock.getBoundingClientRect(), moved = Math.abs(e.clientX - dockStartX);
          if (moved > 18) {
            const idx = Math.max(0, Math.min(2, Math.floor(((e.clientX - r.left) / r.width) * 3)));
            switchTab(TAB_ORDER[idx]);
          } else {
            const btn = e.target.closest('.dock-btn');
            if (btn) switchTab(btn.getAttribute('data-tab'));
            else updateDockPill(activeTab);
          }
        }
        dockDragging = false;
        dock.classList.remove('is-active-ptr');
        dock.style.transform = '';
      };
      dock.addEventListener('pointerup', endDock);
      dock.addEventListener('pointerleave', () => { if (!dockDragging) { dock.classList.remove('is-active-ptr'); dock.style.transform = ''; } });
      window.addEventListener('resize', () => { updateDockPill(activeTab); if (activeTab === 'history') renderChart(); });

      // ===================================================================
      // EVENT HANDLERS
      // ===================================================================
      bindMoneyInput($('inputTxAmount'));
      bindMoneyInput($('inputGoalTarget'));
      bindMoneyInput($('inputDebtAmount'));
      bindMoneyInput($('inputPayAmount'));
      $('inputTxDate').value = localDayKey(new Date());

      // Theme buttons
      document.querySelectorAll('.theme-option-card').forEach((card) => {
        card.addEventListener('click', () => applyTheme(card.getAttribute('data-select-theme'), true));
      });

      // Setor / Tarik toggle
      const setTxMode = (mode) => {
        currentTxType = mode;
        $('btnModeIn').className = `ui-btn py-2.5 text-xs sm:text-sm font-extrabold ${mode === 'in' ? 'ui-btn-accent' : 'ui-btn-ghost'}`;
        $('btnModeOut').className = `ui-btn py-2.5 text-xs sm:text-sm font-extrabold ${mode === 'out' ? 'ui-btn-danger' : 'ui-btn-ghost'}`;
        $('btnSubmitTx').textContent = mode === 'in' ? 'Simpan Setoran' : 'Tarik Saldo';
        $('btnSubmitTx').className = `ui-btn w-full py-3 text-sm font-extrabold uppercase tracking-wide ${mode === 'in' ? 'ui-btn-accent' : 'ui-btn-danger'}`;
      };
      $('btnModeIn').addEventListener('click', () => setTxMode('in'));
      $('btnModeOut').addEventListener('click', () => setTxMode('out'));

      document.querySelectorAll('[data-quick-add]').forEach((b) => {
        b.addEventListener('click', () => {
          $('inputTxAmount').value = numFmt.format(parseNum($('inputTxAmount').value) + parseInt(b.getAttribute('data-quick-add'), 10));
        });
      });

      $('txForm').addEventListener('submit', (e) => {
        e.preventDefault();
        const amt = parseNum($('inputTxAmount').value), note = $('inputTxNote').value.trim();
        const goal = getActiveGoal(), st = getGoalStats(goal.id);
        if (amt <= 0) return showToast('Nominal tidak boleh Rp 0.', 'error');
        if (currentTxType === 'out' && amt > st.balance) {
          $('heroCard').classList.remove('hero-shake'); void $('heroCard').offsetWidth; $('heroCard').classList.add('hero-shake');
          spawnParticles($('heroParticles'), 10, 'out');
          return showToast(`Saldo tidak cukup (${formatRp(st.balance)}).`, 'error');
        }
        const now = new Date();
        let d = now;
        if ($('inputTxDate').value) { const [y, m, day] = $('inputTxDate').value.split('-').map(Number); d = new Date(y, m - 1, day, now.getHours(), now.getMinutes(), now.getSeconds()); }
        const wasBelow = st.balance < goal.target;
        state.transactions.unshift({ id: 'tx-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6), goalId: goal.id, type: currentTxType, amount: amt, note, createdAt: d.toISOString() });
        saveState(); render();

        const updated = getGoalStats(goal.id);
        if (currentTxType === 'in') {
          if (wasBelow && updated.balance >= goal.target) { spawnParticles($('heroParticles'), 24, 'celebrate'); showToast(`Target "${goal.name}" TERCAPAI 100%!`); }
          else { spawnParticles($('heroParticles'), 14); showToast(`Berhasil setor ${formatRp(amt)}!`); }
        } else { spawnParticles($('heroParticles'), 10, 'out'); showToast(`Berhasil tarik ${formatRp(amt)}.`); }
        $('heroCard').classList.remove('hero-pop'); void $('heroCard').offsetWidth; $('heroCard').classList.add('hero-pop');
        $('inputTxAmount').value = ''; $('inputTxNote').value = ''; $('inputTxDate').value = localDayKey(new Date());
      });

      // Hero 3D tilt & hide balance
      $('btnToggleHideBalance').addEventListener('click', () => { state.prefs.hideBalance = !state.prefs.hideBalance; saveState(); render(); });
      $('displayActiveBalance').addEventListener('click', () => spawnParticles($('heroParticles'), 14));
      const tiltHero = (cx, cy) => {
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
        const r = $('heroCardWrap').getBoundingClientRect();
        if (!r.width || !r.height) return;
        const x = cx - r.left, y = cy - r.top, nx = (x / r.width) - 0.5, ny = (y / r.height) - 0.5;
        $('heroCard').classList.add('is-tilting');
        $('heroCard').style.transform = `rotateX(${(-ny * 8).toFixed(2)}deg) rotateY(${(nx * 8).toFixed(2)}deg)`;
        $('heroCard').style.setProperty('--spot-x', `${x}px`);
        $('heroCard').style.setProperty('--spot-y', `${y}px`);
      };
      $('heroCardWrap').addEventListener('mousemove', (e) => tiltHero(e.clientX, e.clientY));
      $('heroCardWrap').addEventListener('mouseleave', () => { $('heroCard').classList.remove('is-tilting'); $('heroCard').style.transform = ''; });
      $('heroCardWrap').addEventListener('touchmove', (e) => { if (e.touches[0]) tiltHero(e.touches[0].clientX, e.touches[0].clientY); }, { passive: true });
      $('heroCardWrap').addEventListener('touchend', () => { $('heroCard').classList.remove('is-tilting'); $('heroCard').style.transform = ''; });

      // Charts & History listeners
      document.querySelectorAll('.period-btn').forEach((b) => b.addEventListener('click', () => { state.prefs.chartPeriod = b.getAttribute('data-period'); hoverIdx = -1; saveState(); renderTransactions(); renderChart(); }));
      document.querySelectorAll('.chart-type-btn').forEach((b) => b.addEventListener('click', () => { state.prefs.chartType = b.getAttribute('data-chart-type'); hoverIdx = -1; saveState(); renderChart(); }));
      document.querySelectorAll('.donut-mode-btn').forEach((b) => b.addEventListener('click', () => { state.prefs.donutMode = b.getAttribute('data-donut-mode'); saveState(); renderChart(); }));
      document.querySelectorAll('.all-agg-btn').forEach((b) => b.addEventListener('click', () => { state.prefs.allAgg = b.getAttribute('data-all-agg'); hoverIdx = -1; saveState(); renderChart(); }));
      $('btnToggleHistorySync').addEventListener('click', () => { state.prefs.syncHistoryPeriod = !state.prefs.syncHistoryPeriod; saveState(); renderTransactions(); });
      document.querySelectorAll('.tx-filter-btn').forEach((b) => b.addEventListener('click', () => {
        txFilter = b.getAttribute('data-tx-filter');
        document.querySelectorAll('.tx-filter-btn').forEach((x) => x.classList.toggle('is-active', x === b));
        renderTransactions();
      }));
      $('inputSearchTx').addEventListener('input', (e) => { txSearch = e.target.value; renderTransactions(); });

      // Sample Data 1 Tahun
      const addSampleData = () => {
        const gid = getActiveGoal().id, now = new Date();
        let bal = getGoalStats(gid).balance;
        const added = [];
        const push = (d, type, amt, note) => {
          if (type === 'out' && amt > bal) return;
          bal += (type === 'in' ? amt : -amt);
          added.push({ id: `smp-${d.getTime()}-${Math.random().toString(36).slice(2, 5)}`, goalId: gid, type, amount: amt, note, createdAt: d.toISOString() });
        };
        for (let m = 11; m >= 1; m--) {
          push(new Date(now.getFullYear(), now.getMonth() - m, 8, 10, 0), 'in', 150000, 'Tabungan bulanan');
          push(new Date(now.getFullYear(), now.getMonth() - m, 20, 15, 0), 'in', 75000, 'Sisa uang saku');
          if (m % 2 === 0) push(new Date(now.getFullYear(), now.getMonth() - m, 25, 13, 0), 'out', 45000, 'Kebutuhan');
        }
        [25, 18, 12, 6, 4, 2, 0].forEach((ago, i) => {
          const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ago, 10 + i, 15);
          if (i === 4) push(d, 'out', 30000, 'Jajan sore');
          else push(d, 'in', 50000 + i * 10000, 'Setor rutin');
        });
        state.transactions = [...added, ...state.transactions];
        saveState(); render(); showToast(`Ditambahkan ${added.length} contoh transaksi (1 thn).`);
      };
      const reqSample = () => { if (getGoalStats(getActiveGoal().id).count > 0) openConfirm('Tambah Contoh Data?', 'Pos aktif sudah memiliki data. Tambahkan simulasi 1 tahun terakhir?', addSampleData); else addSampleData(); };
      $('btnSampleDataTop').addEventListener('click', reqSample);
      $('btnSampleDataEmpty').addEventListener('click', reqSample);

      // Goal Modal
      const openGoalModal = (mode) => {
        goalModalMode = mode;
        const g = getActiveGoal();
        $('targetModalTitle').textContent = mode === 'edit' ? 'Atur Target Tabungan' : 'Tambah Pos Baru';
        $('inputGoalName').value = mode === 'edit' ? g.name : '';
        $('inputGoalTarget').value = mode === 'edit' ? numFmt.format(g.target) : '';
        $('btnDeleteGoal').classList.toggle('hidden', mode !== 'edit' || state.goals.length <= 1);
        $('targetModal').classList.remove('hidden'); $('targetModal').classList.add('flex');
      };
      const closeGoalModal = () => { $('targetModal').classList.add('hidden'); $('targetModal').classList.remove('flex'); };
      $('btnOpenTargetModal').addEventListener('click', () => openGoalModal('edit'));
      $('btnOpenNewGoalModal').addEventListener('click', () => openGoalModal('new'));
      $('btnCloseTargetModal').addEventListener('click', closeGoalModal);
      $('targetForm').addEventListener('submit', (e) => {
        e.preventDefault();
        const name = $('inputGoalName').value.trim(), target = parseNum($('inputGoalTarget').value);
        if (!name || target <= 0) return showToast('Nama dan target harus valid.', 'error');
        if (goalModalMode === 'edit') { const g = getActiveGoal(); g.name = name; g.target = target; showToast('Target diperbarui!'); }
        else { const ng = { id: 'goal-' + Date.now(), name, target }; state.goals.push(ng); state.activeGoalId = ng.id; showToast(`Pos "${name}" dibuat!`); }
        saveState(); render(); closeGoalModal();
      });
      $('btnDeleteGoal').addEventListener('click', () => {
        if (state.goals.length <= 1) return;
        const id = state.activeGoalId;
        state.goals = state.goals.filter((g) => g.id !== id);
        state.transactions = state.transactions.filter((t) => t.goalId !== id);
        state.activeGoalId = state.goals[0].id;
        saveState(); render(); closeGoalModal(); showToast('Pos dihapus.');
      });

      // Debt Modals & Filters
      const setDebtType = (t) => {
        debtFormType = t;
        $('btnDebtTypeMine').classList.toggle('is-active', t === 'mine');
        $('btnDebtTypeOwed').classList.toggle('is-active', t === 'owed');
      };
      $('btnDebtTypeMine').addEventListener('click', () => setDebtType('mine'));
      $('btnDebtTypeOwed').addEventListener('click', () => setDebtType('owed'));
      document.querySelectorAll('[data-due-add]').forEach((b) => b.addEventListener('click', () => { $('inputDebtDue').value = addDaysKey(parseInt(b.getAttribute('data-due-add'), 10)); }));
      document.querySelectorAll('.debt-filter-btn').forEach((b) => b.addEventListener('click', () => {
        debtFilter = b.getAttribute('data-debt-filter');
        document.querySelectorAll('.debt-filter-btn').forEach((x) => x.classList.toggle('is-active', x === b));
        renderDebts();
      }));
      $('inputSearchDebt').addEventListener('input', (e) => { debtSearch = e.target.value; renderDebts(); });

      const openDebtModal = (debt = null) => {
        editingDebtId = debt ? debt.id : null;
        $('debtModalTitle').textContent = debt ? 'Edit Catatan Hutang' : 'Catat Hutang Baru';
        setDebtType(debt ? debt.type : 'mine');
        $('inputDebtPerson').value = debt ? debt.person : '';
        $('inputDebtAmount').value = debt ? numFmt.format(debt.amount) : '';
        $('inputDebtDue').value = debt ? (debt.dueDate || '') : addDaysKey(7);
        $('inputDebtNote').value = debt ? (debt.note || '') : '';
        $('debtModal').classList.remove('hidden'); $('debtModal').classList.add('flex');
      };
      const closeDebtModal = () => { $('debtModal').classList.add('hidden'); $('debtModal').classList.remove('flex'); };
      $('btnAddDebt').addEventListener('click', () => openDebtModal());
      $('btnCloseDebtModal').addEventListener('click', closeDebtModal);
      $('debtForm').addEventListener('submit', (e) => {
        e.preventDefault();
        const person = $('inputDebtPerson').value.trim(), amount = parseNum($('inputDebtAmount').value);
        const dueDate = $('inputDebtDue').value || '', note = $('inputDebtNote').value.trim();
        if (!person) return showToast('Nama orang wajib diisi.', 'error');
        if (amount <= 0) return showToast('Nominal harus lebih dari Rp 0.', 'error');
        if (editingDebtId) {
          const d = state.debts.find((x) => x.id === editingDebtId);
          if (d) { d.type = debtFormType; d.person = person; d.amount = amount; d.dueDate = dueDate; d.note = note; }
          showToast('Catatan hutang diperbarui.');
        } else {
          state.debts.unshift({ id: 'dbt-' + Date.now(), type: debtFormType, person, amount, dueDate, note, payments: [], createdAt: new Date().toISOString() });
          showToast('Catatan hutang ditambahkan!');
        }
        saveState(); render(); closeDebtModal();
      });

      const openPayModal = (d) => {
        payingDebtId = d.id;
        const left = Math.max(0, d.amount - getDebtPaid(d));
        $('payDebtSummary').textContent = `${d.person} — Sisa ${formatRp(left)} dari ${formatRp(d.amount)}`;
        $('inputPayAmount').value = '';
        $('inputPayNote').value = '';
        $('btnPayFull').onclick = () => { $('inputPayAmount').value = numFmt.format(left); };
        $('payDebtModal').classList.remove('hidden'); $('payDebtModal').classList.add('flex');
      };
      const closePayModal = () => { $('payDebtModal').classList.add('hidden'); $('payDebtModal').classList.remove('flex'); };
      $('btnClosePayModal').addEventListener('click', closePayModal);
      $('payDebtForm').addEventListener('submit', (e) => {
        e.preventDefault();
        const d = state.debts.find((x) => x.id === payingDebtId);
        if (!d) return;
        const amt = parseNum($('inputPayAmount').value), note = $('inputPayNote').value.trim();
        const left = Math.max(0, d.amount - getDebtPaid(d));
        if (amt <= 0) return showToast('Masukkan nominal pembayaran.', 'error');
        const payAmt = Math.min(amt, left);
        d.payments = d.payments || [];
        d.payments.unshift({ id: 'pay-' + Date.now(), amount: payAmt, note, date: new Date().toISOString() });
        saveState(); closePayModal(); render();
        if (getDebtPaid(d) >= d.amount) { spawnParticles($('tabMenu'), 20, 'celebrate'); showToast(`Hutang "${d.person}" LUNAS!`); }
        else showToast(`Pembayaran ${formatRp(payAmt)} dicatat.`);
      });

      // Reset Modal (di Tab Menu)
      $('btnOpenResetModal').addEventListener('click', () => { $('resetModal').classList.remove('hidden'); $('resetModal').classList.add('flex'); });
      $('btnCancelReset').addEventListener('click', () => { $('resetModal').classList.add('hidden'); $('resetModal').classList.remove('flex'); });
      $('btnConfirmReset').addEventListener('click', () => {
        const scope = document.querySelector('input[name="resetScope"]:checked')?.value || 'active';
        const keepTheme = $('chkKeepTheme').checked;
        const curTheme = state.prefs.theme;
        if (scope === 'active') {
          state.transactions = state.transactions.filter((t) => t.goalId !== state.activeGoalId);
          showToast(`Pos "${getActiveGoal().name}" telah direset.`);
        } else if (scope === 'debts') {
          state.debts = [];
          showToast('Semua catatan hutang telah dihapus.');
        } else {
          state = getDefaultState(keepTheme ? curTheme : 'default');
          showToast('Seluruh data aplikasi telah direset.');
        }
        lastHeroBal = null; hoverIdx = -1;
        saveState(); applyTheme(state.prefs.theme, false); render();
        $('resetModal').classList.add('hidden'); $('resetModal').classList.remove('flex');
      });

      // Init
      applyTheme(state.prefs.theme, false);
      updateDockPill('home');
      render();
    })();
  