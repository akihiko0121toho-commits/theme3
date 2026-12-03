import { validateParameters, validSeed } from '../config/validate.ts';
import type { Parameters } from '../config/parameters.ts';
import { planCpu, type Cpu } from '../cpu/basic.ts';
import { applyVerdict, matchOutcome, resolveTurn, turnLimit } from './engine.ts';
import { seededRandom } from './random.ts';
import { isAttack, type Command, type Fighter, type Outcome, type Pace, type Pair, type Phase, type Seed, type Side, type Submission, type Verdict } from './types.ts';

export type Input = { selection?: Command; confirm?: boolean; skip?: boolean };
type InputPhase = 'declaration' | 'execution';

export interface MatchOptions {
  rule: 'standard' | 'ko';
  cpu: Cpu;
  seed: Seed;
  pace?: Pace;
  triangleUI?: boolean;
  multiplierDifference?: boolean;
  normalLimits?: Parameters['normal'];
  reducedMotion?: boolean;
}
export interface TurnLog {
  turn: number;
  declarations: Pair<Submission>;
  executions: Pair<Submission | null>;
  verdict: Verdict;
  fighters: Pair<Fighter>;
  durationMs: { declaration: number; execution: number; thinking: number; effect: number };
  inputMs: { declaration: Pair<number>; execution: Pair<number | null> };
  deadlineReached: Record<InputPhase, Pair<boolean>>;
  declarationMatches: Pair<boolean | null>;
  changes: Pair<Fighter>;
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
  private executionStarted: number | null = null;
  private revealUntil = 0;
  private animationUntil = 0;
  private normalExpired = false;
  private deadlineReached: TurnLog['deadlineReached'] = { declaration: [false, false], execution: [false, false] };
  readonly pace: Pace;
  readonly triangleUI: boolean;
  readonly multiplierDifference: boolean;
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
    this.pace = options.pace ?? 'fast';
    this.triangleUI = options.triangleUI ?? (this.pace === 'normal' && config.thinkingUI.enabled);
    this.multiplierDifference = options.multiplierDifference ?? (this.pace === 'normal' && config.commandMultipliersEnabled);
    this.config = structuredClone({ ...config, normal: options.normalLimits ?? config.normal });
    const errors = validateParameters(this.config);
    if (!validSeed(options.seed)) errors.push('乱数シードは0〜4294967295の整数にしてください。');
    if (errors.length) throw new Error(errors.join('\n'));
    if (!this.multiplierDifference) this.config.character.multipliers = { ATT: 1, FNT: 1, CNT: 1 };
    this.options = structuredClone({ ...options, pace: this.pace, triangleUI: this.triangleUI, multiplierDifference: this.multiplierDifference });
    this.random = seededRandom(options.seed);
    const initial = { hp: config.character.maxHP, ahp: config.weapon.maxAHP, points: 0 };
    this.fighters = [{ ...initial }, { ...initial }];
    this.cpuDeclaration = planCpu(this.options.cpu, 'declaration', 0, this.config, this.random);
  }

  private get declarationDeadline() {
    return this.started + this.config.rules.declarationLimitMs;
  }

  private get phase(): Phase {
    if (this.outcome) return 'result';
    if (this.effectDeadline !== null) return 'effect';
    if (this.pace === 'fast') return this.declarations[0] ? 'execution' : 'declaration';
    if (this.declarationsCompletedAt === null) return 'declaration';
    if (this.executionStarted !== null) return 'execution';
    return this.now < this.revealUntil ? 'reveal' : 'reasoning';
  }

  private get normalDeadline() {
    if (this.normalExpired) return Infinity;
    const declaration = this.declarationsCompletedAt === null;
    const limit = this.config.normal[declaration ? 'declarationLimitMs' : 'executionLimitMs'];
    return limit === null ? Infinity : (declaration ? this.started : this.executionStarted!) + limit;
  }

  get view() {
    const last = this.turns.at(-1);
    const phase = this.phase;
    const normal = this.pace === 'normal';
    const inputPhase = phase === 'declaration' || phase === 'execution';
    const submitted = phase === 'declaration' ? this.declarations : this.executions;
    const inputLocked = !inputPhase || Boolean(normal ? submitted[0] : this.executions[0]);
    const visibleDeclarations = normal && this.declarationsCompletedAt === null ? [null, null] : this.declarations;
    const firstExecution = this.executions[0] ?? this.executions[1];
    const executionDisplayDeadline = this.cpuExecution
      ? Math.min(this.executionDeadline, this.declarationsCompletedAt === null ? this.declarationDeadline : Infinity)
      : this.declarationDeadline;
    const deadline = normal && inputPhase ? this.normalDeadline : phase === 'declaration'
      ? this.declarationDeadline : phase === 'execution' ? executionDisplayDeadline : this.effectDeadline ?? this.now;
    const inputStart = phase !== 'execution' ? this.started : normal ? this.executionStarted!
      : firstExecution?.at ?? this.declarationsCompletedAt ?? this.declarations[0]?.at ?? this.started;
    return {
      phase, turn: this.turn, maxTurn: turnLimit(this.config, this.options.rule),
      time: this.now, remaining: Math.max(0, deadline - this.now),
      inputWindow: deadline - inputStart,
      selection: this.selection, maxHP: this.config.character.maxHP, maxAHP: this.config.weapon.maxAHP,
      picked: this.executions.map(Boolean),
      declarations: visibleDeclarations.map(move => move?.command ?? null),
      confirmed: submitted.map(Boolean), inputLocked,
      expired: normal && this.normalExpired,
      pace: this.pace, multipliers: { ...this.config.character.multipliers },
      thinkingUI: { ...this.config.thinkingUI,
        rotationDurationMs: this.options.reducedMotion ? 0 : this.config.thinkingUI.rotationDurationMs },
      reasoningElapsed: Math.max(0, this.now - this.revealUntil),
      completedTurns: this.completedTurnCount,
      historyDisplayCount: this.config.rules.historyDisplayCount,
      fighters: this.fighters.map(fighter => ({ ...fighter })),
      outcome: this.outcome, result: phase === 'effect' || phase === 'result' ? last : null,
      cpuHistory: !this.triangleUI && this.config.rules.historyDisplayCount > 0
        ? (normal ? this.completedTurns : this.turns).flatMap(turn => turn.executions[1]
          ? [turn.executions[1].command] : []).slice(-this.config.rules.historyDisplayCount) : [],
    };
  }

  private get completedTurnCount() {
    return this.turns.length - Number(this.effectDeadline !== null && !this.outcome);
  }

  get completedTurns(): readonly TurnLog[] {
    return this.turns.slice(0, this.completedTurnCount);
  }

  exportLog(interrupted = false, wallTimeMs = this.now) {
    return structuredClone({
      stage: 1, logVersion: 2, options: this.options, parameters: this.config, activeTimeMs: this.now, wallTimeMs,
      interrupted, outcome: this.outcome, turns: this.turns,
    });
  }

  advance(at: number, input: Input = {}) {
    if (!Number.isFinite(at) || at < this.now) throw new Error('戦闘時刻は単調増加にしてください。');
    if (this.pace === 'normal') {
      this.advanceNormal(at, input);
      return;
    }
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

  private advanceNormal(at: number, input: Input) {
    const phase = this.phase;
    const turn = this.turn;
    this.drainNormal(at, false);
    if (this.outcome) return;
    this.now = at;
    if (turn === this.turn && phase === this.phase) {
      if (input.skip && (phase === 'reveal' || phase === 'reasoning')) {
        this.animationUntil = at;
      } else if (phase === 'declaration' || phase === 'execution') {
        const submissions = phase === 'declaration' ? this.declarations : this.executions;
        if (!submissions[0]) {
          if (input.selection) this.selection = input.selection;
          if (input.confirm && this.selection) {
            submissions[0] = { command: this.selection, at };
            this.selection = null;
          }
        }
      }
    }
    this.drainNormal(at, true);
  }

  private drainNormal(target: number, inclusive: boolean) {
    const reached = (time: number) => inclusive ? time <= target : time < target;
    while (!this.outcome) {
      if (this.effectDeadline !== null) {
        if (!reached(this.effectDeadline)) return;
        this.now = this.effectDeadline;
        this.finishEffect();
        continue;
      }
      if (this.declarationsCompletedAt !== null && this.executionStarted === null) {
        if (!reached(this.animationUntil)) return;
        this.now = this.animationUntil;
        this.executionStarted = this.now;
        this.cpuExecution = planCpu(this.options.cpu, 'execution', this.now, this.config, this.random);
        continue;
      }
      const declaration = this.declarationsCompletedAt === null;
      const phase = declaration ? 'declaration' : 'execution';
      const submissions = declaration ? this.declarations : this.executions;
      const cpu = declaration ? this.cpuDeclaration : this.cpuExecution!;
      const deadline = this.normalDeadline;
      const next = Math.min(
        submissions[1] ? Infinity : cpu.at,
        deadline,
        submissions[0] && submissions[1] ? Math.max(submissions[0].at, submissions[1].at) : Infinity,
      );
      if (!reached(next)) return;
      this.now = next;
      if (!submissions[1] && cpu.at <= next) submissions[1] = cpu;
      if (next === deadline) {
        this.normalExpired = true;
        if (!submissions[1]) {
          this.deadlineReached[phase][1] = true;
          submissions[1] = { command: cpu.command, at: next };
        }
        if (!submissions[0]) {
          this.deadlineReached[phase][0] = true;
          if (this.selection) submissions[0] = { command: this.selection, at: next };
          this.selection = null;
        }
      }
      if (!submissions[0] || !submissions[1]) continue;
      const completedAt = Math.max(submissions[0].at, submissions[1].at);
      if (!declaration) {
        this.resolve(completedAt);
        continue;
      }
      const ui = this.config.thinkingUI;
      const animate = this.triangleUI && !this.options.reducedMotion;
      const rotates = submissions.some(move => move && isAttack(move.command));
      const hasChain = animate && ui.reasoningEnabled && ui.reasoningStepMs > 0 && isAttack(submissions[1].command);
      this.declarationsCompletedAt = completedAt;
      this.revealUntil = completedAt + (animate ? (rotates ? ui.rotationDurationMs : 0) + ui.declarationHighlightMs : 0);
      this.animationUntil = this.revealUntil + (hasChain ? ui.reasoningStepMs * 3 + ui.highlightFadeMs : 0);
      this.normalExpired = false;
    }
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
      if (next === playerDeclarationAt) {
        this.deadlineReached.declaration[0] = true;
        this.submitDeclaration(0, { command: this.selection ?? this.config.rules.defaultDeclaration, at: next });
      }
      else if (next === cpuDeclarationAt) {
        this.deadlineReached.declaration[1] = this.cpuDeclaration.at > next;
        this.submitDeclaration(1, { command: this.cpuDeclaration.command, at: next });
      }
      else if (next === cpuExecutionAt && this.cpuExecution) this.execute(1, this.cpuExecution);
      else if (!this.executions.some(Boolean) && this.cpuExecution) {
        this.deadlineReached.execution[1] = true;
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
    const normal = this.pace === 'normal';
    const verdict = resolveTurn([player.command, cpu.command], this.executions, this.config, this.random, {}, !normal);
    const before = this.fighters;
    this.fighters = applyVerdict(before, verdict);
    const declarationEnd = Math.max(player.at, cpu.at);
    const executionStart = this.executionStarted ?? Math.min(player.at, cpu.at);
    const [left, right] = this.executions;
    if (verdict.kind === 'timeout') this.deadlineReached.execution[left ? 1 : 0] = true;
    this.turns.push({
      turn: this.turn, declarations: [player, cpu], executions: this.executions, verdict, fighters: this.fighters,
      durationMs: { declaration: declarationEnd - this.started, execution: at - executionStart,
        thinking: normal ? executionStart - declarationEnd : 0, effect: this.config.rules.effectDurationMs },
      inputMs: { declaration: [player.at - this.started, cpu.at - this.started],
        execution: [left ? left.at - (this.executionStarted ?? player.at) : null,
          right ? right.at - (this.executionStarted ?? cpu.at) : null] },
      deadlineReached: this.deadlineReached,
      declarationMatches: [left ? player.command === left.command : null, right ? cpu.command === right.command : null],
      changes: [0, 1].map(side => ({ hp: this.fighters[side].hp - before[side].hp,
        ahp: this.fighters[side].ahp - before[side].ahp, points: this.fighters[side].points - before[side].points })) as Pair<Fighter>,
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
    this.executionStarted = null;
    this.normalExpired = false;
    this.deadlineReached = { declaration: [false, false], execution: [false, false] };
    this.selection = null;
    this.declarations = [null, null];
    this.executions = [null, null];
    this.cpuDeclaration = planCpu(this.options.cpu, 'declaration', this.now, this.config, this.random);
    this.cpuExecution = null;
  }
}

export type BattleView = Battle['view'];
