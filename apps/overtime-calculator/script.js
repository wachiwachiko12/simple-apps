'use strict';

// ===========================
// 割増率定義
// ===========================
// isOvertime: 労基法上の「時間外労働」（法定労働時間を超える労働）かどうか。
//   固定残業代は通常「時間外労働○時間分」として定められるため、
//   相殺の対象はこのフラグが立っている種類だけに限る。
//   ・法定内残業は法定8時間内なので時間外労働ではない
//   ・法定休日労働は労基法35条の休日に対するもので、時間外労働とは別概念
//   どちらも固定残業代では賄われないのが原則なので、相殺しない。
const OT_TYPES = [
  {
    id: 'ot-statutory',
    label: '法定内残業',
    rate: 0.00,
    badge: '+0%',
    isOvertime: false
  },
  {
    id: 'ot-legal25',
    label: '法定外残業（月60時間以内）',
    rate: 0.25,
    badge: '+25%',
    isOvertime: true
  },
  {
    id: 'ot-legal50',
    label: '法定外残業（月60時間超）',
    rate: 0.50,
    badge: '+50%',
    isOvertime: true
  },
  {
    id: 'ot-night',
    label: '深夜残業（22時〜5時）',
    rate: 0.50,
    badge: '+50%',
    isOvertime: true
  },
  {
    id: 'ot-holiday',
    label: '休日労働',
    rate: 0.35,
    badge: '+35%',
    isOvertime: false
  },
  {
    id: 'ot-nightholiday',
    label: '深夜休日労働',
    rate: 0.60,
    badge: '+60%',
    isOvertime: false
  }
];

// ===========================
// 割増賃金の基礎から除外する賃金
//
// 労働基準法 第37条第5項（家族手当・通勤手当）と
// 労働基準法施行規則 第21条（別居手当・子女教育手当・住宅手当・
// 臨時に支払われた賃金・1か月を超える期間ごとに支払われる賃金）の
// 計7種が法令上の除外項目。このうち月給（毎月の定期給与）に含まれて
// 入力されうるのは前5種なので、入力欄はその5つを置く。
// 「臨時に支払われた賃金」「1か月を超える期間ごとに支払われる賃金」
// （賞与など）はそもそも月給に含まれないため欄を設けない。
//
// 固定残業代（みなし残業手当）は施行規則21条の列挙には無いが、
// 時間外労働の対価そのものなので「通常の労働時間の賃金」ではなく、
// 算定基礎に含めると二重計上になる。別枠として扱う。
// ===========================
const EXCLUDED_ALLOWANCES = [
  { id: 'excl-family', label: '家族手当' },
  { id: 'excl-commute', label: '通勤手当' },
  { id: 'excl-separation', label: '別居手当' },
  { id: 'excl-education', label: '子女教育手当' },
  { id: 'excl-housing', label: '住宅手当' }
];

// 固定残業代（算定基礎から除くが、法令上の根拠は施行規則21条ではない）
const FIXED_OT_ID = 'fixed-ot-amount';

// 1年の日数（うるう年は考慮しない。施行規則19条1項4号の
// 「一年間における一月平均所定労働時間数」の概算に使う）
const DAYS_PER_YEAR = 365;

// 週40時間（労基法32条1項）から導く月平均所定労働時間の上限の目安
// 365 ÷ 7 × 40 ÷ 12 ≒ 173.81
const MONTHLY_HOURS_LEGAL_CAP = (DAYS_PER_YEAR / 7) * 40 / 12;

// 賃金請求権の消滅時効（月数）
// 労基法115条の本則は5年だが、附則143条3項により「当分の間」3年。
const WAGE_CLAIM_MONTHS = 36;

// ===========================
// Chart.js インスタンス保持
// ===========================
let otChart = null;

// ===========================
// 初期化
// ===========================
document.addEventListener('DOMContentLoaded', () => {
  initTabs();
  initWageAutoCalc();
  initHoursHelper();
  initCalcButton();
});

// ===========================
// タブ切り替え
// ===========================
function initTabs() {
  const tabs = document.querySelectorAll('.tab-btn');
  tabs.forEach(btn => {
    btn.addEventListener('click', () => {
      const targetTab = btn.dataset.tab;

      // タブ状態更新
      tabs.forEach(t => {
        t.classList.remove('active');
        t.setAttribute('aria-selected', 'false');
      });
      btn.classList.add('active');
      btn.setAttribute('aria-selected', 'true');

      // パネル切り替え
      document.getElementById('panel-monthly').hidden = (targetTab !== 'monthly');
      document.getElementById('panel-hourly').hidden = (targetTab !== 'hourly');

      // base-wage-display をリセット（月給制に戻ったときは再計算）
      if (targetTab === 'monthly') {
        updateBaseWageDisplay();
      } else {
        document.getElementById('base-wage-display').hidden = true;
      }
    });
  });
}

// ===========================
// 除外する賃金の合計（月給制のみ）
// ===========================
function readNonNegative(id) {
  const el = document.getElementById(id);
  if (!el) return 0;
  const v = parseFloat(el.value);
  return Number.isFinite(v) && v > 0 ? v : 0;
}

/** 施行規則21条・法37条5項の除外手当の合計 */
function sumExcludedAllowances() {
  return EXCLUDED_ALLOWANCES.reduce((sum, a) => sum + readNonNegative(a.id), 0);
}

/** 固定残業代（時間外労働の対価なので算定基礎から外す） */
function getFixedOvertimePay() {
  return readNonNegative(FIXED_OT_ID);
}

/** 算定基礎から外す金額の総額 */
function sumAllDeductions() {
  return sumExcludedAllowances() + getFixedOvertimePay();
}

/**
 * 割増賃金の算定基礎となる1時間あたりの賃金。
 * 施行規則19条1項4号「月によつて定められた賃金については、
 * その金額を月における所定労働時間数で除した金額」。
 * 分子は法37条5項・施行規則21条の除外後の金額。
 */
function calcHourlyBase(salary, deductions, hours) {
  if (!(salary > 0) || !(hours > 0)) return null;
  const base = salary - deductions;
  if (!(base > 0)) return null;
  return base / hours;
}

/**
 * 年間休日数と1日の所定労働時間から月平均所定労働時間を求める。
 * 施行規則19条1項4号の括弧書き
 * 「月によつて所定労働時間数が異る場合には、一年間における
 * 一月平均所定労働時間数」に対応する計算。
 */
function calcMonthlyAverageHours(annualHolidays, dailyHours) {
  if (!Number.isFinite(annualHolidays) || !Number.isFinite(dailyHours)) return null;
  if (annualHolidays < 0 || annualHolidays >= DAYS_PER_YEAR) return null;
  if (dailyHours <= 0 || dailyHours > 24) return null;
  const workdays = DAYS_PER_YEAR - annualHolidays;
  return workdays * dailyHours / 12;
}

// ===========================
// 月給・除外手当・所定労働時間 → 基本賃金 自動計算
// ===========================
function updateBaseWageDisplay() {
  const salary = parseFloat(document.getElementById('monthly-salary').value);
  const hours = parseFloat(document.getElementById('monthly-hours').value);
  const display = document.getElementById('base-wage-display');
  const deductions = sumAllDeductions();

  const exclTotalRow = document.getElementById('excl-total-display');
  const exclTotalEl = document.getElementById('excl-total-value');
  if (exclTotalRow && exclTotalEl) {
    exclTotalEl.textContent = formatNum(deductions);
    exclTotalRow.hidden = !(deductions > 0);
  }

  const baseWage = calcHourlyBase(salary, deductions, hours);
  if (baseWage === null) {
    display.hidden = true;
    return;
  }

  document.getElementById('base-wage-value').textContent =
    formatNum(Math.round(baseWage * 100) / 100);

  const exclLine = document.getElementById('base-wage-excl-line');
  if (exclLine) {
    if (deductions > 0) {
      document.getElementById('base-wage-base').textContent = formatNum(salary - deductions);
      document.getElementById('bw-salary').textContent = formatNum(salary);
      document.getElementById('bw-deduct').textContent = formatNum(deductions);
      exclLine.hidden = false;
    } else {
      exclLine.hidden = true;
    }
  }
  display.hidden = false;
}

function initWageAutoCalc() {
  const ids = ['monthly-salary', 'monthly-hours', FIXED_OT_ID]
    .concat(EXCLUDED_ALLOWANCES.map((a) => a.id));
  ids.forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('input', updateBaseWageDisplay);
  });
}

// ===========================
// 年間休日数 → 月平均所定労働時間
// ===========================
function initHoursHelper() {
  const btn = document.getElementById('hours-calc-btn');
  if (!btn) return;
  const resultEl = document.getElementById('hours-calc-result');
  const hoursInput = document.getElementById('monthly-hours');

  btn.addEventListener('click', () => {
    const holidays = parseFloat(document.getElementById('annual-holidays').value);
    const daily = parseFloat(document.getElementById('daily-hours').value);
    const hours = calcMonthlyAverageHours(holidays, daily);

    if (hours === null) {
      resultEl.textContent = '年間休日数（0〜364日）と1日の所定労働時間（0超〜24時間）を入力してください。';
      resultEl.classList.add('is-error');
      resultEl.hidden = false;
      return;
    }
    resultEl.classList.remove('is-error');

    const rounded = Math.round(hours * 10) / 10;
    hoursInput.value = String(rounded);

    // 反映先が画面外にあることが多いので、見える位置まで送って一瞬光らせる
    hoursInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
    hoursInput.classList.remove('just-filled');
    // クラスを付け直してアニメーションを再生させる
    void hoursInput.offsetWidth;
    hoursInput.classList.add('just-filled');
    let msg = '月平均所定労働時間を ' + rounded + ' 時間として反映しました（年間労働日 '
      + formatNum(DAYS_PER_YEAR - holidays) + '日 × ' + daily + '時間 ÷ 12か月）。';
    if (hours > MONTHLY_HOURS_LEGAL_CAP) {
      msg += ' この値は週40時間から導かれる上限の目安（約'
        + (Math.round(MONTHLY_HOURS_LEGAL_CAP * 10) / 10)
        + '時間）を超えています。所定労働時間の設定そのものが法定労働時間を超えている可能性があります。';
    }
    resultEl.textContent = msg;
    resultEl.hidden = false;

    // 基本賃金の表示を更新する
    updateBaseWageDisplay();
  });
}

// ===========================
// 計算ボタン
// ===========================
function initCalcButton() {
  document.getElementById('calc-btn').addEventListener('click', () => {
    clearError();

    const baseWage = getBaseWage();
    if (baseWage === null) return; // エラー表示済み

    const breakdown = calcBreakdown(baseWage);
    renderResults(baseWage, breakdown);
  });
}

// ===========================
// 基本時給を取得
// ===========================
function getBaseWage() {
  const isMonthly = !document.getElementById('panel-monthly').hidden;

  if (isMonthly) {
    const salary = parseFloat(document.getElementById('monthly-salary').value);
    const hours = parseFloat(document.getElementById('monthly-hours').value);
    const deductions = sumAllDeductions();

    if (!salary || salary <= 0) {
      showError('月給を入力してください。');
      return null;
    }
    if (!hours || hours <= 0) {
      showError('月所定労働時間を入力してください。');
      return null;
    }
    if (hours > 400) {
      showError('月所定労働時間は400時間以内で入力してください。');
      return null;
    }
    if (deductions >= salary) {
      showError('除外する手当・固定残業代の合計（' + formatNum(deductions) + '円）が月給以上になっています。入力をご確認ください。');
      return null;
    }
    return calcHourlyBase(salary, deductions, hours);
  } else {
    const wage = parseFloat(document.getElementById('hourly-wage').value);
    if (!wage || wage <= 0) {
      showError('時給を入力してください。');
      return null;
    }
    return wage;
  }
}

// ===========================
// 残業代内訳計算
// ===========================
function calcBreakdown(baseWage) {
  return OT_TYPES.map(type => {
    const hours = parseFloat(document.getElementById(type.id).value) || 0;
    // 割増賃金 = 基本賃金 × (1 + 割増率) × 時間
    const amount = Math.round(baseWage * (1 + type.rate) * hours);
    const baseAmount = Math.round(baseWage * hours);
    const premiumAmount = amount - baseAmount;
    return {
      ...type,
      hours,
      amount,
      baseAmount,
      premiumAmount
    };
  });
}

// ===========================
// 結果描画
// ===========================
function renderResults(baseWage, breakdown) {
  const totalAmount = breakdown.reduce((sum, r) => sum + r.amount, 0);
  const totalBase = breakdown.reduce((sum, r) => sum + r.baseAmount, 0);
  const totalPremium = breakdown.reduce((sum, r) => sum + r.premiumAmount, 0);
  // 賃金請求権の消滅時効（労基法115条・附則143条3項により当分の間3年）
  const unpaidTotal = totalAmount * WAGE_CLAIM_MONTHS;

  // 合計ハイライト
  document.getElementById('total-amount').textContent = '¥' + formatNum(totalAmount);
  document.getElementById('total-base').textContent = '¥' + formatNum(totalBase);
  document.getElementById('total-premium').textContent = '¥' + formatNum(totalPremium);
  document.getElementById('unpaid-amount').textContent = '¥' + formatNum(unpaidTotal);

  // 固定残業代との差額
  renderFixedOvertime(breakdown);

  // 内訳テーブル
  renderBreakdownTable(breakdown, totalAmount);

  // グラフ
  renderChart(breakdown);

  // 表示
  const resultsEl = document.getElementById('results');
  resultsEl.hidden = false;
  resultsEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

// ===========================
// 固定残業代との差額
//
// 固定残業代は残業の対価として既に支払われているため、
// 実際の残業代との差額だけが追加で請求できる可能性のある額になる。
//
// 相殺の対象は「時間外労働」に対する賃金だけに限る（OT_TYPES.isOvertime）。
// 固定残業代は判例上「何時間分の時間外労働に相当するか」が明示されていないと
// 有効な固定残業代として扱われないため、通常は時間外労働に対応している。
// 法定内残業（法定8時間内）と法定休日労働（労基法35条）は時間外労働ではないので、
// ここで相殺すると差額が過小に出てしまう（＝読者に不利）。
// ===========================
function sumOvertimeOnly(breakdown) {
  return breakdown.reduce((sum, r) => sum + (r.isOvertime ? r.amount : 0), 0);
}

function calcFixedOvertimeDiff(overtimeAmount, fixedPay) {
  return Math.max(0, overtimeAmount - fixedPay);
}

function renderFixedOvertime(breakdown) {
  const card = document.getElementById('fixed-ot-card');
  if (!card) return;
  const isMonthly = !document.getElementById('panel-monthly').hidden;
  const fixedPay = isMonthly ? getFixedOvertimePay() : 0;

  if (!(fixedPay > 0)) {
    card.hidden = true;
    return;
  }

  const overtimeAmount = sumOvertimeOnly(breakdown);
  const otherAmount = breakdown.reduce((sum, r) => sum + (r.isOvertime ? 0 : r.amount), 0);
  const diff = calcFixedOvertimeDiff(overtimeAmount, fixedPay);

  document.getElementById('fixed-ot-target').textContent = '¥' + formatNum(overtimeAmount);
  document.getElementById('fixed-ot-paid').textContent = '¥' + formatNum(fixedPay);
  document.getElementById('fixed-ot-diff').textContent = '¥' + formatNum(diff);

  let note = diff > 0
    ? '時間外労働に対する残業代が固定残業代を ' + formatNum(diff) + '円 上回っています。この差額は支払う義務があります。'
    : '今月の時間外労働に対する残業代は固定残業代の範囲に収まっています（差額なし）。固定残業代は、実際の残業が少なかった月も減額できません。';
  note += ' 相殺の対象は法定外残業と深夜残業だけです。';
  if (otherAmount > 0) {
    note += '法定内残業と休日労働の ' + formatNum(otherAmount)
      + '円 は時間外労働ではないため、固定残業代では賄われず、上の差額とは別に支払われるべき金額です。';
  } else {
    note += '法定内残業・休日労働は時間外労働ではないため、固定残業代では賄われません。';
  }
  note += ' 固定残業代が「深夜・休日も含む」と明示されている場合は、その範囲で読み替えてください。';
  document.getElementById('fixed-ot-note').textContent = note;
  card.hidden = false;
}

// ===========================
// 内訳テーブル描画
// ===========================
function renderBreakdownTable(breakdown, totalAmount) {
  const tbody = document.getElementById('breakdown-tbody');
  tbody.innerHTML = '';

  breakdown.forEach(row => {
    if (row.hours <= 0) return;
    const tr = document.createElement('tr');

    const tdLabel = document.createElement('td');
    tdLabel.textContent = row.label;

    const tdHours = document.createElement('td');
    tdHours.textContent = row.hours + '時間';

    const tdRate = document.createElement('td');
    tdRate.textContent = '+' + (row.rate * 100) + '%';

    const tdAmount = document.createElement('td');
    tdAmount.className = 'amount-cell';
    tdAmount.textContent = '¥' + formatNum(row.amount);

    tr.appendChild(tdLabel);
    tr.appendChild(tdHours);
    tr.appendChild(tdRate);
    tr.appendChild(tdAmount);
    tbody.appendChild(tr);
  });

  // 0時間のみのとき
  if (tbody.children.length === 0) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 4;
    td.textContent = '残業時間が入力されていません';
    td.style.textAlign = 'center';
    td.style.color = '#9ca3af';
    tr.appendChild(td);
    tbody.appendChild(tr);
  }

  document.getElementById('breakdown-total').textContent = '¥' + formatNum(totalAmount);
}

// ===========================
// Chart.js グラフ描画
// ===========================
function renderChart(breakdown) {
  const filtered = breakdown.filter(r => r.hours > 0);
  const labels = filtered.map(r => r.label);
  const data = filtered.map(r => r.amount);

  const colors = [
    '#94a3b8', // 法定内: グレー
    '#f59e0b', // 25%: アンバー
    '#f97316', // 50%(法定外): オレンジ
    '#dc2626', // 50%(深夜): レッド
    '#be123c', // 35%: ローズ
    '#7f1d1d'  // 60%: ダークレッド
  ];

  // 色インデックスをOT_TYPESの順に合わせる
  const colorMap = OT_TYPES.reduce((acc, t, i) => {
    acc[t.id] = colors[i];
    return acc;
  }, {});
  const bgColors = filtered.map(r => colorMap[r.id] || '#dc2626');

  const ctx = document.getElementById('ot-chart').getContext('2d');

  if (otChart) {
    otChart.destroy();
    otChart = null;
  }

  if (filtered.length === 0) {
    return;
  }

  otChart = new Chart(ctx, {
    type: 'bar',
    data: {
      labels,
      datasets: [{
        label: '残業代（円）',
        data,
        backgroundColor: bgColors,
        borderRadius: 6,
        borderSkipped: false
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: ctx => '¥' + formatNum(ctx.parsed.y)
          }
        }
      },
      scales: {
        x: {
          ticks: {
            font: { size: 11 },
            maxRotation: 30,
            minRotation: 0,
            callback: function(val, index) {
              const label = this.getLabelForValue(val);
              // 長いラベルは省略
              if (label.length > 10) {
                return label.substring(0, 10) + '…';
              }
              return label;
            }
          },
          grid: { display: false }
        },
        y: {
          ticks: {
            font: { size: 11 },
            callback: val => '¥' + formatNum(val)
          },
          grid: { color: '#f1f5f9' }
        }
      }
    }
  });
}

// ===========================
// エラー表示・クリア
// ===========================
function showError(msg) {
  const el = document.getElementById('error-msg');
  const text = document.getElementById('error-text');
  text.textContent = msg;
  el.hidden = false;
  el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function clearError() {
  document.getElementById('error-msg').hidden = true;
}

// ===========================
// 数値フォーマット（カンマ区切り）
// ===========================
function formatNum(n) {
  return Math.round(n).toLocaleString('ja-JP');
}
