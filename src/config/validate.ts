import { commands } from '../battle/types.ts';
import type { Parameters } from './parameters.ts';

export const validSeed = (seed: number) => Number.isInteger(seed) && seed >= 0 && seed <= 0xffffffff;

export function validateParameters(p: Parameters): string[] {
  const errors: string[] = [];
  const check = (key: string, valid: boolean, description: string) => {
    if (!valid) errors.push(`「${key}」は${description}にしてください。`);
  };
  const finite = (key: string, value: number, min: number, exclusive = false) =>
    check(key, Number.isFinite(value) && (exclusive ? value > min : value >= min), exclusive ? `${min}より大きい有限値` : `${min}以上の有限値`);
  const count = (key: string, value: number, min: number) =>
    check(key, Number.isSafeInteger(value) && value >= min, `${min}以上の整数`);
  const chance = (key: string, value: number) => check(key, Number.isFinite(value) && value >= 0 && value <= 1, '0〜1の数値');
  for (const [key, value] of Object.entries(p.normal)) {
    if (value !== null) finite(`normal.${key}（通常戦闘の受付時間）`, value, 0);
  }
  for (const key of ['rotationDurationMs', 'declarationHighlightMs', 'reasoningStepMs', 'highlightFadeMs'] as const) {
    finite(`thinkingUI.${key}（思考演出時間）`, p.thinkingUI[key], 0);
  }
  for (const key of ['enabled', 'reasoningEnabled', 'showMultiplierRank', 'showDeclarationMatchRate', 'showCommandUsageRate', 'resetRotationEachTurn'] as const) {
    check(`thinkingUI.${key}`, typeof p.thinkingUI[key] === 'boolean', 'trueかfalse');
  }
  if (p.thinkingUI.historyWindowTurns !== null) count('thinkingUI.historyWindowTurns（集計期間）', p.thinkingUI.historyWindowTurns, 1);
  check('commandMultipliersEnabled（倍率差）', typeof p.commandMultipliersEnabled === 'boolean', 'trueかfalse');
  const r = p.rules;
  finite('rules.targetBattleSeconds（目標秒数）', r.targetBattleSeconds, 0, true);
  count('rules.standardMaxTurns（標準ターン上限）', r.standardMaxTurns, 1);
  if (r.koMaxTurns !== null) count('rules.koMaxTurns（KO系ターン上限）', r.koMaxTurns, 1);
  count('rules.historyDisplayCount（履歴表示数）', r.historyDisplayCount, 0);
  finite('rules.pointsPerWin（勝利点）', r.pointsPerWin, 0);
  finite('rules.declarationLimitMs（宣言受付）', r.declarationLimitMs, 0);
  finite('rules.firstInputLimitMs（実行待機）', r.firstInputLimitMs, 0);
  finite('rules.secondInputGraceMs（後手猶予）', r.secondInputGraceMs, 0, true);
  finite('rules.effectDurationMs（演出時間）', r.effectDurationMs, 0);
  check('rules.defaultDeclaration（既定宣言）', commands.includes(r.defaultDeclaration), '基本5手のいずれか');
  finite('character.maxHP（最大HP）', p.character.maxHP, 0, true);
  finite('weapon.maxAHP（最大AHP）', p.weapon.maxAHP, 0, true);
  finite('weapon.baseAttack（基本攻撃力）', p.weapon.baseAttack, 0);
  for (const [key, value] of Object.entries(p.character.multipliers)) finite(`character.multipliers.${key}（攻撃倍率）`, value, 0);
  chance('character.criticalRate（会心率）', p.character.criticalRate);
  for (const [key, value] of Object.entries(p.damage)) if (typeof value === 'number') finite(`damage.${key}（ダメージ補正）`, value, 0);
  chance('damage.maxFirstBonus（上限）', p.damage.maxFirstBonus);
  for (const [key, value] of Object.entries(p.defense)) chance(`defense.${key}（回避率）`, value);
  check('defense.stepMaxChance（回避率上限）', p.defense.stepMaxChance >= p.defense.stepMinChance, '回避率下限以上');
  for (const [key, range] of Object.entries(p.cpu)) {
    check(`cpu.${key}（思考時間）`, range.length === 2 && range.every(value => Number.isFinite(value) && value >= 0) && range[0] <= range[1], '非負のミリ秒を最小・最大の順に並べた配列');
  }
  const keys = Object.values(p.input.keyboard);
  check('input.keyboard（操作キー）', keys.every(key => /^[A-Za-z][A-Za-z0-9]*$/.test(key)) && new Set(keys).size === keys.length, '空欄や重複のないKeyboardEvent.code');
  const buttons = Object.values(p.input.gamepad);
  check('input.gamepad（ボタン番号）', buttons.every(button => Number.isInteger(button) && button >= 0) && new Set(buttons).size === buttons.length, '重複のない非負の整数');
  chance('input.triggerThreshold（押下閾値）', p.input.triggerThreshold);
  check('defaultSeed（既定シード）', validSeed(p.defaultSeed), '0〜4294967295の整数');
  return errors;
}
