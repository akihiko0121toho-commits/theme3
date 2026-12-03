import type { Attack, Command } from '../battle/types.ts';

export type Action = Command | 'CONFIRM' | 'PAUSE';

export const parameters = {
  // ===== 試合ルール・時間 =====
  rules: {
    targetBattleSeconds: 30, // 目標秒数。評価用の表示・記録に使う
    standardMaxTurns: 10, // 確定。標準のターン上限
    koMaxTurns: null as number | null, // 暫定。nullは無制限。数値の上限に達すると引き分け
    koWeaponBreakEndsMatch: true, // 暫定。KO系でAHP0を敗北にする
    pointsPerWin: 1, // 暫定。判定勝利で得る点数
    declarationLimitMs: 5000, // 暫定。宣言受付のミリ秒。延ばすと選びやすい
    firstInputLimitMs: 5000, // 暫定。最初の実行を待つ最長ミリ秒
    secondInputGraceMs: 1300, // 暫定。先手確定後の後手猶予ミリ秒
    effectDurationMs: 700, // 暫定。結果演出のミリ秒
    defaultDeclaration: 'GRD' as Command, // 暫定。宣言を未選択で時間切れにした時の手
    historyDisplayCount: 5, // 仮。画面に表示するCPUの直近履歴件数。0で非表示
  },
  // ===== 通常戦闘・思考時間 =====
  normal: {
    declarationLimitMs: null as number | null, // 仮。宣言受付（ms）。nullは無制限。大きいほど長く考えられる
    executionLimitMs: null as number | null, // 仮。実行受付（ms）。nullは無制限。公開・択演出は時間に含めない
  },
  // ===== 思考支援UI・演出 =====
  thinkingUI: {
    enabled: true, // 仮。通常戦闘で三角形UIを初期表示する
    rotationDurationMs: 300, // 仮。回転時間（ms）。増やすとゆっくり回る
    declarationHighlightMs: 250, // 仮。宣言強調時間（ms）。増やすと長く点灯する
    reasoningEnabled: true, // 仮。相手側の択展開を有効にする
    reasoningStepMs: 350, // 仮。各択の強調時間（ms）。増やすと一手ずつ追いやすい
    highlightFadeMs: 200, // 仮。発光が消えるまでの時間（ms）
    showMultiplierRank: true, // 仮。実倍率の順位をリングで区別する
    showDeclarationMatchRate: true, // 仮。宣言一致率と件数を表示する
    showCommandUsageRate: true, // 仮。実行したコマンドの使用率を表示する
    historyWindowTurns: null as number | null, // 仮。集計する直近ターン数。nullは試合全体
    resetRotationEachTurn: true, // 仮。ターン開始時に初期の向きに戻す
  },
  commandMultipliersEnabled: true, // 仮。通常戦闘で倍率差を初期適用する。無効なら全手1.0
  // ===== キャラクター・武器 =====
  character: {
    maxHP: 100, // 暫定。初期・最大HP。増やすとKOしにくい
    multipliers: { ATT: 1.5, FNT: 1, CNT: 0.8 } satisfies Record<Attack, number>, // 仮。攻撃・虚撃・反撃のHPダメージ倍率。大きいほど同条件のHPダメージが増える
    criticalRate: 0.10, // 暫定。ダメージイベントごとの会心確率
  },
  weapon: {
    maxAHP: 60, // 暫定。初期・最大AHP。増やすと武器破壊しにくい
    baseAttack: 20, // 暫定。補正前の攻撃力
  },
  // ===== ダメージ・先手・宣言 =====
  damage: {
    weaponDamageMultiplier: 0.5, // 原構想。AHPダメージに掛ける基本攻撃力の倍率
    hpCriticalMultiplier: 2, // 原構想。HP会心のダメージ倍率
    ahpCriticalMultiplier: 2, // 暫定の既定値。AHP会心倍率（比較例は4）
    declarationBonus: 0.20, // 暫定。宣言一致で勝った攻撃の加算率
    maxFirstBonus: 0.40, // 暫定。先手の攻撃増加・敗北時軽減の最大率
    firstBonusOnClash: false, // 暫定。相打ちで先手側の与ダメージ増加を試す
    declarationBonusOnClash: false, // 暫定。相打ちに宣言一致補正を適用する
    firstBonusOnGuard: false, // 暫定。ガード時に先手敗北側の被ダメージ軽減を適用する
    declarationBonusOnGuard: false, // 暫定。ガードに当たった攻撃に宣言一致補正を適用する
  },
  // ===== 防御 =====
  defense: {
    stepBaseChance: 0.80, // 暫定。第1段階のステップ成功率。連続ペナルティ・リーチは後続段階
    stepMinChance: 0.05, // 暫定。ステップ成功率の下限
    stepMaxChance: 0.95, // 暫定。ステップ成功率の上限
  },
  // ===== ランダム／固定手CPU =====
  cpu: {
    declarationDelayMs: [5000, 5000] as [number, number], // 暫定。宣言思考のミリ秒範囲。同値で固定
    executionDelayMs: [5000, 5000] as [number, number], // 暫定。実行思考のミリ秒範囲。同値で固定
  },
  // ===== 入力 =====
  input: {
    keyboard: { ATT: 'KeyA', FNT: 'KeyS', CNT: 'KeyD', STP: 'KeyF', GRD: 'KeyG', CONFIRM: 'Space', PAUSE: 'Escape' } satisfies Record<Action, string>, // 暫定。KeyboardEvent.code
    gamepad: { ATT: 2, FNT: 1, CNT: 3, STP: 4, GRD: 5, CONFIRM: 0, PAUSE: 9 } satisfies Record<Action, number>, // 暫定。標準マッピングのボタン番号
    triggerThreshold: 0.5, // 暫定。アナログボタンの押下判定値。高いほど深く押す
  },
  // ===== 再現 =====
  defaultSeed: 12345, // 暫定。既定の乱数シード。変更するとCPUの手と抽選列が変わる
};

export type Parameters = typeof parameters;
