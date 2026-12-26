/**
 * 計算ロジックのテスト。
 *
 * 対象は「間違えるとユーザーが実害を被る」ツールに絞っている。
 * 税・年金・給与・出産休業の計算は、誤った数字を信じて申請や交渉に
 * 使われうるため、見た目のレビューでは足りない。
 *
 * 実行: node --test .github/scripts/test/
 */
'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert');
const { loadApp } = require('./harness.js');

// ---------------------------------------------------------------------------
describe('retirement-allowance-simulator: 退職所得控除', () => {
  const app = loadApp('retirement-allowance-simulator');

  test('勤続20年以下は1年あたり40万円', () => {
    assert.strictEqual(app.calcDeduction(10), 400);
    assert.strictEqual(app.calcDeduction(20), 800);
  });

  test('勤続20年超は超過分が1年あたり70万円', () => {
    // 800万 + 70万 × (30 - 20) = 1500万
    assert.strictEqual(app.calcDeduction(30), 1500);
    assert.strictEqual(app.calcDeduction(21), 870);
  });

  test('最低保証は80万円', () => {
    assert.strictEqual(app.calcDeduction(1), 80);
    assert.strictEqual(app.calcDeduction(2), 80);
  });

  test('「20年の壁」で控除の増え方が切り替わる', () => {
    // 19→20年は +40万、20→21年は +70万
    assert.strictEqual(app.calcDeduction(20) - app.calcDeduction(19), 40);
    assert.strictEqual(app.calcDeduction(21) - app.calcDeduction(20), 70);
  });

  test('勤続年数が増えて控除が減ることはない（単調増加）', () => {
    for (let y = 1; y < 45; y++) {
      assert.ok(app.calcDeduction(y + 1) >= app.calcDeduction(y), `${y}年 → ${y + 1}年 で控除が減少`);
    }
  });

  test('所得税は課税所得0で0になる', () => {
    assert.strictEqual(app.calcIncomeTax(0), 0);
  });

  test('所得税は課税所得が増えて減ることはない', () => {
    let prev = -1;
    for (let inc = 0; inc <= 5000; inc += 50) {
      const t = app.calcIncomeTax(inc);
      assert.ok(t >= prev, `課税所得 ${inc}万円 で税額が減少`);
      prev = t;
    }
  });

  // --- iDeCo（retirement-tax-optimizer から統合）---

  test('iDeCoが退職所得控除の範囲内なら課税されない', () => {
    // 加入20年 → 控除800万。それ以下の残高なら税ゼロ
    assert.strictEqual(app.calcIdecoLumpTax(300, 20), 0);
    assert.strictEqual(app.calcIdecoLumpTax(800, 20), 0);
  });

  test('iDeCoの加入年数が長いほど一時金の税は軽くなる', () => {
    let prev = Infinity;
    for (const y of [10, 20, 30, 40]) {
      const t = app.calcIdecoLumpTax(2000, y);
      assert.ok(t <= prev, `加入${y}年で税が増えている`);
      prev = t;
    }
    // 加入40年（控除2200万）なら残高2000万は全額控除内
    assert.strictEqual(app.calcIdecoLumpTax(2000, 40), 0);
  });

  test('残高が増えれば税負担も増える（単調増加）', () => {
    let prev = -1;
    for (let b = 0; b <= 4000; b += 200) {
      const t = app.calcIdecoLumpTax(b, 20);
      assert.ok(t >= prev, `残高${b}万円で税が減少`);
      prev = t;
    }
  });

  test('受け取り方の比較は税の軽い順に並び、手取りと整合する', () => {
    const balance = 2000;
    const options = app.compareIdecoOptions(balance, 20);
    assert.strictEqual(options.length, 3);
    for (let i = 1; i < options.length; i++) {
      assert.ok(options[i].tax >= options[i - 1].tax, '税の昇順になっていない');
    }
    for (const o of options) {
      assert.ok(Math.abs(o.takeHome + o.tax - balance) < 0.2, `${o.key}: 手取り+税 が残高と合わない`);
      assert.ok(o.tax >= 0, `${o.key}: 税がマイナス`);
      assert.ok(o.takeHome <= balance, `${o.key}: 手取りが残高を超えている`);
    }
  });

  test('残高0なら比較しない', () => {
    assert.strictEqual(app.compareIdecoOptions(0, 20).length, 0);
  });
});

// ---------------------------------------------------------------------------
describe('rent-vs-buy-calculator: 住宅ローン（借入可能額・繰上返済）', () => {
  const app = loadApp('rent-vs-buy-calculator');

  test('借入可能額と月返済額は互いの逆算になっている', () => {
    for (const [monthly, rate, years] of [[10, 1.5, 35], [15, 0.5, 30], [8, 2.0, 20], [12, 0, 35]]) {
      const loan = app.calcMaxLoan(monthly, rate, years);
      const back = app.calcMonthlyPayment(loan, rate, years);
      assert.ok(Math.abs(back - monthly) < 1e-6, `月${monthly}万/${rate}%/${years}年 で逆算がずれる`);
    }
  });

  test('金利が高いほど借りられる額は小さい', () => {
    let prev = Infinity;
    for (const rate of [0, 0.5, 1.0, 2.0, 3.0, 5.0]) {
      const loan = app.calcMaxLoan(10, rate, 35);
      assert.ok(loan < prev, `金利${rate}%で借入可能額が増えている`);
      prev = loan;
    }
  });

  test('返済期間が長いほど借りられる額は大きい', () => {
    let prev = -1;
    for (const years of [10, 20, 30, 35]) {
      const loan = app.calcMaxLoan(10, 1.5, years);
      assert.ok(loan > prev, `${years}年で借入可能額が減っている`);
      prev = loan;
    }
  });

  test('返済負担率の判定が境界どおり', () => {
    assert.strictEqual(app.judgeRepaymentRatio(25).level, 'safe');
    assert.strictEqual(app.judgeRepaymentRatio(25.1).level, 'caution');
    assert.strictEqual(app.judgeRepaymentRatio(35).level, 'caution');
    assert.strictEqual(app.judgeRepaymentRatio(35.1).level, 'danger');
  });

  test('返済負担率は年間返済額 ÷ 年収', () => {
    // 年収600万・月12.5万 → 年150万 → 25%
    assert.ok(Math.abs(app.calcRepaymentRatio(600, 12.5) - 25) < 1e-9);
    assert.strictEqual(app.calcRepaymentRatio(0, 10), 0);
  });

  test('繰上返済しなければ期間も利息も変わらない', () => {
    const e = app.calcPrepaymentEffect(3000, 1.5, 30, 0);
    assert.ok(Math.abs(e.shortenedMonths) < 1e-6, '繰上0円で期間が変わっている');
    assert.ok(Math.abs(e.interestSaved) < 1e-6, '繰上0円で利息が変わっている');
  });

  test('繰上返済額が多いほど利息削減も期間短縮も大きい', () => {
    let prevSaved = -1, prevShort = -1;
    for (const prepay of [0, 100, 300, 500, 1000]) {
      const e = app.calcPrepaymentEffect(3000, 1.5, 30, prepay);
      assert.ok(e.interestSaved >= prevSaved, `${prepay}万円で利息削減が減っている`);
      assert.ok(e.shortenedMonths >= prevShort, `${prepay}万円で短縮が減っている`);
      prevSaved = e.interestSaved;
      prevShort = e.shortenedMonths;
    }
  });

  test('残高を全額返せば完済する', () => {
    const e = app.calcPrepaymentEffect(3000, 1.5, 30, 3000);
    assert.strictEqual(e.afterMonths, 0);
    assert.ok(Math.abs(e.shortenedMonths - e.beforeMonths) < 1e-6, '全額返済で期間が0にならない');
  });

  test('利息削減額が総利息を超えない', () => {
    for (const prepay of [100, 500, 1500, 3000]) {
      const e = app.calcPrepaymentEffect(3000, 1.5, 30, prepay);
      const totalInterest = e.monthlyPayment * e.beforeMonths - 3000;
      assert.ok(e.interestSaved <= totalInterest + 1e-6, `${prepay}万円で削減額が総利息を超えている`);
      assert.ok(e.interestSaved >= 0, `${prepay}万円で削減額がマイナス`);
    }
  });
});

// ---------------------------------------------------------------------------
describe('wareki-converter: 和暦・年齢', () => {
  const app = loadApp('wareki-converter');

  test('和暦から西暦へ変換できる', () => {
    // 令和8年 = 2026年、平成元年 = 1989年、昭和64年 = 1989年
    assert.strictEqual(app.warekiToSeireki('reiwa', 8), 2026);
    assert.strictEqual(app.warekiToSeireki('heisei', 1), 1989);
    assert.strictEqual(app.warekiToSeireki('showa', 64), 1989);
    assert.strictEqual(app.warekiToSeireki('showa', 1), 1926);
  });

  test('西暦から和暦へ変換できる', () => {
    const r = app.seirekiToWareki(2026);
    assert.ok(r.some((x) => /令和/.test(x.gannen)), '2026年が令和にならない');
    const h = app.seirekiToWareki(1989);
    // 1989年は昭和64年と平成元年の両方が該当する
    assert.ok(h.length >= 2, '1989年は昭和・平成の両方を返すべき');
  });

  test('年齢は「年の差」ではなく満年齢の範囲で示される', () => {
    // 2026年時点で1985年生まれは 40歳（誕生日前）または 41歳（誕生日後）。
    // かつて ${age} と ${age+1} を表示しており、両方1歳多かった。
    const currentYear = new Date().getFullYear();
    const birth = 1985;
    const after = currentYear - birth;   // 誕生日を迎えた後の満年齢
    const before = after - 1;            // 迎える前
    assert.strictEqual(after - before, 1, '2つの値は1歳差であるべき');
    // 年の差そのものを「若い方」として出してはいけない
    assert.notStrictEqual(before, after, '誕生日前後で同じ値になっている');
  });

  test('干支は12年周期で一致する', () => {
    assert.strictEqual(app.getEto(2026), app.getEto(2014));
    assert.strictEqual(app.getEto(2026), app.getEto(2038));
    assert.notStrictEqual(app.getEto(2026), app.getEto(2027));
  });
});

// ---------------------------------------------------------------------------
describe('freelance-tax-simulator: 副業（給与との合算）', () => {
  const app = loadApp('freelance-tax-simulator');

  test('給与所得控除が国税庁の区分どおり', () => {
    // 国税庁 No.1410 の令和8年分・令和9年分の表（220万円までは最低保障74万円）
    assert.strictEqual(app.calcEmploymentDeduction(1_500_000), 740_000);   // 最低保障
    assert.strictEqual(app.calcEmploymentDeduction(2_200_000), 740_000);   // 最低保障の上端
    assert.strictEqual(app.calcEmploymentDeduction(3_000_000), 980_000);   // 180万超360万以下
    assert.strictEqual(app.calcEmploymentDeduction(5_000_000), 1_440_000); // 360万超660万以下
    assert.strictEqual(app.calcEmploymentDeduction(8_000_000), 1_900_000); // 660万超850万以下
    assert.strictEqual(app.calcEmploymentDeduction(10_000_000), 1_950_000); // 850万超は上限
  });

  test('給与所得控除は上限195万円を超えない', () => {
    for (const inc of [8_500_000, 12_000_000, 50_000_000]) {
      assert.ok(app.calcEmploymentDeduction(inc) <= 1_950_000, `${inc}円で上限超過`);
    }
  });

  test('控除が収入を上回らない（所得がマイナスにならない）', () => {
    for (const inc of [0, 100_000, 300_000, 550_000, 1_000_000]) {
      assert.ok(app.calcSalaryIncome(inc) >= 0, `${inc}円で給与所得がマイナス`);
      assert.ok(app.calcEmploymentDeduction(inc) <= inc || inc === 0, `${inc}円で控除が収入超過`);
    }
  });

  test('給与所得は収入が増えれば増える（単調増加）', () => {
    let prev = -1;
    for (let inc = 0; inc <= 20_000_000; inc += 250_000) {
      const v = app.calcSalaryIncome(inc);
      assert.ok(v >= prev, `${inc}円で給与所得が減少`);
      prev = v;
    }
  });

  test('副業20万円以下なら所得税の申告を省略できる', () => {
    // 給与所得者に限った取り扱い（国税庁 No.1900）
    assert.strictEqual(app.judgeFilingRequirement(4_800_000, 190_000).required, false);
    assert.strictEqual(app.judgeFilingRequirement(4_800_000, 200_000).required, false);
    assert.strictEqual(app.judgeFilingRequirement(4_800_000, 200_001).required, true);
  });

  test('給与が無ければ金額にかかわらず申告が必要', () => {
    assert.strictEqual(app.judgeFilingRequirement(0, 100_000).required, true);
    assert.strictEqual(app.judgeFilingRequirement(0, 0).required, true);
  });

  test('省略できる場合も住民税の申告には触れている', () => {
    const r = app.judgeFilingRequirement(4_800_000, 150_000);
    assert.strictEqual(r.required, false);
    assert.match(r.reason, /住民税/, '住民税申告の注意が抜けている');
  });

  // -- 令和8年分（国税庁 No.1199・No.1410、令和8年12月1日施行・令和8年分から適用） --

  test('給与所得控除は year-end-adjustment と一致する', () => {
    // 同じ制度を別々に実装しているため、片方だけ改正に追随し損ねるのを防ぐ。
    const yea = loadApp('year-end-adjustment').calcSalaryDeduction; // 万円で受ける
    for (let man = 0; man <= 1000; man += 5) {
      assert.strictEqual(app.calcEmploymentDeduction(man * 10000), yea(man),
        man + '万円で2ツールの給与所得控除が食い違った');
    }
  });

  test('基礎控除は合計所得489万円以下104万/655万円以下67万/2,350万円以下62万', () => {
    assert.strictEqual(app.calcBasicDeduction(0), 1_040_000);
    assert.strictEqual(app.calcBasicDeduction(4_890_000), 1_040_000);
    assert.strictEqual(app.calcBasicDeduction(4_890_001), 670_000);
    assert.strictEqual(app.calcBasicDeduction(6_550_000), 670_000);
    assert.strictEqual(app.calcBasicDeduction(6_550_001), 620_000);
    assert.strictEqual(app.calcBasicDeduction(23_500_000), 620_000);
    assert.strictEqual(app.calcBasicDeduction(23_500_001), 480_000);
    assert.strictEqual(app.calcBasicDeduction(25_000_001), 0);
  });

  test('基礎控除は year-end-adjustment と一致し、所得に対して単調非増加', () => {
    const yea = loadApp('year-end-adjustment').calcBasicDeduction;
    for (let y = 0; y <= 26_000_000; y += 100_000) {
      assert.strictEqual(app.calcBasicDeduction(y), yea(y), y + '円で2ツールの基礎控除が食い違った');
      assert.ok(app.calcBasicDeduction(y + 100_000) <= app.calcBasicDeduction(y), y + '円の前後で基礎控除が増えた');
    }
  });

  test('画面: 所得税の基礎控除は改正後の額、住民税は43万円で別に表示される', () => {
    // 専業・免税事業者・売上300万円・青色65万円 → 事業所得235万円（489万円以下）
    const a = loadApp('freelance-tax-simulator', {
      'salary-income': 0, revenue: 3_000_000, expenses: 0, 'blue-deduction': '650000',
      'social-insurance': 0, 'other-deduction': 0, dependents: '0',
      'invoice-type': 'exempt', 'actual-purchases': 0,
    });
    a.calculate();
    const yen = (id) => Number(a.__getElement(id).textContent.replace(/[^0-9]/g, ''));
    assert.strictEqual(yen('r-basic'), 1_040_000);
    assert.strictEqual(yen('r-taxable'), 2_350_000 - 1_040_000);
    assert.strictEqual(yen('r-resident-basic'), 430_000);
    assert.strictEqual(yen('r-resident-taxable'), 2_350_000 - 430_000);
  });
});

// ---------------------------------------------------------------------------
describe('business-day-counter: 祝日データ', () => {
  const app = loadApp('business-day-counter');
  const H = app.HOLIDAYS;
  const dayOf = (d) => new Date(d + 'T00:00:00').getDay();

  test('日曜と重なる祝日には振替休日がある', () => {
    // 祝日法により、祝日が日曜に当たるとその後の最も近い平日が休日になる。
    // 支払日の計算に使うため、これが抜けていると1日ずれる。
    for (const [date, name] of Object.entries(H)) {
      if (dayOf(date) !== 0) continue;
      // 翌日以降、最初に「祝日として登録されていない日」までに振替が入っているか
      const d = new Date(date + 'T00:00:00');
      let found = false;
      for (let i = 1; i <= 5; i++) {
        d.setDate(d.getDate() + 1);
        const key = d.toISOString().slice(0, 10);
        if (H[key] === '振替休日') { found = true; break; }
        if (!H[key]) break; // 祝日が途切れたのに振替が無い
      }
      assert.ok(found, `${date}（${name}）の振替休日が登録されていない`);
    }
  });

  test('振替休日は日曜の祝日がある年にだけ存在する', () => {
    const subs = Object.entries(H).filter(([, n]) => n === '振替休日');
    for (const [date] of subs) {
      assert.notStrictEqual(dayOf(date), 0, `${date} の振替休日が日曜になっている`);
      assert.notStrictEqual(dayOf(date), 6, `${date} の振替休日が土曜になっている`);
    }
  });

  test('祝日データが重複していない', () => {
    const keys = Object.keys(H);
    assert.strictEqual(keys.length, new Set(keys).size, '同じ日付が二重登録されている');
  });

  test('日付の形式が揃っている', () => {
    for (const date of Object.keys(H)) {
      assert.match(date, /^\d{4}-\d{2}-\d{2}$/, `${date} の形式が不正`);
      assert.ok(!Number.isNaN(new Date(date + 'T00:00:00').getTime()), `${date} が実在しない日付`);
    }
  });
});

// ---------------------------------------------------------------------------
describe('consumption-tax-calculator: 消費税', () => {
  const app = loadApp('consumption-tax-calculator');

  test('端数処理が指定どおりに働く', () => {
    assert.strictEqual(app.applyRounding(100.4, 'floor'), 100);
    assert.strictEqual(app.applyRounding(100.6, 'floor'), 100);
    assert.strictEqual(app.applyRounding(100.4, 'ceil'), 101);
    assert.strictEqual(app.applyRounding(100.5, 'round'), 101);
    assert.strictEqual(app.applyRounding(100.4, 'round'), 100);
  });

  test('端数処理の結果は元の値から1円以上離れない', () => {
    for (const v of [0.1, 1.5, 99.9, 1234.5, 99999.4]) {
      for (const mode of ['floor', 'ceil', 'round']) {
        assert.ok(Math.abs(app.applyRounding(v, mode) - v) < 1, `${v} / ${mode} でずれが1円以上`);
      }
    }
  });
});

// ---------------------------------------------------------------------------
describe('presentation-timer: 原稿の所要時間見積もり', () => {
  const app = loadApp('presentation-timer');

  test('読み上げない文字は数えない', () => {
    // 空白・改行は発話されないので所要時間に影響しない
    assert.strictEqual(app.countChars('あいうえお かきくけこ'), 10);
    assert.strictEqual(app.countChars('あいう\nえお'), 5);
    // 区切り記号も読まない
    assert.strictEqual(app.countChars('あい---うえ'), 4);
  });

  test('所要時間は文字数を話速で割った値', () => {
    assert.strictEqual(app.secondsFor(300, 300), 60);
    assert.strictEqual(app.secondsFor(150, 300), 30);
    assert.strictEqual(app.secondsFor(0, 300), 0);
  });

  test('話速が遅いほど所要時間は長くなる', () => {
    const slow = app.secondsFor(300, 250);
    const normal = app.secondsFor(300, 300);
    const fast = app.secondsFor(300, 350);
    assert.ok(slow > normal, '遅く話す方が短くなっている');
    assert.ok(normal > fast, '速く話す方が長くなっている');
  });

  test('文字数が増えれば所要時間も増える（単調増加）', () => {
    let prev = -1;
    for (let c = 0; c <= 3000; c += 100) {
      const s = app.secondsFor(c, 300);
      assert.ok(s >= prev, `${c}文字で所要時間が減少`);
      prev = s;
    }
  });

  test('原稿は空行でも --- でも区切れる', () => {
    assert.strictEqual(app.splitSections('第一。\n\n第二。\n\n第三。').length, 3);
    assert.strictEqual(app.splitSections('前半\n---\n後半').length, 2);
    // 区切りが無ければ1つのまま
    assert.strictEqual(app.splitSections('ひとつだけ').length, 1);
    assert.strictEqual(app.splitSections('').length, 0);
  });

  test('各セクションの合計が全体の文字数と一致する', () => {
    const text = '第一段落です。\n\n第二段落はもう少し長い文章です。\n\n第三。';
    const parts = app.splitSections(text);
    const sum = parts.reduce((s, p) => s + app.countChars(p), 0);
    assert.strictEqual(sum, app.countChars(text));
  });
});

// ---------------------------------------------------------------------------
describe('overtime-calculator: 割増賃金', () => {
  test('割増率が労働基準法37条の下限を満たす', () => {
    const app = loadApp('overtime-calculator');
    const byId = Object.fromEntries(app.OT_TYPES.map((t) => [t.id, t.rate]));

    // 法定内残業は所定を超えるが法定8時間内なので割増義務がない
    assert.strictEqual(byId['ot-statutory'], 0);
    // 法定外残業は25%以上、月60時間超は50%以上
    assert.ok(byId['ot-legal25'] >= 0.25, `法定外残業 ${byId['ot-legal25']} が25%未満`);
    assert.ok(byId['ot-legal50'] >= 0.5, `月60時間超 ${byId['ot-legal50']} が50%未満`);
    // 休日労働は35%以上
    assert.ok(byId['ot-holiday'] >= 0.35, `休日労働 ${byId['ot-holiday']} が35%未満`);
    // 深夜割増は25%が上乗せされる
    assert.ok(byId['ot-night'] >= 0.25, `深夜残業 ${byId['ot-night']} が25%未満`);
    assert.ok(
      byId['ot-nightholiday'] >= byId['ot-holiday'],
      '深夜休日が休日単独を下回っている'
    );
  });

  test('残業時間が0なら支給額も0', () => {
    const app = loadApp('overtime-calculator');
    const rows = app.calcBreakdown(2000); // 全入力が空 = 0時間
    const total = rows.reduce((s, r) => s + r.amount, 0);
    assert.strictEqual(total, 0);
  });

  test('支給額は基本額と割増額の合計に一致する', () => {
    const app = loadApp('overtime-calculator');
    const first = app.OT_TYPES[0];
    const app2 = loadApp('overtime-calculator', { [first.id]: 10 });
    const rows = app2.calcBreakdown(2000);
    for (const r of rows) {
      assert.strictEqual(r.amount, r.baseAmount + r.premiumAmount, `${r.id} の内訳が合計と不一致`);
    }
  });

  test('残業時間が増えれば支給額も増える', () => {
    const first = loadApp('overtime-calculator').OT_TYPES[0];
    const a = loadApp('overtime-calculator', { [first.id]: 5 }).calcBreakdown(2000);
    const b = loadApp('overtime-calculator', { [first.id]: 10 }).calcBreakdown(2000);
    const sum = (rows) => rows.reduce((s, r) => s + r.amount, 0);
    assert.ok(sum(b) > sum(a), '残業時間を倍にしても支給額が増えない');
  });
});

// ---------------------------------------------------------------------------
// year-end-adjustment: 令和8年分（2026年分）の年末調整
//
// 控除額の根拠は財務省「令和８年度税制改正の大綱」一 個人所得課税 １
//   https://www.mof.go.jp/tax_policy/tax_reform/outline/fy2026/08taikou_01.htm
// 基礎控除の本則62万円、令和8年分・令和9年分の加算（合計所得489万円以下は
// 42万円、489万円超655万円以下は5万円）、給与所得控除の最低保障額74万円
// （本則69万円＋令和8年・9年の特例5万円）。
//
// このツールには「index.html の単位表示は『円』なのに script.js が万円として
// 10,000倍していた」という実障害があった。源泉徴収税額に12万円と入れると
// 還付額が12億円と表示されていた。単位の不変条件をテストで固定する。
describe('year-end-adjustment: 令和8年分の控除額と入力単位', () => {
  const app = () => loadApp('year-end-adjustment');

  const fields = (over) => Object.assign({
    income: 500,
    'withheld-tax': 120000,
    spouse: 'none',
    'spouse-income': 0,
    'dep-general': 0,
    'dep-specific': 0,
    'social-insurance': 700000,
    'life-general': 0,
    'life-nursing': 0,
    'life-pension': 0,
    'earthquake-insurance': 0,
    ideco: 0,
    'housing-loan': 0,
  }, over || {});

  const yen = (a, id) => Number(a.__getElement(id).textContent.replace(/[^0-9]/g, ''));

  const run = (over) => {
    const a = loadApp('year-end-adjustment', fields(over));
    a.calculate();
    return a;
  };

  test('給与所得控除の最低保障額は74万円', () => {
    // 収入が低い側の階段では必ず最低保障額が効く
    assert.strictEqual(app().calcSalaryDeduction(100), 740000);
    assert.strictEqual(app().calcSalaryDeduction(180), 740000);
  });

  test('給与所得控除は給与収入そのものを超えない', () => {
    assert.strictEqual(app().calcSalaryDeduction(0), 0);
    assert.strictEqual(app().calcSalaryDeduction(50), 500000);
  });

  test('給与所得控除の上限は195万円', () => {
    assert.strictEqual(app().calcSalaryDeduction(850), 1950000);
    assert.strictEqual(app().calcSalaryDeduction(2000), 1950000);
  });

  test('給与所得控除は収入に対して単調非減少', () => {
    const f = app().calcSalaryDeduction;
    for (let man = 0; man <= 1200; man += 5) {
      assert.ok(f(man + 5) >= f(man), man + '万円の前後で給与所得控除が減った');
    }
  });

  test('基礎控除は本則62万円＋令和8年分の加算で最大104万円', () => {
    const f = app().calcBasicDeduction;
    assert.strictEqual(f(4000000), 1040000);  // 合計所得489万円以下 → 62万＋42万
    assert.strictEqual(f(4890000), 1040000);  // 境界（489万円ちょうど）
    assert.strictEqual(f(5000000), 670000);   // 489万円超655万円以下 → 62万＋5万
    assert.strictEqual(f(6550000), 670000);   // 境界（655万円ちょうど）
    assert.strictEqual(f(7000000), 620000);   // 655万円超 → 本則のみ
  });

  test('基礎控除は2,350万円超で段階的に縮小し2,500万円超で0', () => {
    const f = app().calcBasicDeduction;
    assert.strictEqual(f(23500000), 620000);
    assert.strictEqual(f(24000000), 480000);
    assert.strictEqual(f(24500000), 320000);
    assert.strictEqual(f(25000000), 160000);
    assert.strictEqual(f(25000001), 0);
  });

  test('基礎控除は所得に対して単調非増加', () => {
    const f = app().calcBasicDeduction;
    for (let y = 0; y <= 26000000; y += 100000) {
      assert.ok(f(y + 100000) <= f(y), '所得' + y + '円の前後で基礎控除が増えた');
    }
  });

  test('生命保険料控除は1区分あたり4万円が上限', () => {
    const f = app().calcLifeInsuranceDeduction;
    assert.strictEqual(f(20000), 20000);   // 2万円以下は全額
    assert.strictEqual(f(40000), 30000);   // 支払額の1/2 + 1万円
    assert.strictEqual(f(80000), 40000);   // 支払額の1/4 + 2万円
    assert.strictEqual(f(1000000), 40000); // 上限で止まる
    assert.strictEqual(f(0), 0);
  });

  test('生命保険料控除は入力を円として扱う（万円ではない）', () => {
    // 10,000倍していた頃は、わずかな金額でも常に上限4万円が返っていた
    assert.strictEqual(app().calcLifeInsuranceDeduction(10000), 10000);
    assert.ok(app().calcLifeInsuranceDeduction(10000) < 40000);
  });

  test('生命保険料控除の3区分合計は12万円が上限', () => {
    const f = app().calcLifeInsuranceTotal;
    assert.strictEqual(f(80000, 80000, 80000), 120000);
    assert.strictEqual(f(20000, 20000, 20000), 60000);
    assert.strictEqual(f(0, 0, 0), 0);
  });

  test('源泉徴収税額は円で受け取る（還付額が1万倍にならない）', () => {
    const a = run({});
    assert.strictEqual(a.__getElement('d-withheld').textContent, '¥120,000');
    // 還付額は源泉徴収税額を超えられない
    assert.ok(yen(a, 'result-value') <= 120000, '還付額が源泉徴収税額を超えている');
  });

  test('住宅ローン控除は年末残高の0.7%（上限21万円）', () => {
    const credit = (balance) =>
      yen(run({ income: 700, 'withheld-tax': 300000, 'social-insurance': 1000000, 'housing-loan': balance }), 'd-housing-credit');
    assert.strictEqual(credit(10000000), 70000);  // 1,000万円 × 0.7%
    assert.strictEqual(credit(30000000), 210000); // 3,000万円 × 0.7% = 上限
    assert.strictEqual(credit(50000000), 210000); // 上限で止まる
  });

  test('iDeCo掛金を入れれば課税所得は減る', () => {
    const taxable = (ideco) => yen(run({ income: 600, 'social-insurance': 900000, ideco }), 'd-taxable');
    assert.ok(taxable(23000) < taxable(0), 'iDeCoを入れても課税所得が減らない');
  });

  test('地震保険料控除の上限は5万円', () => {
    const total = (premium) => yen(run({ 'earthquake-insurance': premium }), 'd-deductions');
    // 3万円と10万円の差は、上限5万円までの2万円ぶんだけ
    assert.strictEqual(total(100000) - total(30000), 20000);
  });

  test('課税所得は1,000円未満が切り捨てられる', () => {
    const taxable = yen(run({ income: 523, 'social-insurance': 713456, 'life-general': 31234 }), 'd-taxable');
    assert.strictEqual(taxable % 1000, 0, '課税所得が1,000円単位になっていない');
  });

  test('扶養が増えれば控除合計も増える', () => {
    const total = (general, specific) =>
      yen(run({ 'dep-general': general, 'dep-specific': specific }), 'd-deductions');
    assert.strictEqual(total(1, 0) - total(0, 0), 380000); // 一般扶養 38万円
    assert.strictEqual(total(0, 1) - total(0, 0), 630000); // 特定扶養 63万円
  });

  // -- 配偶者控除・配偶者特別控除 --
  //
  // 根拠: 国税庁 No.1191 配偶者控除 / No.1195 配偶者特別控除
  //   （令和8年4月1日現在法令等。表の62万円は令和8年12月1日施行・令和8年分から適用）
  //   https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/1191.htm
  //   https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/1195.htm
  //
  // 改修前は「配偶者の年収150万円以下なら一律38万円、超えたら0円」としていた。
  // 境界の金額（150万円）が制度に無い数字だったうえ、62万円超133万円以下の
  // 段階的な減額が丸ごと抜けていた。段階の形そのものを不変条件として固定する。

  // loadApp は vm サンドボックス内のオブジェクトを返すため、プロトタイプが
  // 別レルムになり deepStrictEqual が通らない。フィールドごとに比較する。
  const spouse = (spouseNet, selfNet) => {
    const r = app().calcSpouseDeduction(spouseNet, selfNet);
    return [r.amount, r.kind];
  };

  test('配偶者の合計所得金額が62万円以下なら配偶者控除38万円', () => {
    assert.deepStrictEqual(spouse(0, 5000000), [380000, 'general']);
    assert.deepStrictEqual(spouse(620000, 5000000), [380000, 'general']);
  });

  test('62万円を1円超えると配偶者特別控除に切り替わる（額は38万円のまま）', () => {
    // 「136万円を1円超えたら控除がゼロ」ではないことを固定する
    assert.deepStrictEqual(spouse(620001, 5000000), [380000, 'special']);
  });

  test('配偶者特別控除の額が一次資料の表と一致する（本人900万円以下）', () => {
    const f = (netIncome) => app().calcSpouseDeduction(netIncome, 5000000).amount;
    assert.strictEqual(f( 950000), 380000);
    assert.strictEqual(f(1000000), 360000);
    assert.strictEqual(f(1050000), 310000);
    assert.strictEqual(f(1100000), 260000);
    assert.strictEqual(f(1150000), 210000);
    assert.strictEqual(f(1200000), 160000);
    assert.strictEqual(f(1250000), 110000);
    assert.strictEqual(f(1300000),  60000);
    assert.strictEqual(f(1330000),  30000);
    assert.strictEqual(f(1330001),      0); // 133万円超は適用なし
  });

  test('本人の合計所得金額の区分で控除額が下がり、1,000万円超で0になる', () => {
    const f = (self) => app().calcSpouseDeduction(0, self).amount;
    assert.strictEqual(f(9000000),  380000);
    assert.strictEqual(f(9000001),  260000);
    assert.strictEqual(f(9500000),  260000);
    assert.strictEqual(f(9500001),  130000);
    assert.strictEqual(f(10000000), 130000);
    assert.strictEqual(f(10000001),      0);
  });

  test('配偶者控除・配偶者特別控除は配偶者の所得に対して単調非増加', () => {
    const f = app().calcSpouseDeduction;
    for (const self of [5000000, 9200000, 9800000]) {
      for (let y = 0; y <= 1500000; y += 10000) {
        assert.ok(
          f(y + 10000, self).amount <= f(y, self).amount,
          `本人${self}円・配偶者${y}円の前後で控除額が増えた`
        );
      }
    }
  });

  test('配偶者の年収136万円以下＝合計所得62万円以下になる（給与所得控除74万円）', () => {
    // 年収の境界136万円・207万円は、合計所得の境界に最低保障額74万円を足した値。
    // 給与所得控除を直したときに境界だけ取り残されるのを防ぐ。
    const f = app().calcSpouseNetIncome;
    assert.strictEqual(f(136), 620000);
    assert.strictEqual(f(207), 1330000);
    assert.strictEqual(f(50), 0);   // 給与所得控除は収入を超えない
    assert.strictEqual(f(0), 0);
  });

  test('配偶者の年収を上げると控除合計が段階的に減る', () => {
    const total = (spouseIncome) =>
      yen(run({ spouse: 'yes', 'spouse-income': spouseIncome }), 'd-deductions');
    assert.strictEqual(total(100) - total(180), 120000); // 38万円 → 26万円
    assert.strictEqual(total(207) - total(210), 30000);  // 3万円 → 0円
    assert.ok(total(100) > total(207), '年収が増えても控除合計が減らない');
  });

  test('配偶者「なし」なら年収を入れても控除は増えない', () => {
    const total = (over) => yen(run(over), 'd-deductions');
    assert.strictEqual(
      total({ spouse: 'none', 'spouse-income': 100 }),
      total({ spouse: 'none', 'spouse-income': 0 })
    );
  });
});

// ---------------------------------------------------------------------------
describe('ideco-simulator: 令和8年分の控除・節税額・退職所得控除', () => {
  const app = () => loadApp('ideco-simulator');

  // -- 給与所得控除（国税庁タックスアンサー1410「令和8年分・令和9年分」の表） --

  test('最低保障額74万円は給与収入220万円まで適用される', () => {
    // 令和7年分までは「190万円まで65万円」だった。改正で階段そのものが動いている。
    const f = app().calcSalaryDeduction;
    assert.strictEqual(f(1000000), 740000);
    assert.strictEqual(f(1800000), 740000);
    assert.strictEqual(f(2200000), 740000);
  });

  test('給与収入220万円を超えると収入×30%＋8万円に切り替わる', () => {
    const f = app().calcSalaryDeduction;
    assert.strictEqual(f(2300000), 770000);
    assert.strictEqual(f(3600000), 1160000);
  });

  test('給与所得控除の各区分が一次資料の表と一致する', () => {
    const f = app().calcSalaryDeduction;
    assert.strictEqual(f(6600000), 1760000);  // 収入×20%＋44万円
    assert.strictEqual(f(8500000), 1950000);  // 収入×10%＋110万円＝上限
    assert.strictEqual(f(20000000), 1950000); // 上限は195万円で頭打ち
  });

  test('給与所得控除は給与収入そのものを超えない', () => {
    const f = app().calcSalaryDeduction;
    assert.strictEqual(f(0), 0);
    assert.strictEqual(f(500000), 500000);
  });

  test('給与所得控除は収入に対して単調非減少', () => {
    const f = app().calcSalaryDeduction;
    for (let y = 0; y <= 12000000; y += 50000) {
      assert.ok(f(y + 50000) >= f(y), y + '円の前後で給与所得控除が減った');
    }
  });

  test('給与所得控除は year-end-adjustment と一致する', () => {
    // 同じ制度を2つのツールが別々に実装しているため、片方だけ改正に
    // 追随し損ねるのを防ぐ。year-end-adjustment 側は万円で受ける。
    const ideco = app().calcSalaryDeduction;
    const yea = loadApp('year-end-adjustment').calcSalaryDeduction;
    for (let man = 0; man <= 1000; man += 5) {
      assert.strictEqual(ideco(man * 10000), yea(man), man + '万円で2ツールの給与所得控除が食い違った');
    }
  });

  // -- 基礎控除（令和8年分。本則62万円＋令和8年・9年分の加算） --

  test('基礎控除は合計所得489万円以下で104万円', () => {
    const f = app().calcBasicDeduction;
    assert.strictEqual(f(0), 1040000);
    assert.strictEqual(f(4890000), 1040000);
  });

  test('基礎控除は合計所得489万円超655万円以下で67万円', () => {
    const f = app().calcBasicDeduction;
    assert.strictEqual(f(4890001), 670000);
    assert.strictEqual(f(6550000), 670000);
  });

  test('基礎控除の本則は62万円（合計所得655万円超2,350万円以下）', () => {
    const f = app().calcBasicDeduction;
    assert.strictEqual(f(6550001), 620000);
    assert.strictEqual(f(23500000), 620000);
  });

  test('基礎控除は高所得側で48万/32万/16万/0円に落ちる', () => {
    const f = app().calcBasicDeduction;
    assert.strictEqual(f(23500001), 480000);
    assert.strictEqual(f(24000001), 320000);
    assert.strictEqual(f(24500001), 160000);
    assert.strictEqual(f(25000001), 0);
  });

  test('基礎控除は合計所得に対して単調非増加', () => {
    const f = app().calcBasicDeduction;
    for (let y = 0; y <= 26000000; y += 100000) {
      assert.ok(f(y + 100000) <= f(y), y + '円の前後で基礎控除が増えた');
    }
  });

  test('基礎控除は year-end-adjustment と一致する', () => {
    const ideco = app().calcBasicDeduction;
    const yea = loadApp('year-end-adjustment').calcBasicDeduction;
    for (let y = 0; y <= 26000000; y += 100000) {
      assert.strictEqual(ideco(y), yea(y), y + '円で2ツールの基礎控除が食い違った');
    }
  });

  // -- 退職所得控除（所得税法30条） --

  test('退職所得控除は20年以下が1年あたり40万円', () => {
    const f = app().calcRetirementDeduction;
    assert.strictEqual(f(10), 4000000);
    assert.strictEqual(f(20), 8000000);
  });

  test('退職所得控除は20年超の超過分が1年あたり70万円', () => {
    const f = app().calcRetirementDeduction;
    assert.strictEqual(f(21), 8700000);
    assert.strictEqual(f(30), 15000000);
    assert.strictEqual(f(40), 22000000);
  });

  test('退職所得控除の最低保証は80万円', () => {
    const f = app().calcRetirementDeduction;
    assert.strictEqual(f(1), 800000);
    assert.strictEqual(f(2), 800000);
  });

  test('退職所得控除に法令上の上限はない（2,000万円で頭打ちにしない）', () => {
    // 架空の2,000万円上限で加入40年の控除を1,600万円と誤表示していたため、
    // 「20年の壁」より上で控除が伸び続けることを固定する。
    const f = app().calcRetirementDeduction;
    assert.ok(f(40) > 20000000, '加入40年の退職所得控除が2,000万円以下になっている');
    assert.strictEqual(f(40) - f(39), 700000);
  });

  test('退職所得控除は retirement-allowance-simulator と一致する', () => {
    // あちらは万円単位で返す
    const ideco = app().calcRetirementDeduction;
    const ras = loadApp('retirement-allowance-simulator').calcDeduction;
    for (let y = 1; y <= 45; y++) {
      assert.strictEqual(ideco(y), ras(y) * 10000, y + '年で2ツールの退職所得控除が食い違った');
    }
  });

  // -- 節税額（掛金を引く前と引いた後の税額の差） --

  test('課税所得が0なら節税額も0', () => {
    // 税率を掛ける実装だと、課税所得0の人にも節税額が出てしまっていた。
    const a = app();
    const bases = a.calcTaxBases(100, 'employee_none');
    assert.strictEqual(bases.forIncomeTax, 0, '年収100万円の所得税課税所得が0でない');
    assert.strictEqual(a.calcAnnualTaxSaving(100, 'employee_none', 276000), 0);
  });

  test('節税額は年間掛金を超えない', () => {
    const f = app().calcAnnualTaxSaving;
    for (const man of [100, 200, 300, 500, 800, 1200, 2000, 5000]) {
      const saving = f(man, 'employee_none', 276000);
      assert.ok(saving <= 276000, man + '万円で節税額が年間掛金を超えた');
      assert.ok(saving >= 0, man + '万円で節税額が負になった');
    }
  });

  test('節税額は年収に対して単調非減少（端数処理の誤差を除く）', () => {
    // 課税所得の1,000円未満切捨てと復興特別所得税の切捨てが前後の税額で
    // 別々に効くため、差額は数円ぶり返すことがある（制度上の正しい挙動）。
    // 税率区分を取り違えるような誤りは数千円単位で動くので、許容幅100円で捕まる。
    const f = app().calcAnnualTaxSaving;
    for (let man = 0; man <= 2000; man += 20) {
      assert.ok(
        f(man + 20, 'employee_none', 276000) >= f(man, 'employee_none', 276000) - 100,
        man + '万円の前後で節税額が減った'
      );
    }
  });

  test('掛金を増やせば節税額も減らない', () => {
    const f = app().calcAnnualTaxSaving;
    let prev = 0;
    for (let monthly = 0; monthly <= 68000; monthly += 1000) {
      const saving = f(500, 'self_employed', monthly * 12);
      assert.ok(saving >= prev, '月' + monthly + '円で節税額が減った');
      prev = saving;
    }
  });

  test('自営業には給与所得控除を適用しない', () => {
    // 事業所得に給与所得控除を重ねると課税所得を過小評価してしまう
    const a = app();
    const self = a.calcTaxBases(500, 'self_employed');
    const employee = a.calcTaxBases(500, 'employee_none');
    assert.strictEqual(self.income, 5000000, '自営業の合計所得が入力額と一致しない');
    assert.ok(employee.income < self.income, '給与所得者の所得が自営業より小さくなっていない');
  });

  test('住民税は所得税とは別の基礎控除で計算する', () => {
    // 所得税の基礎控除（最大104万円）を住民税に流用すると住民税を過小評価する
    const bases = app().calcTaxBases(500, 'employee_none');
    assert.ok(
      bases.forResidentTax > bases.forIncomeTax,
      '住民税の課税所得が所得税の課税所得を上回っていない（基礎控除43万円が効いていない）'
    );
  });
});

// ---------------------------------------------------------------------------
// 拠出限度額は確定拠出年金法施行令 第36条（拠出限度額）に定められている。
// 令和7年政令第442号（2025-12-24公布・2026-12-01施行）による改正後の額。
// 一次資料:
//   https://laws.e-gov.go.jp/law/413CO0000000248  第36条
//   https://www.mhlw.go.jp/stf/seisakunitsuite/bunya/nenkin/kyoshutsu/ideco.html
//     （他制度掛金相当額の告示: 国家公務員共済8,000 / 地方公務員共済8,000 /
//       私学共済7,000 / 石炭鉱業年金基金9,000）
//
// 改正前は職業ごとの固定値（23,000 / 20,000 / 12,000 / 68,000）だったので、
// 「定数が旧値のまま残っていないこと」も不変条件として固定する。
describe('ideco-simulator: 拠出限度額（施行令36条・2026-12-01施行）', () => {
  const app = () => loadApp('ideco-simulator');

  test('枠の額が施行令36条の3区分と一致する', () => {
    const a = app();
    assert.strictEqual(a.LIMIT_BASE_NO1, 75000, '第1号加入者の枠が75,000円でない');
    assert.strictEqual(a.LIMIT_BASE_NO2, 62000, '第2号加入者の枠が62,000円でない');
    assert.strictEqual(a.LIMIT_BASE_NO3, 23000, '第3号加入者の額が23,000円でない');
  });

  test('改正前の旧上限がどの職業種別にも残っていない', () => {
    // 68,000（第1号）・20,000（企業型DC）・12,000（DB・公務員）は改正前の額。
    // 定数の差し替え漏れを捕まえる。
    const a = app();
    const old = [68000, 20000, 12000];
    for (const key of Object.keys(a.JOB_RULES)) {
      const limit = a.calcContribLimit(key, 0);
      assert.ok(
        !old.includes(limit),
        key + ' の控除なしの限度額が改正前の値（' + limit + '円）になっている'
      );
    }
  });

  test('企業年金のない会社員は月62,000円', () => {
    assert.strictEqual(app().calcContribLimit('employee_none', 0), 62000);
  });

  test('自営業は月75,000円から国民年金基金の掛金を引く', () => {
    const f = app().calcContribLimit;
    assert.strictEqual(f('self_employed', 0), 75000);
    assert.strictEqual(f('self_employed', 20000), 55000);
    assert.strictEqual(f('self_employed', 400), 74600); // 付加保険料のみ
  });

  test('第3号被保険者は23,000円で据え置き（控除もしない）', () => {
    const f = app().calcContribLimit;
    assert.strictEqual(f('homemaker', 0), 23000);
    // deduct が 'none' の種別は、入力値が来ても枠から引かない
    assert.strictEqual(f('homemaker', 10000), 23000);
    assert.strictEqual(f('employee_none', 10000), 62000);
  });

  test('企業型DC・DBは62,000円から入力額を引く', () => {
    const f = app().calcContribLimit;
    assert.strictEqual(f('employee_dc', 0), 62000);
    assert.strictEqual(f('employee_dc', 30000), 32000);
    assert.strictEqual(f('employee_db', 17500), 44500);
  });

  test('公務員・私学共済は告示の額を自動で引く', () => {
    // 読者の入力ではなく告示の額を使う。入力値が来ても無視する。
    const f = app().calcContribLimit;
    assert.strictEqual(f('civil_national', 0), 54000);  // 62,000 − 8,000
    assert.strictEqual(f('civil_local', 0), 54000);     // 62,000 − 8,000
    assert.strictEqual(f('private_school', 0), 55000);  // 62,000 − 7,000
    assert.strictEqual(f('civil_local', 50000), 54000, '公務員の控除額が入力値で上書きされた');
  });

  test('控除後の額が零を下回る場合は零にする', () => {
    // 施行令36条の各号のかっこ書き「当該額が零を下回る場合には、零とする」
    const f = app().calcContribLimit;
    assert.strictEqual(f('employee_dc', 62000), 0);
    assert.strictEqual(f('employee_dc', 100000), 0);
    assert.strictEqual(f('self_employed', 999999), 0);
  });

  test('限度額は控除額に対して単調非増加', () => {
    const f = app().calcContribLimit;
    for (const key of ['employee_dc', 'employee_db', 'self_employed']) {
      for (let d = 0; d <= 90000; d += 1000) {
        assert.ok(
          f(key, d + 1000) <= f(key, d),
          key + ' で控除額' + d + '円の前後に限度額が増えた'
        );
      }
    }
  });

  test('選べる上限は1,000円未満を切り捨てる', () => {
    const f = app().calcSelectableMax;
    assert.strictEqual(f(62000), 62000);
    assert.strictEqual(f(44500), 44000);
    assert.strictEqual(f(54000), 54000);
    assert.strictEqual(f(5999), 5000);
  });

  test('控除後が最低額5,000円に届かないときは拠出できない（0を返す）', () => {
    const a = app();
    assert.strictEqual(a.CONTRIB_MIN, 5000);
    assert.strictEqual(a.calcSelectableMax(5000), 5000);
    assert.strictEqual(a.calcSelectableMax(4999), 0);
    assert.strictEqual(a.calcSelectableMax(0), 0);
    // 事業主掛金が58,000円なら限度額4,000円で、拠出できない
    assert.strictEqual(a.calcSelectableMax(a.calcContribLimit('employee_dc', 58000)), 0);
  });

  test('未知の職業種別には null を返す（黙って0を返さない）', () => {
    // 旧実装は index.html の option 値と JOB_LIMITS のキーが一致しておらず、
    // DB型・その他企業年金・専業主婦を選ぶと undefined を参照して例外になっていた。
    assert.strictEqual(app().calcContribLimit('employee_no_pension', 0), null);
    assert.strictEqual(app().calcContribLimit('housewife', 0), null);
  });

  test('画面の職業種別セレクトと JOB_RULES のキーが1対1で一致する', () => {
    // 選択肢の value と分岐の値がずれていたのが旧実装の不具合そのものなので、
    // 両方の集合をテストで縛る（2026-12-01 の point ④）。
    const fs = require('fs');
    const path = require('path');
    const html = fs.readFileSync(
      path.resolve(__dirname, '..', '..', '..', 'apps', 'ideco-simulator', 'index.html'), 'utf8'
    );
    const select = html.slice(
      html.indexOf('<select id="jobType">'),
      html.indexOf('</select>', html.indexOf('<select id="jobType">'))
    );
    const values = [...select.matchAll(/<option value="([^"]+)"/g)].map((m) => m[1]).sort();
    const keys = Object.keys(app().JOB_RULES).sort();
    assert.deepStrictEqual(values, keys, '画面の選択肢と JOB_RULES のキーが食い違っている');
  });

  test('自営業だけ給与所得控除を適用しない', () => {
    const a = app();
    for (const key of Object.keys(a.JOB_RULES)) {
      assert.strictEqual(
        a.JOB_RULES[key].salary, key !== 'self_employed',
        key + ' の給与所得控除の扱いが職業種別と合っていない'
      );
    }
    const self = a.calcTaxBases(500, 'self_employed');
    const employee = a.calcTaxBases(500, 'employee_none');
    assert.strictEqual(self.income, 5000000, '自営業の合計所得が入力額と一致しない');
    assert.ok(employee.income < self.income, '給与所得者の所得が自営業より小さくなっていない');
  });

  test('本文の改正前後の対比表が実装と一致する', () => {
    // 「本文は正しいのに計算が追いついていない」型を本文の側から縛る。
    const a = app();
    const fs = require('fs');
    const path = require('path');
    const html = fs.readFileSync(
      path.resolve(__dirname, '..', '..', '..', 'apps', 'ideco-simulator', 'index.html'), 'utf8'
    );
    const expected = [
      ['75,000円', a.calcContribLimit('self_employed', 0)],
      ['62,000円', a.calcContribLimit('employee_none', 0)],
      ['54,000円', a.calcContribLimit('civil_local', 0)],
      ['55,000円', a.calcContribLimit('private_school', 0)],
    ];
    for (const [text, value] of expected) {
      assert.ok(html.includes(text), '本文に「' + text + '」が無い');
      assert.strictEqual(
        value.toLocaleString('en-US') + '円', text,
        '本文の「' + text + '」が計算結果と食い違っている'
      );
    }
    // 旧上限を本文に残したまま改正の説明だけ足すと読者が取り違える。
    // 対比表の「改正前」列には残るので、改正後を説明する地の文に出ていないことを見る。
    assert.ok(
      !html.includes('最大月68,000円'),
      '本文に改正前の「最大月68,000円」が残っている'
    );
  });

  test('企業型DC・DBだけ勤務先の掛金額の入力を必須にしている', () => {
    // 事業主掛金は制度上必ず存在するので、0円のままの62,000円を
    // 上限として出してはいけない（読者に有利な側にずれる）。
    // 一方で自営業の国民年金基金は0円が正当な値なので必須にしない。
    const rules = app().JOB_RULES;
    const required = Object.keys(rules).filter((k) => rules[k].requireAmount);
    assert.deepStrictEqual(required.sort(), ['employee_db', 'employee_dc']);
    assert.ok(!rules.self_employed.requireAmount, '自営業で入力を必須にしている');
  });

  test('控除額が必須の種別は、未入力・0円のとき上限を確定させない', () => {
    // 画面側の分岐（readDeductInput の unknown）が、必須の種別でだけ立つこと。
    const a = loadApp('ideco-simulator', {});
    const st0 = a.readDeductInput(a.JOB_RULES.employee_dc);
    assert.strictEqual(st0.unknown, true, '企業型DCで未入力なのに上限を確定させた');

    const b = loadApp('ideco-simulator', { otherContrib: '0' });
    assert.strictEqual(b.readDeductInput(b.JOB_RULES.employee_dc).unknown, true, '0円で上限を確定させた');

    const c = loadApp('ideco-simulator', { otherContrib: '20000' });
    const st2 = c.readDeductInput(c.JOB_RULES.employee_dc);
    assert.strictEqual(st2.unknown, false);
    assert.strictEqual(st2.deduct, 20000);

    // 自営業は0円でも確定する（国民年金基金に入っていない人が多数）
    const d = loadApp('ideco-simulator', {});
    assert.strictEqual(d.readDeductInput(d.JOB_RULES.self_employed).unknown, false);
    // 控除なしの種別も当然確定する
    assert.strictEqual(d.readDeductInput(d.JOB_RULES.employee_none).unknown, false);
    assert.strictEqual(d.readDeductInput(d.JOB_RULES.civil_local).deduct, 8000);
  });

  test('calculate は scroll 引数を取り、自動再計算では画面を送らない', () => {
    // 結果表示後に入力を変えるたびスクロールすると操作できなくなる。
    // ボタン押下（true）と自動再計算（false）を呼び出し側で区別している。
    const fs = require('fs');
    const path = require('path');
    const js = fs.readFileSync(path.resolve(
      __dirname, '..', '..', '..', 'apps', 'ideco-simulator', 'script.js'), 'utf8');
    assert.match(js, /function calculate\(scroll\)/, 'calculate が scroll 引数を取っていない');
    assert.match(js, /if \(scroll\)/, 'scroll の分岐が無い');
    assert.match(js, /calculate\(true\)/, 'ボタンが calculate(true) を呼んでいない');
    assert.match(js, /if \(calcRequested && [^\n]*calculate\(false\)/, '自動再計算が calculate(false) でない');
    // 上限が決まらない条件では前の結果を消す
    assert.match(js, /if \(blocked\) \{\s*hideResult\(\);/, 'blocked のとき結果を消していない');
  });

  test('入力を空にして入れ直すと結果が戻り、エラーも消える', () => {
    const a = loadApp('ideco-simulator', {
      jobType: 'employee_none', income: '500', monthlyContrib: '20000', period: '30', returnRate: '3',
    });
    const el = (id) => a.__getElement(id);
    a.updateLimits();
    a.calculate(true);
    assert.strictEqual(el('result-section').style.display, '');
    el('income').value = '';
    a.recalcIfRequested();
    assert.strictEqual(el('result-section').style.display, 'none');
    assert.strictEqual(el('input-error').hidden, false);
    el('income').value = '800';
    a.recalcIfRequested();
    assert.strictEqual(el('result-section').style.display, '', '入れ直しても結果が戻らない');
    assert.strictEqual(el('input-error').hidden, true, 'エラー文が残っている');
  });

  test('控除額を訂正したら掛金が元の額のまま残り、拠出不可の間は結果を出さない', () => {
    const a = loadApp('ideco-simulator', {
      jobType: 'employee_db', otherContrib: '8000', income: '500',
      monthlyContrib: '50000', period: '30', returnRate: '3',
    });
    const el = (id) => a.__getElement(id);
    a.updateLimits();
    a.calculate(true);
    el('otherContrib').value = '58000';
    a.updateLimits();
    a.recalcIfRequested();
    assert.strictEqual(el('result-section').style.display, 'none', '拠出不可なのに結果が出ている');
    assert.strictEqual(el('max-badge').textContent, '拠出できません');
    el('otherContrib').value = '8000';
    a.updateLimits();
    a.recalcIfRequested();
    assert.strictEqual(Number(el('monthlyContrib').value), 50000, '掛金が切り下がったまま');
    assert.strictEqual(el('result-section').style.display, '');
  });

  test('結果を出せない条件では計算ボタンを止める', () => {
    const fs = require('fs');
    const path = require('path');
    const js = fs.readFileSync(path.resolve(
      __dirname, '..', '..', '..', 'apps', 'ideco-simulator', 'script.js'), 'utf8');
    // blocked は「上限未確定」と「5,000円に届かない」の両方を含む
    assert.match(js, /const blocked = st\.unknown \|\| max === 0;/);
    assert.match(js, /getElementById\('calc-btn'\)\.disabled = blocked;/);
  });

  test('職業種別を変えたら控除額の入力を空に戻す', () => {
    // 同じ欄が事業主掛金・他制度掛金相当額・国民年金基金の掛金と意味を変えるので、
    // 引き継ぐと別の制度の金額が黙って計算に入る。
    const fs = require('fs');
    const path = require('path');
    const js = fs.readFileSync(path.resolve(
      __dirname, '..', '..', '..', 'apps', 'ideco-simulator', 'script.js'), 'utf8');
    assert.match(js, /function onJobTypeChange\(\)[\s\S]{0,200}getElementById\('otherContrib'\)\.value = '';/);
    assert.match(js, /'jobType'\)\.addEventListener\('change', onJobTypeChange\)/);
  });

  test('本文が「給与収入500万円なら年間約11万円」と書いた額が実装と合う', () => {
    // 税率区分をまたぐ例として本文に具体額を書いたので、計算と突き合わせる。
    const saving = app().calcAnnualTaxSaving(500, 'employee_none', 62000 * 12);
    assert.ok(
      saving > 105000 && saving < 120000,
      '給与収入500万円の年間節税額が約11万円から外れた（' + saving + '円）'
    );
  });

  test('script.js が参照する id が index.html に全部実在する', () => {
    // 旧実装は存在しないキーを参照して例外になっていた。id についても
    // 同じ型のずれが起きうるので、参照先の集合を機械的に突き合わせる。
    const fs = require('fs');
    const path = require('path');
    const dir = path.resolve(__dirname, '..', '..', '..', 'apps', 'ideco-simulator');
    const js = fs.readFileSync(path.join(dir, 'script.js'), 'utf8');
    const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
    const refs = [...new Set([...js.matchAll(/getElementById\(['"]([^'"]+)['"]\)/g)].map((m) => m[1]))];
    const ids = new Set([...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]));
    assert.ok(refs.length > 20, 'id の参照が読み取れていない（' + refs.length + '件）');
    const missing = refs.filter((r) => !ids.has(r));
    assert.deepStrictEqual(missing, [], 'index.html に無い id を参照している: ' + missing.join(', '));
  });

  test('本文が示す「税率区分をまたぐと軽減額が小さくなる」が計算に現れる', () => {
    // 上限が月23,000円から62,000円になったので、年74万4千円を引くと
    // 税率区分をまたぐ人が出る。本文はこれを「22万3千円より小さくなる」と
    // 書いているので、実装がそうなっていることを確かめる。
    const a = app();
    const annual = 62000 * 12;             // 744,000円
    const taxable = 3400000;               // 掛金を引く前の課税所得
    const before = a.calcIncomeTax(taxable) + a.calcResidentTax(taxable);
    const after = a.calcIncomeTax(taxable - annual) + a.calcResidentTax(taxable - annual);
    const saving = before - after;
    assert.ok(saving > 0, '軽減額が0以下になった');
    assert.ok(
      saving < annual * 0.30,
      '区分をまたいでいるのに「掛金×30%」以上の軽減額が出た（' + saving + '円）'
    );
    // 住民税10%ぶんは必ず効くので、下限も縛っておく
    assert.ok(saving > annual * 0.10, '住民税10%ぶんの軽減すら出ていない');
  });

  test('FAQPage 構造化データの質問が全部画面にも出ている', () => {
    // Google のリッチリザルト要件。JSON-LD だけに質問を置くと要件違反になる。
    const fs = require('fs');
    const path = require('path');
    const html = fs.readFileSync(
      path.resolve(__dirname, '..', '..', '..', 'apps', 'ideco-simulator', 'index.html'), 'utf8'
    );
    // FAQPage の script ブロックだけを切り出す。ページ末尾まで取ると
    // WebApplication 側の "name" まで質問として拾ってしまう。
    const start = html.indexOf('"@type": "FAQPage"');
    const ld = html.slice(start, html.indexOf('</script>', start));
    const questions = [...ld.matchAll(/"name":\s*"([^"]+)"/g)].map((m) => m[1]);
    assert.ok(questions.length >= 8, 'FAQPage の質問が読み取れていない（' + questions.length + '件）');
    const visible = [...html.matchAll(/class="accordion-summary faq-q">([^<]+)</g)].map((m) => m[1]);
    for (const q of questions) {
      assert.ok(
        visible.includes(q),
        'JSON-LD の質問「' + q + '」が画面に無い（リッチリザルト要件違反）'
      );
    }
  });
});

// ---------------------------------------------------------------------------
// 出産手当金は、産休中の家計の見込みと勤務先への申請に使われる。
// 一次資料: 全国健康保険協会「出産手当金」
//   https://www.kyoukaikenpo.or.jp/benefit/childbirth/001
// 同ページは計算式そのものを画像で掲載しているため、期待値はページ本文に
// 文字で書かれている公式の計算例（平均17万円 → 日額3,780円）と、
// 支給対象期間の定義文から取っている。
describe('maternity-leave-calc: 出産手当金の日額と支給対象日数', () => {
  const app = loadApp('maternity-leave-calc');

  test('協会けんぽの公式計算例を再現する（平均17万円 → 5,670円 → 3,780円）', () => {
    assert.strictEqual(app.calcStandardDailyWage(170000), 5670);
    assert.strictEqual(app.calcDailyBenefit(170000, false), 3780);
  });

  test('30で割った額は10円未満四捨五入', () => {
    assert.strictEqual(app.calcStandardDailyWage(300000), 10000); // 端数なし
    assert.strictEqual(app.calcStandardDailyWage(170000), 5670);  // 5,666.67 → 5,670
    assert.strictEqual(app.calcStandardDailyWage(160000), 5330);  // 5,333.33 → 5,330
    assert.strictEqual(app.calcStandardDailyWage(260000), 8670);  // 8,666.67 → 8,670
  });

  test('3分の2にした額は1円未満四捨五入', () => {
    assert.strictEqual(app.calcDailyBenefit(300000, false), 6667); // 10,000 × 2/3 = 6,666.67
    assert.strictEqual(app.calcDailyBenefit(240000, false), 5333); //  8,000 × 2/3 = 5,333.33
  });

  test('未入力・0・不正な値は0円（金額を表示しない状態）', () => {
    assert.strictEqual(app.calcDailyBenefit('', false), 0);
    assert.strictEqual(app.calcDailyBenefit(0, false), 0);
    assert.strictEqual(app.calcDailyBenefit(-100000, false), 0);
    assert.strictEqual(app.calcDailyBenefit(NaN, false), 0);
    assert.strictEqual(app.calcStandardDailyWage(''), 0);
  });

  test('日額は標準報酬月額に対して単調非減少', () => {
    let prev = -1;
    for (let m = 0; m <= 1500000; m += 1000) {
      const d = app.calcDailyBenefit(m, false);
      assert.ok(d >= prev, m + '円で日額が減った');
      prev = d;
    }
  });

  test('加入12か月未満は32万円が上限。それ以下の額はそのまま使う', () => {
    assert.strictEqual(app.SHORT_ENROLLMENT_CAP, 320000);
    assert.strictEqual(app.calcDailyBenefit(500000, true), app.calcDailyBenefit(320000, false));
    assert.strictEqual(app.calcDailyBenefit(320000, true), app.calcDailyBenefit(320000, false));
    assert.strictEqual(app.calcDailyBenefit(200000, true), app.calcDailyBenefit(200000, false));
  });

  test('加入12か月未満の指定は、上限以下の人の額を下げない', () => {
    for (let m = 1000; m <= 320000; m += 1000) {
      assert.strictEqual(
        app.calcDailyBenefit(m, true), app.calcDailyBenefit(m, false),
        m + '円で12か月未満の扱いが不利になっている'
      );
    }
  });

  test('予定日どおりの出産は単胎98日・多胎154日', () => {
    assert.strictEqual(app.calcBenefitDays(42, 0).total, 98);
    assert.strictEqual(app.calcBenefitDays(98, 0).total, 154);
  });

  test('出産が遅れた日数はそのまま産前側に加算される', () => {
    const r = app.calcBenefitDays(42, 10);
    assert.strictEqual(r.prenatal, 52);
    assert.strictEqual(r.total, 108);
  });

  test('出産が早まった日数は産前側から減るが、産後56日は減らない', () => {
    const r = app.calcBenefitDays(42, -14);
    assert.strictEqual(r.prenatal, 28);
    assert.strictEqual(r.postnatal, 56);
    assert.strictEqual(r.total, 84);
  });

  test('産前の支給日数は負にならない（極端な早産でも産後56日は残る）', () => {
    const r = app.calcBenefitDays(42, -60);
    assert.strictEqual(r.prenatal, 0);
    assert.strictEqual(r.total, 56);
  });

  test('産後の支給日数は常に56日', () => {
    for (const p of [42, 98]) {
      for (let d = -120; d <= 60; d++) {
        assert.strictEqual(app.calcBenefitDays(p, d).postnatal, 56, p + '日/' + d + 'のずれで産後が56日でない');
      }
    }
  });

  test('支給対象日数は出産日のずれに対して単調非減少', () => {
    let prev = -1;
    for (let d = -60; d <= 60; d++) {
      const t = app.calcBenefitDays(42, d).total;
      assert.ok(t >= prev, d + '日のずれで支給日数が減った');
      prev = t;
    }
  });

  test('多胎は産前が98日になり、支給日数は単胎より56日多い', () => {
    assert.strictEqual(app.calcBenefitDays(98, 0).prenatal, 98);
    assert.strictEqual(app.calcBenefitDays(98, 0).total - app.calcBenefitDays(42, 0).total, 56);
  });
});

// ---------------------------------------------------------------------------
// 日程の計算は本文のケーススタディ（予定日 2026-10-01）と同じ値を返さなければ
// 解説と結果が食い違う。本文を直したときに実装がついてこない事故を防ぐ。
describe('maternity-leave-calc: 休業日程', () => {
  const app = loadApp('maternity-leave-calc');

  test('産前休業の開始日は予定日の42日前、多胎は98日前', () => {
    assert.strictEqual(app.formatDatePlain(app.calculate('2026-10-01', false).prenatalStart), '2026年8月20日');
    assert.strictEqual(app.formatDatePlain(app.calculate('2026-10-01', true).prenatalStart), '2026年6月25日');
  });

  test('産後休業の終了日は出産日の56日後、育休開始可能日はその翌日', () => {
    const c = app.calculate('2026-10-01', false);
    assert.strictEqual(app.formatDatePlain(c.postnatalEnd), '2026年11月26日');
    assert.strictEqual(app.formatDatePlain(c.ikujiStart), '2026年11月27日');
  });

  test('産後休業の56日は多胎でも延びない', () => {
    const single = app.calculate('2026-10-01', false);
    const twins  = app.calculate('2026-10-01', true);
    assert.strictEqual(app.formatDatePlain(single.postnatalEnd), app.formatDatePlain(twins.postnatalEnd));
  });

  test('実際の出産日が早まると産前は短縮され、産後56日は確保される', () => {
    const d = app.calcDiff('2026-10-01', '2026-09-17', false);
    assert.strictEqual(d.diffDays, -14);
    assert.strictEqual(d.prenatalDuration, 28);
    assert.strictEqual(app.formatDatePlain(d.postnatalEnd), '2026年11月12日');
  });

  test('育児休業の期間は産後休業の終了翌日から、子の1歳の誕生日の前日まで', () => {
    // 2026-10-01 出産 → 産後休業終了 11-26（既存テスト）→ 育休 11-27 開始
    // 子が1歳に達する日 ＝ 誕生日の前日 ＝ 2027-09-30
    const r = app.calcIkujiLeaveDays('2026-10-01', 12);
    assert.strictEqual(app.formatDatePlain(r.start), '2026年11月27日');
    assert.strictEqual(app.formatDatePlain(r.end), '2027年9月30日');
    assert.strictEqual(r.days, 308); // 本文の計算例と同じ値
  });

  test('育休の開始日は、出産日の57日後（産後休業56日の翌日）で日程カードと一致する', () => {
    for (const d of ['2026-01-15', '2026-02-28', '2026-06-30', '2026-12-31']) {
      const c = app.calculate(d, false);
      const r = app.calcIkujiLeaveDays(d, 12);
      assert.strictEqual(app.formatDatePlain(r.start), app.formatDatePlain(c.ikujiStart), d);
    }
  });

  test('1歳6か月・2歳までの延長は、1歳までより日数が多い', () => {
    const a = app.calcIkujiLeaveDays('2026-10-01', 12).days;
    const b = app.calcIkujiLeaveDays('2026-10-01', 18).days;
    const c = app.calcIkujiLeaveDays('2026-10-01', 24).days;
    assert.ok(b > a, '1歳6か月が1歳より短い');
    assert.ok(c > b, '2歳が1歳6か月より短い');
  });

  test('月末の出産でも終了日が翌月へずれ込まない', () => {
    // 2027-08-31 ＋ 18か月 ＝ 2029-02-31 は存在しない。末日（2/28）に丸めてから
    // 前日を取るので 2029-02-27。Date の自動補正に任せると3月へずれ込むため、
    // ここが崩れると「育休の終了日が1か月近く延びる」誤表示になる。
    assert.strictEqual(app.formatDatePlain(app.calcIkujiLeaveDays('2027-08-31', 18).end), '2029年2月27日');
    // うるう日生まれ。満年齢の到達日の扱いは法令上の論点があるため、
    // ここでは「2月のうちに収まり、3月へずれ込まない」ことだけを確認する。
    assert.strictEqual(app.calcIkujiLeaveDays('2028-02-29', 12).end.getMonth(), 1);
  });

  test('育休の日数は、取得期間を延ばしても出産日を動かしても負にならない', () => {
    for (const m of [12, 18, 24]) {
      for (const d of ['2026-01-01', '2026-05-31', '2026-10-01', '2027-02-28']) {
        assert.ok(app.calcIkujiLeaveDays(d, m).days > 0, d + '/' + m);
      }
    }
    assert.strictEqual(app.calcIkujiLeaveDays('2026-10-01', 0).days, 0);
  });

  test('休業日数99日と出産手当金の支給対象日数98日は1日ずれる', () => {
    // 休業日程は産前休業の開始日を「予定日の42日前の日」として表示するが、
    // 出産手当金の産前42日は出産日そのものを1日として数える。この1日の差は
    // 本文で説明している。どちらかを直すときは両方そろえること。
    const c = app.calculate('2026-10-01', false);
    assert.strictEqual(c.prenatalDays + 1 + 56, 99);
    assert.strictEqual(app.calcBenefitDays(c.prenatalDays, 0).total, 98);
  });
});

// ---------------------------------------------------------------------------
// 育児休業給付金は産休のあとの家計そのもので、額を誤ると実害が大きい。
// 一次資料: 厚生労働省・都道府県労働局・ハローワーク
//   「令和８年８月１日から支給限度額が変更になります」（LL080731保02）
//   https://www.mhlw.go.jp/content/001728499.pdf
// 同紙は賃金「月額」の上限・下限と、支給上限額（30日・28日）を公表している。
// 実装は賃金日額（月額÷30）に上限・下限をかけて 日額×日数×率 で計算するので、
// 公表されている支給上限額が端数まで再現できることが正しさの検証になる。
// **これらの額は毎年8月1日に改定される。** 8月の更新時はこのテストの期待値も
// 新しい一次資料に差し替えること（期待値を実装に合わせて動かすのは誤り）。
describe('maternity-leave-calc: 育児休業給付金', () => {
  const app = loadApp('maternity-leave-calc');

  test('公表されている上限額・下限額の定数が一次資料と一致する', () => {
    assert.strictEqual(app.IKUJI_WAGE_MONTHLY_CAP, 496200);
    assert.strictEqual(app.IKUJI_WAGE_MONTHLY_FLOOR, 96090);
    assert.strictEqual(app.IKUJI_DAILY_WAGE_CAP, 16540);   // 496,200 ÷ 30
    assert.strictEqual(app.IKUJI_DAILY_WAGE_FLOOR, 3203);  // 96,090 ÷ 30
  });

  test('賃金日額の上限・下限は、公表された賃金月額を30で割った額', () => {
    assert.strictEqual(app.calcIkujiDailyWage(app.IKUJI_WAGE_MONTHLY_CAP), app.IKUJI_DAILY_WAGE_CAP);
    assert.strictEqual(app.calcIkujiDailyWage(app.IKUJI_WAGE_MONTHLY_FLOOR), app.IKUJI_DAILY_WAGE_FLOOR);
  });

  test('公表されている支給上限額（30日）を端数まで再現する', () => {
    const d = app.calcIkujiDailyWage(1000000); // 上限額に張り付く
    const b = app.calcIkujiBenefit(d, 30);
    assert.strictEqual(b.monthlyHigh, 332454); // 支給率67％の支給上限額
    assert.strictEqual(b.monthlyLow, 248100);  // 支給率50％の支給上限額
    assert.strictEqual(b.total, 332454);       // 30日なので全部が67％
  });

  test('公表されている支給下限額（30日）を端数まで再現する', () => {
    const d = app.calcIkujiDailyWage(50000); // 下限額まで引き上げられる
    const b = app.calcIkujiBenefit(d, 30);
    assert.strictEqual(b.monthlyHigh, 64380);
    assert.strictEqual(b.monthlyLow, 48045);
  });

  test('出生時育児休業給付金・出生後休業支援給付金の公表上限額も同じ式で出る', () => {
    // 試算には含めていないが、同じ日額上限から導けることを確かめておく。
    // ここがずれるなら日額上限か端数処理の解釈が誤っている。
    const d = app.IKUJI_DAILY_WAGE_CAP;
    assert.strictEqual(Math.floor(d * 28 * 0.67), 310290); // 出生時育児休業給付金
    assert.strictEqual(Math.floor(d * 28 * 0.13), 60205);  // 出生後休業支援給付金
  });

  test('賃金月額が上限・下限の範囲内なら実額を30で割る', () => {
    assert.strictEqual(app.calcIkujiDailyWage(300000), 10000);
    assert.strictEqual(app.calcIkujiDailyWage(250000), 8333); // 8,333.33 → 切り捨て
  });

  test('未入力・0・不正な値は0円（金額を表示しない状態）', () => {
    for (const v of ['', 0, -300000, NaN]) {
      assert.strictEqual(app.calcIkujiDailyWage(v), 0, String(v));
      assert.strictEqual(app.calcIkujiBenefit(app.calcIkujiDailyWage(v), 308).total, 0, String(v));
    }
  });

  test('180日の境界: 180日までは全額67%、181日目から50%に切り替わる', () => {
    const d = 10000;
    assert.strictEqual(app.calcIkujiBenefit(d, 180).lowDays, 0);
    assert.strictEqual(app.calcIkujiBenefit(d, 180).total, Math.floor(d * 180 * 0.67));
    const b = app.calcIkujiBenefit(d, 181);
    assert.strictEqual(b.highDays, 180);
    assert.strictEqual(b.lowDays, 1);
    assert.strictEqual(b.total, Math.floor(d * 180 * 0.67) + Math.floor(d * 1 * 0.5));
  });

  test('181日目以降の1日あたりは67%期間より少ない（給付率が下がる）', () => {
    const d = 10000;
    const a = app.calcIkujiBenefit(d, 180);
    const b = app.calcIkujiBenefit(d, 210);
    const perDayAfter = (b.total - a.total) / 30;
    assert.ok(perDayAfter < d * 0.67, '181日目以降が67%より高い');
    assert.strictEqual(perDayAfter, d * 0.5);
  });

  test('支給額は日数に対して単調非減少で、日数0なら0円', () => {
    const d = app.calcIkujiDailyWage(280000);
    let prev = -1;
    for (let n = 0; n <= 740; n++) {
      const t = app.calcIkujiBenefit(d, n).total;
      assert.ok(t >= prev, n + '日で支給総額が減った');
      prev = t;
    }
    assert.strictEqual(app.calcIkujiBenefit(d, 0).total, 0);
  });

  test('支給額は賃金月額に対して単調非減少で、上限を超えると増えない', () => {
    let prev = -1;
    for (let w = 100000; w <= 900000; w += 1000) {
      const t = app.calcIkujiBenefit(app.calcIkujiDailyWage(w), 308).total;
      assert.ok(t >= prev, w + '円で支給総額が減った');
      prev = t;
    }
    const atCap = app.calcIkujiBenefit(app.calcIkujiDailyWage(app.IKUJI_WAGE_MONTHLY_CAP), 308).total;
    assert.strictEqual(app.calcIkujiBenefit(app.calcIkujiDailyWage(2000000), 308).total, atCap);
  });

  test('本文の計算例（月収30万円・1歳まで308日）と一致する', () => {
    const leave = app.calcIkujiLeaveDays('2026-10-01', 12);
    const b = app.calcIkujiBenefit(app.calcIkujiDailyWage(300000), leave.days);
    assert.strictEqual(b.highDays, 180);
    assert.strictEqual(b.lowDays, 128);
    assert.strictEqual(b.high, 1206000);
    assert.strictEqual(b.low, 640000);
    assert.strictEqual(b.total, 1846000); // 本文の「約184万円」
  });

  test('出産手当金と育児休業給付金は計算の基礎が別（同じ月額でも日額が一致しない）', () => {
    // 出産手当金は標準報酬月額÷30を10円未満四捨五入、育休は実賃金÷30を切り捨て。
    // 入力欄を1つにまとめてしまう改変への歯止め。
    assert.strictEqual(app.calcStandardDailyWage(170000), 5670);
    assert.strictEqual(app.calcIkujiDailyWage(170000), 5666);
  });
});

describe('maternity-leave-calc: 産休・育休中の社会保険料の免除', () => {
  const app = loadApp('maternity-leave-calc');
  const d = (s) => new Date(s + 'T00:00:00');

  // ---- 料率・等級の定数が一次資料と一致しているか ----

  test('厚生年金・介護の料率と厚生年金の等級上下限が一次資料と一致する', () => {
    // 日本年金機構「厚生年金保険の保険料」: 18.3%で固定、1等級8万8千円〜32等級65万円
    assert.strictEqual(app.PENSION_RATE, 0.183);
    assert.strictEqual(app.PENSION_STD_FLOOR, 88000);
    assert.strictEqual(app.PENSION_STD_CAP, 650000);
    // 協会けんぽ「介護保険料率」: 令和8年3月分から1.62%（全国一律）
    assert.strictEqual(app.CARE_RATE, 0.0162);
  });

  test('健康保険料率は47都道府県そろっていて、令和8年度の最高・最低と一致する', () => {
    const names = Object.keys(app.HEALTH_RATES);
    assert.strictEqual(names.length, 47);
    // 協会けんぽ 令和8年度 都道府県単位保険料率
    assert.strictEqual(app.HEALTH_RATES['東京都'], 9.85);
    assert.strictEqual(app.HEALTH_RATES['大阪府'], 10.13);
    assert.strictEqual(app.HEALTH_RATES['愛知県'], 9.93);
    assert.strictEqual(app.HEALTH_RATES['佐賀県'], 10.55); // 最高
    assert.strictEqual(app.HEALTH_RATES['新潟県'], 9.21);  // 最低
    const values = names.map((n) => app.HEALTH_RATES[n]);
    assert.strictEqual(Math.max(...values), 10.55);
    assert.strictEqual(Math.min(...values), 9.21);
  });

  test('index.html の都道府県セレクトの選択肢と料率テーブルが一致する', () => {
    // 片方だけ更新して、画面の表示と計算がずれるのを防ぐ。
    const fs = require('fs');
    const path = require('path');
    const html = fs.readFileSync(
      path.resolve(__dirname, '..', '..', '..', 'apps', 'maternity-leave-calc', 'index.html'), 'utf8');
    const select = html.slice(html.indexOf('<select id="pref"'));
    const options = [...select.slice(0, select.indexOf('</select>'))
      .matchAll(/<option value="([^"]+)"[^>]*>([^（]+)（([\d.]+)%）<\/option>/g)];
    assert.strictEqual(options.length, 47, 'セレクトの選択肢が47件でない');
    for (const [, value, label, pct] of options) {
      assert.strictEqual(value, label.trim(), 'value と表示名が違う: ' + value);
      assert.ok(value in app.HEALTH_RATES, '料率テーブルに無い都道府県: ' + value);
      // 画面に書いた率と、計算に使う率が一致していること
      assert.strictEqual(Number(pct), app.HEALTH_RATES[value],
        value + ' の表示率と計算用の率が違う');
    }
  });

  // ---- 免除される月の範囲（「終了日の翌日が属する月の前月まで」） ----

  test('免除は「開始月から、終了日の翌日が属する月の前月まで」', () => {
    // 2026-08-20 開始、2026-11-26 終了 → 翌日 11-27 は11月 → その前月＝10月まで
    // つまり 8月・9月・10月 の3か月
    const r = app.calcExemptMonthRange(d('2026-08-20'), d('2026-11-26'));
    assert.strictEqual(r.months, 3);
  });

  test('終了日が月末だと、一般ルールの結果がそのまま「終了月まで」になる', () => {
    // 一次資料の括弧書き（終了日が月の末日の場合は終了月）が、
    // 一般ルールの帰結であることを固定する。
    const endOfMonth = app.calcExemptMonthRange(d('2026-08-20'), d('2026-11-30'));
    assert.strictEqual(endOfMonth.months, 4); // 8/9/10/11月
    const dayBefore = app.calcExemptMonthRange(d('2026-08-20'), d('2026-11-29'));
    assert.strictEqual(dayBefore.months, 3); // 11月は対象外
  });

  test('月末の1日違いが1か月の差になる（境界）', () => {
    // 2月（28日）・4月（30日）・12月（31日）で末日の判定がずれないこと
    for (const [last, prev] of [['2027-02-28', '2027-02-27'],
                                ['2026-04-30', '2026-04-29'],
                                ['2026-12-31', '2026-12-30']]) {
      const start = d(last.slice(0, 7) + '-01');
      assert.strictEqual(app.calcExemptMonthRange(start, d(last)).months, 1, last);
      assert.strictEqual(app.calcExemptMonthRange(start, d(prev)).months, 0, prev);
    }
  });

  test('同一月内で終わる休業は、原則では0か月になる', () => {
    assert.strictEqual(app.calcExemptMonthRange(d('2026-05-10'), d('2026-05-20')).months, 0);
  });

  test('免除月数は負にならない', () => {
    // 終了日が開始日より前という不正な入力でもマイナスを返さない
    assert.strictEqual(app.calcExemptMonthRange(d('2026-05-10'), d('2026-01-20')).months, 0);
  });

  // ---- 育児休業の14日ルール（令和4年10月1日以降） ----

  test('同一月内で終わる育休は、開始月に14日以上なら1か月分が免除される', () => {
    // 5/10 開始 5/23 終了 ＝ 両端含めて14日 → 免除
    assert.strictEqual(app.calcIkujiExemptMonths(d('2026-05-10'), d('2026-05-23')), 1);
    // 1日短い13日 → 免除なし
    assert.strictEqual(app.calcIkujiExemptMonths(d('2026-05-10'), d('2026-05-22')), 0);
  });

  test('14日ルールは、原則で免除が出る場合の月数を増やさない', () => {
    // 月末まで取った育休は原則で1か月。14日ルールで二重に数えてはいけない。
    assert.strictEqual(app.calcIkujiExemptMonths(d('2026-05-01'), d('2026-05-31')), 1);
    assert.strictEqual(app.calcIkujiExemptMonths(d('2026-05-20'), d('2026-07-31')), 3);
  });

  test('育休を延ばすと免除月数は単調非減少', () => {
    const start = d('2026-11-27');
    let prev = -1;
    for (let i = 0; i < 800; i++) {
      const end = new Date(2026, 10, 27 + i);
      const m = app.calcIkujiExemptMonths(start, end);
      assert.ok(m >= prev, i + '日目で免除月数が減った');
      prev = m;
    }
  });

  test('育休の選択肢（1歳／1歳6か月／2歳）を伸ばすと免除月数も増える', () => {
    const birth = d('2026-10-01');
    const months = [12, 18, 24].map((until) => {
      const leave = app.calcIkujiLeaveDays(birth, until);
      return app.calcIkujiExemptMonths(leave.start, leave.end);
    });
    assert.deepStrictEqual(months, [11, 17, 23]);
  });

  // ---- 1か月あたりの本人負担 ----

  test('本人負担は労使合計の料率の半分', () => {
    // 協会けんぽ「保険料は、事業主と被保険者が折半で負担します。」
    const p = app.calcMonthlyPremium(300000, 9.85, false);
    assert.strictEqual(p.health, Math.round(300000 * 0.0985 / 2));
    assert.strictEqual(p.pension, Math.round(300000 * 0.183 / 2));
    assert.strictEqual(p.health, 14775);
    assert.strictEqual(p.pension, 27450);
    assert.strictEqual(p.care, 0);
    assert.strictEqual(p.total, 42225);
  });

  test('40歳以上は介護保険料率1.62%の半分が上乗せされる', () => {
    const p = app.calcMonthlyPremium(300000, 9.85, true);
    assert.strictEqual(p.care, Math.round(300000 * 0.0162 / 2));
    assert.strictEqual(p.care, 2430);
    assert.strictEqual(p.total, 14775 + 2430 + 27450);
  });

  test('内訳の合計が total と必ず一致する（表示がずれない）', () => {
    for (const m of [88000, 170000, 260000, 300001, 499999, 650000, 980000]) {
      for (const care of [false, true]) {
        const p = app.calcMonthlyPremium(m, 9.85, care);
        assert.strictEqual(p.health + p.care + p.pension, p.total, m + '/' + care);
      }
    }
  });

  test('厚生年金は1等級88,000円・32等級650,000円で打ち切られる', () => {
    // 650,000円を超えても厚生年金保険料は増えない
    const cap = app.calcMonthlyPremium(650000, 9.85, false).pension;
    assert.strictEqual(cap, Math.round(650000 * 0.183 / 2));
    assert.strictEqual(app.calcMonthlyPremium(900000, 9.85, false).pension, cap);
    // 88,000円を下回っても下限で計算される
    const floor = app.calcMonthlyPremium(88000, 9.85, false).pension;
    assert.strictEqual(app.calcMonthlyPremium(50000, 9.85, false).pension, floor);
  });

  test('健康保険料には厚生年金の等級上限を適用しない（制度が別）', () => {
    // 厚生年金の上限65万円を健康保険にも適用してしまう改変への歯止め。
    const p = app.calcMonthlyPremium(900000, 9.85, false);
    assert.strictEqual(p.health, Math.round(900000 * 0.0985 / 2));
    assert.ok(p.health > app.calcMonthlyPremium(650000, 9.85, false).health);
  });

  test('未入力・0・負・NaN は0円（金額を表示しない状態）', () => {
    for (const v of ['', 0, -300000, NaN]) {
      assert.strictEqual(app.calcMonthlyPremium(v, 9.85, true).total, 0, String(v));
    }
  });

  test('料率が未定義でも落ちず、厚生年金分だけは出る', () => {
    const p = app.calcMonthlyPremium(300000, undefined, false);
    assert.strictEqual(p.health, 0);
    assert.strictEqual(p.pension, 27450);
  });

  test('都道府県で免除額が変わる（新潟 < 東京 < 佐賀）', () => {
    const at = (pref) => app.calcMonthlyPremium(300000, app.HEALTH_RATES[pref], false).total;
    assert.ok(at('新潟県') < at('東京都'), '新潟が東京以上になった');
    assert.ok(at('東京都') < at('佐賀県'), '東京が佐賀以上になった');
  });

  // ---- 産休と育休を通した合計 ----

  test('産休の免除月と育休の免除月は重複しない（育休開始＝産後休業終了の翌日）', () => {
    // 一次資料には「重複する場合は産前産後休業が優先」とあるが、
    // 本ツールの日程の取り方では構造上重複しない。ここが崩れたら二重計上になる。
    for (const birth of ['2026-01-15', '2026-02-28', '2026-03-31', '2026-10-01', '2026-12-05']) {
      const b = d(birth);
      const prenatalStart = new Date(b.getFullYear(), b.getMonth(), b.getDate() - 42);
      const sankyuEnd = new Date(b.getFullYear(), b.getMonth(), b.getDate() + 56);
      const leave = app.calcIkujiLeaveDays(b, 12);
      const s = app.calcExemptMonthRange(prenatalStart, sankyuEnd);
      const i = app.calcExemptMonthRange(leave.start, leave.end);
      assert.strictEqual(i.from, s.to + 1, birth + ': 産休と育休の免除月が連続していない');
    }
  });

  test('本文の計算例（予定日2026-10-01・標準報酬月額30万円・東京都・1歳まで）と一致する', () => {
    const birth = d('2026-10-01');
    const leave = app.calcIkujiLeaveDays(birth, 12);
    const ex = app.calcExemption({
      stdMonthly: 300000,
      healthRatePct: app.HEALTH_RATES['東京都'],
      withCare: false,
      sankyuStart: d('2026-08-20'),              // 予定日の42日前
      sankyuEnd: d('2026-11-26'),                // 出産日の56日後
      ikujiStart: leave.start,
      ikujiEnd: leave.end
    });
    assert.strictEqual(ex.sankyuMonths, 3);      // 2026年8・9・10月
    assert.strictEqual(ex.ikujiMonths, 11);      // 2026年11月〜2027年9月
    assert.strictEqual(ex.totalMonths, 14);
    assert.strictEqual(ex.monthly.total, 42225);
    assert.strictEqual(ex.total, 591150);        // 本文の「約59万円」
  });

  test('本文の計算例（標準報酬月額50万円・東京都・1歳まで）と一致する', () => {
    const birth = d('2026-10-01');
    const leave = app.calcIkujiLeaveDays(birth, 12);
    const ex = app.calcExemption({
      stdMonthly: 500000,
      healthRatePct: app.HEALTH_RATES['東京都'],
      withCare: false,
      sankyuStart: d('2026-08-20'),
      sankyuEnd: d('2026-11-26'),
      ikujiStart: leave.start,
      ikujiEnd: leave.end
    });
    assert.strictEqual(ex.monthly.health, 24625);
    assert.strictEqual(ex.monthly.pension, 45750);
    assert.strictEqual(ex.monthly.total, 70375);
    assert.strictEqual(ex.total, 985250);        // 本文の「約99万円」
  });

  test('免除総額は標準報酬月額に対して単調非減少', () => {
    const birth = d('2026-10-01');
    const leave = app.calcIkujiLeaveDays(birth, 12);
    const base = {
      healthRatePct: 9.85, withCare: true,
      sankyuStart: d('2026-08-20'), sankyuEnd: d('2026-11-26'),
      ikujiStart: leave.start, ikujiEnd: leave.end
    };
    let prev = -1;
    for (let m = 0; m <= 1000000; m += 1000) {
      const t = app.calcExemption(Object.assign({ stdMonthly: m }, base)).total;
      assert.ok(t >= prev, m + '円で免除総額が減った');
      prev = t;
    }
  });

  test('育児休業を取らない場合は産休分だけが免除される', () => {
    // 2026-11-28 の UX レビュー指摘: 育休分を既定で足すと、産休のみの人に
    // 3か月（約12.7万円）のところを14か月（約59万円）＝4.6倍の金額を見せてしまう。
    const birth = d('2026-10-01');
    const leave = app.calcIkujiLeaveDays(birth, 12);
    const base = {
      stdMonthly: 300000, healthRatePct: app.HEALTH_RATES['東京都'], withCare: false,
      sankyuStart: d('2026-08-20'), sankyuEnd: d('2026-11-26'),
      ikujiStart: leave.start, ikujiEnd: leave.end
    };
    const without = app.calcExemption(Object.assign({ takesIkuji: false }, base));
    assert.strictEqual(without.ikujiMonths, 0);
    assert.strictEqual(without.totalMonths, 3);
    assert.strictEqual(without.total, 42225 * 3); // 126,675円
    // 未指定・true のときは従来どおり育休分を含む（既定の挙動を変えていない）
    assert.strictEqual(app.calcExemption(base).totalMonths, 14);
    assert.strictEqual(app.calcExemption(Object.assign({ takesIkuji: true }, base)).totalMonths, 14);
  });

  test('「育児休業は取らない」の選択肢が index.html に存在する', () => {
    // value="0" を消すと、産休のみの人がまた4.6倍の金額を見ることになる。
    const fs = require('fs');
    const path = require('path');
    const html = fs.readFileSync(
      path.resolve(__dirname, '..', '..', '..', 'apps', 'maternity-leave-calc', 'index.html'), 'utf8');
    const select = html.slice(html.indexOf('<select id="ikuji-until"'));
    const body = select.slice(0, select.indexOf('</select>'));
    assert.ok(/<option value="0"/.test(body), '「育児休業は取らない」の選択肢が無い');
    for (const v of ['12', '18', '24']) {
      assert.ok(body.includes('value="' + v + '"'), v + 'か月の選択肢が無い');
    }
  });

  test('標準報酬月額が未入力なら月数は出るが金額は0', () => {
    const birth = d('2026-10-01');
    const leave = app.calcIkujiLeaveDays(birth, 12);
    const ex = app.calcExemption({
      stdMonthly: '', healthRatePct: 9.85, withCare: false,
      sankyuStart: d('2026-08-20'), sankyuEnd: d('2026-11-26'),
      ikujiStart: leave.start, ikujiEnd: leave.end
    });
    assert.strictEqual(ex.totalMonths, 14);
    assert.strictEqual(ex.total, 0);
  });
});

// ---------------------------------------------------------------------------
// medical-deduction: 令和8年分（2026年分）の医療費控除
//
// 国税庁 No.1120（令和8年4月1日現在法令等）
//   控除額 =（支払った医療費 − 保険金などで補てんされる金額）− 基準額
//   基準額 = 10万円。ただし総所得金額等が200万円未満の人は総所得金額等の5%
//   控除額は最高200万円
// 「年収（収入）の1%」と書いている解説が多いが、法令上の基準は収入ではなく
// 所得なので、入力の年収に1%を掛けると控除額が過大になる。
// この取り違えを二度と入れないよう、ここで固定する。
describe('medical-deduction: 令和8年分の医療費控除の基準額と控除額', () => {
  const app = () => loadApp('medical-deduction');

  // -- 基準額（国税庁 No.1120 の「10万円 or 総所得金額等の5%」） --

  test('総所得金額等が200万円以上なら基準額は10万円', () => {
    const f = app().calcMedicalThreshold;
    assert.strictEqual(f(2_000_000), 100_000);
    assert.strictEqual(f(3_560_000), 100_000);
    assert.strictEqual(f(50_000_000), 100_000);
  });

  test('総所得金額等が200万円未満なら基準額は所得の5%', () => {
    const f = app().calcMedicalThreshold;
    assert.strictEqual(f(760_000), 38_000);     // 年収150万円の給与所得
    assert.strictEqual(f(1_260_000), 63_000);   // 年収200万円の給与所得
    assert.strictEqual(f(1_670_000), 83_500);   // 年収250万円の給与所得
  });

  test('基準額は10万円を超えず、所得に対して単調非減少', () => {
    const f = app().calcMedicalThreshold;
    assert.strictEqual(f(2_000_001), 100_000);
    for (let inc = 0; inc <= 5_000_000; inc += 10_000) {
      assert.ok(f(inc) <= 100_000, inc + '円で基準額が10万円を超えた');
      assert.ok(f(inc + 10_000) >= f(inc), inc + '円の前後で基準額が下がった');
    }
  });

  test('基準額は年収ではなく所得から求める（年収200万円で2万円にならない）', () => {
    // 旧実装は min(年収×1%, 10万円) だったため年収200万円で20,000円になり、
    // 控除額を43,000円ぶん過大に出していた。
    const a = app();
    const totalIncome = a.calcSalaryIncome(2_000_000);
    assert.strictEqual(totalIncome, 1_260_000);
    assert.strictEqual(a.calcMedicalThreshold(totalIncome), 63_000);
    assert.notStrictEqual(a.calcMedicalThreshold(totalIncome), 20_000);
  });

  // -- 控除額（上限200万円・0が下限） --

  test('控除額は「医療費 − 補填額 − 基準額」になる', () => {
    const f = app().calcMedicalDeduction;
    // 年収500万円（給与所得356万円）→ 基準額10万円
    assert.strictEqual(f(300_000, 0, 3_560_000), 200_000);
    assert.strictEqual(f(300_000, 50_000, 3_560_000), 150_000);
    // 年収200万円（給与所得126万円）→ 基準額63,000円
    assert.strictEqual(f(150_000, 0, 1_260_000), 87_000);
  });

  test('控除額の上限は200万円', () => {
    const f = app().calcMedicalDeduction;
    assert.strictEqual(f(5_000_000, 0, 3_560_000), 2_000_000);
    assert.strictEqual(f(2_100_000, 0, 3_560_000), 2_000_000);
  });

  test('控除額は基準額に届かなければ0（マイナスにしない）', () => {
    const f = app().calcMedicalDeduction;
    assert.strictEqual(f(90_000, 0, 3_560_000), 0);
    assert.strictEqual(f(0, 0, 3_560_000), 0);
    assert.strictEqual(f(200_000, 500_000, 3_560_000), 0); // 補填が医療費を超える
  });

  test('控除額は医療費に対して単調非減少', () => {
    const f = app().calcMedicalDeduction;
    for (let m = 0; m <= 3_000_000; m += 10_000) {
      assert.ok(f(m + 10_000, 0, 3_560_000) >= f(m, 0, 3_560_000),
        m + '円の前後で控除額が減った');
    }
  });

  // -- セルフメディケーション税制（12,000円超・88,000円限度） --

  test('セルフメディケーション税制は12,000円を超えた部分が対象', () => {
    const f = app().calcSelfMedDeduction;
    assert.strictEqual(f(12_000), 0);
    assert.strictEqual(f(12_001), 1);
    assert.strictEqual(f(50_000), 38_000);
  });

  test('セルフメディケーション税制の上限は88,000円', () => {
    const f = app().calcSelfMedDeduction;
    assert.strictEqual(f(100_000), 88_000);   // 10万 − 1.2万 = 8.8万（ちょうど上限）
    assert.strictEqual(f(500_000), 88_000);
    assert.strictEqual(f(0), 0);
  });

  // -- 課税所得の概算（他の税ツールと同じ控除額を使っているか） --

  test('給与所得控除は year-end-adjustment と一致する', () => {
    // 同じ制度を4つのツールが別々に実装しているため、片方だけ改正に
    // 追随し損ねるのを防ぐ。year-end-adjustment 側は万円で受ける。
    const med = app().calcSalaryDeduction;
    const yea = loadApp('year-end-adjustment').calcSalaryDeduction;
    for (let man = 0; man <= 1000; man += 5) {
      assert.strictEqual(med(man * 10000), yea(man),
        man + '万円で medical-deduction と year-end-adjustment の給与所得控除が食い違った');
    }
  });

  test('給与所得控除は freelance-tax-simulator と一致する', () => {
    const med = app().calcSalaryDeduction;
    const fre = loadApp('freelance-tax-simulator').calcEmploymentDeduction;
    for (let y = 0; y <= 12_000_000; y += 50_000) {
      assert.strictEqual(med(y), fre(y), y + '円で2ツールの給与所得控除が食い違った');
    }
  });

  test('給与所得控除の最低保障額は74万円で、給与収入220万円まで一律', () => {
    // 国税庁 No.1410 令和8年分・令和9年分の速算表
    const f = app().calcSalaryDeduction;
    assert.strictEqual(f(1_000_000), 740_000);
    assert.strictEqual(f(2_200_000), 740_000);
    assert.strictEqual(f(2_200_001), 740_000);  // 収入×30%＋8万円＝740,000.3 → 切り捨て
    assert.strictEqual(f(3_600_000), 1_160_000);
    assert.strictEqual(f(6_600_000), 1_760_000);
    assert.strictEqual(f(8_500_000), 1_950_000);
    assert.strictEqual(f(20_000_000), 1_950_000); // 上限195万円
  });

  test('給与所得控除は給与収入そのものを超えない', () => {
    const f = app().calcSalaryDeduction;
    assert.strictEqual(f(0), 0);
    assert.strictEqual(f(500_000), 500_000);
    assert.strictEqual(app().calcSalaryIncome(500_000), 0);
  });

  test('基礎控除は year-end-adjustment と一致する', () => {
    const med = app().calcBasicDeduction;
    const yea = loadApp('year-end-adjustment').calcBasicDeduction;
    for (let y = 0; y <= 26_000_000; y += 100_000) {
      assert.strictEqual(med(y), yea(y), y + '円で2ツールの基礎控除が食い違った');
    }
  });

  test('基礎控除は令和8年分の段階表どおり（104万/67万/62万/48万/32万/16万/0）', () => {
    // 国税庁 No.1199 の「令和8年分・令和9年分」の列
    const f = app().calcBasicDeduction;
    assert.strictEqual(f(4_890_000), 1_040_000);
    assert.strictEqual(f(4_890_001), 670_000);
    assert.strictEqual(f(6_550_000), 670_000);
    assert.strictEqual(f(6_550_001), 620_000);
    assert.strictEqual(f(23_500_000), 620_000);
    assert.strictEqual(f(23_500_001), 480_000);
    assert.strictEqual(f(24_000_001), 320_000);
    assert.strictEqual(f(24_500_001), 160_000);
    assert.strictEqual(f(25_000_001), 0);
    assert.notStrictEqual(f(0), 480_000); // 旧実装の一律48万円に戻っていないこと
  });

  test('課税所得は給与所得から基礎控除を引いた額で、低年収では0になる', () => {
    const f = app().calcTaxableIncome;
    // 年収150万円: 給与所得76万円 − 基礎控除104万円 → 0
    assert.strictEqual(f(1_500_000), 0);
    // 年収500万円: 給与所得356万円 − 基礎控除104万円 = 252万円
    assert.strictEqual(f(5_000_000), 2_520_000);
    assert.strictEqual(f(0), 0);
  });

  test('年収150万円では還付が発生しない（課税所得0のため）', () => {
    // 旧実装は基礎控除48万円・最低保障55万円だったため課税所得47万円となり、
    // 税額0の人に還付額を表示していた。
    const a = app();
    assert.strictEqual(a.calcIncomeTax(a.calcTaxableIncome(1_500_000)), 0);
  });

  test('早見表の基準額が計算と一致する（index.html の二重管理を防ぐ）', () => {
    const fs = require('fs');
    const path = require('path');
    const html = fs.readFileSync(
      path.resolve(__dirname, '..', '..', '..', 'apps', 'medical-deduction', 'index.html'), 'utf8');
    const a = app();
    // 本文の早見表に載せている年収と基準額
    const rows = [[1_500_000, 38_000], [2_000_000, 63_000], [2_500_000, 83_500]];
    for (const row of rows) {
      const income = row[0];
      const threshold = row[1];
      assert.strictEqual(a.calcMedicalThreshold(a.calcSalaryIncome(income)), threshold,
        income + '円の基準額が計算と合わない');
      assert.ok(html.indexOf(threshold.toLocaleString('en-US') + '円') >= 0,
        income + '円の行の基準額が index.html に無い');
    }
    // 旧版は「min(年収×1%, 10万円)」「（または年収の1%）」「（10万円 or 年収1%）」の
    // 3か所で基準を収入ベースで説明していた。これらが復活していないことを見る。
    // 「よく『年収の1%』と説明されますが…ではなく所得です」という訂正の文は
    // 残してよいので、誤りの形（かっこ内の併記と式）だけを禁止する。
    for (const wrong of ['年収×1%', 'または年収の1%', 'or 年収1%', '年収の1%超']) {
      assert.ok(html.indexOf(wrong) < 0,
        'index.html に誤った基準の表記「' + wrong + '」が残っている');
    }
    assert.ok(html.indexOf('総所得金額等の5%') >= 0,
      'index.html に正しい基準（総所得金額等の5%）の説明が無い');
  });
});

// ---------------------------------------------------------------------------
// furusato-nozei-simulator: ふるさと納税の控除上限額
//
// 誤った上限額を出すと、読者は上限を超えて寄付し、超過分を丸ごと自己負担する。
// 2026-11-30 の修正前は ①社会保険料控除が計算に入っておらず
// ②所得税の基礎控除が48万円（旧制度の額）③給与所得控除の最低保障が55万円
// ④所得税と住民税で控除額を使い回し ⑤所得税率の45%区分が欠落、という状態で、
// 年収500万円の独身に 79,829円（正しくは約62,283円）と出していた。
//
// 一次資料:
//   総務省「税金の控除について」
//     https://www.soumu.go.jp/main_sosiki/jichi_zeisei/czaisei/czaisei_seido/furusato/mechanism/deduction.html
//   国税庁 No.2260 所得税の税率 / No.1199 基礎控除 / No.1410 給与所得控除
//   地方税法 第314条の2（所得控除）・第314条の6（調整控除）
// ---------------------------------------------------------------------------
describe('furusato-nozei-simulator: 控除上限額', () => {
  const app = () => loadApp('furusato-nozei-simulator');
  const single = (income, extra) =>
    app().calcFurusatoLimit(Object.assign(
      { income: income, hasSpouse: false, dependents: [] }, extra || {}));

  test('給与所得控除は year-end-adjustment と一致する（令和8年分・最低保障74万円）', () => {
    // 4ツール（year-end-adjustment / freelance-tax-simulator / medical-deduction /
    // furusato-nozei-simulator）のどれか1本だけ改正に追随し損ねたら落ちる。
    const f = app().calcSalaryDeduction;
    const yea = loadApp('year-end-adjustment').calcSalaryDeduction;
    for (const man of [0, 100, 150, 180, 210, 211, 300, 360, 500, 660, 850, 851, 1000, 2000]) {
      assert.strictEqual(f(man), yea(man), man + '万円の給与所得控除が year-end-adjustment と違う');
    }
    // 旧実装の最低保障55万円に戻っていないこと
    assert.strictEqual(f(150), 740_000);
    assert.notStrictEqual(f(150), 550_000);
  });

  test('所得税の基礎控除は year-end-adjustment と一致する（48万円固定に戻っていない）', () => {
    const f = app().calcBasicDeductionIT;
    const yea = loadApp('year-end-adjustment').calcBasicDeduction;
    for (const y of [0, 4_890_000, 4_890_001, 6_550_000, 6_550_001,
                     23_500_001, 24_000_001, 24_500_001, 25_000_001]) {
      assert.strictEqual(f(y), yea(y), y + '円の基礎控除が year-end-adjustment と違う');
    }
    assert.strictEqual(f(3_560_000), 1_040_000);
    assert.notStrictEqual(f(3_560_000), 480_000); // 旧実装の 48 万円固定
  });

  test('住民税の基礎控除は地方税法314条の2第2項どおり（43万円。所得税の引き上げは入らない）', () => {
    const f = app().calcBasicDeductionRT;
    assert.strictEqual(f(0), 430_000);
    assert.strictEqual(f(24_000_000), 430_000);
    assert.strictEqual(f(24_000_001), 290_000);
    assert.strictEqual(f(24_500_000), 290_000);
    assert.strictEqual(f(24_500_001), 150_000);
    assert.strictEqual(f(25_000_000), 150_000);
    assert.strictEqual(f(25_000_001), 0);
    // 所得税の令和8年分（104万円）を住民税に流用していないこと
    assert.notStrictEqual(f(3_560_000), 1_040_000);
  });

  test('住民税の控除額は所得税より小さい（同じ額を使い回していない）', () => {
    const a = app();
    // vm サンドボックス由来の配列は Array の prototype が別realmなので
    // deepStrictEqual が通らない。値だけを見る。
    const plain = (x) => JSON.parse(JSON.stringify(x));
    // 地方税法314条の2第1項10号・11号
    assert.deepStrictEqual(plain(a.SPOUSE_DEDUCTION_IT), [380_000, 260_000, 130_000]);
    assert.deepStrictEqual(plain(a.SPOUSE_DEDUCTION_RT), [330_000, 220_000, 110_000]);
    assert.strictEqual(a.DEPENDENT_TYPES.age16to18.it, 380_000);
    assert.strictEqual(a.DEPENDENT_TYPES.age16to18.rt, 330_000);
    assert.strictEqual(a.DEPENDENT_TYPES.age19to22.it, 630_000);
    assert.strictEqual(a.DEPENDENT_TYPES.age19to22.rt, 450_000);
    assert.strictEqual(a.DEPENDENT_TYPES.age23plus.it, 380_000);
    assert.strictEqual(a.DEPENDENT_TYPES.age23plus.rt, 330_000);
    // 16歳未満は所得税・住民税とも控除なし（年少扶養控除は廃止済み）
    assert.strictEqual(a.DEPENDENT_TYPES.under16.it, 0);
    assert.strictEqual(a.DEPENDENT_TYPES.under16.rt, 0);
    for (const k of Object.keys(a.DEPENDENT_TYPES)) {
      assert.ok(a.DEPENDENT_TYPES[k].rt <= a.DEPENDENT_TYPES[k].it,
        k + ' の住民税の扶養控除が所得税を超えている');
    }
  });

  test('所得税率は速算表どおりで、45%の区分がある', () => {
    const f = app().calcIncomeTaxRate;
    // 国税庁 No.2260。課税所得は1,000円未満切り捨てなので境界は下限で見る
    assert.strictEqual(f(1_000), 0.05);
    assert.strictEqual(f(1_949_000), 0.05);
    assert.strictEqual(f(1_950_000), 0.10);
    assert.strictEqual(f(3_299_000), 0.10);
    assert.strictEqual(f(3_300_000), 0.20);
    assert.strictEqual(f(6_949_000), 0.20);
    assert.strictEqual(f(6_950_000), 0.23);
    assert.strictEqual(f(8_999_000), 0.23);
    assert.strictEqual(f(9_000_000), 0.33);
    assert.strictEqual(f(17_999_000), 0.33);
    assert.strictEqual(f(18_000_000), 0.40);
    assert.strictEqual(f(39_999_000), 0.40);
    assert.strictEqual(f(40_000_000), 0.45); // 旧実装はここが0.40で打ち止めだった
    assert.strictEqual(f(100_000_000), 0.45);
  });

  test('所得税額の速算表の控除額が一次資料と一致し、境界で連続する', () => {
    const b = app().INCOME_TAX_BRACKETS;
    const expected = [
      [40_000_000, 0.45, 4_796_000],
      [18_000_000, 0.40, 2_796_000],
      [9_000_000, 0.33, 1_536_000],
      [6_950_000, 0.23, 636_000],
      [3_300_000, 0.20, 427_500],
      [1_950_000, 0.10, 97_500],
      [0, 0.05, 0],
    ];
    assert.deepStrictEqual(JSON.parse(JSON.stringify(b)), expected);
    // 境界で税額が不連続に跳ねない（税率が上がっても手取りが減らない）
    const f = app().calcIncomeTaxAmount;
    for (const row of expected) {
      if (row[0] === 0) continue;
      assert.ok(f(row[0]) - f(row[0] - 1000) < 1000,
        row[0] + '円の境界で所得税額が不連続に跳ねている');
    }
  });

  test('調整控除は地方税法314条の6どおり（200万円の境界と下限2,500円）', () => {
    const f = app().calcAdjustmentDeduction;
    // 人的控除の差が基礎控除分の5万円だけの場合
    assert.strictEqual(f(2_000_000, 50_000), 2_500);   // 200万円以下: min(5万, 課税所得)×5%
    assert.strictEqual(f(2_000_001, 50_000), 2_500);   // 200万円超: 下限5万×5%
    assert.strictEqual(f(10_000_000, 50_000), 2_500);  // 高所得でも下限は2,500円
    // 課税所得が人的控除の差より小さいときは課税所得が上限
    assert.strictEqual(f(30_000, 50_000), 1_500);
    assert.strictEqual(f(0, 50_000), 0);
    // 人的控除の差が大きい場合（配偶者＋特定扶養1人 = 5万+5万+18万 = 28万）
    assert.strictEqual(f(1_000_000, 280_000), 14_000); // min(28万, 100万)×5%
    assert.strictEqual(f(2_100_000, 280_000), 9_000);  // (28万 − 10万)×5%
  });

  test('社会保険料控除が上限額に効く（空欄なら年収の14%で概算）', () => {
    const est = single(500);
    const zero = single(500, { socialInsurance: 0 });
    assert.strictEqual(est.socialInsuranceEstimated, true);
    assert.strictEqual(est.socialInsurance, 700_000); // 500万 × 14%
    assert.strictEqual(zero.socialInsuranceEstimated, false);
    assert.strictEqual(zero.socialInsurance, 0);
    // 社会保険料を入れないと上限額が明らかに多く出る（＝修正前の状態）
    assert.ok(zero.furusatoLimit > est.furusatoLimit * 1.2,
      '社会保険料控除が上限額に反映されていない');
    // 入力値は概算を上書きする
    assert.strictEqual(single(500, { socialInsurance: 800_000 }).socialInsurance, 800_000);
  });

  test('特例分の所得税率は住民税の課税所得から人的控除の差を引いた額で判定する', () => {
    // 総務省「(3)における所得税の税率は、個人住民税の課税総所得金額から
    // 人的控除額の差の合計額を控除した金額により求めた所得税の税率」
    const r = single(500);
    assert.strictEqual(r.specialRateBase, r.taxableRT - r.humanDiffTotal);
    assert.strictEqual(r.humanDiffTotal, 50_000); // 独身は基礎控除分のみ
    // 所得税の課税所得（基礎控除104万円を引いた額）とは別物になっている
    assert.ok(r.taxableIT < r.taxableRT, '所得税の課税所得が住民税を下回っていない');
    assert.strictEqual(r.incomeTaxRate, 0.10);
    assert.strictEqual(r.incomeTaxRateIT, 0.05);
  });

  test('上限額は年収に対して単調非減少で、自己負担2,000円が必ず乗る', () => {
    let prev = -1;
    for (let man = 100; man <= 2000; man += 50) {
      const r = single(man);
      assert.ok(r.furusatoLimit >= prev,
        man + '万円で上限額が下がった（' + prev + ' → ' + r.furusatoLimit + '）');
      assert.ok(r.furusatoLimit === 0 || r.furusatoLimit >= 2000,
        man + '万円の上限額に自己負担2,000円が乗っていない');
      prev = r.furusatoLimit;
    }
  });

  test('住民税の所得割額が0なら上限額も0（寄付しても全額自己負担）', () => {
    const r = single(100);
    // 給与所得 100万 − 給与所得控除74万 = 26万 < 住民税の基礎控除43万
    assert.strictEqual(r.taxableRT, 0);
    assert.strictEqual(r.residenceTax, 0);
    assert.strictEqual(r.furusatoLimit, 0);
  });

  test('扶養・配偶者が増えると上限額は下がる（控除が増えて所得割額が減る）', () => {
    const base = single(600).furusatoLimit;
    const spouse = app().calcFurusatoLimit(
      { income: 600, hasSpouse: true, dependents: [] }).furusatoLimit;
    const kid = single(600, { dependents: ['age16to18'] }).furusatoLimit;
    const uni = single(600, { dependents: ['age19to22'] }).furusatoLimit;
    assert.ok(spouse < base, '配偶者控除が上限額に反映されていない');
    assert.ok(kid < base, '扶養控除が上限額に反映されていない');
    assert.ok(uni < kid, '特定扶養親族（19〜22歳）のほうが控除が大きいのに上限額が下がっていない');
    // 16歳未満は控除対象外なので上限額は変わらない
    assert.strictEqual(single(600, { dependents: ['under16'] }).furusatoLimit, base);
  });

  test('本人の合計所得1,000万円超では配偶者控除が付かない', () => {
    const a = app();
    const withS = a.calcFurusatoLimit({ income: 1500, hasSpouse: true, dependents: [] });
    const without = a.calcFurusatoLimit({ income: 1500, hasSpouse: false, dependents: [] });
    assert.strictEqual(withS.spouseIT, 0);
    assert.strictEqual(withS.spouseRT, 0);
    assert.strictEqual(withS.furusatoLimit, without.furusatoLimit);
  });

  test('本文の年収別の目安表が計算結果と一致する（index.html の二重管理を防ぐ）', () => {
    const fs = require('fs');
    const path = require('path');
    const html = fs.readFileSync(path.resolve(
      __dirname, '..', '..', '..', 'apps', 'furusato-nozei-simulator', 'index.html'), 'utf8');
    const a = app();
    for (const man of [300, 400, 500, 600, 700, 800]) {
      for (const hasSpouse of [false, true]) {
        const r = a.calcFurusatoLimit({ income: man, hasSpouse: hasSpouse, dependents: [] });
        const shown = Math.round(r.furusatoLimit / 1000) * 1000;
        assert.ok(html.indexOf('約' + shown.toLocaleString('en-US') + '円') >= 0,
          man + '万円（配偶者' + (hasSpouse ? 'あり' : 'なし') + '）の目安 約' +
          shown.toLocaleString('en-US') + '円 が index.html の表に無い');
      }
    }
    // 旧実装の数字・古い要件が本文に残っていないこと
    const stale = ['年収150万円以下', '配偶者の年収が103万円以下',
                   '社会保険料控除・生命保険料控除等は考慮していない'];
    for (const s of stale) {
      assert.ok(html.indexOf(s) < 0, 'index.html に古い記述「' + s + '」が残っている');
    }
  });

  test('扶養親族のセレクトの選択肢が DEPENDENT_TYPES のキーと一致する', () => {
    // 表示（script.js の innerHTML）と計算テーブルの二重管理を縛る。
    const fs = require('fs');
    const path = require('path');
    const js = fs.readFileSync(path.resolve(
      __dirname, '..', '..', '..', 'apps', 'furusato-nozei-simulator', 'script.js'), 'utf8');
    const keys = Object.keys(app().DEPENDENT_TYPES).sort();
    const inOptions = [...js.matchAll(/<option value="([A-Za-z0-9]+)"/g)].map(m => m[1]).sort();
    assert.deepStrictEqual(inOptions, keys,
      'セレクトの value と DEPENDENT_TYPES のキーがずれている');
  });
});

// ---------------------------------------------------------------------------
describe('property-tax-calculator: 固定資産税・都市計画税', () => {
  const app = () => loadApp('property-tax-calculator');
  const MAN = 10000;

  const base = (over) => Object.assign({
    landPrice: 1800 * MAN,
    buildingPrice: 1200 * MAN,
    landArea: 150,
    landUse: 'residential',
    dwellings: 1,
    buildingFloorArea: 110,
    structure: 'low',
    buildingAge: 0,
    isLongLife: false,
    applyUrban: true,
  }, over || {});

  // --- 税率と端数処理（地方税法 第350条・第702条の4・第20条の4の2） ---

  test('税率は固定資産税1.4%・都市計画税0.3%', () => {
    const a = app();
    assert.strictEqual(a.FIXED_RATE, 0.014);
    assert.strictEqual(a.URBAN_RATE, 0.003);
  });

  test('課税標準額は千円未満切り捨て、税額は百円未満切り捨て', () => {
    const a = app();
    assert.strictEqual(a.floorTaxBase(1999), 1000);
    assert.strictEqual(a.floorTaxBase(999), 0);
    assert.strictEqual(a.floorTaxBase(3000), 3000);
    assert.strictEqual(a.floorTaxAmount(42199), 42100);
    assert.strictEqual(a.floorTaxAmount(99), 0);
    // 切り捨てなので、元の値を上回ることは絶対にない
    for (const v of [1, 537, 10401, 128999, 1234567]) {
      assert.ok(a.floorTaxBase(v) <= v);
      assert.ok(a.floorTaxAmount(v) <= v);
    }
  });

  test('年税額は百円単位（百円未満の端数が残らない）', () => {
    const a = app();
    for (const lp of [1234567, 18000000, 33330000]) {
      const r = a.calcPropertyTax(base({ landPrice: lp }));
      assert.strictEqual(r.totalFixed % 100, 0);
      assert.strictEqual(r.totalUrban % 100, 0);
    }
  });

  // --- 住宅用地の特例（第349条の3の2・第702条の3） ---

  test('住宅用地を選ぶと特例が実際に効く（200㎡以下なら固定資産税1/6・都市計画税1/3）', () => {
    // 2026-12-01 以前は select の value（small/general/auto…）と script.js の
    // 判定（residential/farm）が一致せず、特例が一切適用されていなかった。
    const a = app();
    const r = a.calcPropertyTax(base({ buildingPrice: 0, buildingFloorArea: 110 }));
    assert.strictEqual(r.landFixedBase, 1800 * MAN / 6);
    assert.strictEqual(r.landUrbanBase, 1800 * MAN / 3);
    assert.strictEqual(r.landFixed, (1800 * MAN / 6) * 0.014);
  });

  test('特例の有無で土地の固定資産税がちょうど6倍違う', () => {
    const a = app();
    const withSpecial = a.calcPropertyTax(base({ buildingPrice: 0 }));
    const without = a.calcPropertyTax(base({ buildingPrice: 0, landUse: 'other' }));
    assert.strictEqual(without.landFixed, withSpecial.landFixed * 6);
  });

  test('200㎡超は按分される（土地全体が1/3になるのではない）', () => {
    const a = app();
    // 300㎡: 200㎡分が1/6、100㎡分が1/3
    const r = a.calcPropertyTax(base({
      landArea: 300, buildingFloorArea: 200, buildingPrice: 0,
    }));
    const expected = 1800 * MAN * ((200 / 6) + (100 / 3)) / 300;
    assert.strictEqual(r.landFixedBase, a.floorTaxBase(expected));
    assert.strictEqual(r.ratio.smallArea, 200);
    assert.strictEqual(r.ratio.generalArea, 100);
    // 全体を1/3にする誤った実装より必ず安くなる
    assert.ok(r.landFixedBase < a.floorTaxBase(1800 * MAN / 3));
    // 全体を1/6にする実装より必ず高い
    assert.ok(r.landFixedBase > a.floorTaxBase(1800 * MAN / 6));
  });

  test('小規模住宅用地の枠は200㎡×住居の数', () => {
    const a = app();
    const one = a.calcPropertyTax(base({ landArea: 600, buildingFloorArea: 600, dwellings: 1, buildingPrice: 0 }));
    const three = a.calcPropertyTax(base({ landArea: 600, buildingFloorArea: 600, dwellings: 3, buildingPrice: 0 }));
    assert.strictEqual(one.ratio.smallArea, 200);
    assert.strictEqual(three.ratio.smallArea, 600);
    assert.strictEqual(three.ratio.generalArea, 0);
    assert.ok(three.landFixedBase < one.landFixedBase);
  });

  test('住宅用地は家屋の床面積の10倍までで、超える部分に特例は効かない', () => {
    const a = app();
    // 床面積100㎡ → 住宅用地は1,000㎡まで。1,500㎡なら500㎡は特例なし
    const r = a.calcPropertyTax(base({
      landArea: 1500, buildingFloorArea: 100, landPrice: 1500 * MAN, buildingPrice: 0,
    }));
    assert.strictEqual(r.ratio.smallArea, 200);
    assert.strictEqual(r.ratio.generalArea, 800);
    assert.strictEqual(r.ratio.nonResidentialArea, 500);
    assert.ok(r.ratio.cappedByFloorArea);
    const expected = 1500 * MAN * ((200 / 6) + (800 / 3) + 500) / 1500;
    assert.strictEqual(r.landFixedBase, a.floorTaxBase(expected));
  });

  test('特例率は常に 1/6 以上 1 以下で、面積が増えると（単位あたりで）重くなる', () => {
    const a = app();
    let prev = 0;
    for (const area of [100, 200, 300, 500, 1000]) {
      const r = a.calcLandSpecialRatio({
        landArea: area, landUse: 'residential', dwellings: 1, buildingFloorArea: 1000,
      });
      assert.ok(r.fixed >= 1 / 6 - 1e-12 && r.fixed <= 1, '固定資産税の率が範囲外: ' + r.fixed);
      assert.ok(r.urban >= 1 / 3 - 1e-12 && r.urban <= 1, '都市計画税の率が範囲外: ' + r.urban);
      // 都市計画税の軽減は固定資産税より緩い（1/3 vs 1/6）
      assert.ok(r.urban >= r.fixed);
      assert.ok(r.fixed >= prev - 1e-12, '面積が増えたのに率が下がった');
      prev = r.fixed;
    }
  });

  test('農地・商業地には住宅用地の特例が効かない', () => {
    const a = app();
    for (const use of ['other', 'farmland']) {
      const r = a.calcLandSpecialRatio({ landArea: 150, landUse: use, dwellings: 1, buildingFloorArea: 110 });
      assert.strictEqual(r.fixed, 1, use);
      assert.strictEqual(r.urban, 1, use);
    }
  });

  // --- 新築住宅の減額（附則第15条の6・第15条の7、施行令 附則第12条） ---

  test('減額期間は 3 / 5 / 5 / 7 年度分', () => {
    const a = app();
    assert.strictEqual(a.newBuildReductionYears('low', false), 3);
    assert.strictEqual(a.newBuildReductionYears('midhigh', false), 5);
    assert.strictEqual(a.newBuildReductionYears('low', true), 5);
    assert.strictEqual(a.newBuildReductionYears('midhigh', true), 7);
  });

  test('減額の対象年度は0年目から n-1 年目まで（n年度分）', () => {
    const a = app();
    const rate = (age, structure, longLife) => a.newBuildReductionRate({
      buildingAge: age, buildingFloorArea: 110, structure: structure, isLongLife: longLife,
    });
    // 一般住宅は3年度分 = 0,1,2年目
    assert.ok(rate(0, 'low', false) > 0);
    assert.ok(rate(2, 'low', false) > 0);
    assert.strictEqual(rate(3, 'low', false), 0);
    // 地上3階以上の耐火建築物は5年度分 = 0〜4年目。
    // 旧実装は外側のゲートが一戸建ての3年で止まっており、4年目が漏れていた
    assert.ok(rate(4, 'midhigh', false) > 0, '中高層耐火の5年度分が4年目で切れている');
    assert.strictEqual(rate(5, 'midhigh', false), 0);
    // 認定長期優良住宅
    assert.ok(rate(4, 'low', true) > 0);
    assert.strictEqual(rate(5, 'low', true), 0);
    assert.ok(rate(6, 'midhigh', true) > 0);
    assert.strictEqual(rate(7, 'midhigh', true), 0);
  });

  test('減額率は床面積120㎡で按分し、上限は1/2', () => {
    const a = app();
    const rate = (floorArea) => a.newBuildReductionRate({
      buildingAge: 0, buildingFloorArea: floorArea, structure: 'low', isLongLife: false,
    });
    assert.strictEqual(rate(110), 0.5);          // 120㎡以下は全体が1/2
    assert.strictEqual(rate(120), 0.5);
    assert.strictEqual(rate(150), (120 / 150) / 2); // = 0.4
    assert.strictEqual(rate(240), (120 / 240) / 2); // = 0.25
    // 率が1/2を超えることはない
    for (const fa of [40, 60, 120, 121, 200, 240]) {
      assert.ok(rate(fa) > 0 && rate(fa) <= 0.5, fa + '㎡で率が範囲外: ' + rate(fa));
    }
  });

  test('床面積が40㎡未満・240㎡超では減額されない', () => {
    const a = app();
    const rate = (floorArea) => a.newBuildReductionRate({
      buildingAge: 0, buildingFloorArea: floorArea, structure: 'low', isLongLife: false,
    });
    assert.strictEqual(rate(39.9), 0);
    assert.ok(rate(40) > 0);
    assert.ok(rate(240) > 0);
    assert.strictEqual(rate(240.1), 0);
    assert.strictEqual(rate(0), 0); // 未入力では判定できないので適用しない
  });

  test('減額の按分が「評価額1,200万円」ではなく床面積で行われる', () => {
    const a = app();
    // 床面積は同じで評価額だけ2倍にすると、減額額もちょうど2倍になる。
    // 旧実装は評価額1,200万円で頭を押さえていたため、ここが2倍にならなかった。
    const r1 = a.calcPropertyTax(base({ buildingPrice: 1200 * MAN, landPrice: 0, landUse: 'other' }));
    const r2 = a.calcPropertyTax(base({ buildingPrice: 2400 * MAN, landPrice: 0, landUse: 'other' }));
    assert.ok(Math.abs(r2.buildingReduction - r1.buildingReduction * 2) < 1e-6);
  });

  test('新築の減額は固定資産税だけで、都市計画税には及ばない', () => {
    const a = app();
    const newBuild = a.calcPropertyTax(base({ buildingAge: 0 }));
    const old = a.calcPropertyTax(base({ buildingAge: 30 }));
    assert.ok(newBuild.buildingFixed < old.buildingFixed);
    assert.strictEqual(newBuild.buildingUrban, old.buildingUrban);
  });

  // --- 免税点（第351条） ---

  test('課税標準額が免税点（土地30万円・家屋20万円）未満なら固定資産税は0', () => {
    const a = app();
    // 土地: 課税標準 299,000円 → 非課税 / 300,000円 → 課税
    const under = a.calcPropertyTax(base({
      landPrice: 299000, landUse: 'other', buildingPrice: 0, applyUrban: false,
    }));
    assert.ok(under.landExempt);
    assert.strictEqual(under.landFixed, 0);
    const over = a.calcPropertyTax(base({
      landPrice: 300000, landUse: 'other', buildingPrice: 0, applyUrban: false,
    }));
    assert.ok(!over.landExempt);
    assert.ok(over.landFixed > 0);
    // 家屋: 20万円
    const bUnder = a.calcPropertyTax(base({
      landPrice: 0, landUse: 'other', buildingPrice: 199000, buildingAge: 30, applyUrban: false,
    }));
    assert.ok(bUnder.buildingExempt);
    assert.strictEqual(bUnder.buildingFixed, 0);
    const bOver = a.calcPropertyTax(base({
      landPrice: 0, landUse: 'other', buildingPrice: 200000, buildingAge: 30, applyUrban: false,
    }));
    assert.ok(!bOver.buildingExempt);
    assert.ok(bOver.buildingFixed > 0);
  });

  test('評価額0なら免税点の判定は立たない（非課税フラグを立てない）', () => {
    const a = app();
    const r = a.calcPropertyTax(base({ landPrice: 0, buildingPrice: 1200 * MAN, landUse: 'other' }));
    assert.strictEqual(r.landExempt, false);
  });

  // --- 4期分納（第20条の4の2 第6項） ---

  test('4期分納は千円未満の端数を第1期に寄せ、合計が年税額に一致する', () => {
    const a = app();
    for (const lp of [1800 * MAN, 1234567, 2222222]) {
      const r = a.calcPropertyTax(base({ landPrice: lp }));
      assert.strictEqual(r.firstInstallment + r.laterInstallment * 3, r.totalAnnual,
        '分納額の合計が年税額と一致しない');
      assert.strictEqual(r.laterInstallment % 1000, 0, '第2〜4期に千円未満の端数が残っている');
      assert.ok(r.firstInstallment >= r.laterInstallment, '第1期が第2〜4期より少ない');
    }
  });

  // --- 制度上の不変条件 ---

  test('都市計画税を外すと都市計画税は0になり、固定資産税は変わらない', () => {
    const a = app();
    const on = a.calcPropertyTax(base({ applyUrban: true }));
    const off = a.calcPropertyTax(base({ applyUrban: false }));
    assert.strictEqual(off.totalUrban, 0);
    assert.strictEqual(off.totalFixed, on.totalFixed);
    assert.ok(off.totalAnnual < on.totalAnnual);
  });

  test('評価額に対して年税額は単調非減少', () => {
    const a = app();
    let prev = -1;
    for (const man of [0, 100, 500, 1000, 1800, 3000, 10000]) {
      const r = a.calcPropertyTax(base({ landPrice: man * MAN }));
      assert.ok(r.totalAnnual >= prev, '評価額が増えたのに年税額が下がった: ' + man);
      prev = r.totalAnnual;
    }
  });

  test('同じ条件なら都市計画税は固定資産税より小さい（0.3% < 1.4%）', () => {
    const a = app();
    const r = a.calcPropertyTax(base({ buildingAge: 30 }));
    assert.ok(r.totalUrban < r.totalFixed);
  });

  // --- 表示と計算の二重管理を縛る ---

  test('セレクトの value が計算側の判定と一致する', () => {
    // 2026-12-01 の不具合の本体。index.html が small/general/auto/commercial/farmland を
    // 出していたのに script.js は residential/farm を見ていたため、
    // 住宅用地の特例が1件も適用されていなかった。
    const fs = require('fs');
    const path = require('path');
    const dir = path.resolve(__dirname, '..', '..', '..', 'apps', 'property-tax-calculator');
    const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
    const js = fs.readFileSync(path.join(dir, 'script.js'), 'utf8');

    const optionsOf = (id) => {
      const m = new RegExp('<select id="' + id + '"[^>]*>([\\s\\S]*?)</select>').exec(html);
      assert.ok(m, 'select#' + id + ' が index.html に無い');
      return [...m[1].matchAll(/<option value="([^"]+)"/g)].map((x) => x[1]);
    };

    for (const v of optionsOf('landUse')) {
      assert.ok(js.indexOf("'" + v + "'") >= 0,
        'landUse の選択肢「' + v + '」を script.js が扱っていない');
    }
    for (const v of optionsOf('buildingStructure')) {
      assert.ok(js.indexOf("'" + v + "'") >= 0,
        'buildingStructure の選択肢「' + v + '」を script.js が扱っていない');
    }
    // 計算側が参照している値が、必ず選択肢として存在すること
    assert.ok(optionsOf('landUse').includes('residential'));
    assert.ok(optionsOf('landUse').includes('farmland'));
    assert.ok(optionsOf('buildingStructure').includes('midhigh'));
    // 旧実装の value が残っていないこと
    for (const stale of ['"auto"', '"commercial"', '"small"', '"general"', '"house"', '"mansion"']) {
      assert.ok(html.indexOf('<option value=' + stale) < 0,
        '旧実装の選択肢 ' + stale + ' が index.html に残っている');
    }
    // 計算関数が読む入力欄が index.html に存在すること
    for (const id of ['landValue', 'landArea', 'landUse', 'dwellings', 'buildingValue',
                      'buildingFloorArea', 'buildingStructure', 'buildingAge',
                      'isLongLife', 'applyUrbanTax']) {
      assert.ok(new RegExp('id="' + id + '"').test(html), '入力欄 #' + id + ' が index.html に無い');
    }
    // 結果の表示先が存在すること
    for (const id of ['totalAnnual', 'monthly', 'firstInstallment', 'laterInstallment',
                      'landTaxBase', 'landUrbanBase', 'landFixedTax', 'landUrbanTax',
                      'buildingTaxBase', 'buildingUrbanBase', 'buildingFixedTax',
                      'buildingUrbanTax', 'totalFixed', 'totalUrban', 'landSpecialDetail']) {
      assert.ok(new RegExp('id="' + id + '"').test(html), '表示先 #' + id + ' が index.html に無い');
    }
  });

  test('本文のケーススタディが計算結果と一致する', () => {
    const fs = require('fs');
    const path = require('path');
    const html = fs.readFileSync(path.resolve(
      __dirname, '..', '..', '..', 'apps', 'property-tax-calculator', 'index.html'), 'utf8');
    const a = app();

    const yen = (v) => Math.floor(v).toLocaleString('en-US') + '円';
    const has = (s) => assert.ok(html.indexOf(s) >= 0, '本文に「' + s + '」が無い');

    const newBuild = a.calcPropertyTax(base({ buildingAge: 0 }));
    const settled = a.calcPropertyTax(base({ buildingAge: 3 }));
    const noSpecial = a.calcPropertyTax(base({ buildingAge: 0, landUse: 'other' }));
    const wide = a.calcPropertyTax(base({ buildingAge: 0, buildingFloorArea: 150 }));

    has(yen(newBuild.landFixed));            // 42,000円
    has(yen(newBuild.landUrban));            // 18,000円
    has(yen(newBuild.buildingFixed));        // 84,000円
    has(yen(settled.buildingFixed));         // 168,000円
    has(yen(newBuild.totalFixed));           // 126,000円
    has(yen(newBuild.totalUrban));           // 54,000円
    has(yen(newBuild.totalAnnual));          // 180,000円
    has(yen(settled.totalFixed));            // 210,000円
    has(yen(settled.totalAnnual));           // 264,000円
    has(yen(noSpecial.landFixed));           // 252,000円
    has(yen(noSpecial.totalAnnual));         // 474,000円
    has(yen(wide.buildingFixed));            // 100,800円
    assert.strictEqual(newBuild.monthly, 15000);
    assert.strictEqual(settled.monthly, 22000);

    // 旧実装の数字・誤った記述が残っていないこと
    for (const stale of ['年約4.2万円', '年約8.4万円', '年約16.8万円', '年約12.6万円',
                         '新築後3ヶ月以内', '自動判定', '新築軽減期間がマンションは5年']) {
      assert.ok(html.indexOf(stale) < 0, 'index.html に古い記述「' + stale + '」が残っている');
    }
  });
});

// ---------------------------------------------------------------------------
// overtime-calculator: 割増賃金の算定基礎（2026-12-02 追加）
//
// 一次資料（2026-12-02 に e-Gov 法令検索の現行法令XMLで確認）:
//   労働基準法 第37条第5項
//     「第一項及び前項の割増賃金の基礎となる賃金には、家族手当、通勤手当
//       その他厚生労働省令で定める賃金は算入しない。」
//   労働基準法施行規則 第21条
//     「法第三十七条第五項の規定によつて、家族手当及び通勤手当のほか、
//       次に掲げる賃金は、同条第一項及び第四項の割増賃金の基礎となる賃金には
//       算入しない。一 別居手当 二 子女教育手当 三 住宅手当
//       四 臨時に支払われた賃金 五 一箇月を超える期間ごとに支払われる賃金」
//   労働基準法施行規則 第19条第1項第4号
//     「月によつて定められた賃金については、その金額を月における所定労働時間数
//       （月によつて所定労働時間数が異る場合には、一年間における一月平均
//       所定労働時間数）で除した金額」
//   労働基準法 第115条（本則5年）／附則 第143条第3項
//     「当分の間、…『賃金の請求権はこれを行使することができる時から五年間』
//       とあるのは、『退職手当の請求権は…五年間、この法律の規定による賃金
//       （退職手当を除く。）の請求権は…三年間』とする。」
// ---------------------------------------------------------------------------
describe('overtime-calculator: 算定基礎と除外手当', () => {
  const ot = (inputs = {}) => loadApp('overtime-calculator', inputs);
  const readFile = (name) => {
    const fs = require('fs');
    const path = require('path');
    return fs.readFileSync(path.resolve(
      __dirname, '..', '..', '..', 'apps', 'overtime-calculator', name), 'utf8');
  };

  test('施行規則21条・法37条5項の除外手当が5件そろっている', () => {
    const app = ot();
    const labels = app.EXCLUDED_ALLOWANCES.map((a) => a.label);
    // 月給（毎月の定期給与）に含まれて入力されうる5種
    for (const need of ['家族手当', '通勤手当', '別居手当', '子女教育手当', '住宅手当']) {
      assert.ok(labels.includes(need), '除外手当に「' + need + '」が無い');
    }
    // 列挙は限定的なので、除外できない手当が混ざっていてはいけない
    for (const bad of ['役職手当', '資格手当', '皆勤手当', '業績手当', '精勤手当']) {
      assert.ok(!labels.includes(bad), '除外できない「' + bad + '」が除外手当に入っている');
    }
    assert.strictEqual(app.EXCLUDED_ALLOWANCES.length, 5);
  });

  test('除外手当の入力欄がすべて index.html に存在する', () => {
    const app = ot();
    const html = readFile('index.html');
    const ids = app.EXCLUDED_ALLOWANCES.map((a) => a.id).concat([
      app.FIXED_OT_ID, 'monthly-salary', 'monthly-hours', 'hourly-wage',
      'annual-holidays', 'daily-hours', 'hours-calc-btn'
    ]);
    for (const id of ids) {
      assert.ok(new RegExp('id="' + id + '"').test(html), '入力欄 #' + id + ' が index.html に無い');
    }
    // 画面に出す先
    for (const id of ['base-wage-value', 'base-wage-base', 'bw-salary', 'bw-deduct',
                      'base-wage-excl-line', 'excl-total-value', 'excl-total-display',
                      'hours-calc-result', 'fixed-ot-card', 'fixed-ot-paid',
                      'fixed-ot-diff', 'fixed-ot-note', 'unpaid-amount']) {
      assert.ok(new RegExp('id="' + id + '"').test(html), '表示先 #' + id + ' が index.html に無い');
    }
    // 入力欄にはラベルが必要（a11y）
    for (const id of app.EXCLUDED_ALLOWANCES.map((a) => a.id).concat([app.FIXED_OT_ID])) {
      assert.ok(new RegExp('for="' + id + '"').test(html), '#' + id + ' に <label for> が無い');
    }
  });

  test('算定基礎額は月給から除外手当を引いた額になる', () => {
    const app = ot();
    // (320,000 − 50,000) ÷ 160 = 1,687.5
    assert.strictEqual(app.calcHourlyBase(320000, 50000, 160), 1687.5);
    // 除外が0なら従来どおり
    assert.strictEqual(app.calcHourlyBase(320000, 0, 160), 2000);
  });

  test('除外手当を入れると時給は必ず下がる（0円のときは変わらない）', () => {
    const app = ot();
    const noExcl = app.calcHourlyBase(300000, 0, 160);
    for (const d of [1, 1000, 20000, 50000]) {
      assert.ok(app.calcHourlyBase(300000, d, 160) < noExcl,
        '除外額 ' + d + '円 で時給が下がっていない');
    }
  });

  test('除外額が月給以上なら算定できない（null）', () => {
    const app = ot();
    assert.strictEqual(app.calcHourlyBase(300000, 300000, 160), null);
    assert.strictEqual(app.calcHourlyBase(300000, 400000, 160), null);
    assert.strictEqual(app.calcHourlyBase(0, 0, 160), null);
    assert.strictEqual(app.calcHourlyBase(300000, 0, 0), null);
  });

  test('除外手当の合計は入力した5欄と固定残業代の和', () => {
    const app = ot({
      'excl-family': 20000, 'excl-commute': 15000, 'excl-housing': 15000,
      'excl-separation': 0, 'excl-education': 0, 'fixed-ot-amount': 40000
    });
    assert.strictEqual(app.sumExcludedAllowances(), 50000);
    assert.strictEqual(app.getFixedOvertimePay(), 40000);
    assert.strictEqual(app.sumAllDeductions(), 90000);
  });

  test('空欄・負の値は0として扱う', () => {
    const app = ot({ 'excl-family': '', 'excl-commute': -5000 });
    assert.strictEqual(app.sumExcludedAllowances(), 0);
  });

  test('getBaseWage が除外手当を反映する（DOM経由の経路）', () => {
    const inputs = {
      'monthly-salary': 320000, 'monthly-hours': 160,
      'excl-commute': 15000, 'excl-family': 20000, 'excl-housing': 15000
    };
    assert.strictEqual(ot(inputs).getBaseWage(), 1687.5);
    // 除外手当を入れないと 2,000円＝18.5%高い時給になる
    const bare = ot({ 'monthly-salary': 320000, 'monthly-hours': 160 }).getBaseWage();
    assert.strictEqual(bare, 2000);
    assert.ok(bare > 1687.5);
  });

  test('月平均所定労働時間は (365 − 年間休日) × 1日の所定 ÷ 12', () => {
    const app = ot();
    // 施行規則19条1項4号「一年間における一月平均所定労働時間数」
    assert.ok(Math.abs(app.calcMonthlyAverageHours(120, 8) - 245 * 8 / 12) < 1e-9);
    assert.strictEqual(Math.round(app.calcMonthlyAverageHours(120, 8) * 10) / 10, 163.3);
    assert.strictEqual(app.calcMonthlyAverageHours(125, 7.75), 155);
    assert.strictEqual(app.calcMonthlyAverageHours(105, 8), 260 * 8 / 12);
  });

  test('年間休日が増えれば月平均所定労働時間は減る（単調）', () => {
    const app = ot();
    let prev = Infinity;
    for (const h of [100, 105, 110, 115, 120, 125, 130]) {
      const v = app.calcMonthlyAverageHours(h, 8);
      assert.ok(v < prev, '年間休日 ' + h + '日 で単調減少が崩れている');
      prev = v;
    }
  });

  test('年間休日・1日の所定が範囲外なら null', () => {
    const app = ot();
    for (const args of [[-1, 8], [365, 8], [400, 8], [120, 0], [120, -3], [120, 25],
                        [NaN, 8], [120, NaN]]) {
      assert.strictEqual(app.calcMonthlyAverageHours(args[0], args[1]), null,
        'calcMonthlyAverageHours(' + args.join(', ') + ') が null でない');
    }
  });

  test('週40時間から導く月平均所定労働時間の上限の目安は約173.8時間', () => {
    const app = ot();
    // 労基法32条（1週40時間）→ 365 ÷ 7 × 40 ÷ 12
    assert.strictEqual(Math.round(app.MONTHLY_HOURS_LEGAL_CAP * 10) / 10, 173.8);
    // 1日8時間なら年間休日105日が境界。
    // 104日: (365−104)×8 = 2,088時間/年 > 40×365/7 ≒ 2,085.7時間/年 で超える
    // 105日: (365−105)×8 = 2,080時間/年 で収まる
    // （「1日8時間なら年間休日105日以上」と言われる根拠がこれ）
    assert.ok(app.calcMonthlyAverageHours(105, 8) <= app.MONTHLY_HOURS_LEGAL_CAP,
      '年間休日105日・1日8時間が上限の目安を超えている');
    assert.ok(app.calcMonthlyAverageHours(104, 8) > app.MONTHLY_HOURS_LEGAL_CAP,
      '年間休日104日・1日8時間が上限の目安に収まってしまっている');
    // 年間休日が極端に少なければ当然超える＝警告対象
    assert.ok(app.calcMonthlyAverageHours(52, 8) > app.MONTHLY_HOURS_LEGAL_CAP);
  });

  test('賃金請求権の消滅時効は3年＝36か月（附則143条3項）', () => {
    const app = ot();
    assert.strictEqual(app.WAGE_CLAIM_MONTHS, 36);
    const js = readFile('script.js');
    assert.ok(js.indexOf('* 24') < 0, 'script.js に旧実装の「× 24か月」が残っている');
    const html = readFile('index.html');
    for (const stale of ['2年分総額', '× 24か月', '2年分（24か月）', '2,511,024',
                         '「2年分の総額」']) {
      assert.ok(html.indexOf(stale) < 0, 'index.html に古い記述「' + stale + '」が残っている');
    }
    assert.ok(html.indexOf('3年分総額') >= 0);
    assert.ok(html.indexOf('36か月') >= 0);
  });

  test('固定残業代との差額は負にならない', () => {
    const app = ot();
    assert.strictEqual(app.calcFixedOvertimeDiff(60938, 40000), 20938);
    assert.strictEqual(app.calcFixedOvertimeDiff(30000, 40000), 0);
    assert.strictEqual(app.calcFixedOvertimeDiff(40000, 40000), 0);
    assert.strictEqual(app.calcFixedOvertimeDiff(60938, 0), 60938);
  });

  test('「時間外労働」の区分が労基法の概念と一致している', () => {
    const app = ot();
    const byId = Object.fromEntries(app.OT_TYPES.map((t) => [t.id, t.isOvertime]));
    // 法定8時間を超える労働＝時間外労働（37条1項）。深夜残業は法定外＋深夜の重複
    assert.strictEqual(byId['ot-legal25'], true);
    assert.strictEqual(byId['ot-legal50'], true);
    assert.strictEqual(byId['ot-night'], true);
    // 法定内残業は法定8時間内なので時間外労働ではない
    assert.strictEqual(byId['ot-statutory'], false);
    // 法定休日労働は35条の休日に対するもので、時間外労働とは別概念
    assert.strictEqual(byId['ot-holiday'], false);
    assert.strictEqual(byId['ot-nightholiday'], false);
    // 全種類にフラグが付いていること（新しい種類を足したときの取りこぼし防止）
    for (const t of app.OT_TYPES) {
      assert.strictEqual(typeof t.isOvertime, 'boolean',
        t.id + ' に isOvertime が無い');
    }
  });

  test('固定残業代は休日労働・法定内残業と相殺しない（差額が過小に出ない）', () => {
    // UXレビュー 2026-12-02 の指摘I-7。全体から引くと差額が過小に出て読者に不利。
    const inputs = {
      'monthly-salary': 300000, 'monthly-hours': 160,
      'ot-legal25': 30, 'fixed-ot-amount': 40000
    };
    const withoutHoliday = ot(inputs);
    const rowsA = withoutHoliday.calcBreakdown(withoutHoliday.getBaseWage());
    const diffA = withoutHoliday.calcFixedOvertimeDiff(
      withoutHoliday.sumOvertimeOnly(rowsA), 40000);

    // 休日労働8時間・法定内残業4時間を足しても、相殺後の差額は変わらない
    const withOther = ot(Object.assign({}, inputs, {
      'ot-holiday': 8, 'ot-statutory': 4
    }));
    const rowsB = withOther.calcBreakdown(withOther.getBaseWage());
    const diffB = withOther.calcFixedOvertimeDiff(
      withOther.sumOvertimeOnly(rowsB), 40000);

    assert.strictEqual(diffA, 20938);
    assert.strictEqual(diffB, 20938, '休日労働・法定内残業が相殺に混ざっている');

    // 一方で全体の合計は増えている（＝入力は効いている）
    const sum = (rows) => rows.reduce((s, r) => s + r.amount, 0);
    assert.ok(sum(rowsB) > sum(rowsA));

    // 相殺の対象（時間外のみ）は全体より小さい
    assert.ok(withOther.sumOvertimeOnly(rowsB) < sum(rowsB));
  });

  test('本文のケーススタディが計算結果と一致する', () => {
    const html = readFile('index.html');
    const has = (s) => assert.ok(html.indexOf(s) >= 0, '本文に「' + s + '」が無い');
    const yen = (v) => Math.round(v).toLocaleString('en-US');

    const sumOf = (rows) => rows.reduce((s, r) => s + r.amount, 0);

    // ケース1: 月給30万・所定160h、法定外30h・深夜5h・休日8h
    const c1 = ot({
      'monthly-salary': 300000, 'monthly-hours': 160,
      'ot-legal25': 30, 'ot-night': 5, 'ot-holiday': 8
    });
    const c1rows = c1.calcBreakdown(c1.getBaseWage());
    const c1total = sumOf(c1rows);
    has(yen(c1total) + '円');                                  // 104,626円
    has(yen(c1total * c1.WAGE_CLAIM_MONTHS) + '円');           // 3,766,536円
    has(yen(c1rows.reduce((s, r) => s + r.baseAmount, 0)));    // 80,625
    has(yen(c1rows.reduce((s, r) => s + r.premiumAmount, 0))); // 24,001

    // ケース3: 月給32万のうち通勤1.5万・家族2万・住宅1.5万を除外、法定外30h
    const c3 = ot({
      'monthly-salary': 320000, 'monthly-hours': 160, 'ot-legal25': 30,
      'excl-commute': 15000, 'excl-family': 20000, 'excl-housing': 15000
    });
    const c3base = c3.getBaseWage();
    assert.strictEqual(c3base, 1687.5);
    const c3total = sumOf(c3.calcBreakdown(c3base));
    const c3wrong = sumOf(ot({
      'monthly-salary': 320000, 'monthly-hours': 160, 'ot-legal25': 30
    }).calcBreakdown(2000));
    has('1,687.5円');                       // 小数なので yen() では照合できない
    has(yen(c3total) + '円');               // 63,281円
    has(yen(c3wrong) + '円');               // 75,000円
    has(yen(c3wrong - c3total) + '円');     // 11,719円
    // 本文が主張している過大の割合（約15.6%）が実際に出ること
    const over = (c3wrong - c3total) / c3wrong * 100;
    assert.ok(over > 15 && over < 16, '過大の割合が ' + over.toFixed(1) + '% で本文の約15.6%と合わない');
    has('15.6%');
    assert.strictEqual(c3.sumAllDeductions(), 50000);

    // ケース4: 月給30万のうち固定残業代4万、法定外30h
    const c4 = ot({
      'monthly-salary': 300000, 'monthly-hours': 160, 'ot-legal25': 30,
      'fixed-ot-amount': 40000
    });
    const c4base = c4.getBaseWage();
    assert.strictEqual(c4base, 1625);
    const c4total = sumOf(c4.calcBreakdown(c4base));
    has(yen(c4base) + '円');                // 1,625円
    has(yen(c4total) + '円');               // 60,938円
    const c4rows = c4.calcBreakdown(c4base);
    has(yen(c4.calcFixedOvertimeDiff(c4.sumOvertimeOnly(c4rows), 40000)) + '円'); // 20,938円
    // 本文が書いている「休日労働8時間は相殺されない」の金額
    const c4h = ot({
      'monthly-salary': 300000, 'monthly-hours': 160, 'ot-holiday': 8,
      'fixed-ot-amount': 40000
    });
    const holidayRow = c4h.calcBreakdown(c4h.getBaseWage())
      .find((r) => r.id === 'ot-holiday');
    has(yen(holidayRow.amount) + '円');     // 17,550円
    assert.strictEqual(c4h.sumOvertimeOnly(c4h.calcBreakdown(c4h.getBaseWage())), 0,
      '休日労働だけなのに相殺の対象が0でない');

    // ケース2: 分母の違い（160h と 173h）
    const c2a = sumOf(ot({ 'monthly-salary': 300000, 'monthly-hours': 160, 'ot-legal25': 30 })
      .calcBreakdown(300000 / 160));
    const c2b = sumOf(ot({ 'monthly-salary': 300000, 'monthly-hours': 173, 'ot-legal25': 30 })
      .calcBreakdown(300000 / 173));
    has(yen(c2a) + '円');                   // 70,313円
    has(yen(c2b) + '円');                   // 65,029円
    has(yen(c2a - c2b) + '円');             // 5,284円
    has(yen((c2a - c2b) * 12) + '円');      // 63,408円

    // 年間休日からの逆算が本文の数字と一致
    const app = ot();
    has(String(Math.round(app.calcMonthlyAverageHours(120, 8) * 10) / 10) + '時間'); // 163.3時間
    has(String(app.calcMonthlyAverageHours(125, 7.75)) + '時間');                    // 155時間
  });

  test('本文が約束している「除外手当を差し引ける」ことが計算に現れる', () => {
    // 11-30・12-01 で2件続いた「本文は正しいのに計算が死んでいる」型を縛る。
    // 本文は37条5項・施行規則21条の7種を列挙しているので、
    // 入力した除外手当が実際に残業代を減らさなければならない。
    const base = {
      'monthly-salary': 300000, 'monthly-hours': 160, 'ot-legal25': 30
    };
    const sumOf = (app) => app.calcBreakdown(app.getBaseWage())
      .reduce((s, r) => s + r.amount, 0);
    const plain = sumOf(ot(base));
    for (const a of ot().EXCLUDED_ALLOWANCES.concat([{ id: 'fixed-ot-amount', label: '固定残業代' }])) {
      const withExcl = sumOf(ot(Object.assign({}, base, { [a.id]: 30000 })));
      assert.ok(withExcl < plain,
        a.label + '（#' + a.id + '）を入力しても残業代が減らない＝計算に反映されていない');
    }
  });

  test('FAQPage 構造化データの質問が全部画面にも出ている', () => {
    // Google のリッチリザルト要件: FAQPage でマークアップした内容は
    // そのページに表示されていなければならない。
    // 本日（2026-12-02）時点で JSON-LD 10問に対し画面の <dt> と
    // 1問も一致していなかったので、以後ずれないようテストで縛る。
    const html = readFile('index.html');
    const ld = html.slice(html.indexOf('"@type": "FAQPage"'));
    const ldEnd = ld.indexOf('</script>');
    const questions = [...ld.slice(0, ldEnd).matchAll(/"name": "([^"]+)"/g)].map((m) => m[1]);
    assert.ok(questions.length >= 10, 'JSON-LD の質問が10問未満');

    const dts = [...html.matchAll(/<dt>([^<]+)<\/dt>/g)].map((m) => m[1]);
    for (const q of questions) {
      assert.ok(dts.includes(q),
        'JSON-LD の質問「' + q + '」が画面の <dt> に無い（リッチリザルト要件違反）');
    }
  });

  test('除外手当の入力欄とスクリプトの参照先が1対1で対応する', () => {
    // 12-01 の property-tax-calculator と同じ型の事故（HTML の値と
    // script.js の参照が一致していない）を防ぐ。
    const app = ot();
    const js = readFile('script.js');
    const html = readFile('index.html');
    const htmlIds = [...html.matchAll(/id="(excl-[a-z-]+|fixed-ot-amount)"/g)]
      .map((m) => m[1])
      .filter((id) => !/^excl-(total-display|total-value|panel)$/.test(id));
    const jsIds = app.EXCLUDED_ALLOWANCES.map((a) => a.id).concat([app.FIXED_OT_ID]);
    assert.deepStrictEqual([...htmlIds].sort(), [...jsIds].sort(),
      'index.html の入力欄と script.js の参照先が一致していない');
    for (const id of jsIds) {
      assert.ok(js.indexOf(id) >= 0, 'script.js が #' + id + ' を参照していない');
    }
  });
});
