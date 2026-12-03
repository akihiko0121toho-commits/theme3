import type { Parameters } from '../config/parameters.ts';
import { elementMultiplier, initialSkillState, type SkillState } from './skills.ts';
import { clamp, isAttack, other, type Attack, type Command, type Damage, type Fighter, type Outcome, type Pair, type Rule, type Side, type Submission, type Verdict } from './types.ts';

export const beats: Record<Attack, Attack> = { ATT: 'FNT', FNT: 'CNT', CNT: 'ATT' };
export type DrawOverrides = { critical?: boolean; evade?: boolean };

export function resolveTurn(
  declarations: Pair<Command>, executions: Pair<Submission | null>, p: Parameters,
  random: () => number, overrides: DrawOverrides = {}, firstBonusEnabled = true, chainBonuses: Pair<number> = [0, 0],
  states: Pair<SkillState> = [initialSkillState(p), initialSkillState(p)],
): Verdict {
  const [left, right] = executions;
  const verdict: Verdict = { kind: 'neutral', winner: null, first: null, firstBonus: 0, points: [0, 0], damage: [] };
  const award = (side: Side) => {
    verdict.winner = side;
    verdict.points[side] = p.rules.pointsPerWin;
  };
  if (!left || !right) {
    if (!left && !right) verdict.kind = 'idle';
    else {
      verdict.kind = 'timeout';
      if (!firstBonusEnabled) return verdict;
      verdict.first = left ? 0 : 1;
      award(verdict.first);
    }
    return verdict;
  }

  if (firstBonusEnabled && left.at !== right.at) {
    verdict.first = left.at < right.at ? 0 : 1;
    verdict.firstBonus = p.damage.maxFirstBonus * clamp(Math.abs(left.at - right.at) / p.rules.secondInputGraceMs, 0, 1);
  }

  const isStrike = (command: Command): command is Attack | 'ROT' => isAttack(command) || command === 'ROT';
  const stats = (source: Side) => {
    const attacker = states[source];
    const defender = states[other(source)];
    const command = executions[source]?.command;
    const defense = executions[other(source)]?.command;
    const suppressDeployment = command === 'ROT' && (defense === 'STP' || defense === 'GRD');
    const deployed = attacker.turnsLeft > 0 && !suppressDeployment;
    const expansion = p.expansionRotation;
    const sameExpansion = attacker.expansion === defender.expansion;
    const sameRotation = attacker.rotation === defender.rotation;
    const attackFactor = !expansion.enabled ? 1 : sameRotation ? expansion.attackUpFactor : expansion.attackDownFactor;
    const criticalDelta = !expansion.enabled ? 0 : sameExpansion ? expansion.criticalUpBonus : -expansion.criticalDownPenalty;
    return {
      baseAttack: p.weapon.baseAttack * attackFactor,
      critical: clamp(p.character.criticalRate + criticalDelta + (deployed ? p.skills.deploymentCriticalBonus : 0), 0, 1),
      reach: p.weapon.reach * (deployed ? p.skills.deploymentReachMultiplier : 1),
    };
  };

  const damage = (source: Side, resource: Damage['resource']) => {
    const target = other(source);
    const command = executions[source]?.command;
    if (!command || !isStrike(command)) return;
    const effective = stats(source);
    const critical = overrides.critical ?? (random() < effective.critical);
    const hp = resource === 'hp';
    const clash = verdict.kind === 'clash';
    const declarationEnabled = hp || (clash ? p.damage.declarationBonusOnClash : p.damage.declarationBonusOnGuard);
    const firstEnabled = hp || (clash ? p.damage.firstBonusOnClash : p.damage.firstBonusOnGuard);
    const declarationBonus = declarationEnabled && declarations[source] === command ? p.damage.declarationBonus : 0;
    const boost = firstEnabled && verdict.first === source && (verdict.winner === source || clash) ? verdict.firstBonus : 0;
    const reduction = firstEnabled && verdict.first === target && verdict.winner === source ? 1 - verdict.firstBonus : 1;
    // AHPの対象は相打ちかガード。ガード時の暫定オプションは先手の防御でAHP損失を軽減する。
    const guardReduction = !hp && !clash && firstEnabled && verdict.first === target ? 1 - verdict.firstBonus : 1;
    const commandMultiplier = command === 'ROT' ? Math.max(...Object.values(p.character.multipliers)) : p.character.multipliers[command];
    const multiplier = hp ? commandMultiplier : p.damage.weaponDamageMultiplier;
    const age = p.skills.deploymentTurns - states[source].turnsLeft;
    const rotationPower = command === 'ROT' ? p.skills.rotationAttackMultipliers[age] ?? 1 : 1;
    const element = hp ? elementMultiplier(states[source].element, states[target].element, p) : 1;
    const chainBonus = hp || p.damage.chainBonusOnAHP ? chainBonuses[source] : 0;
    const criticalMultiplier = critical ? (hp ? p.damage.hpCriticalMultiplier : p.damage.ahpCriticalMultiplier) : 1;
    verdict.damage.push({ target, resource, critical, amount: effective.baseAttack * rotationPower * element * multiplier * (1 + declarationBonus + boost + chainBonus) * criticalMultiplier * reduction * guardReduction });
  };

  if (isStrike(left.command) && isStrike(right.command)) {
    if (left.command === right.command) {
      verdict.kind = 'clash';
      damage(0, 'ahp');
      damage(1, 'ahp');
    } else {
      verdict.kind = 'hit';
      const winner = left.command === 'ROT' || (right.command !== 'ROT' && beats[left.command] === right.command) ? 0 : 1;
      award(winner);
      damage(winner, 'hp');
    }
  } else if (isStrike(left.command) || isStrike(right.command)) {
    const attacker = isStrike(left.command) ? 0 : 1;
    const defender = other(attacker);
    const defense = executions[defender]?.command;
    if (defense === 'DEP') {
      verdict.kind = 'hit';
      award(attacker);
      damage(attacker, 'hp');
    } else if (defense === 'GRD') {
      verdict.kind = 'guard';
      award(defender);
      damage(attacker, 'ahp');
    } else {
      const chance = clamp(1 - stats(attacker).reach * p.defense.reachPenaltyPerPoint, p.defense.stepMinChance, p.defense.stepMaxChance);
      const evade = overrides.evade ?? (random() < chance);
      verdict.kind = evade ? 'evade' : 'missed-step';
      award(evade || executions[attacker]?.command === 'ROT' ? defender : attacker);
      if (!evade) damage(attacker, 'hp');
    }
  }
  return verdict;
}

export function applyVerdict(fighters: Pair<Fighter>, verdict: Verdict): Pair<Fighter> {
  const next: Pair<Fighter> = [{ ...fighters[0] }, { ...fighters[1] }];
  next[0].points += verdict.points[0];
  next[1].points += verdict.points[1];
  for (const hit of verdict.damage) next[hit.target][hit.resource] = Math.max(0, next[hit.target][hit.resource] - hit.amount);
  return next;
}

export function turnLimit(p: Parameters, rule: Rule) {
  return rule === 'standard' ? p.rules.standardMaxTurns : p.rules.koMaxTurns;
}

export function matchOutcome(fighters: Pair<Fighter>, turn: number, p: Parameters, rule: Rule): Outcome | null {
  const checks = (fighter: Fighter): Outcome['reasons'] => {
    const reasons: Outcome['reasons'] = [];
    if (fighter.hp <= 0) reasons.push('KO');
    if (fighter.ahp <= 0 && (rule === 'standard' || p.rules.koWeaponBreakEndsMatch)) reasons.push('武器破壊');
    return reasons;
  };
  const left = checks(fighters[0]);
  const right = checks(fighters[1]);
  if (left.length || right.length) {
    const reasons = [...new Set([...left, ...right])];
    if (reasons.includes('KO')) reasons.sort((a, b) => Number(b === 'KO') - Number(a === 'KO'));
    return { winner: left.length > 0 && right.length > 0 ? null : left.length ? 1 : 0, reasons };
  }
  const limit = turnLimit(p, rule);
  if (limit === null || turn < limit) return null;
  if (rule === 'ko') return { winner: null, reasons: ['ターン上限'] };
  const difference = fighters[0].points - fighters[1].points;
  return { winner: difference === 0 ? null : difference > 0 ? 0 : 1, reasons: ['判定'] };
}
