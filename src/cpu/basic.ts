import type { Parameters } from '../config/parameters.ts';
import { beats } from '../battle/engine.ts';
import { attacks, executionCommands, isAttack, isSkill, type Attack, type BasicCommand, type Command, type Submission } from '../battle/types.ts';

export type Cpu = { kind: 'weighted' } | { kind: 'fixed'; declaration: BasicCommand; execution: Command };
export type CpuPhase = 'declaration' | 'execution';
export type CpuReason = 'weighted' | 'fixed' | 'base-weights' | 'forced-rotation';
export interface CpuPlan extends Submission {
  reason: CpuReason;
}
export interface PublicTurn {
  declaration: BasicCommand | null;
  execution: Command | null;
}
export interface CpuContext {
  turn: number;
  legal: readonly Command[];
  history: readonly PublicTurn[];
  publicDeclaration: BasicCommand | null;
  ownDeclaration: BasicCommand | null;
  staminaRate: number;
  ahpRate: number;
  deploymentTurn: number | null;
  opponentDeploymentTurn: number | null;
}

const counter = Object.fromEntries(attacks.map(attack => [beats[attack], attack])) as Record<Attack, Attack>;
const defense = ['STP', 'GRD'] as const;
type Weights = Record<Command, number>;

function sum(weights: Weights, choices: readonly Command[]) {
  return choices.reduce((total, move) => total + weights[move], 0);
}

function rateForTurn(rates: number[], turn: number | null) {
  return turn === null ? 0 : rates[Math.min(turn, rates.length) - 1];
}

function probabilities(weights: Weights, rotationRate: number, defenseFloor: number): Weights {
  const total = sum(weights, executionCommands);
  const defensive = sum(weights, defense);
  // Reserve ROT probability separately; the defense floor applies to ordinary moves.
  const actualDefense = total > 0 ? defensive / total : 0;
  const defenseShare = defensive > 0 ? Math.max(actualDefense, defenseFloor) : 0;
  const ordinaryShare = 1 - rotationRate;
  const distribution = { ...weights, ROT: total > 0 || rotationRate === 1 ? rotationRate : 0 };
  for (const command of executionCommands) {
    if (command === 'ROT') continue;
    const defending = command === 'STP' || command === 'GRD';
    const pool = defending ? defensive : total - defensive;
    const share = defending ? defenseShare : 1 - defenseShare;
    distribution[command] = pool > 0 ? ordinaryShare * share * (weights[command] / pool) : 0;
  }
  return distribution;
}

export function cpuDistribution(phase: CpuPhase, settings: Parameters['cpu'], context: CpuContext) {
  const weights = { ...settings.baseWeights, ROT: 0 };
  const recent = context.history.slice(-settings.historyWindow);
  if (context.publicDeclaration && isAttack(context.publicDeclaration)) {
    const valid = context.history.filter(turn => turn.declaration && turn.execution && !isSkill(turn.execution))
      .slice(-settings.credibilitySamples);
    const credibility = valid.length < settings.credibilitySamples ? settings.initialCredibility
      : valid.filter(turn => turn.declaration === turn.execution).length / valid.length;
    weights[counter[context.publicDeclaration]] += settings.declarationCounterBonus * credibility;
  }
  if (recent.length === settings.historyWindow) {
    for (const attack of attacks) {
      if (recent.filter(turn => turn.execution === attack).length >= settings.repeatedAttackCount) {
        weights[counter[attack]] += settings.repeatCounterBonus;
      }
    }
  }
  const recentDefense = context.history.slice(-settings.defenseHistoryWindow);
  if (phase === 'execution' && context.legal.includes('DEP') && recentDefense.length === settings.defenseHistoryWindow &&
      recentDefense.filter(turn => turn.execution === 'STP' || turn.execution === 'GRD').length >= settings.repeatedDefenseCount) {
    weights.DEP += settings.defenseDeploymentBonus;
  }
  if (phase === 'execution' && context.ownDeclaration) weights[context.ownDeclaration] += settings.ownDeclarationBonus;
  if (context.staminaRate <= settings.lowStaminaRate) {
    for (const attack of attacks) weights[attack] *= settings.lowStaminaAttackFactor;
    for (const command of defense) weights[command] += settings.lowStaminaDefenseBonus;
  }
  if (context.ahpRate <= settings.lowAHP) weights.GRD *= settings.lowAHPGuardFactor;
  for (const command of executionCommands) {
    if (!context.legal.includes(command) || (phase === 'declaration' && isSkill(command))) {
      weights[command] = 0;
    }
  }
  const canRotate = phase === 'execution' && context.legal.includes('ROT');
  const rotationRate = canRotate ? rateForTurn(settings.rotationChance, context.deploymentTurn) : 0;
  const floor = phase === 'execution' ? rateForTurn(settings.defenseFloor, context.opponentDeploymentTurn) : 0;
  if (sum(weights, executionCommands) || rotationRate === 1) {
    return { weights: probabilities(weights, rotationRate, floor), reason: 'weighted' as const };
  }
  for (const command of executionCommands) {
    weights[command] = command !== 'ROT' && context.legal.includes(command) && (phase === 'execution' || !isSkill(command))
      ? settings.baseWeights[command] : 0;
  }
  return { weights: probabilities(weights, rotationRate, floor), reason: 'base-weights' as const };
}

export function planCpu(cpu: Cpu, phase: CpuPhase, at: number, config: Parameters, random: () => number, context: CpuContext): CpuPlan | null {
  if (cpu.kind === 'fixed' && context.legal.includes(cpu[phase])) {
    return { command: cpu[phase], at, reason: 'fixed' };
  }
  const { weights, reason } = cpuDistribution(phase, config.cpu, context);
  const total = sum(weights, executionCommands);
  if (total === 0) return null;
  let draw = random() * total;
  for (const command of executionCommands) {
    if (weights[command] <= 0) continue;
    draw -= weights[command];
    if (draw < 0) return { command, at, reason };
  }
  const command = [...executionCommands].reverse().find(move => weights[move] > 0)!;
  return { command, at, reason };
}
