/**
 * maternity-leave-calc のサマリーカードと、金額入力の折りたたみのテスト。
 *
 * 2026-12-03 に追加。結果カードが6枚あり結論が4〜6枚目に分散していたため、
 * 広告（#ad-slot）の直下にサマリーカードを1枚置いた。
 *
 * サマリーは詳細カードと同じ数値を「別の場所に」出す。
 * 同じ値を2か所で持つと片方だけ直して静かにずれるのが典型的な事故なので
 * （2026-11-19 の単位バグ・2026-11-28 の料率の二重管理と同じ型）、
 * 一致そのものをテストで縛る。
 *
 * 実行: node --test .github/scripts/test/
 */
'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { loadApp } = require('./harness.js');

const DIR = path.resolve(__dirname, '..', '..', '..', 'apps', 'maternity-leave-calc');
const read = (f) => fs.readFileSync(path.join(DIR, f), 'utf8');

describe('maternity-leave-calc: サマリーカードと入力の折りたたみ', () => {
  const BASE = {
    'due-date': '2026-06-15',
    'ikuji-until': '12',
    'pref': '東京都'
  };

  /** 「¥1,234」「99日間」などから数値だけ取り出す */
  const num = (s) => Number(String(s).replace(/[^0-9-]/g, ''));

  /** 入力を差し込んで runCalculation() を1回走らせ、要素を読める状態で返す */
  function run(extra) {
    const app = loadApp('maternity-leave-calc', Object.assign({}, BASE, extra || {}));
    app.runCalculation();
    return { text: (id) => app.__getElement(id).textContent, app: app };
  }

  // 同じ日付・日数を「サマリー」と「詳細カード」の2か所に出すので、
  // 実際の出産日を入れた場合も含めて必ず一致することを縛る。
  // 2026-12-03 より前は、カードが常に予定ベース・差分表だけが実際ベースで、
  // 読者に2つの答えが並んでいた。
  for (const [label, extra] of [
    ['予定日どおり（実際の出産日なし）', {}],
    ['実際の出産日が10日遅い',          { 'actual-date': '2026-06-25' }],
    ['実際の出産日が7日早い',            { 'actual-date': '2026-06-08' }]
  ]) {
    test(`日程のサマリーが詳細カードと一致する — ${label}`, () => {
      const r = run(extra);
      assert.strictEqual(r.text('sum-leave-start'), r.text('prenatal-start-date'),
        'サマリーの産前休業開始日が産前休暇カードと違う');
      assert.strictEqual(r.text('sum-leave-end'), r.text('postnatal-end-date'),
        'サマリーの産後休業最終日が産後休暇カードと違う');
      assert.strictEqual(r.text('sum-total-days'), r.text('total-duration'),
        'サマリーの合計日数が合計期間カードと違う');
    });
  }

  test('実際の出産日を入れると、詳細カードもその日付に揃う', () => {
    const due  = run();
    const late = run({ 'actual-date': '2026-06-25' });
    assert.notStrictEqual(late.text('postnatal-end-date'), due.text('postnatal-end-date'),
      '実際の出産日を入れても産後休暇カードが予定ベースのまま（差分表と2つの答えが並ぶ）');
    assert.ok(late.text('prenatal-end-date').includes('実際の出産日'),
      '産前休暇カードの終了日が「出産予定日」のラベルのまま');
    assert.ok(due.text('prenatal-end-date').includes('出産予定日'),
      '実際の出産日が未入力なら「出産予定日」と示すべき');
  });

  test('実際の出産日を入れると、サマリーもその日から数え直す', () => {
    const due   = run();
    const late  = run({ 'actual-date': '2026-06-25' }); // 10日遅れ
    const early = run({ 'actual-date': '2026-06-08' }); // 7日早い

    // 産前休業の開始日は出産予定日から数えるので、出産日がずれても動かない
    assert.strictEqual(late.text('sum-leave-start'), due.text('sum-leave-start'),
      '産前休業の開始日は出産予定日基準なので動いてはいけない');

    assert.notStrictEqual(late.text('sum-leave-end'), due.text('sum-leave-end'),
      '実際の出産日を入れても産後休業の最終日が動いていない');
    assert.strictEqual(num(late.text('sum-total-days')), num(due.text('sum-total-days')) + 10,
      '合計日数が実際の出産日のずれ（+10日）を反映していない');
    assert.strictEqual(num(early.text('sum-total-days')), num(due.text('sum-total-days')) - 7,
      '早産のとき合計日数が短くなっていない');
  });

  test('受け取る見込みは「出産手当金＋育児休業給付金」で、免除額を混ぜない', () => {
    const r = run({ 'std-monthly': '300000', 'ikuji-wage': '300000' });
    const benefit = num(r.text('benefit-total'));
    const ikuji   = num(r.text('ikuji-total'));
    const exempt  = num(r.text('exempt-total'));
    assert.ok(benefit > 0 && ikuji > 0 && exempt > 0, '前提の金額が出ていない');

    assert.strictEqual(num(r.text('sum-income')), benefit + ikuji,
      'サマリーの「受け取る見込み」が2つの給付金の合計になっていない');
    // 免除される保険料は「払わなくなるお金」。受け取る金額に足してはいけない
    assert.notStrictEqual(num(r.text('sum-income')), benefit + ikuji + exempt,
      '免除される社会保険料を受け取る金額に足している');
    assert.strictEqual(num(r.text('sum-exempt')), exempt,
      'サマリーの免除額が免除カードと違う');
  });

  test('金額が未入力なら受け取る見込みも免除額も「—」のまま', () => {
    const r = run();
    assert.strictEqual(r.text('sum-income'), '—');
    assert.strictEqual(r.text('sum-exempt'), '—');
  });

  test('片方だけ入力したときは、入っているぶんだけを合計する', () => {
    const onlyBenefit = run({ 'std-monthly': '300000' });
    assert.strictEqual(num(onlyBenefit.text('sum-income')),
      num(onlyBenefit.text('benefit-total')),
      '標準報酬月額だけ入れたとき、出産手当金だけの合計になっていない');

    const onlyIkuji = run({ 'ikuji-wage': '300000' });
    assert.strictEqual(num(onlyIkuji.text('sum-income')),
      num(onlyIkuji.text('ikuji-total')),
      '平均月収だけ入れたとき、育児休業給付金だけの合計になっていない');
  });

  test('育児休業を取らない場合は出産手当金だけが合計に入る', () => {
    const r = run({ 'std-monthly': '300000', 'ikuji-wage': '300000', 'ikuji-until': '0' });
    assert.strictEqual(num(r.text('sum-income')), num(r.text('benefit-total')),
      '「育児休業は取らない」を選んでも育児休業給付金が合計に入っている');
  });

  test('「結果をコピー」のテキストが画面と同じ日付になる', () => {
    // 2026-12-03 のUXレビューが見つけたブロッカーの回帰テスト。
    // 画面の日程を resolveSchedule() に一本化したとき buildCopyText() だけ
    // 出産予定日ベースのまま残っており、実際の出産日を入れた読者の
    // 画面とクリップボードで日付が食い違っていた。
    // このテキストは人事担当への連絡にそのまま貼られる出口なので、
    // 食い違った側が第三者に届いてしまう。
    for (const extra of [{}, { 'actual-date': '2026-06-25' }, { 'actual-date': '2026-06-08' }]) {
      const app = loadApp('maternity-leave-calc', Object.assign({}, BASE, extra));
      app.runCalculation(); // 画面側（sum-*）を埋める
      const g = (id) => app.__getElement(id).textContent;

      // runCalculation が内部に持つ lastCalc / lastSched はテストから読めないので
      // （harness は let の値を読み込み時に1度だけ写す）、同じ入力から組み直す。
      const calc   = app.calculate(BASE['due-date'], false);
      const actual = extra['actual-date']
        ? app.calcDiff(BASE['due-date'], extra['actual-date'], false)
        : null;
      const text = app.buildCopyText(calc, false, app.resolveSchedule(calc, actual));

      // 合計日数は画面と一致しなければならない
      assert.ok(text.includes('合計休暇: ' + g('sum-total-days')),
        'コピーテキストの合計日数が画面と違う（入力: ' + JSON.stringify(extra) + '）\n' + text);

      // 産後休暇の終了日も一致しなければならない（formatDatePlain は「2026年8月20日」形式）
      const endPlain = g('sum-leave-end').replace(/（.）$/, '');
      assert.ok(text.includes(endPlain),
        'コピーテキストに画面の産後休暇終了日（' + endPlain + '）が無い\n' + text);

      // 実際の出産日を入れたときは、その事実がテキストに出ていること
      if (extra['actual-date']) {
        assert.ok(text.includes('実際の出産日'),
          '実際の出産日で計算したのに、コピーテキストにその旨が無い\n' + text);
      }
    }
  });

  test('コピーの呼び出し側が画面と同じ sched を渡している', () => {
    // 上のテストは buildCopyText 単体を見るので、呼び出し側が
    // lastSched ではなく別のものを渡していると通ってしまう。
    // 配線そのものをソースで縛る（ブロッカーの原因は配線漏れだった）。
    const js = read('script.js');
    assert.ok(/buildCopyText\(\s*lastCalc\s*,\s*lastIsMultiple\s*,\s*lastSched\s*\)/.test(js),
      'copyBtn のハンドラが buildCopyText(lastCalc, lastIsMultiple, lastSched) を呼んでいない');
    assert.ok(/lastSched\s*=\s*sched/.test(js),
      'runCalculation が lastSched を更新していない');
  });

  test('サマリーが参照する id が index.html に実在する', () => {
    // 12-01 の property-tax-calculator と同じ型（HTML と script.js の参照が
    // 一致していないのにエラーにならない）を防ぐ。
    const html = read('index.html');
    const js   = read('script.js');
    const ids = ['summary-badge', 'sum-leave-start', 'sum-leave-end', 'sum-leave-end-sub',
      'sum-total-days', 'sum-income', 'sum-income-sub', 'sum-exempt',
      'sum-income-tile', 'sum-exempt-tile', 'summary-note',
      'money-toggle', 'money-fields'];
    for (const id of ids) {
      assert.ok(html.indexOf('id="' + id + '"') >= 0, 'index.html に #' + id + ' が無い');
      assert.ok(js.indexOf(id) >= 0, 'script.js が ' + id + ' を参照していない');
    }
    // サマリーの各タイルのアンカー先が実在するか（内部リンク切れを防ぐ）
    const tiles = [...html.matchAll(/class="summary-tile[^"]*"[^>]*href="#([a-z-]+)"/g)];
    assert.ok(tiles.length >= 5, 'サマリーのタイルが5枚見つからない');
    for (const m of tiles) {
      assert.ok(html.indexOf('id="' + m[1] + '"') >= 0,
        'サマリーのリンク先 #' + m[1] + ' が存在しない（リンク切れ）');
    }
  });

  test('折りたたむのは金額の入力だけで、日程の入力は常に見えている', () => {
    // このページが検索順位を持っているのは「産休 いつから」系の日程クエリ。
    // 出産予定日や計算ボタンが折りたたみの中に入ると、主力クエリの読者が
    // 計算にたどり着けなくなるので、位置関係をテストで固定する。
    const html  = read('index.html');
    const start = html.indexOf('id="money-fields"');
    const end   = html.indexOf('/#money-fields');
    assert.ok(start > 0 && end > start, '#money-fields の範囲が見つからない');
    const inside = html.slice(start, end);

    for (const id of ['std-monthly', 'short-enrolled', 'ikuji-wage', 'ikuji-until', 'pref', 'care-insured']) {
      assert.ok(inside.indexOf('id="' + id + '"') >= 0,
        '金額の入力 #' + id + ' が折りたたみの外にある');
    }
    for (const id of ['due-date', 'actual-date', 'multiple-toggle', 'calc-btn']) {
      assert.ok(inside.indexOf('id="' + id + '"') < 0,
        '#' + id + ' が折りたたみの中に入っている（日程だけ知りたい読者が計算できなくなる）');
      assert.ok(html.indexOf('id="' + id + '"') >= 0, '#' + id + ' が存在しない');
    }
  });
});
