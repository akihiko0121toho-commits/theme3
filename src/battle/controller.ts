import { validateParameters, validSeed } from '../config/validate.ts';
import type { Parameters } from '../config/parameters.ts';
import { planCpu, type Cpu } from '../cpu/basic.ts';
import { applyVerdict, matchOutcome, resolveTurn, turnLimit } from './engine.ts';
import { seededRandom } from './random.ts';
import type { Command, Fighter, Outcome, Pair, Phase, Seed, Side, Submission, Verdict } from './types.ts';

export interface MatchOptions { rule: 'standard' | 'ko'; cpu: Cpu; seed: Seed }
export interface TurnLog {
  turn: number;
  declarations: Pair<Submission>;
  executions: Pair<Submission | null>;
  verdict: Verdict;
  fighters: Pair<Fighter>;
  durationMs: { declaration: number; execution: number; effect: number };
}

export class Battle {
  private readonly config: Parameters;
  private readonly options: MatchOptions;
  private readonly random: () => number;
  private turn = 1;
  private now = 0;
  private started = 0;
  private declarationsCompletedAt: number | null = null;
  private executionDeadline = Infinity;
  private effectDeadline: number | null = null;
  private selection: Command | null = null;
  private declarations: Pair<Submission | null> = [null, null];
  private executions: Pair<Submission | null> = [null, null];
  private cpuDeclaration: Submission;
  private cpuExecution: Submission | null = null;
  private fighters: Pair<Fighter>;
  private outcome: Outcome | null = null;
  private readonly turns: TurnLog[] = [];

  constructor(config: Parameters, options: MatchOptions) {
    const errors = validateParameters(config);
    if (!validSeed(options.seed)) errors.push('乱数シードは0〜4294967295の整数にしてください。');
    if (errors.length) throw new Error(errors.join('\n'));
    this.config = structuredClone(config);
    this.options = structuredClone(options);
    this.random = seededRandom(options.seed);
    const initial = { hp: config.character.maxHP, ahp: config.weapon.maxAHP, points: 0 };
    this.fighters = [{ ...initial }, { ...initial }];
    this.cpuDeclaration = planCpu(this.options.cpu, 'declaration', 0, this.config, this.random);
  }

  private get declarationDeadline() {
    return this.started + this.config.rules.declarationLimitMs;
  }

  get view() {
    const last = this.turns.at(-1);
    const phase: Phase = this.outcome ? 'result' : this.effectDeadline !== null ? 'effect'
      : this.declarations[0] ? 'execution' : 'declaration';
    const firstExecution = this.executions[0] ?? this.executions[1];
    const executionDisplayDeadline = this.cpuExecution
      ? Math.min(this.executionDeadline, this.declarationsCompletedAt === null ? this.declarationDeadline : Infinity)
      : this.declarationDeadline;
    const deadline = phase === 'declaration' ? this.declarationDeadline : phase === 'execution'
      ? executionDisplayDeadline : this.effectDeadline ?? this.now;
    const inputStart = phase === 'execution' ? firstExecution?.at ?? this.declarationsCompletedAt
      ?? this.declarations[0]?.at ?? this.started : this.started;
    return {
      phase, turn: this.turn, maxTurn: turnLimit(this.config, this.options.rule),
      time: this.now, remaining: Math.max(0, deadline - this.now),
      inputWindow: deadline - inputStart,
      selection: this.selection, maxHP: this.config.character.maxHP, maxAHP: this.config.weapon.maxAHP,
      picked: this.executions.map(Boolean),
      declarations: this.declarations.map(move => move?.command ?? null),
      fighters: this.fighters.map(fighter => ({ ...fighter })),
      outcome: this.outcome, result: phase === 'effect' || phase === 'result' ? last : null,
      cpuHistory: this.config.rules.historyDisplayCount > 0
        ? this.turns.flatMap(turn => turn.executions[1] ? [turn.executions[1].command] : []).slice(-this.config.rules.historyDisplayCount) : [],
    };
  }

  exportLog(interrupted = false) {
    return structuredClone({
      stage: 1, options: this.options, parameters: this.config, activeTimeMs: this.now,
      interrupted, outcome: this.outcome, turns: this.turns,
    });
  }

  advance(at: number, input: { selection?: Command; confirm?: boolean } = {}) {
    if (!Number.isFinite(at) || at < this.now) throw new Error('戦闘時刻は単調増加にしてください。');
    this.drain(at, false);
    if (!this.outcome) this.now = at;
    if (!this.outcome && this.effectDeadline === null) {
      const declared = this.declarations[0] !== null;
      if (!declared || (!this.executions[0] && at <= this.executionDeadline)) {
        if (input.selection) this.selection = input.selection;
        if (input.confirm && this.selection) {
          const submission = { command: this.selection, at };
          if (declared) this.execute(0, submission);
          else this.submitDeclaration(0, submission);
        }
      }
    }
    this.drain(at, true);
  }

  private drain(target: number, inclusive: boolean) {
    while (!this.outcome) {
      if (this.effectDeadline !== null) {
        if (inclusive ? this.effectDeadline > target : this.effectDeadline >= target) return;
        this.now = this.effectDeadline;
        this.finishEffect();
        continue;
      }
      const playerDeclarationAt = this.declarations[0] ? Infinity : this.declarationDeadline;
      const cpuDeclarationAt = this.declarations[1] ? Infinity : Math.min(this.cpuDeclaration.at, this.declarationDeadline);
      const cpuExecutionAt = !this.executions[1] && this.cpuExecution && this.cpuExecution.at <= this.executionDeadline
        ? this.cpuExecution.at : Infinity;
      const resolveAt = this.declarationsCompletedAt === null ? Infinity
        : Math.max(this.declarationsCompletedAt, this.executions.every(Boolean) ? this.now : this.executionDeadline);
      const next = Math.min(playerDeclarationAt, cpuDeclarationAt, cpuExecutionAt, resolveAt);
      if (inclusive ? next > target : next >= target) return;
      this.now = next;
      // 同時刻の入力を処理してから、期限による判定を行う。
      if (next === playerDeclarationAt) this.submitDeclaration(0, { command: this.selection ?? this.config.rules.defaultDeclaration, at: next });
      else if (next === cpuDeclarationAt) this.submitDeclaration(1, { command: this.cpuDeclaration.command, at: next });
      else if (next === cpuExecutionAt && this.cpuExecution) this.execute(1, this.cpuExecution);
      else if (!this.executions.some(Boolean) && this.cpuExecution) {
        this.execute(1, { command: this.cpuExecution.command, at: next });
      } else this.resolve(next);
    }
  }

  private submitDeclaration(side: Side, submission: Submission) {
    this.declarations[side] = submission;
    if (side === 0) this.selection = null;
    else {
      this.cpuExecution = planCpu(this.options.cpu, 'execution', submission.at, this.config, this.random);
      if (this.executions[0]) this.executionDeadline = Math.max(this.executionDeadline, this.cpuExecution.at);
    }
    if (this.declarations.every(Boolean)) {
      this.declarationsCompletedAt = submission.at;
      if (!this.executions.some(Boolean)) {
        this.executionDeadline = submission.at + this.config.rules.firstInputLimitMs;
      }
    }
  }

  private execute(side: Side, submission: Submission) {
    const alreadyStarted = this.executions.some(Boolean);
    this.executions[side] = submission;
    if (!alreadyStarted) {
      const graceDeadline = submission.at + this.config.rules.secondInputGraceMs;
      // プレイヤーが先に確定しても、NPCは予定の思考時間を使う。
      this.executionDeadline = side === 0 ? Math.max(graceDeadline, this.cpuExecution?.at ?? 0) : graceDeadline;
    }
  }

  private resolve(at: number) {
    const [player, cpu] = this.declarations;
    if (!player || !cpu) throw new Error('公開宣言がありません。');
    const verdict = resolveTurn([player.command, cpu.command], this.executions, this.config, this.random);
    this.fighters = applyVerdict(this.fighters, verdict);
    this.turns.push({
      turn: this.turn, declarations: [player, cpu], executions: this.executions, verdict, fighters: this.fighters,
      durationMs: { declaration: Math.max(player.at, cpu.at) - this.started,
        execution: at - Math.min(player.at, cpu.at), effect: this.config.rules.effectDurationMs },
    });
    this.effectDeadline = at + this.config.rules.effectDurationMs;
  }

  private finishEffect() {
    this.outcome = matchOutcome(this.fighters, this.turn, this.config, this.options.rule);
    if (this.outcome) return;
    this.turn += 1;
    this.started = this.now;
    this.effectDeadline = null;
    this.declarationsCompletedAt = null;
    this.executionDeadline = Infinity;
    this.selection = null;
    this.declarations = [null, null];
    this.executions = [null, null];
    this.cpuDeclaration = planCpu(this.options.cpu, 'declaration', this.now, this.config, this.random);
    this.cpuExecution = null;
  }
}

export type BattleView = Battle['view'];
