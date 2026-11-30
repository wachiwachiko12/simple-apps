'use strict';

/*
 * 固定資産税・都市計画税の概算。
 *
 * 一次資料（e-Gov 法令検索の現行法令。2026-12-01 に条文を直接確認）
 *  - 地方税法 第350条        固定資産税の標準税率 1.4%
 *  - 地方税法 第702条の4     都市計画税の制限税率 0.3%
 *  - 地方税法 第349条の3の2  住宅用地の課税標準の特例（第1項 1/3・第2項 小規模 1/6）
 *  - 地方税法 第702条の3     同（都市計画税。一般 2/3・小規模 1/3）
 *  - 地方税法 第351条        免税点（土地30万円・家屋20万円）
 *  - 地方税法 第20条の4の2   端数処理（1項 課税標準額は千円未満切捨／3項 税額は百円未満切捨／
 *                            6項 分割金額の千円未満端数は最初の納期限に合算）
 *  - 地方税法 附則第15条の6  新築住宅の減額（3年度分／地上3階以上の耐火建築物は5年度分、税額の1/2）
 *  - 地方税法 附則第15条の7  認定長期優良住宅（5年度分／中高層耐火建築物は7年度分）
 *  - 地方税法施行令 第52条の11 第2項第1号  住宅用地は家屋の床面積の10倍の面積まで
 *  - 地方税法施行令 附則第12条 第3項  新築住宅の減額の床面積要件（40㎡以上240㎡以下）
 *  - 地方税法施行令 附則第12条 第4項  減額対象は床面積120㎡相当部分まで
 *
 * 反映していないもの（結果と本文に明記している）
 *  - 負担調整措置（附則第17条〜第27条）。評価替えの直後は実額がこれより低くなる
 *  - 農地の課税標準（一般農地・市街化区域農地で扱いが異なり、負担調整措置が入る）
 */

let taxChart = null;

// 税率（地方税法 第350条・第702条の4）
const FIXED_RATE = 0.014;
const URBAN_RATE = 0.003;

// 免税点（地方税法 第351条）。課税標準となるべき額で判定する
const EXEMPTION_LAND = 300000;
const EXEMPTION_BUILDING = 200000;

// 住宅用地（地方税法 第349条の3の2、施行令 第52条の11）
const SMALL_SCALE_AREA_PER_DWELLING = 200;
const RESIDENTIAL_LAND_AREA_MULTIPLE = 10;

// 新築住宅の減額（地方税法施行令 附則第12条）
const NEW_BUILD_MIN_FLOOR_AREA = 40;
const NEW_BUILD_MAX_FLOOR_AREA = 240;
const NEW_BUILD_CAP_FLOOR_AREA = 120;

function fmt(val) {
  return '¥' + Math.floor(val).toLocaleString();
}

/** 課税標準額の端数（地方税法 第20条の4の2 第1項）: 千円未満切り捨て */
function floorTaxBase(v) {
  return Math.floor(v / 1000) * 1000;
}

/** 税額の端数（同 第3項）: 百円未満切り捨て */
function floorTaxAmount(v) {
  return Math.floor(v / 100) * 100;
}

/**
 * 住宅用地の特例による課税標準の割合を求める（地方税法 第349条の3の2・第702条の3）。
 *
 * 200㎡以下の部分だけが1/6で、超える部分は1/3になる「按分」である。
 * 面積が200㎡を超えたからといって、土地全体が1/3になるのではない。
 * 小規模住宅用地の枠は 200㎡ × 住居の数（同条第2項第2号）。
 * 住宅用地と扱われるのは家屋の床面積の10倍の面積まで（施行令 第52条の11 第2項第1号）。
 *
 * @returns {{fixed:number, urban:number, smallArea:number, generalArea:number,
 *            nonResidentialArea:number, cappedByFloorArea:boolean}}
 */
function calcLandSpecialRatio(opts) {
  const landArea = Number(opts.landArea) || 0;
  const landUse = opts.landUse;
  const dwellings = Math.max(1, Math.floor(Number(opts.dwellings) || 1));
  const floorArea = Number(opts.buildingFloorArea) || 0;

  const none = {
    fixed: 1,
    urban: 1,
    smallArea: 0,
    generalArea: 0,
    nonResidentialArea: landArea,
    cappedByFloorArea: false,
  };

  // 用途は3つだけ。index.html の select の value と1対1で対応させ、
  // どれにも当てはまらないものは特例なしに倒す。
  // 2026-12-01 以前は select が small/general/auto/commercial/farmland を出していたのに
  // ここが residential/farm を見ていたため、住宅用地の特例が1件も適用されていなかった。
  // 新しい用途を増やすときは必ず両方を直すこと（テストで一致を縛っている）。
  switch (landUse) {
    case 'residential':
      break;
    case 'other':     // 商業地・更地・駐車場など。特例なし
    case 'farmland':  // 農地。負担調整措置のため本ツールの対象外（特例なしで上限として出す）
    default:
      return none;
  }
  if (landArea <= 0) return none;

  // 床面積が未入力のときは10倍の上限を当てはめられないので、上限なしで計算する
  const areaCap = floorArea > 0 ? floorArea * RESIDENTIAL_LAND_AREA_MULTIPLE : landArea;
  const residentialArea = Math.min(landArea, areaCap);
  const smallArea = Math.min(residentialArea, SMALL_SCALE_AREA_PER_DWELLING * dwellings);
  const generalArea = residentialArea - smallArea;
  const nonResidentialArea = landArea - residentialArea;

  return {
    fixed: (smallArea / 6 + generalArea / 3 + nonResidentialArea) / landArea,
    urban: (smallArea / 3 + (generalArea * 2) / 3 + nonResidentialArea) / landArea,
    smallArea,
    generalArea,
    nonResidentialArea,
    cappedByFloorArea: nonResidentialArea > 0,
  };
}

/**
 * 新築住宅の減額が受けられる年度数（地方税法 附則第15条の6・第15条の7）。
 * 「新たに固定資産税が課されることとなつた年度から n 年度分」なので、
 * 新築した年度を0年として n-1 年目までが対象になる。
 */
function newBuildReductionYears(structure, isLongLife) {
  // index.html の select#buildingStructure の value と1対1。
  // 'low'（地上2階以下）/ 'midhigh'（地上3階以上の耐火建築物）の2つだけ。
  const midHigh = structure === 'midhigh';
  const low = structure === 'low';
  if (!midHigh && !low) {
    // 想定外の値は安全側（軽減期間が短いほう＝税額が高いほう）に倒す
    return isLongLife ? 5 : 3;
  }
  if (isLongLife) return midHigh ? 7 : 5;
  return midHigh ? 5 : 3;
}

/**
 * 建物の固定資産税額に掛ける減額の割合を求める。
 *
 * 減額されるのは「床面積120㎡相当部分」の税額の1/2（施行令 附則第12条 第4項）。
 * 旧実装は評価額1,200万円で頭を押さえていたが、法令が按分の基準にしているのは
 * 床面積であって評価額ではない。150㎡の住宅なら 120/150 = 80% の部分が対象。
 *
 * @returns {number} 0〜0.5
 */
function newBuildReductionRate(opts) {
  const years = newBuildReductionYears(opts.structure, !!opts.isLongLife);
  const age = Number(opts.buildingAge);
  if (!Number.isFinite(age) || age < 0 || age > years - 1) return 0;

  const floorArea = Number(opts.buildingFloorArea) || 0;
  // 床面積要件（施行令 附則第12条 第3項）。未入力では判定できないので適用しない
  if (floorArea < NEW_BUILD_MIN_FLOOR_AREA || floorArea > NEW_BUILD_MAX_FLOOR_AREA) return 0;

  const capped = Math.min(floorArea, NEW_BUILD_CAP_FLOOR_AREA);
  return (capped / floorArea) / 2;
}

/**
 * 年税額と内訳を求める。入力は円・㎡・年。
 */
function calcPropertyTax(opts) {
  const landPrice = Math.max(0, Number(opts.landPrice) || 0);
  const buildingPrice = Math.max(0, Number(opts.buildingPrice) || 0);
  const applyUrban = !!opts.applyUrban;

  const ratio = calcLandSpecialRatio(opts);

  const landFixedBase = floorTaxBase(landPrice * ratio.fixed);
  const landUrbanBase = floorTaxBase(landPrice * ratio.urban);
  const buildingBase = floorTaxBase(buildingPrice);

  // 免税点（地方税法 第351条）。都市計画税には条文上の免税点が無いため土地・家屋の
  // 固定資産税にだけ適用し、その旨を本文に書いている
  const landExempt = landPrice > 0 && landFixedBase < EXEMPTION_LAND;
  const buildingExempt = buildingPrice > 0 && buildingBase < EXEMPTION_BUILDING;

  const landFixed = landExempt ? 0 : landFixedBase * FIXED_RATE;
  const landUrban = applyUrban ? landUrbanBase * URBAN_RATE : 0;

  const reductionRate = newBuildReductionRate(opts);
  const buildingFixedBeforeReduction = buildingExempt ? 0 : buildingBase * FIXED_RATE;
  const buildingReduction = buildingFixedBeforeReduction * reductionRate;
  const buildingFixed = buildingFixedBeforeReduction - buildingReduction;
  // 新築住宅の減額は固定資産税だけで、都市計画税には及ばない（附則第15条の6）
  const buildingUrban = applyUrban ? buildingBase * URBAN_RATE : 0;

  const totalFixed = floorTaxAmount(landFixed + buildingFixed);
  const totalUrban = applyUrban ? floorTaxAmount(landUrban + buildingUrban) : 0;
  const totalAnnual = totalFixed + totalUrban;

  // 4期分納（地方税法 第20条の4の2 第6項）。千円未満の端数は第1期に寄せる
  const laterInstallment = Math.floor(totalAnnual / 4 / 1000) * 1000;
  const firstInstallment = totalAnnual - laterInstallment * 3;

  return {
    landFixedBase,
    landUrbanBase,
    buildingBase,
    landFixed,
    landUrban,
    buildingFixed,
    buildingUrban,
    buildingReduction,
    reductionRate,
    reductionYears: newBuildReductionYears(opts.structure, !!opts.isLongLife),
    totalFixed,
    totalUrban,
    totalAnnual,
    monthly: Math.floor(totalAnnual / 12),
    firstInstallment,
    laterInstallment,
    landExempt,
    buildingExempt,
    ratio,
  };
}

function calculate() {
  const landValue = parseFloat(document.getElementById('landValue').value) || 0;
  const landArea = parseFloat(document.getElementById('landArea').value) || 0;
  const landUse = document.getElementById('landUse').value;
  const dwellings = parseInt(document.getElementById('dwellings').value, 10) || 1;
  const buildingValue = parseFloat(document.getElementById('buildingValue').value) || 0;
  const buildingFloorArea = parseFloat(document.getElementById('buildingFloorArea').value) || 0;
  const structure = document.getElementById('buildingStructure').value;
  const buildingAge = parseInt(document.getElementById('buildingAge').value, 10);
  const isLongLife = document.getElementById('isLongLife').checked;
  const applyUrban = document.getElementById('applyUrbanTax').checked;

  const errEl = document.getElementById('error-msg');
  errEl.style.display = 'none';
  if (landValue <= 0 && buildingValue <= 0) {
    errEl.textContent = '土地または建物の評価額を入力してください。';
    errEl.style.display = '';
    return;
  }
  if (landValue > 0 && landUse === 'residential' && landArea <= 0) {
    errEl.textContent = '住宅用地の特例は面積で按分するため、土地面積を入力してください。';
    errEl.style.display = '';
    return;
  }

  const r = calcPropertyTax({
    landPrice: landValue * 10000,
    buildingPrice: buildingValue * 10000,
    landArea,
    landUse,
    dwellings,
    buildingFloorArea,
    structure,
    buildingAge: Number.isFinite(buildingAge) ? buildingAge : -1,
    isLongLife,
    applyUrban,
  });

  document.getElementById('totalAnnual').textContent = fmt(r.totalAnnual);
  document.getElementById('monthly').textContent = fmt(r.monthly);
  document.getElementById('firstInstallment').textContent = fmt(r.firstInstallment);
  document.getElementById('laterInstallment').textContent = fmt(r.laterInstallment);
  document.getElementById('landTaxBase').textContent = fmt(r.landFixedBase);
  document.getElementById('landUrbanBase').textContent = applyUrban ? fmt(r.landUrbanBase) : '—';
  document.getElementById('landFixedTax').textContent = fmt(r.landFixed);
  document.getElementById('landUrbanTax').textContent = applyUrban ? fmt(r.landUrban) : '—';
  document.getElementById('buildingTaxBase').textContent = fmt(r.buildingBase);
  document.getElementById('buildingUrbanBase').textContent = applyUrban ? fmt(r.buildingBase) : '—';
  document.getElementById('buildingFixedTax').textContent = fmt(r.buildingFixed);
  document.getElementById('buildingUrbanTax').textContent = applyUrban ? fmt(r.buildingUrban) : '—';
  document.getElementById('totalFixed').textContent = fmt(r.totalFixed);
  document.getElementById('totalUrban').textContent = applyUrban ? fmt(r.totalUrban) : '—';

  // 住宅用地の按分の内訳
  const breakdownEl = document.getElementById('landSpecialDetail');
  if (landUse === 'residential' && landArea > 0) {
    const parts = [];
    parts.push(`小規模住宅用地（1/6）: ${r.ratio.smallArea.toLocaleString()}㎡`);
    if (r.ratio.generalArea > 0) {
      parts.push(`一般住宅用地（1/3）: ${r.ratio.generalArea.toLocaleString()}㎡`);
    }
    if (r.ratio.nonResidentialArea > 0) {
      parts.push(
        `特例なし: ${r.ratio.nonResidentialArea.toLocaleString()}㎡` +
        '（住宅用地は家屋の床面積の10倍までのため）'
      );
    }
    breakdownEl.textContent = parts.join(' ／ ');
    breakdownEl.style.display = '';
  } else {
    breakdownEl.style.display = 'none';
  }

  // 注意・軽減の案内
  const notes = [];
  if (r.reductionRate > 0) {
    const pct = Math.round(r.reductionRate * 200);
    notes.push(
      `新築住宅の減額（${r.reductionYears}年度分）を適用しています。` +
      (pct < 100
        ? `床面積120㎡相当部分までが対象のため、建物の固定資産税の${Math.round(r.reductionRate * 100)}%（${pct}%相当部分の1/2）を減額しました。`
        : '建物の固定資産税を1/2に減額しました。')
    );
  } else if (buildingValue > 0 && Number.isFinite(buildingAge) && buildingAge >= 0 &&
             buildingAge <= newBuildReductionYears(structure, isLongLife) - 1 &&
             buildingFloorArea > 0) {
    notes.push(
      `床面積${buildingFloorArea}㎡は新築住宅の減額の要件（40㎡以上240㎡以下）から外れるため、減額を適用していません。`
    );
  }
  if (r.landExempt) {
    notes.push('土地の課税標準額が免税点（30万円）未満のため、土地の固定資産税は課されません。');
  }
  if (r.buildingExempt) {
    notes.push('建物の課税標準額が免税点（20万円）未満のため、建物の固定資産税は課されません。');
  }
  if (landUse === 'farmland') {
    notes.push(
      '農地は負担調整措置により課税標準額が評価額を大きく下回ります。' +
      '本ツールは評価額をそのまま課税標準としているため、実額よりかなり高く出ます。目安にはなりません。'
    );
  }

  const reductionBanner = document.getElementById('reductionBanner');
  if (notes.length) {
    document.getElementById('reductionText').textContent = notes.join(' ');
    reductionBanner.style.display = '';
  } else {
    reductionBanner.style.display = 'none';
  }

  renderChart(r.landFixed, r.landUrban, r.buildingFixed, r.buildingUrban);

  document.getElementById('result').style.display = '';
  // 広告は結果の直前にある。そこへスクロールすると広告→結果の順で画面に入る
  const scrollTo = document.getElementById('ad-slot') || document.getElementById('result');
  scrollTo.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function renderChart(lf, lu, bf, bu) {
  const canvas = document.getElementById('taxChart');
  const ctx = canvas && canvas.getContext ? canvas.getContext('2d') : null;
  if (!ctx) return;
  if (taxChart) taxChart.destroy();
  const labels = [];
  const data = [];
  const colors = [];
  if (lf > 0) { labels.push('土地 固定資産税'); data.push(Math.floor(lf)); colors.push('#d97706'); }
  if (bf > 0) { labels.push('建物 固定資産税'); data.push(Math.floor(bf)); colors.push('#92400e'); }
  if (lu > 0) { labels.push('土地 都市計画税'); data.push(Math.floor(lu)); colors.push('#f59e0b'); }
  if (bu > 0) { labels.push('建物 都市計画税'); data.push(Math.floor(bu)); colors.push('#b45309'); }
  taxChart = new Chart(ctx, {
    type: 'pie',
    data: { labels, datasets: [{ data, backgroundColor: colors, borderWidth: 2, borderColor: '#fff' }] },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { position: 'bottom', labels: { boxWidth: 12 } },
        tooltip: { callbacks: { label: c => `${c.label}: ¥${c.parsed.toLocaleString()}` } },
      },
    },
  });
}

document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('calcBtn').addEventListener('click', calculate);
  document.querySelectorAll('input, select').forEach(el => {
    el.addEventListener('keydown', e => { if (e.key === 'Enter') calculate(); });
  });
});
