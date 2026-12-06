import assert from 'node:assert/strict';
import test from 'node:test';
import { Battle } from '../src/battle/controller.ts';
import { applyVerdict, matchOutcome, resolveTurn } from '../src/battle/engine.ts';
import { commands, type Command, type Pair, type Submission, type Verdict } from '../src/battle/types.ts';
import { demoOptions, makeDemoParameters } from '../src/config/demo.ts';
import { parameters } from '../src/config/parameters.ts';
import { validateParameters } from '../src/config/validate.ts';
import { availableSkill, elementMultiplier, finishSkillAction, initialSkillState, prepareSkills } from '../src/battle/skills.ts';
import { attackChainBonus, canAttack, finishAction } from '../src/battle/stamina.ts';
import { cpuDistribution, planCpu, type Cpu, type CpuContext } from '../src/cpu/basic.ts';
import { duelPose } from '../src/ui/arena.ts';
import { battleLogMarkup } from '../src/ui/battle-log.ts';
import { cpuTendencies } from '../src/battle/history.ts';
import { glyphs, names, multiplierRanks, reasoningOrder, triangleMarkup, triangleOrder } from '../src/ui/commands.ts';

const opts = { rule: 'standard', cpu: { kind: 'fixed', declaration: 'ATT', execution: 'ATT' }, seed: 42 } as const;
const cfg = () => {
  const p = structuredClone(parameters);
  // 判定の期待値を試遊版のバランス調整から独立させる。
  p.stamina.enabled = false;
  p.stamina.attackCost = 20;
  p.stamina.chainEnabled = false;
  p.stamina.defenseRecovery = 25;
  p.thinkingUI.declarationHighlightMs = 250;
  p.thinkingUI.reasoningStepMs = 350;
  p.thinkingUI.rouletteEnabled = false;
  p.resultEffects.criticalHitStopMs = 0;
  p.character.multipliers = { ATT: 1, FNT: 1, CNT: 1 };
  p.character.criticalRate = 0.10;
  p.weapon.baseAttack = 20;
  p.damage.ahpCriticalMultiplier = 2;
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

test('剣のリーチで相手のステップ成功率が変わり、従来の上下限が適用される', () => {
  const p = structuredClone(parameters);
  assert.equal(p.weapon.reach, 80);
  const directions: Pair<Submission>[] = [[move('ATT'), move('STP')], [move('STP'), move('ATT')]];
  for (const [reach, boundary] of [[80, 0.80], [120, 0.70], [40, 0.90], [0, 0.95], [500, 0.05]]) {
    p.weapon.reach = reach;
    for (const executions of directions) {
      assert.equal(resolveTurn(['GRD', 'GRD'], executions, p, () => boundary - 0.001).kind, 'evade');
      assert.equal(resolveTurn(['GRD', 'GRD'], executions, p, () => boundary).kind, 'missed-step');
    }
  }
  p.weapon.reach = -1;
  assert.ok(validateParameters(p).some(error => error.includes('weapon.reach')));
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

function slowCpuConfig() {
  const p = cfg();
  p.rules.declarationLimitMs = 5000;
  p.rules.firstInputLimitMs = 5000;
  p.cpu.declarationDelayMs = [5000, 5000];
  p.cpu.executionDelayMs = [5000, 5000];
  return p;
}

test('NPCの思考時間を各フェーズ5秒にすると指定どおり待ち、プレイヤーが先に確定しても時間切れにならない', () => {
  for (const cpu of [opts.cpu, { kind: 'weighted' }] as const) {
    const battle = new Battle(slowCpuConfig(), { ...opts, cpu });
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

test('NPCが実行を先に確定したとき、プレイヤーはそこから1.3秒入力できる', () => {
  const battle = new Battle(slowCpuConfig(), opts);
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
  const options = { ...opts, cpu: { kind: 'weighted' } } as const;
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

test('ルーレットは双方の防御宣言でも待機し、スキップ・モーション軽減ではすぐ実行に進む', () => {
  const p = cfg();
  p.thinkingUI.rouletteEnabled = true;
  const options = { ...normal, cpu: { kind: 'fixed', declaration: 'GRD', execution: 'GRD' } } as const;
  const battle = new Battle(p, options);
  battle.advance(1, { selection: 'GRD', confirm: true });
  battle.advance(800 + p.thinkingUI.rouletteDurationMs - 1);
  assert.equal(battle.view.revealRotating, true);
  battle.advance(800 + p.thinkingUI.rouletteDurationMs);
  assert.equal(battle.view.revealRotating, false);
  assert.equal(battle.view.phase, 'reveal');
  battle.advance(800 + p.thinkingUI.rouletteDurationMs + p.thinkingUI.declarationHighlightMs);
  assert.equal(battle.view.phase, 'execution');

  const skipped = new Battle(p, options);
  skipped.advance(1, { selection: 'GRD', confirm: true });
  skipped.advance(800);
  skipped.advance(900, { skip: true });
  assert.equal(skipped.view.revealRotating, false);
  assert.equal(skipped.view.phase, 'execution');

  const reduced = new Battle(p, { ...options, reducedMotion: true });
  reduced.advance(1, { selection: 'GRD', confirm: true });
  reduced.advance(800);
  assert.equal(reduced.view.revealRotating, false);
  assert.equal(reduced.view.phase, 'execution');
});

test('会心ではヒットストップの分だけ判定時間を延長し、モーション軽減時は通常の時間で進む', () => {
  const p = cfg();
  p.character.criticalRate = 1;
  p.resultEffects.criticalHitStopMs = 100;
  for (const reducedMotion of [false, true]) {
    const battle = new Battle(p, { ...normal, triangleUI: false, reducedMotion });
    battle.advance(1, { selection: 'CNT', confirm: true });
    battle.advance(800);
    battle.advance(801, { selection: 'CNT', confirm: true });
    battle.advance(1600);
    assert.equal(battle.view.result?.verdict.damage[0]?.critical, true);
    assert.equal(battle.view.hitStop, !reducedMotion);
    const duration = p.rules.effectDurationMs + (reducedMotion ? 0 : 100);
    assert.equal(battle.view.result?.durationMs.effect, duration);
    battle.advance(1700);
    assert.equal(battle.view.hitStop, false);
    battle.advance(1600 + duration);
    assert.equal(battle.view.turn, 2);
  }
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
  const p = slowCpuConfig();
  p.character.multipliers = { ATT: 1.5, FNT: 1, CNT: 0.8 };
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


function phaseTwoConfig() {
  const p = cfg();
  p.stamina.enabled = true;
  p.stamina.chainEnabled = true;
  p.character.maxHP = 10000;
  p.weapon.maxAHP = 10000;
  p.character.criticalRate = 0;
  p.cpu.declarationDelayMs = [0, 0];
  p.cpu.executionDelayMs = [100, 100];
  p.rules.effectDurationMs = 10;
  return p;
}

test('通常戦闘の5連続攻撃から攻撃制限、防御回復、次ターンの攻撃再開', () => {
  const p = phaseTwoConfig();
  const battle = new Battle(p, { ...normal, triangleUI: false, cpu: { kind: 'fixed', declaration: 'GRD', execution: 'GRD' } });
  const sequence = ['ATT', 'FNT', 'CNT', 'ATT', 'FNT'] as const;
  const start = (turn: number) => (turn - 1) * 111;
  for (const [index, command] of sequence.entries()) {
    const time = start(index + 1);
    battle.advance(time + 1, { selection: 'GRD', confirm: true });
    assert.equal(battle.view.stamina[0].stamina, 100 - index * 20);
    battle.advance(time + 2, { selection: command, confirm: true });
    assert.equal(battle.view.stamina[0].stamina, 100 - index * 20);
    battle.advance(time + 101);
    const row = battle.view.result!;
    assert.equal(row.stamina[0].after.stamina, 80 - index * 20);
    assert.equal(row.stamina[0].after.chain, index + 1);
    assert.equal(row.stamina[0].chainBonusApplied, 0); // ガードに当たるAHPは補正なし。
    battle.advance(time + 111);
  }
  const time = start(6);
  battle.advance(time + 1, { selection: 'ATT', confirm: true });
  assert.equal(battle.view.phase, 'execution');
  assert.equal(battle.view.declarations[0], 'ATT');
  assert.equal(battle.view.stamina[0].attackAllowed, false);
  battle.advance(time + 2, { selection: 'ATT', confirm: true });
  assert.deepEqual(battle.view.picked, [false, false]);
  battle.advance(time + 3, { selection: 'STP', confirm: true });
  battle.advance(time + 101);
  assert.equal(battle.view.result?.stamina[0].after.stamina, 25);
  assert.equal(battle.view.result?.stamina[0].after.chain, 0);
  battle.advance(time + 111);
  assert.equal(battle.view.stamina[0].attackAllowed, true);
});

test('残量不足・下限・回復上限、比較無効化、ステップと未実行の連続回数', () => {
  const p = phaseTwoConfig();
  const low = { stamina: 3, lockTurns: 0, chain: 4, stepCount: 0 };
  assert.equal(canAttack(low, p), true);
  const fifth = finishAction(low, 'CNT', p);
  assert.equal(fifth.stamina, 0);
  assert.equal(attackChainBonus(fifth.chain, p), 0.40);
  assert.equal(canAttack(fifth, p), false);
  const defense = finishAction(fifth, 'STP', p);
  assert.deepEqual(defense, { stamina: 25, lockTurns: 0, chain: 0, stepCount: 1 });
  const missed = finishAction(defense, null, p);
  assert.deepEqual(missed, { ...defense, stepCount: 0 });
  assert.equal(finishAction({ ...defense, stamina: 99 }, 'GRD', p).stamina, 100);
  p.stamina.enabled = false;
  p.stamina.chainEnabled = false;
  assert.equal(canAttack(fifth, p), true);
  assert.equal(finishAction(fifth, 'ATT', p).stamina, 0);
  assert.equal(attackChainBonus(6, p), 0);
});

test('チェインは宣言と加算し、AHPは独立設定で比較できる', () => {
  const p = phaseTwoConfig();
  const hit = resolveTurn(['ATT', 'GRD'], [move('ATT'), move('FNT')], p, () => 0.99, {}, false, [0.40, 0]);
  assert.equal(hit.damage[0].amount, 32);
  const clash = () => resolveTurn(['GRD', 'GRD'], [move('ATT'), move('ATT')], p, () => 0.99, {}, false, [0.40, 0]).damage;
  assert.deepEqual(clash().map(d => d.amount), [10, 10]);
  p.damage.chainBonusOnAHP = true;
  assert.deepEqual(clash().map(d => d.amount), [14, 10]);
});

test('高速で未実行側は消費せず連続を解除、確定側は攻撃を消費する', () => {
  const p = phaseTwoConfig();
  const battle = new Battle(p, opts);
  battle.advance(1, { selection: 'ATT', confirm: true });
  battle.advance(2, { selection: 'ATT', confirm: true });
  battle.advance(110);
  battle.advance(111, { selection: 'ATT', confirm: true });
  battle.advance(1510);
  const log = battle.view.result!;
  assert.equal(log.verdict.kind, 'timeout');
  assert.equal(log.stamina[0].before.stamina, 80);
  assert.equal(log.stamina[0].after.stamina, 80);
  assert.equal(log.stamina[0].after.chain, 0);
  assert.equal(log.stamina[1].after.stamina, 60);
  assert.equal(log.stamina[1].after.chain, 2);
});

function cpuContext(overrides: Partial<CpuContext> = {}): CpuContext {
  return { turn: 1, legal: [...commands, 'DEP'], history: [], publicDeclaration: null, ownDeclaration: null,
    staminaRate: 1, ahpRate: 1, deploymentTurn: null, opponentDeploymentTurn: null, ...overrides };
}

test('CPUは各選択を基本重みから計算し、公開宣言・順守率・直近の偏りを反映する', () => {
  const p = cfg();
  const distribution = (overrides: Partial<CpuContext>) => cpuDistribution('execution', p.cpu, cpuContext(overrides)).weights;
  const base = distribution({});
  assert.equal(base.ATT, 0.24);
  assert.equal(base.DEP, 0.04);
  const reacted = distribution({ publicDeclaration: 'ATT', ownDeclaration: 'GRD' });
  assert.ok(Math.abs(reacted.CNT / reacted.ATT - 42 / 24) < 1e-12);
  const history = Array.from({ length: 5 }, () => ({ declaration: 'ATT', execution: 'ATT' } as const));
  const learned = distribution({ history, publicDeclaration: 'ATT', ownDeclaration: 'GRD' });
  assert.ok(Math.abs(learned.CNT / learned.ATT - 72 / 24) < 1e-12);
  assert.ok(Math.abs(learned.GRD / learned.ATT - 32 / 24) < 1e-12);
  const deceived = distribution({ history: history.map(turn => ({ ...turn, execution: 'FNT' })), publicDeclaration: 'ATT' });
  assert.ok(Math.abs(deceived.ATT / deceived.CNT - 42 / 24) < 1e-12);
  assert.deepEqual(distribution({}), base);
  const declared = cpuDistribution('declaration', p.cpu, cpuContext({ history, ownDeclaration: 'GRD' })).weights;
  assert.equal(declared.DEP, 0);
  assert.ok(Math.abs(declared.GRD / declared.ATT - 0.5) < 1e-12);
});

test('CPUの防御偏重、残量補正、双方展開時の確率と合法手制限', () => {
  const p = cfg();
  const distribution = (overrides: Partial<CpuContext>) => cpuDistribution('execution', p.cpu, cpuContext(overrides)).weights;
  const defenseHistory = Array.from({ length: 5 }, () => ({ declaration: 'GRD', execution: 'STP' } as const));
  const deployment = distribution({ history: defenseHistory });
  assert.ok(Math.abs(deployment.DEP / deployment.ATT - 28 / 24) < 1e-12);
  const exhausted = distribution({ staminaRate: 0.3, ahpRate: 0.25 });
  assert.ok(Math.abs(exhausted.GRD / exhausted.STP - 0.15) < 1e-12);
  assert.ok(Math.abs(exhausted.ATT / exhausted.STP - 9.6 / 27) < 1e-12);
  const both = distribution({ legal: [...commands, 'ROT'], ahpRate: 0.25, deploymentTurn: 2, opponentDeploymentTurn: 3 });
  assert.equal(both.ROT, 0.30);
  assert.ok(Math.abs((both.STP + both.GRD) / (1 - both.ROT) - 0.60) < 1e-12);
  assert.ok(Math.abs(Object.values(both).reduce((a, b) => a + b, 0) - 1) < 1e-12);
  assert.ok(Math.abs(both.GRD / both.STP - 0.15) < 1e-12);
  p.cpu.rotationChance = [1, 0];
  const context = cpuContext({ legal: ['GRD', 'ROT'], deploymentTurn: 1 });
  const select = (ctx: CpuContext, draw = 0) => planCpu({ kind: 'weighted' }, 'execution', 0, p, () => draw, ctx);
  assert.equal(select(context)?.command, 'ROT');
  assert.equal(select({ ...context, deploymentTurn: 2 }, 0.99)?.command, 'GRD');
  assert.equal(select({ ...context, legal: ['GRD'] })?.command, 'GRD');
  p.cpu.lowAHPGuardFactor = 0;
  assert.equal(select({ ...context, legal: ['GRD'], ahpRate: 0 })?.reason, 'base-weights');
  assert.equal(select({ ...context, legal: [] }), null);
});

test('CPUは非公開の実行を読まず、高速では思考完了までに公開された宣言を使う', () => {
  function run(execution: Command, pace: 'normal' | 'fast') {
    const p = phaseTwoConfig();
    p.cpu.executionDelayMs = [100, 100];
    if (pace === 'fast') p.cpu.declarationDelayMs = [5, 5];
    const observed: CpuContext[] = [];
    const battle = new Battle(p, { ...normal, pace, triangleUI: false, cpu: { kind: 'weighted' } },
      (cpu, phase, at, config, random, context) => {
        observed.push(context);
        return planCpu(cpu, phase, at, config, random, context);
      });
    battle.advance(1, { selection: 'ATT', confirm: true });
    battle.advance(30, { selection: execution, confirm: true });
    battle.advance(150);
    return { observed: observed.slice(0, 2), plan: battle.exportLog().turns[0].cpu.execution };
  }
  for (const pace of ['normal', 'fast'] as const) {
    const a = run('FNT', pace);
    assert.deepEqual(a, run('CNT', pace));
    assert.equal(a.observed[0].publicDeclaration, pace === 'fast' ? 'ATT' : null);
    assert.equal(a.observed[1].publicDeclaration, 'ATT');
    assert.ok(a.plan);
  }
});

test('判定ポーズは判定勝者と被ダメージ側を区別し、ログは終了後に選択根拠を表示する', () => {
  for (const [attack, defense, attacker] of [[move('ATT'), move('GRD'), 0], [move('ATT'), move('GRD'), 1]] as const) {
    const verdict = attacker === 0 ? resolve(attack.command, defense.command) : resolve(defense.command, attack.command);
    const defender = attacker === 0 ? 1 : 0;
    assert.equal(duelPose(verdict, attacker), 'blocked');
    assert.equal(duelPose(verdict, defender), 'brace');
    assert.equal(verdict.damage[0].target, defender);
  }
  assert.equal(duelPose(resolve('ATT', 'FNT'), 1), 'recoil');
  assert.equal(duelPose(resolve('ATT', 'STP'), 0), 'whiff');
  assert.equal(duelPose(resolve('ATT', 'STP'), 1), 'dodge');
  assert.equal(duelPose(resolve('CNT', 'CNT'), 1), 'strike');
  assert.equal(duelPose(resolve('GRD', 'GRD'), 0), 'ready');
  assert.equal(duelPose(resolveTurn(['ATT', 'ATT'], [move('ATT'), null], cfg(), () => 0), 0), '');
  const battle = new Battle(phaseTwoConfig(), { ...normal, triangleUI: false });
  battle.advance(1, { selection: 'STP', confirm: true });
  battle.advance(2, { selection: 'CNT', confirm: true });
  battle.advance(101);
  const markup = battleLogMarkup(battle.exportLog());
  assert.match(markup, /シード 42/);
  assert.match(markup, /CPUの選択根拠.*固定手/);
  assert.match(markup, /100 → 80.0/);
  const hints = triangleMarkup(1, battle.view, () => 'Q', () => 'LB');
  assert.match(hints, /hint-key">Q/);
  assert.match(hints, /hint-pad">LB/);
  assert.doesNotMatch(hints, /data-command=/);
});


function phaseThreeMatch(cpu: Cpu, pace: 'normal' | 'fast' = 'normal') {
  const p = phaseTwoConfig();
  p.cpu.executionDelayMs = [10, 10];
  const options = { ...normal, pace, triangleUI: false, cpu };
  return { p, options, battle: new Battle(p, options) };
}

test('陰陽展開は宣言に使えず、チャージ後の3ターンだけ有効。転回は1回で属性が残る', () => {
  const { battle, p, options } = phaseThreeMatch({ kind: 'fixed', declaration: 'GRD', execution: 'GRD' });
  battle.advance(0, { selection: 'SKILL', confirm: true });
  assert.equal(battle.view.phase, 'declaration');
  assert.equal(battle.view.confirmed[0], false);
  battle.advance(1, { selection: 'GRD', confirm: true });
  battle.advance(2, { selection: 'SKILL', confirm: true });
  assert.equal(battle.view.skills[0].turnsLeft, 0);
  assert.equal(battle.view.skills[0].deploymentUses, 1);
  battle.advance(11);
  assert.equal(battle.view.result?.skills[0].event, 'deployed');
  assert.equal(battle.view.skills[0].turnsLeft, 3);
  assert.equal(battle.view.skills[0].available, 'ROT');
  for (let turn = 1; turn <= 3; turn++) {
    const at = 21 * turn;
    battle.advance(at);
    battle.advance(at + 1, { selection: 'ATT', confirm: true });
    if (turn === 3) {
      battle.advance(at + 2, { selection: 'SKILL', confirm: true });
    } else {
      battle.advance(at + 2, { selection: 'GRD', confirm: true });
    }
    battle.advance(at + 11);
    assert.equal(battle.view.skills[0].turnsLeft, 3 - turn);
  }
  assert.equal(battle.view.result?.skills[0].event, 'rotated');
  assert.equal(battle.view.result?.skills[0].before.element, 'water');
  assert.equal(battle.view.skills[0].element, 'metal');
  assert.equal(battle.view.skills[0].available, null);
  assert.equal(battle.view.result?.verdict.winner, 1);
  assert.match(battleLogMarkup(battle.exportLog()), /水 → 金/);
  const rematch = new Battle(p, options);
  assert.equal(rematch.view.skills[0].element, 'water');
  assert.equal(rematch.view.skills[0].available, 'DEP');
});

function scriptedCpu(...moves: Command[]): typeof planCpu {
  return (cpu, phase, at, config, random, context) => phase === 'execution'
    ? { command: moves[context.turn - 1], at, reason: 'fixed' }
    : planCpu(cpu, phase, at, config, random, context);
}

test('被弾したチャージは使用権を残し、次のチャージが成功したときに消費する', () => {
  const p = phaseTwoConfig();
  p.cpu.executionDelayMs = [10, 10];
  const battle = new Battle(p, { ...normal, triangleUI: false }, scriptedCpu('ATT', 'GRD'));
  battle.advance(1, { selection: 'GRD', confirm: true });
  battle.advance(2, { selection: 'SKILL', confirm: true });
  battle.advance(11);
  assert.equal(battle.view.result?.skills[0].event, 'interrupted');
  assert.equal(battle.view.skills[0].deploymentUses, 1);
  assert.equal(battle.view.skills[0].turnsLeft, 0);
  assert.equal(battle.view.skills[0].available, 'DEP');
  assert.deepEqual(battle.view.result?.verdict.points, [0, 1]);
  assert.equal(battle.view.result?.verdict.damage[0].resource, 'hp');

  battle.advance(21);
  battle.advance(22, { selection: 'GRD', confirm: true });
  battle.advance(23, { selection: 'SKILL', confirm: true });
  battle.advance(32);
  assert.equal(battle.view.result?.skills[0].event, 'deployed');
  assert.equal(battle.view.skills[0].deploymentUses, 0);
  assert.equal(battle.view.skills[0].turnsLeft, 3);
});

test('転回3タイミングの威力、同時転回の属性順、相性はHPにだけ適用する', () => {
  const p = phaseTwoConfig();
  p.character.multipliers.ATT = 2;
  const initial = initialSkillState(p);
  assert.equal(elementMultiplier('water', 'fire', p), 1.25);
  assert.equal(elementMultiplier('fire', 'water', p), 0.8);
  assert.equal(elementMultiplier('metal', 'water', p), 1);
  for (const [remaining, expected] of [[3, 50], [2, 75], [1, 100]]) {
    const states: Pair<typeof initial> = [{ ...initial, turnsLeft: remaining, rotationUses: 1 }, { ...initial, element: 'wood' }];
    const actions = [move('ROT'), move('ATT')] as Pair<Submission>;
    const prepared = prepareSkills(states, actions, p);
    const hit = resolveTurn(['GRD', 'GRD'], actions, p, () => 0.99, {}, false, [0, 0], prepared);
    assert.equal(prepared[0].element, 'metal');
    assert.equal(hit.winner, 0);
    assert.equal(hit.damage[0].amount, expected);
  }
  const actions = [move('ROT'), move('ROT')] as Pair<Submission>;
  const states: Pair<typeof initial> = [{ ...initial, turnsLeft: 3, rotationUses: 1 }, { ...initial, element: 'wood', turnsLeft: 1, rotationUses: 1 }];
  const prepared = prepareSkills(states, actions, p);
  assert.deepEqual(prepared.map(state => state.element), ['metal', 'water']);
  const clash = resolveTurn(['ATT', 'FNT'], actions, p, () => 0.99, {}, false, [0, 0], prepared);
  assert.equal(clash.kind, 'clash');
  assert.deepEqual(clash.points, [0, 0]);
  assert.deepEqual(clash.damage.map(hit => [hit.resource, hit.amount]), [['ahp', 10], ['ahp', 20]]);
  const used = finishSkillAction(states[0], prepared[0], 'ROT', true, false, p);
  assert.equal(availableSkill(used.after), null);
});

test('展開のリーチ・会心補正は基本攻撃に働き、転回対防御では打ち消す', () => {
  const p = phaseTwoConfig();
  const initial = initialSkillState(p);
  const states: Pair<typeof initial> = [{ ...initial, turnsLeft: 3, rotationUses: 1 }, initial];
  const resolve = (a: Command, b: Command, draw: () => number) =>
    resolveTurn(['GRD', 'GRD'], [move(a), move(b)], p, draw, {}, false, [0, 0], states);
  assert.equal(resolve('ATT', 'FNT', () => 0.1).damage[0].critical, true);
  assert.equal(resolve('ROT', 'GRD', () => 0.1).damage[0].critical, false);
  assert.equal(resolve('ROT', 'GRD', () => 0.1).winner, 1);
  assert.equal(resolve('ATT', 'STP', () => 0.75).kind, 'missed-step');
  assert.equal(resolve('ROT', 'STP', () => 0.75).kind, 'evade');
  const failedStep = resolve('ROT', 'STP', () => 0.81);
  assert.equal(failedStep.kind, 'missed-step');
  assert.equal(failedStep.winner, 1);
  assert.equal(failedStep.damage[0].target, 1);
});

test('高速戦闘の実行時間切れでは選択したスキルは不発で、通常の得点だけが入る', () => {
  const { battle } = phaseThreeMatch({ kind: 'fixed', declaration: 'GRD', execution: 'DEP' }, 'fast');
  battle.advance(1, { selection: 'GRD', confirm: true });
  battle.advance(1310);
  assert.equal(battle.view.result?.verdict.kind, 'timeout');
  assert.equal(battle.view.result?.skills[1].event, 'timed-out');
  assert.equal(battle.view.skills[1].deploymentUses, 1);
  assert.equal(battle.view.skills[1].turnsLeft, 0);
  assert.deepEqual(battle.view.result?.verdict.points, [0, 1]);
});

test('スタミナ0からの陰陽展開成功で全快する', () => {
  const p = phaseTwoConfig();
  p.character.maxStamina = p.stamina.attackCost;
  p.cpu.executionDelayMs = [10, 10];
  const battle = new Battle(p, { ...normal, triangleUI: false, cpu: { kind: 'fixed', declaration: 'GRD', execution: 'GRD' } });
  battle.advance(1, { selection: 'ATT', confirm: true });
  battle.advance(2, { selection: 'ATT', confirm: true });
  battle.advance(21);
  assert.equal(battle.view.stamina[0].stamina, 0);
  battle.advance(22, { selection: 'GRD', confirm: true });
  battle.advance(23, { selection: 'SKILL', confirm: true });
  battle.advance(32);
  assert.equal(battle.view.result?.skills[0].event, 'deployed');
  assert.equal(battle.view.result.stamina[0].before.stamina, 0);
  assert.equal(battle.view.stamina[0].stamina, p.character.maxStamina);
  assert.equal(battle.view.stamina[0].chain, 0);

});


test('展開最終ターンは通常・高速とも双方が入力なしで転回を実行する', () => {
  for (const pace of ['normal', 'fast'] as const) {
    const { battle } = phaseThreeMatch({ kind: 'fixed', declaration: 'GRD', execution: 'DEP' }, pace);
    for (let turn = 1; turn <= 4; turn++) {
      const at = 1 + (turn - 1) * 200;
      battle.advance(at, { selection: 'GRD', confirm: true });
      if (turn <= 3) battle.advance(at + 1, { selection: turn === 1 ? 'SKILL' : 'GRD', confirm: true });
      battle.advance(at + 179);
      const row = battle.exportLog().turns[turn - 1];
      if (turn === 1) assert.deepEqual(row.skills.map(skill => skill.event), ['deployed', 'deployed']);
      if (turn === 4) {
        assert.deepEqual(row.executions.map(move => move?.command), ['ROT', 'ROT']);
        assert.deepEqual(row.skills.map(skill => skill.event), ['rotated', 'rotated']);
        assert.equal(row.verdict.kind, 'clash');
      }
    }
  }
});

test('早いターンに転回済みなら強制されず、チャージ中断ではスタミナが回復しない', () => {
  const { battle } = phaseThreeMatch({ kind: 'fixed', declaration: 'GRD', execution: 'GRD' });
  battle.advance(1, { selection: 'GRD', confirm: true });
  battle.advance(2, { selection: 'SKILL', confirm: true });
  battle.advance(21);
  battle.advance(22, { selection: 'GRD', confirm: true });
  battle.advance(23, { selection: 'SKILL', confirm: true });
  battle.advance(42);
  battle.advance(43, { selection: 'GRD', confirm: true });
  battle.advance(44, { selection: 'GRD', confirm: true });
  battle.advance(63);
  battle.advance(64, { selection: 'GRD', confirm: true });
  assert.equal(battle.view.skills[0].deploymentTurn, 3);
  assert.equal(battle.view.skills[0].forcedRotation, false);
  assert.equal(battle.view.picked[0], false);

  const p = phaseTwoConfig();
  p.cpu.executionDelayMs = [10, 10];
  const interrupted = new Battle(p, { ...normal, triangleUI: false }, scriptedCpu('GRD', 'ATT'));
  interrupted.advance(1, { selection: 'GRD', confirm: true });
  interrupted.advance(2, { selection: 'ATT', confirm: true });
  interrupted.advance(21);
  interrupted.advance(22, { selection: 'GRD', confirm: true });
  interrupted.advance(23, { selection: 'SKILL', confirm: true });
  assert.equal(interrupted.view.playerCharging, true);
  interrupted.advance(32);
  assert.equal(interrupted.view.result?.skills[0].event, 'interrupted');
  assert.equal(interrupted.view.stamina[0].stamina, 80);
});

test('提出用試遊はコマンド倍率・スタミナ・展開を有効にし、属性と旋回拡収を省く', () => {
  const p = makeDemoParameters();
  const battle = new Battle(p, demoOptions(42, true));
  assert.equal(battle.view.maxTurn, parameters.rules.standardMaxTurns);
  assert.deepEqual(battle.view.multipliers, parameters.character.multipliers);
  assert.equal(battle.view.thinkingUI.showDeclarationMatchRate, true);
  assert.equal(battle.view.staminaSettings.enabled, true);
  assert.equal(battle.view.staminaSettings.chainEnabled, true);
  assert.equal(battle.view.skills[0].available, 'DEP');
  assert.equal(p.expansionRotation.enabled, false);
  assert.equal(elementMultiplier('water', 'fire', p), 1);
  const initial = initialSkillState(p);
  assert.deepEqual(prepareSkills([initial, initial], [move('ROT'), move('ATT')], p), [initial, initial]);
});
