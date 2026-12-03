import type { Element } from '../battle/types.ts';
import type { SkillEvent } from '../battle/skills.ts';

export const elementNames: Record<Element, string> = { water: '水', metal: '金', earth: '土', fire: '火', wood: '木' };
export const skillEventLabels: Record<Exclude<SkillEvent, null>, string> = {
  deployed: '陰陽展開成功', interrupted: 'チャージ中断', rotated: '五行転回', 'timed-out': '時間切れでスキル不発',
};
