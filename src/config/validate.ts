import { commands, elements, executionCommands } from '../battle/types.ts';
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
  check('character.initialElement（初期属性）', elements.includes(p.character.initialElement), '水・金・土・火・木のいずれか');
  check('character.expansion（拡収）', p.character.expansion === 'outward' || p.character.expansion === 'inward', 'outwardかinward');
  check('character.rotation（回転）', p.character.rotation === 'left' || p.character.rotation === 'right', 'leftかright');
  count('skills.deploymentUses（展開の使用回数）', p.skills.deploymentUses, 0);
  count('skills.deploymentTurns（展開ターン数）', p.skills.deploymentTurns, 1);
  count('skills.rotationUsesPerDeployment（転回回数）', p.skills.rotationUsesPerDeployment, 0);
  finite('skills.deploymentReachMultiplier（展開リーチ倍率）', p.skills.deploymentReachMultiplier, 0, true);
  chance('skills.deploymentCriticalBonus（展開の会心率加算）', p.skills.deploymentCriticalBonus);
  const power = p.skills.rotationAttackMultipliers;
  check('skills.rotationAttackMultipliers（転回倍率）', Array.isArray(power) && power.length === p.skills.deploymentTurns
    && power.every(value => Number.isFinite(value) && value > 0), '展開ターン数と同じ個数の正の有限値');
  for (const key of ['rotationOrder', 'advantageOrder'] as const) {
    const order = p.elements[key];
    check(`elements.${key}（属性の順序）`, Array.isArray(order) && order.length === elements.length
      && elements.every(element => order.includes(element)), '五行を重複なく並べた配列');
  }
  for (const key of ['advantageMultiplier', 'disadvantageMultiplier', 'neutralMultiplier'] as const) {
    finite(`elements.${key}（属性倍率）`, p.elements[key], 0, true);
  }
  check('elements.enabled（属性・相性）', typeof p.elements.enabled === 'boolean', 'trueかfalse');
  check('expansionRotation.enabled（拡旋補正）', typeof p.expansionRotation.enabled === 'boolean', 'trueかfalse');
  finite('expansionRotation.attackUpFactor（拡旋の攻撃力上昇）', p.expansionRotation.attackUpFactor, 1);
  chance('expansionRotation.attackDownFactor（拡旋の攻撃力低下）', p.expansionRotation.attackDownFactor);
  chance('expansionRotation.criticalUpBonus（拡旋の会心率加算）', p.expansionRotation.criticalUpBonus);
  chance('expansionRotation.criticalDownPenalty（拡旋の会心率減算）', p.expansionRotation.criticalDownPenalty);
  for (const [key, value] of Object.entries(p.normal)) {
    if (value !== null) finite(`normal.${key}（通常戦闘の受付時間）`, value, 0);
  }
  for (const key of ['rotationDurationMs', 'rouletteDurationMs', 'phaseBannerMs', 'declarationHighlightMs', 'reasoningStepMs', 'highlightFadeMs'] as const) {
    finite(`thinkingUI.${key}（思考演出時間）`, p.thinkingUI[key], 0);
  }
  for (const key of ['enabled', 'rouletteEnabled', 'reasoningEnabled', 'showMultiplierRank', 'showDeclarationMatchRate', 'showCommandUsageRate', 'resetRotationEachTurn', 'showOpponentInputHints'] as const) {
    check(`thinkingUI.${key}`, typeof p.thinkingUI[key] === 'boolean', 'trueかfalse');
  }
  if (p.thinkingUI.historyWindowTurns !== null) count('thinkingUI.historyWindowTurns（集計期間）', p.thinkingUI.historyWindowTurns, 1);
  check('commandMultipliersEnabled（倍率差）', typeof p.commandMultipliersEnabled === 'boolean', 'trueかfalse');
  check('resultEffects.enabled（追加判定演出）', typeof p.resultEffects.enabled === 'boolean', 'trueかfalse');
  for (const [key, value] of Object.entries(p.resultEffects)) {
    if (key !== 'enabled') finite(`resultEffects.${key}（判定演出）`, value as number, 0);
  }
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
  finite('damageMeterDurationMs（ゲージ減少の演出時間）', p.damageMeterDurationMs, 0);
  check('rules.defaultDeclaration（既定宣言）', commands.includes(r.defaultDeclaration), '基本5手のいずれか');
  finite('character.maxStamina（最大スタミナ）', p.character.maxStamina, 0, true);
  finite('stamina.attackCost（攻撃消費）', p.stamina.attackCost, 0, true);
  finite('stamina.defenseRecovery（防御回復）', p.stamina.defenseRecovery, 0);
  count('stamina.zeroStaminaLockTurns（攻撃禁止ターン数）', p.stamina.zeroStaminaLockTurns, 0);
  finite('stamina.chainBonusPerExtraAttack（チェイン補正）', p.stamina.chainBonusPerExtraAttack, 0);
  check('stamina.enabled（スタミナ制限）', typeof p.stamina.enabled === 'boolean', 'trueかfalse');
  check('stamina.chainEnabled（チェイン補正）', typeof p.stamina.chainEnabled === 'boolean', 'trueかfalse');
  check('damage.chainBonusOnAHP（AHPチェイン補正）', typeof p.damage.chainBonusOnAHP === 'boolean', 'trueかfalse');
  finite('character.maxHP（最大HP）', p.character.maxHP, 0, true);
  finite('weapon.maxAHP（最大AHP）', p.weapon.maxAHP, 0, true);
  finite('weapon.baseAttack（基本攻撃力）', p.weapon.baseAttack, 0);
  finite('weapon.reach（剣のリーチ）', p.weapon.reach, 0);
  for (const [key, value] of Object.entries(p.character.multipliers)) finite(`character.multipliers.${key}（攻撃倍率）`, value, 0);
  chance('character.criticalRate（会心率）', p.character.criticalRate);
  for (const [key, value] of Object.entries(p.damage)) if (typeof value === 'number') finite(`damage.${key}（ダメージ補正）`, value, 0);
  chance('damage.maxFirstBonus（上限）', p.damage.maxFirstBonus);
  for (const [key, value] of Object.entries(p.defense)) chance(`defense.${key}（回避率）`, value);
  check('defense.stepMaxChance（回避率上限）', p.defense.stepMaxChance >= p.defense.stepMinChance, '回避率下限以上');
  for (const key of ['declarationDelayMs', 'executionDelayMs'] as const) {
    const range = p.cpu[key];
    check(`cpu.${key}（思考時間）`, Array.isArray(range) && range.length === 2 && range.every(value => Number.isFinite(value) && value >= 0) && range[0] <= range[1], '非負のミリ秒を最小・最大の順に並べた配列');
  }
  for (const command of executionCommands) finite(`cpu.baseWeights.${command}`, p.cpu.baseWeights[command], 0);
  check('cpu.baseWeights（防御系）', p.cpu.baseWeights.STP > 0 || p.cpu.baseWeights.GRD > 0, '防御系の少なくとも一方に正の重みを持つ設定');
  for (const key of ['declarationCounterBonus', 'repeatCounterBonus', 'defenseDeploymentBonus', 'ownDeclarationBonus', 'lowStaminaDefenseBonus'] as const) {
    finite(`cpu.${key}`, p.cpu[key], 0);
  }
  for (const key of ['initialCredibility', 'lowStaminaRate', 'lowStaminaAttackFactor', 'lowAHP', 'lowAHPGuardFactor'] as const) {
    chance(`cpu.${key}`, p.cpu[key]);
  }
  for (const key of ['rotationChance', 'defenseFloor'] as const) {
    const rates = p.cpu[key];
    check(`cpu.${key}`, Array.isArray(rates) && rates.length > 0, '展開ターン順に確率を並べた空でない配列');
    if (Array.isArray(rates)) rates.forEach((rate, index) => chance(`cpu.${key}[${index}]`, rate));
  }
  count('cpu.historyWindow', p.cpu.historyWindow, 1);
  count('cpu.credibilitySamples', p.cpu.credibilitySamples, 1);
  count('cpu.repeatedAttackCount', p.cpu.repeatedAttackCount, 1);
  check('cpu.repeatedAttackCount', p.cpu.repeatedAttackCount <= p.cpu.historyWindow, '履歴を参照するターン数以下の値');
  count('cpu.defenseHistoryWindow', p.cpu.defenseHistoryWindow, 1);
  count('cpu.repeatedDefenseCount', p.cpu.repeatedDefenseCount, 1);
  check('cpu.repeatedDefenseCount', p.cpu.repeatedDefenseCount <= p.cpu.defenseHistoryWindow, '防御履歴を参照するターン数以下の値');
  const keys = Object.values(p.input.keyboard);
  check('input.keyboard（操作キー）', keys.every(key => /^[A-Za-z][A-Za-z0-9]*$/.test(key)) && new Set(keys).size === keys.length, '空欄や重複のないKeyboardEvent.code');
  const buttons = Object.values(p.input.gamepad);
  check('input.gamepad（ボタン番号）', buttons.every(button => Number.isInteger(button) && button >= 0) && new Set(buttons).size === buttons.length, '重複のない非負の整数');
  chance('input.triggerThreshold（押下閾値）', p.input.triggerThreshold);
  check('defaultSeed（既定シード）', validSeed(p.defaultSeed), '0〜4294967295の整数');
  return errors;
}
