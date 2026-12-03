import type { Parameters } from '../config/parameters.ts';
import { commands, type Command, type Submission } from '../battle/types.ts';

export type Cpu = { kind: 'random' } | { kind: 'fixed'; declaration: Command; execution: Command };

export function planCpu(cpu: Cpu, phase: 'declaration' | 'execution', at: number, config: Parameters, random: () => number): Submission {
  const [min, max] = config.cpu[phase === 'declaration' ? 'declarationDelayMs' : 'executionDelayMs'];
  const command = cpu.kind === 'fixed' ? cpu[phase] : commands[Math.floor(random() * commands.length)];
  return { command, at: at + min + (min === max ? 0 : random() * (max - min)) };
}
