import assert from 'node:assert/strict';
import test from 'node:test';
import { Battle } from '../src/battle/controller.ts';
import { applyVerdict, matchOutcome, resolveTurn } from '../src/battle/engine.ts';
import { commands, type Command, type Pair, type Submission, type Verdict } from '../src/battle/types.ts';
import { parameters } from '../src/config/parameters.ts';
import { validateParameters } from '../src/config/validate.ts';
import { cpuTendencies } from '../src/battle/history.ts';
import { glyphs, names, multiplierRanks, reasoningOrder, triangleMarkup, triangleOrder } from '../src/ui/commands.ts';

const opts = { rule: 'standard', cpu: { kind: 'fixed', declaration: 'ATT', execution: 'ATT' }, seed: 42 } as const;
const cfg = () => {
  const p = structuredClone(parameters);
  p.character.multipliers = { ATT: 1, FNT: 1, CNT: 1 };
  // 既存の境界テストでは、短い受付・思考時間をテスト条件として使う。
  p.rules.declarationLimitMs = 2000;
  p.rules.firstInputLimitMs = 2000;
  p.cpu.declarationDelayMs = [800, 800];
  p.cpu.executionDelayMs = [800, 800];
  return p;
};
const move = (command: Command, at = 0): Submission => ({ command, at });
const fighter = (hp = 100, ahp = 60, points = 0) => ({ hp, ahp, points });
const resolve = (left: Command, right: Command, evade = true) =>
  resolveTurn(['GRD', 'GRD'], [move(left), move(right)], cfg(), () => 0.99, { evade });

const expected: [Verdict['kind'], Verdict['winner']][][] = [
  [['clash', null], ['hit', 0], ['hit', 1], ['evade', 1], ['guard', 1]],
  [['hit', 1], ['clash', null], ['hit', 0], ['evade', 1], ['guard', 1]],
  [['hit', 0], ['hit', 1], ['clash', null], ['evade', 1], ['guard', 1]],
  [['evade', 0], ['evade', 0], ['evade', 0], ['neutral', null], ['neutral', null]],
  [['guard', 0], ['guard', 0], ['guard', 0], ['neutral', null], ['neutral', null]],
];
for (const [row, left] of commands.entries()) {
  for (const [column, right] of commands.entries()) {
    test(`基本手 ${left} / ${right}`, () => {
      const verdict = resolve(left, right);
      const [kind, winner] = expected[row][column];
      assert.equal(verdict.kind, kind);
      assert.equal(verdict.winner, winner);
      assert.deepEqual(verdict.points, [winner === 0 ? 1 : 0, winner === 1 ? 1 : 0]);
      const fighters = applyVerdict([fighter(), fighter()], verdict);
      if (kind === 'clash') assert.deepEqual(fighters.map(f => f.ahp), [50, 50]);
      if (kind === 'guard') {
        assert.deepEqual(fighters.map(f => f.hp), [100, 100]);
        assert.equal(fighters[winner!].ahp, 50);
      }
      if (kind === 'neutral' || kind === 'evade') assert.equal(verdict.damage.length, 0);
      if (kind === 'hit') assert.equal(fighters[winner === 0 ? 1 : 0].hp, 80);
    });
  }
}

test('回避失敗はHPダメージ、会心はイベントごとに独立抽選', () => {
  const miss = resolve('STP', 'ATT', false);
  assert.equal(miss.kind, 'missed-step');
  assert.equal(miss.damage[0].amount, 20);
  const draws = [0, 0.9];
  const clash = resolveTurn(['ATT', 'ATT'], [move('ATT'), move('ATT')], cfg(), () => draws.shift()!);
  assert.deepEqual(clash.damage.map(hit => [hit.amount, hit.critical]), [[20, true], [10, false]]);
});

test('宣言一致と先手の加算、先手敗北時の軽減、同時確定、時間切れ', () => {
  const p = cfg();
  const declarations: Pair<Command> = ['ATT', 'FNT'];
  const calculate = (left: Submission | null, right: Submission | null) =>
    resolveTurn(declarations, [left, right], p, () => 0.99);
  assert.equal(calculate(move('ATT'), move('FNT')).damage[0].amount, 24);
  const boosted = calculate(move('ATT'), move('FNT', 650));
  assert.equal(boosted.first, 0);
  assert.ok(Math.abs(boosted.damage[0].amount - 28) < 1e-9);
  const reduced = calculate(move('ATT', 650), move('FNT'));
  assert.equal(reduced.first, 1);
  assert.ok(Math.abs(reduced.damage[0].amount - 19.2) < 1e-9);
  assert.equal(calculate(move('ATT'), move('FNT')).first, null);
  assert.deepEqual(calculate(move('ATT'), null), { kind: 'timeout', winner: 0, first: 0, firstBonus: 0, points: [1, 0], damage: [] });
  assert.equal(calculate(null, null).kind, 'idle');
});

test('宣言は即時公開し、相手の宣言前に実行できる。実行内容は判定まで公開しない', () => {
  const battle = new Battle(cfg(), opts);
  battle.advance(100, { selection: 'CNT' });
  assert.deepEqual(battle.view.declarations, [null, null]);
  battle.advance(120, { confirm: true });
  assert.deepEqual(battle.view.declarations, ['CNT', null]);
  assert.equal(battle.view.phase, 'execution');
  assert.equal(battle.view.selection, null);
  battle.advance(140, { confirm: true });
  assert.deepEqual(battle.view.picked, [false, false]);
  battle.advance(160, { selection: 'GRD', confirm: true });
  assert.deepEqual(battle.view.picked, [true, false]);
  assert.deepEqual(battle.view.declarations, ['CNT', null]);
  assert.equal(battle.view.result, null);
  assert.equal(battle.exportLog().turns.length, 0);
  battle.advance(800);
  assert.deepEqual(battle.view.declarations, ['CNT', 'ATT']);
  battle.advance(1600);
  assert.equal(battle.view.result?.executions[0]?.at, 160);
  assert.equal(battle.view.result?.verdict.kind, 'guard');
});

test('NPCの宣言と実行はプレイヤーの宣言を待たず、後手猶予は先手実行から始まる', () => {
  const p = cfg();
  p.rules.declarationLimitMs = 5000;
  const battle = new Battle(p, opts);
  battle.advance(800);
  assert.deepEqual(battle.view.declarations, [null, 'ATT']);
  battle.advance(1600);
  assert.equal(battle.view.phase, 'declaration');
  assert.deepEqual(battle.view.picked, [false, true]);
  assert.equal(battle.view.result, null);
  battle.advance(2300, { selection: 'GRD', confirm: true });
  assert.equal(battle.view.remaining, 600);
  battle.advance(2900, { selection: 'CNT', confirm: true });
  assert.equal(battle.view.result?.verdict.kind, 'hit');
});

test('宣言期限で選択中の手を確定し、未選択は既定のガード', () => {
  const picked = new Battle(cfg(), opts);
  picked.advance(2000, { selection: 'FNT' });
  assert.deepEqual(picked.view.declarations, ['FNT', 'ATT']);
  const absent = new Battle(cfg(), opts);
  absent.advance(2000);
  assert.deepEqual(absent.view.declarations, ['GRD', 'ATT']);
});

test('後手猶予の境界入力は有効で、1ms遅いとポイントのみ', () => {
  for (const late of [0, 1]) {
    const battle = new Battle(cfg(), opts);
    battle.advance(800, { selection: 'GRD', confirm: true });
    battle.advance(1600);
    battle.advance(2900 + late, { selection: 'CNT', confirm: true });
    assert.equal(battle.view.result?.verdict.kind, late ? 'timeout' : 'hit');
    assert.equal(battle.view.fighters[1].hp, late ? 100 : 88);
  }
});

test('同時刻に実行したプレイヤーとCPUに先手補正なし', () => {
  const battle = new Battle(cfg(), opts);
  battle.advance(800, { selection: 'GRD', confirm: true });
  battle.advance(1600, { selection: 'CNT', confirm: true });
  assert.equal(battle.view.result?.verdict.first, null);
});

test('双方未確定ではCPUが待機上限で代替確定', () => {
  const p = cfg();
  p.cpu.executionDelayMs = [7000, 7000];
  const battle = new Battle(p, opts);
  battle.advance(800, { selection: 'GRD', confirm: true });
  battle.advance(2800);
  assert.deepEqual(battle.view.picked, [false, true]);
  battle.advance(4100);
  assert.equal(battle.view.result?.verdict.kind, 'timeout');
  assert.equal(battle.view.fighters[0].hp, 100);
});

test('既定のNPCは各フェーズで5秒待ち、プレイヤーが先に確定しても時間切れにならない', () => {
  for (const cpu of [opts.cpu, { kind: 'random' }] as const) {
    const battle = new Battle(parameters, { ...opts, cpu });
    battle.advance(100, { selection: 'CNT', confirm: true });
    battle.advance(4999);
    assert.deepEqual(battle.view.picked, [false, false]);
    assert.deepEqual(battle.view.declarations, ['CNT', null]);
    battle.advance(5000);
    assert.equal(battle.view.phase, 'execution');
    battle.advance(5100, { selection: 'CNT', confirm: true });
    assert.equal(battle.view.inputWindow, 4900);
    battle.advance(9999);
    assert.deepEqual(battle.view.picked, [true, false]);
    battle.advance(10000);
    const turn = battle.exportLog().turns[0];
    assert.equal(turn.declarations[1].at, 5000);
    assert.equal(turn.executions[1]?.at, 10000);
    assert.notEqual(turn.verdict.kind, 'timeout');
  }
});

test('既定のNPCが実行を先に確定したとき、プレイヤーはそこから1.3秒入力できる', () => {
  const battle = new Battle(parameters, opts);
  battle.advance(5000);
  battle.advance(9999);
  assert.deepEqual(battle.view.picked, [false, false]);
  battle.advance(10000);
  assert.deepEqual(battle.view.picked, [false, true]);
  assert.equal(battle.view.remaining, 1300);
  battle.advance(11300, { selection: 'CNT', confirm: true });
  assert.equal(battle.view.result?.verdict.kind, 'hit');
});

test('KO・武器破壊・両者同時敗北・ポイント比較・KO系の継続', () => {
  const p = cfg();
  assert.deepEqual(matchOutcome([fighter(0), fighter()], 4, p, 'standard'), { winner: 1, reasons: ['KO'] });
  assert.deepEqual(matchOutcome([fighter(), fighter(100, 0)], 7, p, 'standard'), { winner: 0, reasons: ['武器破壊'] });
  assert.deepEqual(matchOutcome([fighter(0, 0), fighter(100, 0)], 8, p, 'standard'), { winner: null, reasons: ['KO', '武器破壊'] });
  assert.equal(matchOutcome([fighter(100, 60, 9), fighter()], 9, p, 'standard'), null);
  assert.equal(matchOutcome([fighter(100, 60, 9), fighter()], 10, p, 'standard')?.winner, 0);
  assert.equal(matchOutcome([fighter(), fighter()], 10, p, 'standard')?.winner, null);
  assert.equal(matchOutcome([fighter(100, 60, 9), fighter()], 11, p, 'ko'), null);
  p.rules.koWeaponBreakEndsMatch = false;
  assert.equal(matchOutcome([fighter(100, 0), fighter()], 11, p, 'ko'), null);
});

test('同じ時刻とシードで同じログ、フレームの粒度で期限処理が変わらない', () => {
  const p = cfg();
  const options = { ...opts, cpu: { kind: 'random' } } as const;
  const fast = new Battle(p, options);
  const slow = new Battle(p, options);
  for (let at = 0; at <= 50000; at += 50) fast.advance(at);
  slow.advance(50000);
  assert.deepEqual(fast.exportLog(), slow.exportLog());
  assert.equal(fast.view.phase, 'result');
  assert.equal(fast.view.turn, 10);
  assert.equal(new Battle(p, options).exportLog().turns.length, 0);
});

test('設定のスナップショット、妥当性、時間とターン数の反映', () => {
  const p = cfg();
  p.character.maxHP = 80;
  p.weapon.maxAHP = 50;
  p.character.multipliers.CNT = 1.5;
  p.rules.standardMaxTurns = 1;
  p.rules.declarationLimitMs = 100;
  p.cpu.declarationDelayMs = [20, 20];
  const battle = new Battle(p, { ...opts, multiplierDifference: true });
  p.character.maxHP = 1;
  assert.equal(battle.view.fighters[0].hp, 80);
  assert.equal(battle.view.fighters[1].ahp, 50);
  assert.equal(battle.view.maxTurn, 1);
  battle.advance(99);
  assert.equal(battle.view.phase, 'declaration');
  battle.advance(100);
  assert.equal(battle.view.phase, 'execution');
  battle.advance(820, { selection: 'CNT', confirm: true });
  assert.ok(battle.view.result!.verdict.damage[0].amount >= 30);
  battle.advance(5000);
  assert.equal(battle.view.phase, 'result');
  p.rules.secondInputGraceMs = 0;
  p.defense.stepMaxChance = -1;
  p.input.keyboard.FNT = p.input.keyboard.ATT;
  assert.ok(validateParameters(p).length >= 3);
  assert.throws(() => new Battle(p, opts), /後手猶予/);
});


const normal = { ...opts, pace: 'normal' } as const;

test('通常は同時公開・双方確定を待ち、スキップと連打で実行を確定しない', () => {
  const battle = new Battle(cfg(), normal);
  battle.advance(100, { selection: 'CNT', confirm: true });
  assert.deepEqual(battle.view.confirmed, [true, false]);
  assert.deepEqual(battle.view.declarations, [null, null]);
  battle.advance(200, { selection: 'STP', confirm: true });
  assert.equal(battle.view.phase, 'declaration');
  battle.advance(800, { selection: 'STP', confirm: true });
  assert.equal(battle.view.phase, 'reveal');
  assert.deepEqual(battle.view.declarations, ['CNT', 'ATT']);
  battle.advance(1350);
  assert.equal(battle.view.phase, 'reasoning');
  battle.advance(1400, { skip: true, selection: 'CNT', confirm: true });
  assert.equal(battle.view.phase, 'execution');
  assert.equal(battle.view.selection, null);
  assert.deepEqual(battle.view.picked, [false, false]);
  battle.advance(1410, { selection: 'CNT', confirm: true });
  battle.advance(1410, { selection: 'GRD', confirm: true });
  assert.equal(battle.view.result, null);
  assert.equal(battle.completedTurns.length, 0);
  battle.advance(2200);
  assert.equal(battle.view.result?.executions[0]?.command, 'CNT');
  assert.equal(battle.view.result?.verdict.first, null);
  assert.equal(battle.view.result?.durationMs.thinking, 600);
  assert.deepEqual(battle.view.result?.inputMs.execution, [10, 800]);
  assert.equal(battle.completedTurns.length, 0);
  battle.advance(2900);
  assert.equal(battle.completedTurns.length, 1);
  assert.equal(battle.view.turn, 2);
});

test('CPUが先に確定しても通常では宣言・実行は伏せられ、先手順で結果が変わらない', () => {
  function fight(playerExecution: number) {
    const battle = new Battle(cfg(), { ...normal, triangleUI: false });
    battle.advance(900);
    assert.deepEqual(battle.view.confirmed, [false, true]);
    assert.deepEqual(battle.view.declarations, [null, null]);
    battle.advance(1000, { selection: 'CNT', confirm: true });
    assert.equal(battle.view.phase, 'execution');
    if (playerExecution > 1800) {
      battle.advance(1800);
      assert.deepEqual(battle.view.picked, [false, true]);
      assert.equal(battle.view.result, null);
    }
    battle.advance(playerExecution, { selection: 'CNT', confirm: true });
    battle.advance(Math.max(1800, playerExecution));
    return battle.view.result?.verdict;
  }
  assert.deepEqual(fight(1100), fight(2500));
  assert.equal(fight(1100)?.damage[0].amount, 24);
});

test('通常の0msは有限、未選択なら待機し、有限の実行受付は演出終了から始まる', () => {
  const battle = new Battle(cfg(), { ...normal, normalLimits: { declarationLimitMs: 0, executionLimitMs: 100 } });
  battle.advance(0);
  assert.equal(battle.view.phase, 'declaration');
  assert.equal(battle.view.expired, true);
  assert.deepEqual(battle.view.declarations, [null, null]);
  battle.advance(10_000, { selection: 'CNT', confirm: true });
  assert.equal(battle.view.phase, 'reveal');
  battle.advance(10_100, { skip: true });
  assert.equal(battle.view.remaining, 100);
  battle.advance(10_170, { selection: 'GRD' });
  battle.advance(10_200);
  assert.deepEqual(battle.view.result?.deadlineReached, { declaration: [true, true], execution: [true, true] });
  assert.equal(battle.view.result?.executions[0]?.command, 'GRD');
  assert.deepEqual(battle.view.result?.verdict.points, [1, 0]);
  assert.equal(battle.view.result?.verdict.firstBonus, 0);
});

test('倍率はHPだけに一度適用し、高速の既定と全等価切替は同じ実効値を表示する', () => {
  const p = structuredClone(parameters);
  p.character.criticalRate = 0;
  const unequal = new Battle(p, normal);
  const equal = new Battle(p, { ...normal, multiplierDifference: false });
  const fast = new Battle(p, { ...normal, pace: 'fast' });
  assert.deepEqual(unequal.view.multipliers, { ATT: 1.5, FNT: 1, CNT: 0.8 });
  assert.deepEqual(equal.view.multipliers, fast.view.multipliers);
  for (const [battle, amount] of [[unequal, 19.2], [equal, 24]] as const) {
    battle.advance(100, { selection: 'CNT', confirm: true });
    battle.advance(5000);
    battle.advance(5100, { skip: true });
    battle.advance(5300, { selection: 'CNT', confirm: true });
    battle.advance(10100);
    assert.ok(Math.abs(battle.view.result!.verdict.damage[0].amount - amount) < 1e-9);
  }
  const guard = resolveTurn(['ATT', 'GRD'], [move('ATT'), move('GRD')], p, () => 0.99);
  const clash = resolveTurn(['ATT', 'ATT'], [move('ATT'), move('ATT')], p, () => 0.99);
  assert.equal(guard.damage[0].amount, 10);
  assert.deepEqual(clash.damage.map(hit => hit.amount), [10, 10]);
});

test('3種の回転と択順序、同率の装飾、相手側が操作不可', () => {
  assert.deepEqual([names.ATT, names.FNT, names.CNT], ['攻撃', '虚撃', '反撃']);
  assert.deepEqual([glyphs.ATT, glyphs.FNT, glyphs.CNT], ['攻', '虚', '反']);
  assert.deepEqual(triangleOrder('ATT'), ['ATT', 'FNT', 'CNT']);
  assert.deepEqual(triangleOrder('FNT'), ['FNT', 'CNT', 'ATT']);
  assert.deepEqual(triangleOrder('CNT'), ['CNT', 'ATT', 'FNT']);
  assert.deepEqual(reasoningOrder('ATT'), ['CNT', 'FNT', 'ATT']);
  assert.deepEqual(reasoningOrder('FNT'), ['ATT', 'CNT', 'FNT']);
  assert.deepEqual(reasoningOrder('CNT'), ['FNT', 'ATT', 'CNT']);
  assert.deepEqual(multiplierRanks({ ATT: 1, FNT: 1, CNT: 1 }), { ATT: 'equal', FNT: 'equal', CNT: 'equal' });
  assert.deepEqual(multiplierRanks({ ATT: 1.5, FNT: 0.8, CNT: 0.8 }), { ATT: 1, FNT: 2, CNT: 2 });
  const view = new Battle(parameters, normal).view;
  assert.match(triangleMarkup(0, view, () => 'A'), /data-command="ATT"/);
  assert.doesNotMatch(triangleMarkup(1, view, () => 'A'), /data-command=|<button/);
});

test('防御宣言の択演出は省略され、履歴は期限到達の実行を分母から除く', () => {
  const p = cfg();
  const battle = new Battle(p, { ...normal, cpu: { kind: 'fixed', declaration: 'GRD', execution: 'GRD' } });
  battle.advance(10, { selection: 'STP', confirm: true });
  battle.advance(800);
  assert.equal(battle.view.phase, 'reveal');
  battle.advance(1050);
  assert.equal(battle.view.phase, 'execution');
  battle.advance(1100, { selection: 'GRD', confirm: true });
  battle.advance(2550);
  const [logged] = battle.completedTurns;
  const second = structuredClone(logged);
  second.executions[1] = move('STP', 1800);
  const expired = structuredClone(logged);
  expired.deadlineReached.execution[1] = true;
  const sample = cpuTendencies([logged, second, expired], null, 2);
  assert.deepEqual([sample.total, sample.matches, sample.compared], [2, 1, 2]);
  assert.deepEqual([sample.counts.GRD, sample.counts.STP], [1, 1]);
  assert.equal(sample.history.length, 2);
  assert.equal(cpuTendencies([logged, second, expired], 1, 0).total, 0);
  assert.equal(cpuTendencies(new Battle(p, normal).completedTurns, null, 2).compared, 0);
});

test('通常受付時間と演出の不正値は日本語エラーになる', () => {
  const p = cfg();
  p.normal.executionLimitMs = -1;
  p.thinkingUI.reasoningStepMs = Infinity;
  p.thinkingUI.historyWindowTurns = 0;
  const errors = validateParameters(p);
  assert.equal(errors.length, 3);
  assert.ok(errors.every(error => error.startsWith('「') && error.endsWith('にしてください。')));
});
