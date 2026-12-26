'use strict';

/*
 * 拠出限度額は確定拠出年金法施行令 第36条（拠出限度額）に定められている。
 * 令和7年政令第442号「国民年金基金令等の一部を改正する政令」
 * （2025年12月24日公布・2026年12月1日施行）による改正後の額を実装している。
 *   第1号加入者・第4号加入者 …… 75,000円（国民年金基金の掛金・付加保険料を控除）
 *   第2号加入者（下記以外）   …… 62,000円
 *   第2号加入者（企業型DC）   …… 62,000円 − 事業主掛金
 *   第2号加入者（他制度あり） …… 62,000円 − 他制度掛金相当額（＋事業主掛金）
 *   第2号加入者（共済）       …… 62,000円 − 共済掛金相当額
 *   第3号加入者               …… 23,000円
 * いずれも「零を下回る場合は零」とされている。
 */

/** 第2号加入者・第5号加入者の枠（円/月）。施行令36条2〜5号・7〜10号 */
const LIMIT_BASE_NO2 = 62000;
/** 第1号加入者・第4号加入者の枠（円/月）。施行令36条1号 */
const LIMIT_BASE_NO1 = 75000;
/** 第3号加入者の額（円/月）。施行令36条6号 */
const LIMIT_BASE_NO3 = 23000;
/** 掛金の最低額（円/月）と拠出単位。個人型年金規約で定められている */
const CONTRIB_MIN = 5000;
const CONTRIB_UNIT = 1000;

/**
 * 職業種別ごとの限度額の求め方。
 *
 * base    枠の額（円/月）
 * deduct  枠から引く額の決まり方
 *          'none'  引かない
 *          'fixed' 告示で定まっている額（fixed に入れてある）
 *          'input' 読者が勤務先の額を入力する
 * fixed   deduct が 'fixed' のときの控除額（円/月）
 * salary  給与所得控除を適用するか（自営業の事業所得には適用されない）
 */
const JOB_RULES = {
  self_employed: {
    base: LIMIT_BASE_NO1, deduct: 'input', salary: false,
    label: '自営業・フリーランス（第1号被保険者）',
    deductLabel: '国民年金基金の掛金・付加保険料（月額）',
    deductHint: '国民年金基金に加入しておらず付加保険料も納めていない場合は0円のままにしてください。',
  },
  employee_none: {
    base: LIMIT_BASE_NO2, deduct: 'none', salary: true,
    label: '会社員（企業年金なし）',
  },
  employee_dc: {
    base: LIMIT_BASE_NO2, deduct: 'input', requireAmount: true, salary: true,
    label: '会社員（企業型DCのみ）',
    deductLabel: '勤務先の事業主掛金（月額）',
    deductHint: '企業型DCの加入者サイトに表示されています。分からないときは勤務先に確認してください。',
  },
  employee_db: {
    base: LIMIT_BASE_NO2, deduct: 'input', requireAmount: true, salary: true,
    label: '会社員（DB・厚生年金基金あり）',
    deductLabel: '他制度掛金相当額（＋企業型DCの事業主掛金）（月額）',
    deductHint: '他制度掛金相当額は確定給付企業年金・厚生年金基金の規約に記載されています。企業型DCにも入っている場合は事業主掛金を足した額を入れてください。',
  },
  civil_national: {
    base: LIMIT_BASE_NO2, deduct: 'fixed', fixed: 8000, salary: true,
    label: '公務員（国家公務員共済）',
  },
  civil_local: {
    base: LIMIT_BASE_NO2, deduct: 'fixed', fixed: 8000, salary: true,
    label: '公務員（地方公務員共済）',
  },
  private_school: {
    base: LIMIT_BASE_NO2, deduct: 'fixed', fixed: 7000, salary: true,
    label: '私立学校の教職員（私学共済）',
  },
  homemaker: {
    base: LIMIT_BASE_NO3, deduct: 'none', salary: true,
    label: '専業主婦（夫）（第3号被保険者）',
  },
};

/** 給与所得控除の最低保障額（本則69万円＋令和8年・9年分の特例5万円） */
const SALARY_DEDUCTION_MIN = 740000;
/** 社会保険料の概算率（年収に対する本人負担分の目安） */
const SOCIAL_INSURANCE_RATE = 0.148;
/** 個人住民税の所得割の税率（市町村6%＋道府県4%） */
const RESIDENT_TAX_RATE = 0.10;
/** 個人住民税の基礎控除（所得税とは別建て） */
const RESIDENT_BASIC_DEDUCTION = 430000;

/**
 * 施行令36条の拠出限度額を求める。
 *
 * 控除後の額が零を下回る場合は零にする（同条の各号のかっこ書き）。
 *
 * @param {string} jobType   JOB_RULES のキー
 * @param {number} deductYen 枠から引く額（円/月）。'input' の種別でのみ使う
 * @returns {number|null}    限度額（円/月）。未知の種別なら null
 */
function calcContribLimit(jobType, deductYen) {
  const rule = JOB_RULES[jobType];
  if (!rule) return null;
  let deduct = 0;
  if (rule.deduct === 'fixed') deduct = rule.fixed;
  else if (rule.deduct === 'input') deduct = Math.max(0, Math.floor(Number(deductYen) || 0));
  return Math.max(0, rule.base - deduct);
}

/**
 * 実際に選べる掛金の上限を求める。
 *
 * 掛金は1,000円単位なので、限度額を1,000円未満切り捨てた額が選べる最大になる。
 * これが最低額5,000円を下回る場合は、その月はiDeCoに拠出できない。
 *
 * @param {number} limitYen calcContribLimit の返り値
 * @returns {number} 選べる上限（円/月）。拠出できない場合は0
 */
function calcSelectableMax(limitYen) {
  const floored = Math.floor(Math.max(0, limitYen) / CONTRIB_UNIT) * CONTRIB_UNIT;
  return floored >= CONTRIB_MIN ? floored : 0;
}

function getIncomeTaxRate(taxableIncome) {
  if (taxableIncome <= 1950000)  return { rate: 0.05, deduction: 0 };
  if (taxableIncome <= 3300000)  return { rate: 0.10, deduction: 97500 };
  if (taxableIncome <= 6950000)  return { rate: 0.20, deduction: 427500 };
  if (taxableIncome <= 9000000)  return { rate: 0.23, deduction: 636000 };
  if (taxableIncome <= 18000000) return { rate: 0.33, deduction: 1536000 };
  if (taxableIncome <= 40000000) return { rate: 0.40, deduction: 2796000 };
  return { rate: 0.45, deduction: 4796000 };
}

/**
 * 給与所得控除額を求める（令和8年分）。
 * @param {number} incomeYen 給与収入（円）
 * @returns {number} 給与所得控除額（円）
 */
function calcSalaryDeduction(incomeYen) {
  const y = Math.max(0, incomeYen);
  let d;
  // 国税庁タックスアンサー1410「令和8年分・令和9年分」の表のとおり。
  // 令和7年分までにあった「収入×40%−10万円」の区分は無くなり、
  // 最低保障額が給与収入220万円まで伸びている。
  if (y <= 2200000) d = SALARY_DEDUCTION_MIN;
  else if (y <= 3600000) d = Math.floor(y * 0.30 + 80000);
  else if (y <= 6600000) d = Math.floor(y * 0.20 + 440000);
  else if (y <= 8500000) d = Math.floor(y * 0.10 + 1100000);
  else d = 1950000;
  // 控除が収入そのものを超えない（給与所得は0が下限）。
  return Math.min(d, y);
}

/**
 * 令和8年分の基礎控除額を求める（本則＋令和8年・9年分の加算）。
 * @param {number} netIncome 合計所得金額（円）
 * @returns {number} 基礎控除額（円）
 */
function calcBasicDeduction(netIncome) {
  if (netIncome > 25000000) return 0;
  if (netIncome > 24500000) return 160000;
  if (netIncome > 24000000) return 320000;
  if (netIncome > 23500000) return 480000;

  let d = 620000; // 本則（合計所得金額2,350万円以下）
  if (netIncome <= 4890000) d += 420000;      // 令和8年・9年分の加算
  else if (netIncome <= 6550000) d += 50000;  // 同上（合計所得655万円以下まで）
  return d;
}

/**
 * 所得税額を求める（復興特別所得税2.1%を含む）。
 * @param {number} taxableIncome 課税所得（円）
 * @returns {number} 税額（円）
 */
function calcIncomeTax(taxableIncome) {
  const t = Math.floor(Math.max(0, taxableIncome) / 1000) * 1000; // 1,000円未満切捨て
  if (t <= 0) return 0;
  const { rate, deduction } = getIncomeTaxRate(t);
  const base = Math.max(0, t * rate - deduction);
  return Math.floor(base * 1.021); // 復興特別所得税
}

/**
 * 個人住民税の所得割を求める（均等割は含まない概算）。
 * @param {number} taxableIncome 課税所得（円）
 * @returns {number} 税額（円）
 */
function calcResidentTax(taxableIncome) {
  const t = Math.floor(Math.max(0, taxableIncome) / 1000) * 1000;
  return Math.floor(t * RESIDENT_TAX_RATE);
}

/**
 * iDeCo掛金を差し引く前の課税所得を、所得税・住民税それぞれについて求める。
 *
 * 給与所得者は給与所得控除を引く。自営業（第1号被保険者）には給与所得控除が
 * 適用されないため、入力値を事業所得そのものとして扱う。
 *
 * @param {number} incomeManyen 年収または事業所得（万円）
 * @param {string} jobType      JOB_RULES のキー
 * @returns {{income: number, forIncomeTax: number, forResidentTax: number}} 円単位
 */
function calcTaxBases(incomeManyen, jobType) {
  const gross = Math.max(0, incomeManyen) * 10000;
  const rule = JOB_RULES[jobType];
  const useSalaryDeduction = rule ? rule.salary : true;
  const netIncome = useSalaryDeduction
    ? gross - calcSalaryDeduction(gross)       // 給与所得
    : gross;                                   // 事業所得。給与所得控除は適用されない
  const socialIns = Math.min(gross * SOCIAL_INSURANCE_RATE, netIncome);
  const afterSocial = Math.max(0, netIncome - socialIns);
  return {
    income: netIncome,
    forIncomeTax: Math.max(0, afterSocial - calcBasicDeduction(netIncome)),
    forResidentTax: Math.max(0, afterSocial - RESIDENT_BASIC_DEDUCTION),
  };
}

/**
 * 掛金の全額所得控除（小規模企業共済等掛金控除）による年間の節税額を求める。
 *
 * 税率を掛けるのではなく「掛金を引く前の税額 − 引いた後の税額」で出す。
 * こうすると課税所得が0の人は節税額も0になり、税率の境界をまたぐ場合も正しくなる。
 *
 * @param {number} incomeManyen 年収または事業所得（万円）
 * @param {string} jobType      JOB_RULES のキー
 * @param {number} annualContrib 年間掛金（円）
 * @returns {number} 年間節税額（円）
 */
function calcAnnualTaxSaving(incomeManyen, jobType, annualContrib) {
  const b = calcTaxBases(incomeManyen, jobType);
  const c = Math.max(0, annualContrib);
  const before = calcIncomeTax(b.forIncomeTax) + calcResidentTax(b.forResidentTax);
  const after = calcIncomeTax(b.forIncomeTax - c) + calcResidentTax(b.forResidentTax - c);
  return Math.max(0, before - after);
}

/**
 * 退職所得控除額を求める（所得税法30条）。
 * 20年以下は1年あたり40万円（最低保障80万円）、20年超は800万円＋超過年数×70万円。
 * 法令上の上限はない。
 *
 * @param {number} years 加入者等期間（年）
 * @returns {number} 退職所得控除額（円）
 */
function calcRetirementDeduction(years) {
  const y = Math.max(1, Math.floor(years));
  if (y <= 20) return Math.max(800000, 400000 * y);
  return 8000000 + 700000 * (y - 20);
}

let growthChart = null;
/** 計算ボタンを一度押したか。押したあとは入力の変更で引き直す */
let calcRequested = false;

/** 選択中の職業種別。未知の値が来ても既定へ戻せるようにしておく */
function currentJobType() {
  const v = document.getElementById('jobType').value;
  return Object.prototype.hasOwnProperty.call(JOB_RULES, v) ? v : 'employee_none';
}

/**
 * 控除額の入力欄の状態を読む。
 *
 * `requireAmount` の種別（企業型DCのみ・DB等あり）では、勤務先の掛金が
 * 制度上必ず存在する。空欄や0円のままでは上限が決まらないので、
 * 「枠の満額」を上限として出してはいけない（読者に有利な側にずれる）。
 *
 * @param {object} rule JOB_RULES の1件
 * @returns {{needsInput: boolean, deduct: number, unknown: boolean}}
 */
function readDeductInput(rule) {
  const needsInput = rule.deduct === 'input';
  if (rule.deduct === 'fixed') return { needsInput: false, deduct: rule.fixed, unknown: false };
  if (!needsInput) return { needsInput: false, deduct: 0, unknown: false };

  const el = document.getElementById('otherContrib');
  const raw = el ? String(el.value).trim() : '';
  const entered = raw === '' ? null : Math.max(0, Math.floor(Number(raw) || 0));
  const unknown = !!rule.requireAmount && (entered === null || entered === 0);
  return { needsInput: true, deduct: entered || 0, unknown };
}

/**
 * 職業種別に応じて控除額の入力欄を出し入れし、掛金の上限を引き直す。
 */
function updateLimits() {
  const jobType = currentJobType();
  const rule = JOB_RULES[jobType];

  // 控除額の入力欄は、必要な種別のときだけ出す
  const field = document.getElementById('other-contrib-field');
  const needsInput = rule.deduct === 'input';
  field.hidden = !needsInput;
  if (needsInput) {
    document.getElementById('other-contrib-label-text').textContent = rule.deductLabel;
    document.getElementById('other-contrib-hint').textContent = rule.deductHint;
  }

  const st = readDeductInput(rule);
  const limit = calcContribLimit(jobType, st.deduct);
  const max = calcSelectableMax(limit);
  // 勤務先の掛金が分からない状態と、引いた結果5,000円に届かない状態は
  // どちらも「この条件では結果を出せない」。理由だけ書き分ける。
  const blocked = st.unknown || max === 0;

  const warn = document.getElementById('deduct-zero-warning');
  warn.hidden = !st.unknown;

  // 枠と控除の内訳を見せる。控除があるのに結果だけ出すと、
  // 読者が自分の上限がなぜその額になったのかを確かめられない。
  let hint;
  if (st.unknown) {
    hint = '拠出限度額：企業年金等と合算した枠は月' + rule.base.toLocaleString()
      + '円です。そこから勤務先の掛金額を引いた残りがiDeCoの上限になります。'
      + 'すぐ下の欄に勤務先の掛金額を入力してください。';
  } else {
    hint = st.deduct > 0 || rule.base === LIMIT_BASE_NO2
      ? '拠出限度額：企業年金等と合算した枠 月' + rule.base.toLocaleString() + '円'
      : '拠出限度額：月' + rule.base.toLocaleString() + '円';
    if (st.deduct > 0) {
      hint += ' − 控除' + st.deduct.toLocaleString() + '円 ＝ 月' + limit.toLocaleString() + '円';
    }
    if (max === 0) {
      hint += '（1,000円単位の最低額5,000円に届かないため、iDeCoには拠出できません）';
    } else if (max !== limit) {
      hint += '（1,000円単位なので選べるのは月' + max.toLocaleString() + '円まで）';
    }
  }
  document.getElementById('limit-hint').textContent = hint;

  const sliderMax = Math.max(CONTRIB_MIN, max);
  document.getElementById('max-badge').textContent =
    st.unknown ? '上限は未確定' : max === 0 ? '拠出できません' : '上限 ' + max.toLocaleString() + '円';

  const slider = document.getElementById('monthlySlider');
  const number = document.getElementById('monthlyContrib');
  slider.max = sliderMax;
  number.max = sliderMax;
  // 上限が未確定のときは、スライダーの右端に額を出さない。
  // バッジが「未確定」なのに具体的な額が並ぶと、どちらが答えか分からなくなる。
  document.getElementById('slider-max-label').textContent =
    blocked ? '—' : max.toLocaleString() + '円';

  // 計算できない間は掛金を書き換えない。書き換えると、入力を訂正して
  // 上限が戻っても掛金だけが最低額のまま残る。
  if (!blocked) {
    const current = parseInt(number.value, 10);
    if (!(current > 0) || current > sliderMax) number.value = sliderMax;
    slider.value = number.value;
  }

  // 上限が決まらない／拠出できない条件で節税額を出すと、
  // 実行できない前提の数字を読者が持ち帰ることになる。入力と計算をまとめて止める。
  slider.disabled = blocked;
  number.disabled = blocked;
  document.getElementById('calc-btn').disabled = blocked;
  document.getElementById('calc-btn-label').textContent =
    blocked ? '上限が決まると計算できます' : '節税額を計算する';

  const notice = document.getElementById('limit-blocked');
  notice.hidden = !blocked;
  notice.textContent = st.unknown
    ? '勤務先の掛金額が分からないと、あなたの拠出限度額は決まりません。'
      + '上の欄に金額を入力してください（0円のままでは計算しません）。'
    : '控除後の拠出限度額が掛金の最低額5,000円に届かないため、'
      + 'この条件ではiDeCoに拠出できません。勤務先の掛金額をご確認ください。';

  // 入力が変わって結果が出せなくなったなら、前の結果を画面に残してはいけない。
  if (blocked) {
    hideResult();
    document.getElementById('input-error').hidden = true;
  }
}

/** 表示済みの結果を消す。入力と矛盾した古い数字が残らないようにする */
function hideResult() {
  document.getElementById('result-section').style.display = 'none';
}

/** 計算ボタンを押したあとは、入力を変えたらその場で引き直す（計算できない条件の間は何もしない） */
function recalcIfRequested() {
  if (calcRequested && !document.getElementById('calc-btn').disabled) calculate(false);
}

function syncSlider() {
  const slider = document.getElementById('monthlySlider');
  document.getElementById('monthlyContrib').value = slider.value;
  recalcIfRequested();
}

function syncInput() {
  const input = document.getElementById('monthlyContrib');
  const limit = parseInt(document.getElementById('monthlySlider').max, 10);
  const val = Math.min(parseInt(input.value, 10) || CONTRIB_MIN, limit);
  input.value = val;
  document.getElementById('monthlySlider').value = val;
  recalcIfRequested();
}

/**
 * 職業種別が変わったときに、控除額の入力をいったん空にする。
 *
 * 同じ欄が「事業主掛金」「他制度掛金相当額」「国民年金基金の掛金」と
 * 意味を変えるため、前の種別で入れた額をそのまま引き継ぐと
 * 別の制度の金額として黙って計算に入る。
 */
function onJobTypeChange() {
  document.getElementById('otherContrib').value = '';
  updateLimits();
  recalcIfRequested();
}

/**
 * 試算を実行して結果を描く。
 * @param {boolean} scroll 結果欄まで画面を送るか（ボタン押下時のみ true）
 */
function calculate(scroll) {
  if (scroll) calcRequested = true;
  const income = parseFloat(document.getElementById('income').value) || 0;
  const monthly = parseInt(document.getElementById('monthlyContrib').value, 10) || 0;
  const period = parseInt(document.getElementById('period').value, 10) || 0;
  const rate = parseFloat(document.getElementById('returnRate').value) || 0;

  // 無言で何も起きないと、読者はツールが壊れていると受け取る。
  // どの欄が足りないかを名指しする。
  const missing = [];
  if (income <= 0) missing.push('年収（税込）');
  if (monthly <= 0) missing.push('月々の掛金');
  if (period <= 0) missing.push('積立期間');
  const err = document.getElementById('input-error');
  if (missing.length) {
    err.hidden = false;
    err.textContent = missing.join('・') + ' を入力してください。';
    hideResult();
    return;
  }
  err.hidden = true;

  const jobType = currentJobType();
  const annualContrib = monthly * 12;
  const annualTaxSaving = calcAnnualTaxSaving(income, jobType, annualContrib);
  // 掛金に対してどれだけ税が減るかの割合。課税所得が0なら0%になる。
  const reductionRate = annualContrib > 0 ? annualTaxSaving / annualContrib : 0;
  const totalTaxSaving = annualTaxSaving * period;

  const monthlyRate = rate / 100 / 12;
  const months = period * 12;
  let totalAssets;
  if (monthlyRate === 0) {
    totalAssets = monthly * months;
  } else {
    totalAssets = Math.round(monthly * ((Math.pow(1 + monthlyRate, months) - 1) / monthlyRate) * (1 + monthlyRate));
  }
  const principal = monthly * months;
  const gain = totalAssets - principal;

  document.getElementById('annual-tax-saving').textContent = '¥' + annualTaxSaving.toLocaleString();
  document.getElementById('annual-tax-rate').textContent =
    annualTaxSaving > 0
      ? `掛金に対する軽減率: ${(reductionRate * 100).toFixed(1)}%`
      : '課税所得が0のため所得控除による節税は生じません';
  document.getElementById('total-tax-saving').textContent = '¥' + totalTaxSaving.toLocaleString();
  document.getElementById('period-years').textContent = `積立期間: ${period}年`;
  document.getElementById('total-assets').textContent = '¥' + totalAssets.toLocaleString();
  document.getElementById('investment-gain').textContent = `うち運用益: ¥${gain.toLocaleString()}`;
  document.getElementById('legend-principal').textContent = '¥' + principal.toLocaleString();
  document.getElementById('legend-gain').textContent = '¥' + gain.toLocaleString();

  const barTotal = principal + gain;
  document.getElementById('bar-principal').style.width = (principal / barTotal * 100) + '%';
  document.getElementById('bar-gain').style.width = (gain / barTotal * 100) + '%';

  // 結果が「どの入力に対する答えか」を結果の先頭に書く。
  // これが無いと、入力を変えたときに古い結果かどうかを読者が見分けられない。
  const rule = JOB_RULES[jobType];
  const st = readDeductInput(rule);
  const limit = calcContribLimit(jobType, st.deduct);
  let limitText = rule.label + '／拠出限度額 月' + limit.toLocaleString() + '円';
  if (st.deduct > 0) {
    limitText += '（枠' + rule.base.toLocaleString() + '円 − 控除' + st.deduct.toLocaleString() + '円）';
  }
  limitText += '／年収 ' + income.toLocaleString() + '万円'
    + '／掛金 月' + monthly.toLocaleString() + '円'
    + '／' + period + '年間'
    + '／利回り 年' + rate + '%';
  document.getElementById('limit-summary').textContent = limitText;

  const lumpsumDeduction = calcRetirementDeduction(period);
  document.getElementById('lumpsum-deduction').textContent = '¥' + lumpsumDeduction.toLocaleString();
  document.getElementById('annuity-deduction').textContent = '公的年金等控除が適用';

  renderChart(period, monthly, monthlyRate);

  document.getElementById('result-section').style.display = '';
  if (scroll) {
    const target = document.getElementById('ad-slot') || document.getElementById('result-section');
    target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

function renderChart(period, monthly, monthlyRate) {
  const labels = [];
  const principals = [];
  const gains = [];
  for (let y = 1; y <= period; y++) {
    const months = y * 12;
    let assets;
    if (monthlyRate === 0) {
      assets = monthly * months;
    } else {
      assets = Math.round(monthly * ((Math.pow(1 + monthlyRate, months) - 1) / monthlyRate) * (1 + monthlyRate));
    }
    const p = monthly * months;
    labels.push(y + '年');
    principals.push(Math.round(p / 10000));
    gains.push(Math.round((assets - p) / 10000));
  }

  // 引き直しのたびに作り直すと、スライダー操作中にグラフが点滅する。
  if (growthChart) {
    growthChart.data.labels = labels;
    growthChart.data.datasets[0].data = principals;
    growthChart.data.datasets[1].data = gains;
    growthChart.update('none');
    return;
  }
  const ctx = document.getElementById('growthChart').getContext('2d');
  growthChart = new Chart(ctx, {
    type: 'bar',
    data: {
      labels,
      datasets: [
        { label: '元本(万円)', data: principals, backgroundColor: '#3b82f6', stack: 'a' },
        { label: '運用益(万円)', data: gains, backgroundColor: '#10b981', stack: 'a' },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => `${c.dataset.label}: ${c.parsed.y}万円` } } },
      scales: {
        x: { stacked: true, ticks: { maxTicksLimit: 10 } },
        y: { stacked: true, ticks: { callback: v => v + '万' } },
      },
    },
  });
}

document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('jobType').addEventListener('change', onJobTypeChange);
  document.getElementById('otherContrib').addEventListener('input', () => {
    updateLimits();
    recalcIfRequested();
  });
  document.getElementById('monthlySlider').addEventListener('input', syncSlider);
  document.getElementById('monthlyContrib').addEventListener('input', syncInput);
  // 結果を出したあとは、残りの入力を変えてもその場で引き直す。
  // 初回だけボタンを押させる（結果が出る前に結果欄を空で見せないため）。
  for (const id of ['income', 'period', 'returnRate']) {
    document.getElementById(id).addEventListener('input', recalcIfRequested);
  }
  document.getElementById('calc-btn').addEventListener('click', () => calculate(true));
  updateLimits();
});
