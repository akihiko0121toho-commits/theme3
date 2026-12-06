import type { Attack, BasicCommand, Command, Element } from '../battle/types.ts';

export type Action = BasicCommand | 'SKILL' | 'CONFIRM' | 'PAUSE';

export const attackDirections = ['UP', 'LEFT', 'RIGHT'] as const;
type PadAction = Exclude<Action, Attack> | typeof attackDirections[number];

export const parameters = {
  // ===== 試合ルール・時間 =====
  rules: {
    targetBattleSeconds: 30, // 目標秒数。評価用の表示・記録に使う
    standardMaxTurns: 10, // 標準のターン上限
    koMaxTurns: null as number | null, // 暫定。nullは無制限。数値の上限に達すると引き分け
    koWeaponBreakEndsMatch: true, // 暫定。KO系でAHP0を敗北にする
    pointsPerWin: 1, // 暫定。判定勝利で得る点数
    declarationLimitMs: 5000, // 暫定。宣言受付のミリ秒。延ばすと選びやすい
    firstInputLimitMs: 5000, // 暫定。最初の実行を待つ最長ミリ秒
    secondInputGraceMs: 1300, // 暫定。先手確定後の後手猶予ミリ秒
    effectDurationMs: 700, // 暫定。結果演出のミリ秒
    defaultDeclaration: 'GRD' as BasicCommand, // 暫定。宣言を未選択で時間切れにした時の手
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
    rouletteEnabled: true, // 通常戦闘の宣言公開で3周してから止める。falseで短い回転
    rouletteDurationMs: 1500, // ルーレットの回転時間（ms）。大きくするとゆっくり回る
    phaseBannerMs: 800, // 宣言・実行の開始表示時間（ms）。0で非表示
    declarationHighlightMs: 500, // 仮。宣言強調時間（ms）。増やすと長く点灯する
    reasoningEnabled: true, // 仮。双方の攻撃宣言に対する択の発光を有効にする
    reasoningStepMs: 700, // 仮。各択の強調時間（ms）。増やすと一手ずつ追いやすい
    highlightFadeMs: 300, // 仮。発光が消えるまでの時間（ms）
    showMultiplierRank: true, // 仮。実倍率の順位をリングで区別する
    showDeclarationMatchRate: true, // 仮。宣言一致率と件数を表示する
    showCommandUsageRate: true, // 仮。実行したコマンドの使用率を表示する
    historyWindowTurns: null as number | null, // 仮。集計する直近ターン数。nullは試合全体
    showOpponentInputHints: true, // 確定。相手側の円に自分の操作キーを表示
    resetRotationEachTurn: true, // 仮。ターン開始時に初期の向きに戻す
  },
  commandMultipliersEnabled: true, // 仮。通常戦闘で倍率差を初期適用する。無効なら全手1.0
  // ===== キャラクター・武器 =====
  character: {
    initialElement: 'water' as Element, // 初期五行属性。双方同じ値から始める
    expansion: 'outward' as 'outward' | 'inward', // 仮。拡旋の拡収属性
    rotation: 'left' as 'left' | 'right', // 仮。拡旋の回転属性
    maxStamina: 100, // 仮。初期・最大スタミナ。消費20なら連続攻撃5回で0
    maxHP: 100, // 暫定。初期・最大HP。増やすとKOしにくい
    multipliers: { ATT: 1.25, FNT: 1, CNT: 0.75 } satisfies Record<Attack, number>, // 仮。攻撃・虚撃・反撃のHPダメージ倍率。大きいほど同条件のHPダメージが増える
    criticalRate: 0.20, // 暫定。ダメージイベントごとの会心確率
  },
  weapon: {
    maxAHP: 100, // 暫定。初期・最大AHP。増やすと武器破壊しにくい
    baseAttack: 20, // 暫定。補正前の攻撃力
    reach: 80, // 暫定。剣のリーチ（0以上のポイント）。高いほど相手のステップ成功率が下がる
  },
  // ===== スタミナ・チェイン =====
  stamina: {
    enabled: true, // 仮。スタミナ消費と攻撃制限を有効にする
    attackCost: 25, // 仮。攻撃実行1回の消費。最大100で5回連続攻撃できる
    defenseRecovery: 100, // 仮。防御実行1回の回復。増やすと続けて攻撃しやすい
    zeroStaminaLockTurns: 1, // 仮。0に到達した後、攻撃を禁止するターン数
    chainEnabled: true, // 仮。連続攻撃によるダメージ補正を有効にする
    chainBonusPerExtraAttack: 0.10, // 仮。2連続目から1回につき加算する補正率
  },
  // ===== ダメージ・先手・宣言 =====
  damage: {
    chainBonusOnAHP: false, // 仮。武器耐久ダメージにもチェイン補正を適用する
    weaponDamageMultiplier: 0.5, // 原構想。AHPダメージに掛ける基本攻撃力の倍率
    hpCriticalMultiplier: 2, // 原構想。HP会心のダメージ倍率
    ahpCriticalMultiplier: 4, // 暫定の既定値。AHP会心倍率（比較例は4）
    declarationBonus: 0.20, // 暫定。宣言一致で勝った攻撃の加算率
    maxFirstBonus: 0.40, // 暫定。先手の攻撃増加・敗北時軽減の最大率
    firstBonusOnClash: false, // 暫定。相打ちで先手側の与ダメージ増加を試す
    declarationBonusOnClash: false, // 暫定。相打ちに宣言一致補正を適用する
    firstBonusOnGuard: false, // 暫定。ガード時に先手敗北側の被ダメージ軽減を適用する
    declarationBonusOnGuard: false, // 暫定。ガードに当たった攻撃に宣言一致補正を適用する
  },
  // ===== 防御 =====
  defense: {
    reachPenaltyPerPoint: 0.0025, // 暫定。リーチ1ポイントあたりの成功率低下幅。0.0025は0.25パーセントポイント
    stepMinChance: 0.05, // 暫定。ステップ成功率の下限
    stepMaxChance: 0.95, // 暫定。ステップ成功率の上限
  },
  // ===== 陰陽展開・五行転回 =====
  skills: {
    deploymentUses: 1, // 確定の初期値。1試合で成功できる展開の回数
    deploymentTurns: 3, // 確定の初期値。チャージ成功の次ターンから数える
    rotationUsesPerDeployment: 1, // 確定の初期値。1回の展開中に使える転回の回数
    deploymentReachMultiplier: 1.5, // 仮。展開中のリーチ倍率
    deploymentCriticalBonus: 0.20, // 仮。展開中の会心率加算（0.20は20ポイント）
    rotationAttackMultipliers: [1, 1.5, 2], // 展開ターン順の転回基本攻撃力倍率。2ターン目は仮
  },
  elements: {
    enabled: true, // 属性変化と属性相性を適用する
    advantageMultiplier: 1.25, // 仮。有利属性に対するHPダメージ倍率
    disadvantageMultiplier: 0.8, // 仮。不利属性に対するHPダメージ倍率
    neutralMultiplier: 1, // 仮。同属性・その他のHPダメージ倍率
    rotationOrder: ['water', 'metal', 'earth', 'fire', 'wood'] as Element[], // 確定。五行転回で次に移る順
    advantageOrder: ['water', 'fire', 'metal', 'wood', 'earth'] as Element[], // 確定。次の属性に対して有利になる順
  },
  expansionRotation: {
    enabled: false, // 仮。拡旋相性の補正を有効にする
    attackUpFactor: 1, // 仮。攻撃力上昇側の倍率。1は中立
    attackDownFactor: 1, // 仮。攻撃力低下側の倍率。1は中立
    criticalUpBonus: 0, // 仮。会心率上昇側の加算値。0は中立
    criticalDownPenalty: 0, // 仮。会心率低下側の減算値。0は中立
  },
  // ===== NPC思考（仮値。時間を増やすと反応や確定が遅くなる） =====
  cpu: {
    declarationDelayMs: [300, 300] as [number, number], // 暫定。宣言思考のミリ秒範囲。同値で固定
    executionDelayMs: [300, 300] as [number, number], // 暫定。実行思考のミリ秒範囲。同値で固定
    baseWeights: { ATT: 24, FNT: 24, CNT: 24, STP: 12, GRD: 12, DEP: 4, ROT: 0 } satisfies Record<Command, number>, // 補正前の抽選重み
    historyWindow: 5, // 行動の偏りを見る直近の完了ターン数
    credibilitySamples: 5, // 信用度の計算を始めるために必要な有効ペア数
    initialCredibility: 0.6, // 履歴が足りない場合の宣言信用度（0〜1）
    declarationCounterBonus: 30, // 公開宣言に勝つ手への加算値。信用度を掛ける
    repeatedAttackCount: 3, // 攻撃・防御の偏りと判定する回数
    repeatCounterBonus: 18, // 多用された攻撃に勝つ手への加算値
    defenseHistoryWindow: 5, // 防御傾向を見る直近の完了ターン数
    repeatedDefenseCount: 3, // 展開を狙うステップとガードの合計回数
    defenseDeploymentBonus: 24, // 防御系が多い相手に対する展開への加算値
    ownDeclarationBonus: 20, // 実行時の自身の宣言への加算値
    lowStaminaRate: 0.30, // スタミナ節約を始める残量比率（0〜1）
    lowStaminaAttackFactor: 0.4, // スタミナ節約時の攻撃重みの倍率
    lowStaminaDefenseBonus: 15, // スタミナ節約時に防御系の各手に足す値
    lowAHP: 0.25, // ガードを控える武器耐久の残量比率（0〜1）
    lowAHPGuardFactor: 0.15, // 耐久が少ない場合のガード重みの倍率
    rotationChance: [0.15, 0.30, 0.75], // 展開中の各ターンの任意転回率（強制転回は戦闘ルールに従う）
    defenseFloor: [0.20, 0.35, 0.60], // 相手の展開中に確保する、転回を除く防御系の確率
  },
  // ===== 判定演出（仮値。大きくすると動作・表示を強調） =====
  resultEffects: {
    enabled: true, // 追加の判定演出を表示
    hitRecoilPx: 36, // HP被弾時の後退（CSS px）
    hitRecoilDeg: 12, // のけぞり角度（度）
    hitRecoilMs: 500, // のけぞり時間（ms）
    impactEffectMs: 300, // 斬撃・武器の火花の時間（ms）
    dodgeOffsetPx: 50, // 回避の移動距離（CSS px）
    dodgeEffectMs: 500, // 回避の時間（ms）
    pointDisplayMs: 1000, // 得点表示の時間（ms）
    damageBlinkMs: 440, // 被弾した人物・剣の点滅時間（ms）
    criticalHitStopMs: 100, // 会心時に動作を一時停止する時間（ms）。0で停止なし
    criticalFlashMs: 160, // 会心時の白フラッシュの時間（ms）。0で発光なし
    criticalEffectScale: 3.0, // 会心時のエフェクトの拡大倍率
  },
  // ===== ダメージ表示 =====
  damageMeterDurationMs: 3000, // HP・AHPゲージの減少演出（ms）。大きくすると減り方が遅くなる。0は即時表示
  // ===== 入力 =====
  input: {
    keyboard: { ATT: 'KeyA', FNT: 'KeyS', CNT: 'KeyD', STP: 'KeyF', GRD: 'KeyG', SKILL: 'KeyH', CONFIRM: 'Space', PAUSE: 'Escape' } satisfies Record<Action, string>, // 暫定。KeyboardEvent.code
    gamepad: { UP: 12, LEFT: 14, RIGHT: 15, STP: 4, GRD: 5, SKILL: 6, CONFIRM: 0, PAUSE: 9 } satisfies Record<PadAction, number>, // 標準ボタン番号。十字キーの方向は攻撃系の表示位置に対応
    triggerThreshold: 0.5, // 暫定。アナログボタンの押下判定値。高いほど深く押す
  },
  // ===== 再現 =====
  defaultSeed: 12345, // 暫定。既定の乱数シード。変更するとCPUの手と抽選列が変わる
};

export type Parameters = typeof parameters;
