'use strict';

/* ======================================
   ふるさと納税 控除上限シミュレーター
   計算ロジック（令和8年分の所得・令和9年度の個人住民税に対応）
======================================

一次資料

（1）総務省「ふるさと納税のしくみ｜税金の控除について」
  https://www.soumu.go.jp/main_sosiki/jichi_zeisei/czaisei/czaisei_seido/furusato/mechanism/deduction.html
  ・住民税からの控除（特例分）
    ＝（ふるさと納税額 − 2,000円）×（100% − 10%（基本分）− 所得税の税率）
  ・「この特例分が住民税所得割額の2割を超えない場合は、上記(3)の計算式で決まります。」
    2割を超える場合は 特例分＝住民税所得割額 × 20%。
    → 全額が控除される上限額は、特例分がちょうど2割になる寄附額。
       上限額 ＝（住民税所得割額 × 20%）÷（90% − 所得税の税率）＋ 2,000円
  ・「令和19年分までは、所得税の税率は復興特別所得税を加算した率となります。」
    → 所得税の税率 × 1.021 を使う。
  ・「(3)における所得税の税率は、個人住民税の課税総所得金額から人的控除額の差の
    合計額を控除した金額により求めた所得税の税率であり、(1)の所得税の税率と
    異なる場合があります。」
    → 特例分の税率は「住民税の課税所得 − 人的控除の差の合計」で判定する。
      所得税の課税所得（基礎控除104万円などを引いたもの）では判定しない。

（2）国税庁 タックスアンサー No.2260 所得税の税率（所得税の速算表）
  https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/2260.htm
  ・1,000円〜1,949,000円 5% ／ 1,950,000〜3,299,000円 10% ／
    3,300,000〜6,949,000円 20% ／ 6,950,000〜8,999,000円 23% ／
    9,000,000〜17,999,000円 33% ／ 18,000,000〜39,999,000円 40% ／
    40,000,000円以上 45%

（3）国税庁 タックスアンサー No.1410 給与所得控除 / No.1199 基礎控除
  令和8年分の給与所得控除（最低保障74万円）・基礎控除（104万/67万/62万/48万/32万/16万/0）。
  実装は apps/year-end-adjustment/script.js と同一で、calc.test.js が両者の一致を縛っている。

（4）地方税法 第314条の2（市町村民税の所得控除。e-Gov 法令検索の現行法令）
  https://laws.e-gov.go.jp/law/325AC0000000226
  ・第2項 基礎控除: 合計所得2,400万円以下「四十三万円」／2,400万超2,450万以下
    「二十九万円」／2,450万超2,500万以下「十五万円」／2,500万円超は適用なし。
    → **個人住民税の基礎控除は43万円のままで、所得税の令和8年分の引き上げは入らない。**
  ・第1項第10号 配偶者控除: 本人の合計所得900万円以下「三十三万円」／
    900万超950万以下「二十二万円」／950万超1,000万以下「十一万円」。
  ・第1項第11号 扶養控除: 控除対象扶養親族（16歳以上）1人につき「三十三万円」、
    特定扶養親族（19歳以上23歳未満）は「四十五万円」、老人扶養親族（70歳以上）は「三十八万円」。
    → 住民税の扶養控除・配偶者控除は所得税より小さい。**同じ額を使い回してはいけない。**
  ・第1項第3号 社会保険料控除: 「その支払つた、又は給与から控除される金額」（全額）。

（5）地方税法 第314条の6（市町村民税の調整控除）
  ・合計課税所得金額200万円以下: min(人的控除の差の合計, 合計課税所得金額) の
    3%（指定都市は4%）。
  ・200万円超: max(人的控除の差の合計 −（合計課税所得金額 − 200万円), 5万円) の
    3%（指定都市は4%）。
  ・人的控除の差: 基礎控除分「五万円」、控除対象配偶者「五万円」（本人900万超950万以下は
    4万円、950万超1,000万以下は2万円）、控除対象扶養親族1人「五万円」、
    特定扶養親族1人「十八万円」、老人扶養親族1人「十万円」。
  ・道府県民税分（第37条）が2%（指定都市1%）で、合算すると指定都市でも 5%。
    本ツールは合算の 5% を使う。下限 5万円 × 5% ＝ 2,500円。

本ツールが扱っていないもの（本文の「この試算の限界」にも明記）
  ・配偶者特別控除の段階的な減額（配偶者の年収136万円超207万円以下）。
    → /apps/year-end-adjustment/ で計算できる。
  ・老人扶養親族（70歳以上）・障害者控除・寡婦／ひとり親控除・勤労学生控除。
  ・生命保険料控除・地震保険料控除。
  ・住宅ローン控除の所得税→住民税の振り分け（入力額をそのまま住民税所得割から引くため、
    上限額は実際より低め＝安全側に出る）。
*/

/** 給与所得控除の最低保障額（本則69万円＋令和8年・9年の特例5万円）。資料(3) */
const SALARY_DEDUCTION_MIN = 740000;

/** 社会保険料を空欄にしたときの概算率（年収に対する本人負担の割合）。
 *  内訳: 厚生年金 9.15%（18.3%の折半・日本年金機構）
 *      ＋ 健康保険 約4.6〜5.3%（協会けんぽ令和8年度の都道府県単位保険料率
 *        9.21〜10.55% の折半）
 *  合わせて概ね 14% になるため、空欄時はこの率で概算する。
 *  雇用保険料は料率の一次資料を確認できなかったため含めていない
 *  （含めないほうが社会保険料控除は小さく、上限額は高め＝危険側に出るので、
 *   結果画面に「概算です」と明記して入力を促す）。 */
const SOCIAL_INSURANCE_EST_RATE = 0.14;

/** 扶養親族の区分ごとの控除額（円）と、調整控除で使う人的控除の差（円）。資料(4)(5) */
const DEPENDENT_TYPES = {
  under16:   { label: '16歳未満（控除なし）',             it: 0,      rt: 0,      adj: 0 },
  age16to18: { label: '16〜18歳（一般の控除対象扶養親族）', it: 380000, rt: 330000, adj: 50000 },
  age19to22: { label: '19〜22歳（特定扶養親族）',          it: 630000, rt: 450000, adj: 180000 },
  age23plus: { label: '23〜69歳（一般の控除対象扶養親族）', it: 380000, rt: 330000, adj: 50000 },
};

/** 配偶者控除額（円）。添字は本人の合計所得金額の区分。資料(3)(4)(5) */
const SPOUSE_DEDUCTION_IT  = [380000, 260000, 130000]; // 所得税（国税庁 No.1191）
const SPOUSE_DEDUCTION_RT  = [330000, 220000, 110000]; // 住民税（地方税法314条の2第1項10号）
const SPOUSE_ADJ_DIFF      = [ 50000,  40000,  20000]; // 調整控除の人的控除の差（同314条の6）

// --- インラインエラー表示ヘルパー ---
function showFieldError(fieldId, message) {
  const field = document.getElementById(fieldId);
  if (!field) return;
  field.classList.add('field-error-input');
  let errEl = field.parentNode.querySelector('.field-error-msg');
  if (!errEl) {
    errEl = document.createElement('span');
    errEl.className = 'field-error-msg';
    errEl.setAttribute('role', 'alert');
    field.parentNode.appendChild(errEl);
  }
  errEl.textContent = message;
}
function clearFieldErrors() {
  document.querySelectorAll('.field-error-input').forEach(el => el.classList.remove('field-error-input'));
  document.querySelectorAll('.field-error-msg').forEach(el => el.remove());
}

// --- 子ども追加 UI ---
let childCount = 0;

document.getElementById('add-child-btn').addEventListener('click', function() {
  childCount++;
  const list = document.getElementById('children-list');
  const id = 'child-' + childCount;

  const item = document.createElement('div');
  item.className = 'child-item';
  item.dataset.childId = childCount;

  const select = document.createElement('select');
  select.id = id;
  select.name = id;
  select.setAttribute('aria-label', '子どもの年齢区分 ' + childCount);
  // value は DEPENDENT_TYPES のキー。括弧内は「所得税 / 住民税」の控除額。
  select.innerHTML = `
    <option value="under16">16歳未満（控除なし）</option>
    <option value="age16to18">16〜18歳（一般扶養: 38万 / 住民税33万）</option>
    <option value="age19to22">19〜22歳（特定扶養: 63万 / 住民税45万）</option>
    <option value="age23plus">23〜69歳（一般扶養: 38万 / 住民税33万）</option>
  `;

  const removeBtn = document.createElement('button');
  removeBtn.type = 'button';
  removeBtn.className = 'btn-remove-child';
  removeBtn.setAttribute('aria-label', '子どもを削除');
  removeBtn.innerHTML = '<i class="bi bi-x-lg" aria-hidden="true"></i>';
  removeBtn.addEventListener('click', function() {
    item.remove();
  });

  item.appendChild(select);
  item.appendChild(removeBtn);
  list.appendChild(item);
});

/**
 * 給与所得控除額を求める（令和8年分）。資料(3)
 * apps/year-end-adjustment/script.js の calcSalaryDeduction と同一。
 * @param {number} incomeManyen 給与収入（万円）
 * @returns {number} 給与所得控除額（円）
 */
function calcSalaryDeduction(incomeManyen) {
  const y = Math.max(0, incomeManyen) * 10000;
  let d;
  if (y <= 1800000) d = Math.floor(y * 0.40 - 100000);
  else if (y <= 3600000) d = Math.floor(y * 0.30 + 80000);
  else if (y <= 6600000) d = Math.floor(y * 0.20 + 440000);
  else if (y <= 8500000) d = Math.floor(y * 0.10 + 1100000);
  else d = 1950000;
  return Math.min(Math.max(d, SALARY_DEDUCTION_MIN), y);
}

/**
 * 所得税の基礎控除額（令和8年分）。資料(3)
 * apps/year-end-adjustment/script.js の calcBasicDeduction と同一。
 * @param {number} netIncome 合計所得金額（円）
 * @returns {number} 基礎控除額（円）
 */
function calcBasicDeductionIT(netIncome) {
  if (netIncome > 25000000) return 0;
  if (netIncome > 24500000) return 160000;
  if (netIncome > 24000000) return 320000;
  if (netIncome > 23500000) return 480000;
  let d = 620000;
  if (netIncome <= 4890000) d += 420000;
  else if (netIncome <= 6550000) d += 50000;
  return d;
}

/**
 * 個人住民税の基礎控除額。資料(4) 地方税法314条の2第2項。
 * 所得税の令和8年分の引き上げは住民税には入らないため43万円が上限。
 * @param {number} netIncome 合計所得金額（円）
 * @returns {number} 基礎控除額（円）
 */
function calcBasicDeductionRT(netIncome) {
  if (netIncome > 25000000) return 0;
  if (netIncome > 24500000) return 150000;
  if (netIncome > 24000000) return 290000;
  return 430000;
}

/**
 * 本人の合計所得金額から配偶者（特別）控除の表の列を選ぶ。
 * @param {number} selfNetIncome 本人の合計所得金額（円）
 * @returns {number} 0〜2。1,000万円超は -1（適用なし）
 */
function spouseDeductionTier(selfNetIncome) {
  if (selfNetIncome <= 9000000) return 0;
  if (selfNetIncome <= 9500000) return 1;
  if (selfNetIncome <= 10000000) return 2;
  return -1;
}

/**
 * 所得税率を求める。資料(2)
 * 課税所得は1,000円未満切り捨てなので、速算表の上限（1,949,000円など）は
 * 「次の区分の下限未満」と同じ意味になる。境界ちょうど（1,950,000円）は上の区分。
 * @param {number} taxableIncome 課税所得（円）
 * @returns {number} 税率（0.05〜0.45）
 */
function calcIncomeTaxRate(taxableIncome) {
  if (taxableIncome <  1950000) return 0.05;
  if (taxableIncome <  3300000) return 0.10;
  if (taxableIncome <  6950000) return 0.20;
  if (taxableIncome <  9000000) return 0.23;
  if (taxableIncome < 18000000) return 0.33;
  if (taxableIncome < 40000000) return 0.40;
  return 0.45;
}

/**
 * 調整控除額を求める。資料(5) 地方税法314条の6（＋道府県民税分）。
 * 市町村民税3%＋道府県民税2%＝5%。指定都市でも 4%＋1% で同じ5%。
 * @param {number} taxableIncomeRT 住民税の合計課税所得金額（円）
 * @param {number} humanDiffTotal  人的控除の差の合計額（円。基礎控除分5万円を含む）
 * @returns {number} 調整控除額（円）
 */
function calcAdjustmentDeduction(taxableIncomeRT, humanDiffTotal) {
  if (taxableIncomeRT <= 0) return 0;
  let base;
  if (taxableIncomeRT <= 2000000) {
    base = Math.min(humanDiffTotal, taxableIncomeRT);
  } else {
    base = Math.max(humanDiffTotal - (taxableIncomeRT - 2000000), 50000);
  }
  return Math.floor(base * 0.05);
}

/** 課税所得の1,000円未満切り捨て */
function floorTo1000(yen) {
  return Math.floor(Math.max(0, yen) / 1000) * 1000;
}

/** 所得税の速算表（資料(2)）。[課税所得の下限（円）, 税率, 控除額（円）] */
const INCOME_TAX_BRACKETS = [
  [40000000, 0.45, 4796000],
  [18000000, 0.40, 2796000],
  [ 9000000, 0.33, 1536000],
  [ 6950000, 0.23,  636000],
  [ 3300000, 0.20,  427500],
  [ 1950000, 0.10,   97500],
  [       0, 0.05,        0],
];

/**
 * 所得税額（復興特別所得税2.1%を含む）を速算表から求める。円グラフの概算用。
 * @param {number} taxableIncome 課税所得（円・1,000円未満切り捨て済み）
 * @returns {number} 所得税額（円）
 */
function calcIncomeTaxAmount(taxableIncome) {
  if (taxableIncome <= 0) return 0;
  for (const [floor, rate, deduct] of INCOME_TAX_BRACKETS) {
    if (taxableIncome >= floor) {
      return Math.max(0, Math.floor((taxableIncome * rate - deduct) * 1.021));
    }
  }
  return 0;
}

/**
 * ふるさと納税の控除上限額を求める（純関数。DOMに触らない）。
 *
 * @param {object} p
 * @param {number} p.income            給与収入（万円）
 * @param {boolean} p.hasSpouse        控除対象配偶者がいるか
 * @param {string[]} p.dependents      DEPENDENT_TYPES のキーの配列
 * @param {number} [p.socialInsurance] 社会保険料の年額（円）。null/undefined なら概算
 * @param {number} [p.medical]         医療費控除額（円）
 * @param {number} [p.ideco]           iDeCo等の掛金の年額（円）
 * @param {number} [p.loanDeduction]   住宅ローン控除額（円）
 * @returns {object} 内訳つきの計算結果（金額はすべて円）
 */
function calcFurusatoLimit(p) {
  const income = Math.max(0, p.income || 0);
  const incomeYen = income * 10000;

  const salaryDeduction = calcSalaryDeduction(income);
  // 給与収入だけを前提にしているので、合計所得金額＝給与所得。
  const netIncome = Math.max(0, incomeYen - salaryDeduction);

  const socialInsuranceEstimated = p.socialInsurance === null || p.socialInsurance === undefined;
  const socialInsurance = socialInsuranceEstimated
    ? Math.round(incomeYen * SOCIAL_INSURANCE_EST_RATE)
    : Math.max(0, p.socialInsurance);
  const medical = Math.max(0, p.medical || 0);
  const ideco = Math.max(0, p.ideco || 0);
  const loanDeduction = Math.max(0, p.loanDeduction || 0);

  // --- 配偶者控除 ---
  const tier = spouseDeductionTier(netIncome);
  const applySpouse = !!p.hasSpouse && tier >= 0;
  const spouseIT  = applySpouse ? SPOUSE_DEDUCTION_IT[tier]  : 0;
  const spouseRT  = applySpouse ? SPOUSE_DEDUCTION_RT[tier]  : 0;
  const spouseAdj = applySpouse ? SPOUSE_ADJ_DIFF[tier]      : 0;

  // --- 扶養控除 ---
  let dependentIT = 0, dependentRT = 0, dependentAdj = 0;
  for (const key of (p.dependents || [])) {
    const t = DEPENDENT_TYPES[key];
    if (!t) continue;
    dependentIT  += t.it;
    dependentRT  += t.rt;
    dependentAdj += t.adj;
  }

  // 基礎控除分5万円は常に加算される（資料(5) 第1号イ「五万円に…加算した金額」）
  const humanDiffTotal = 50000 + spouseAdj + dependentAdj;

  const commonDeductions = socialInsurance + medical + ideco;

  const basicIT = calcBasicDeductionIT(netIncome);
  const basicRT = calcBasicDeductionRT(netIncome);

  const taxableIT = floorTo1000(netIncome - basicIT - spouseIT - dependentIT - commonDeductions);
  const taxableRT = floorTo1000(netIncome - basicRT - spouseRT - dependentRT - commonDeductions);

  // --- 特例分の判定に使う所得税率（資料(1)の注）---
  // 「個人住民税の課税総所得金額から人的控除額の差の合計額を控除した金額」で判定する。
  const specialRateBase = Math.max(0, taxableRT - humanDiffTotal);
  const incomeTaxRate = calcIncomeTaxRate(specialRateBase);
  // 所得税の還付を見積もるための、本来の所得税率も返す（表示用）
  const incomeTaxRateIT = calcIncomeTaxRate(taxableIT);

  // --- 住民税所得割額 ---
  const adjustmentDeduction = calcAdjustmentDeduction(taxableRT, humanDiffTotal);
  let residenceTax = Math.max(0, Math.floor(taxableRT * 0.10) - adjustmentDeduction);
  residenceTax = Math.max(0, residenceTax - loanDeduction);

  // --- 控除上限額 ---
  // 特例分がちょうど住民税所得割額の20%になる寄附額。資料(1)
  const denominator = 0.9 - incomeTaxRate * 1.021;
  let furusatoLimit = 0;
  if (denominator > 0 && residenceTax > 0) {
    furusatoLimit = Math.floor((residenceTax * 0.2) / denominator) + 2000;
  }

  return {
    income,
    netIncome,
    salaryDeduction,
    basicIT,
    basicRT,
    socialInsurance,
    socialInsuranceEstimated,
    medical,
    ideco,
    loanDeduction,
    spouseIT,
    spouseRT,
    dependentIT,
    dependentRT,
    humanDiffTotal,
    taxableIT,
    taxableRT,
    specialRateBase,
    incomeTaxRate,
    incomeTaxRateIT,
    adjustmentDeduction,
    residenceTax,
    furusatoLimit,
  };
}

// --- 扶養親族の入力を読む ---
function readDependents() {
  const items = document.querySelectorAll('#children-list .child-item select');
  const keys = [];
  items.forEach(function(sel) {
    if (Object.prototype.hasOwnProperty.call(DEPENDENT_TYPES, sel.value)) keys.push(sel.value);
  });
  return keys;
}

/** 入力欄を万円で読み、円に直す。空欄は null（未入力）を返す */
function readManyenAsYen(id, allowBlank) {
  const el = document.getElementById(id);
  const raw = el ? String(el.value).trim() : '';
  if (raw === '') return allowBlank ? null : 0;
  const v = parseFloat(raw);
  if (!isFinite(v)) return allowBlank ? null : 0;
  return Math.round(v * 10000);
}

// --- メイン計算（DOMから読んで純関数に渡す） ---
function calculate() {
  return calcFurusatoLimit({
    income: parseFloat(document.getElementById('income').value) || 0,
    hasSpouse: document.getElementById('has-spouse').checked,
    dependents: readDependents(),
    socialInsurance: readManyenAsYen('social-insurance', true),
    medical: readManyenAsYen('medical-deduction', false),
    ideco: (parseFloat(document.getElementById('ideco').value) || 0) * 12 * 10000,
    loanDeduction: readManyenAsYen('loan-deduction', false),
  });
}

// --- 数値フォーマット ---
/** 円を「12,345円」に */
function formatYen(yen) {
  return Math.round(yen).toLocaleString('ja-JP') + '円';
}

/** 円を「1.2万円」に（小数第1位まで） */
function formatManYen(yen) {
  const rounded = Math.round(yen / 1000) / 10;
  return rounded.toLocaleString('ja-JP') + '万円';
}

// --- チャート ---
let chartInstance = null;

function renderChart(data) {
  const ctx = document.getElementById('breakdown-chart').getContext('2d');

  // 社会保険料は計算結果で使った額（入力値または概算）をそのまま使い、
  // 円グラフと上限額の計算で前提がずれないようにする。
  const socialInsurance = data.socialInsurance;

  // 所得税（簡易・速算表。資料(2)の控除額をそのまま使う）
  const incomeTaxAmount = calcIncomeTaxAmount(data.taxableIT);

  // 住民税（所得割のみ。均等割は含めない）
  const residenceTaxAmount = data.residenceTax;

  // 手取り推計
  const takeHome = Math.max(0,
    data.income * 10000 - socialInsurance - incomeTaxAmount - residenceTaxAmount
  );

  const chartData = {
    labels: ['手取り（推計）', '社会保険料（推計）', '所得税（推計）', '住民税（推計）'],
    datasets: [{
      data: [
        Math.max(0, takeHome),
        Math.max(0, socialInsurance),
        Math.max(0, incomeTaxAmount),
        Math.max(0, residenceTaxAmount),
      ],
      backgroundColor: ['#059669', '#34d399', '#f59e0b', '#fb923c'],
      borderWidth: 2,
      borderColor: '#fff',
    }],
  };

  if (chartInstance) {
    chartInstance.destroy();
  }

  chartInstance = new Chart(ctx, {
    type: 'doughnut',
    data: chartData,
    options: {
      responsive: true,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: function(context) {
              return ' ' + formatManYen(context.parsed);
            },
          },
        },
      },
      cutout: '60%',
    },
  });

  // カスタム凡例
  const legendEl = document.getElementById('chart-legend');
  const colors = ['#059669', '#34d399', '#f59e0b', '#fb923c'];
  legendEl.innerHTML = chartData.labels.map(function(label, i) {
    const val = chartData.datasets[0].data[i];
    return `<div class="legend-item">
      <span class="legend-dot" style="background:${colors[i]}"></span>
      ${label}: <strong>${formatManYen(val)}</strong>
    </div>`;
  }).join('');
}

// --- 結果表示 ---
function showResult(data) {
  const section = document.getElementById('result-section');
  const limitValue = document.getElementById('limit-value');
  const limitValueMan = document.getElementById('limit-value-man');
  const giftAmount = document.getElementById('gift-amount');
  const detailsEl = document.getElementById('result-details');

  limitValue.textContent = formatYen(data.furusatoLimit);
  limitValueMan.textContent = '（約 ' + formatManYen(data.furusatoLimit) + '）';
  giftAmount.textContent = formatYen(data.furusatoLimit);

  const siLabel = data.socialInsuranceEstimated
    ? '社会保険料控除（年収の14%で概算）'
    : '社会保険料控除（入力値）';

  // 内訳詳細
  detailsEl.innerHTML = `
    <div class="detail-item">
      <div class="detail-label">住民税の所得割額（推計）</div>
      <div class="detail-value">${formatYen(data.residenceTax)}</div>
    </div>
    <div class="detail-item">
      <div class="detail-label">特例分に使う所得税率</div>
      <div class="detail-value">${Math.round(data.incomeTaxRate * 100)}%</div>
    </div>
    <div class="detail-item">
      <div class="detail-label">給与所得（合計所得金額）</div>
      <div class="detail-value">${formatYen(data.netIncome)}</div>
    </div>
    <div class="detail-item">
      <div class="detail-label">給与所得控除</div>
      <div class="detail-value">${formatYen(data.salaryDeduction)}</div>
    </div>
    <div class="detail-item">
      <div class="detail-label">${siLabel}</div>
      <div class="detail-value">${formatYen(data.socialInsurance)}</div>
    </div>
    <div class="detail-item">
      <div class="detail-label">基礎控除（所得税 / 住民税）</div>
      <div class="detail-value">${formatManYen(data.basicIT)} / ${formatManYen(data.basicRT)}</div>
    </div>
    <div class="detail-item">
      <div class="detail-label">課税所得（所得税 / 住民税）</div>
      <div class="detail-value">${formatManYen(data.taxableIT)} / ${formatManYen(data.taxableRT)}</div>
    </div>
    <div class="detail-item">
      <div class="detail-label">配偶者控除（所得税 / 住民税）</div>
      <div class="detail-value">${formatManYen(data.spouseIT)} / ${formatManYen(data.spouseRT)}</div>
    </div>
    <div class="detail-item">
      <div class="detail-label">扶養控除合計（所得税 / 住民税）</div>
      <div class="detail-value">${formatManYen(data.dependentIT)} / ${formatManYen(data.dependentRT)}</div>
    </div>
    <div class="detail-item">
      <div class="detail-label">調整控除</div>
      <div class="detail-value">${formatYen(data.adjustmentDeduction)}</div>
    </div>
  `;

  section.style.display = 'block';
  // 広告は結果の直前にある。そこへスクロールすると広告→結果の順で画面に入る。
  // 'nearest' だと最小距離しか動かず広告が画面外に残るため 'start' にする
  (document.getElementById('ad-slot') || section)
    .scrollIntoView({ behavior: 'smooth', block: 'start' });

  renderChart(data);
}

// --- バリデーション ---
function validate() {
  const income = parseFloat(document.getElementById('income').value);
  if (!income || income < 100 || income > 10000) {
    showFieldError('income', '年収は100万円〜10,000万円の範囲で入力してください。');
    document.getElementById('income').focus();
    return false;
  }
  return true;
}

// --- フォーム送信 ---
document.getElementById('tool-form').addEventListener('submit', function(e) {
  e.preventDefault();
  clearFieldErrors();
  if (!validate()) return;

  const data = calculate();
  showResult(data);

  // GA4イベント送信
  if (typeof gtag === 'function') {
    gtag('event', 'calculate', {
      event_category: 'furusato_simulator',
      event_label: 'income_' + Math.round(parseFloat(document.getElementById('income').value) / 100) * 100,
    });
  }
});

// --- AdSense 初期化（広告ユニットが表示されている場合） ---
document.addEventListener('DOMContentLoaded', function() {
  if (window.adsbygoogle) {
    try {
      (adsbygoogle = window.adsbygoogle || []).push({});
      (adsbygoogle = window.adsbygoogle || []).push({});
    } catch (e) {
      // AdSense未承認の場合はエラーを無視
    }
  }
});
