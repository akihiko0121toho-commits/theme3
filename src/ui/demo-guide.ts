import type { BattleView } from '../battle/controller.ts';

export function demoGuide(view: BattleView) {
  switch (view.phase) {
    case 'declaration':
      if (view.inputLocked) return { focus: '', text: '相手の宣言を待つ。双方が決めると同時に公開されます。' };
      return view.selection
        ? { focus: 'confirm', text: '中央の「決定」で宣言。宣言は相手にも見える予告です。' }
        : { focus: 'command', text: '左の三角形か足元のボタンで、予告する手を選んでください。' };
    case 'reveal':
    case 'reasoning':
      return { focus: '', text: '右側に相手の宣言が公開されました。' };
    case 'execution':
      if (view.inputLocked) return { focus: '', text: '相手も実行する手を決めると、結果が出ます。' };
      return view.selection
        ? { focus: 'confirm', text: '中央の「決定」で、実際に出す手を確定します。' }
        : { focus: 'command', text: '相手の宣言を見て、実際に出す手を選ぶ。宣言と違う手も出せます。' };
    default:
      return null;
  }
}
