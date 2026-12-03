import { executionCommands, isSkill, type Command } from './types.ts';
import type { TurnLog } from './controller.ts';

export function cpuTendencies(completed: readonly TurnLog[], window: number | null, visible: number) {
  const sample = window === null ? completed : completed.slice(-window);
  const counts = Object.fromEntries(executionCommands.map(command => [command, 0])) as Record<Command, number>;
  let matches = 0;
  let compared = 0;
  let total = 0;
  for (const turn of sample) {
    const execution = turn.executions[1];
    if (!execution || turn.deadlineReached.execution[1]) continue;
    counts[execution.command] += 1;
    total += 1;
    if (turn.deadlineReached.declaration[1] || isSkill(execution.command)) continue;
    compared += 1;
    if (turn.declarations[1].command === execution.command) matches += 1;
  }
  return { counts, total, matches, compared, history: visible ? completed.slice(-visible).map(turn => ({
    turn: turn.turn,
    declaration: turn.declarations[1].command,
    execution: turn.executions[1]?.command ?? null,
    expired: turn.deadlineReached.declaration[1] || turn.deadlineReached.execution[1],
  })) : [] };
}
