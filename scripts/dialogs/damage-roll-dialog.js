/* global game, foundry, Hooks, Roll, ChatMessage, ui, $ */

/**
 * 공격 판정 후 데미지 롤 — ApplicationV2 / DialogV2 관용.
 * 적용값(판정·시트)은 고정 표시, 수정 칸은 그 값에 가감(능력/기능 판정 다이얼로그와 동일 패턴).
 * 열기 전에 사용자 대상(`game.user.targets`)이 비어 있으면 안 됨 — 공격 판정·판정 종류 선택과 동일.
 * 데미지 롤·명중 실패 확정 시 해당 액터에 `afterDamageRoll` disable 훅(`DX3rdDisableHooks.runForActor`).
 * 채팅: 시트 아이템 출력과 동일하게 `user: game.user.id`, `speaker: { ...getSpeaker({ actor }), token: null }`. 데미지 `toMessage`는 판정 롤(`dx3rd-fvtt-sheet-roll`)과 동일 `speaker`·`flavor`·플래그 패턴.
 */
(function () {
  const SYSTEM_ID = "dx3rd-fvtt";
  const FLAG_SCOPE = "dx3rd-fvtt";
  const { ApplicationV2, HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;

  /**
   * 무기/비클 공격력 등 "가산 수식" 평가 — `DX3rdActorUtils.evalItemAddFormula`와 동일 규칙(로컬 구현).
   * @param {foundry.documents.Actor} actor
   * @param {foundry.documents.Item} item
   * @param {unknown} formula
   * @returns {number}
   */
  function evalItemAddFormulaLocal(actor, item, formula) {
    let f = String(formula ?? "").trim();
    if (!f) return 0;
    const u = window.DX3rdActorUtils;
    const sub = u?.substituteItemFormulaBracketTokens;
    const evaluate = u?.evaluateSubstitutedItemFormula;
    if (typeof sub === "function" && typeof evaluate === "function") {
      f = sub(f, { actor, item, formulaSnap: null }).trim();
      return evaluate(actor, item, f);
    }
    const n = Number(f);
    if (Number.isFinite(n)) return n;
    try {
      const rollData =
        typeof actor?.getRollData === "function"
          ? actor.getRollData()
          : { actor: actor?.system ?? {}, system: actor?.system ?? {}, item: item?.system ?? {} };
      rollData.actor ??= actor?.system ?? {};
      rollData.system ??= actor?.system ?? {};
      rollData.item ??= item?.system ?? {};
      const r = Roll.create(f, rollData);
      const evaluated = typeof r.evaluateSync === "function" ? r.evaluateSync() : r.evaluate();
      const total = Number(evaluated?.total);
      return Number.isFinite(total) ? total : 0;
    } catch (_e) {
      return 0;
    }
  }

  /**
   * @param {unknown} n
   * @returns {string}
   */
  function formatBaseCellDisplay(n) {
    if (n === "" || n === null || n === undefined) return "";
    const num = Number(n);
    if (Number.isFinite(num)) return String(num);
    const s = String(n).trim();
    return s || "";
  }

  /**
   * @param {HTMLInputElement | null} el
   * @returns {number}
   */
  function readAdjustInput(el) {
    if (!(el instanceof HTMLInputElement)) return 0;
    const raw = String(el.value ?? "").trim();
    if (raw === "") return 0;
    const n = Number(raw);
    return Number.isFinite(n) ? Math.trunc(n) : 0;
  }

  /**
   * @param {number} addN
   * @returns {string}
   */
  function formatD10ModifierPart(addN) {
    const t = Math.trunc(addN);
    if (t === 0) return "";
    return t > 0 ? `+${t}` : `${t}`;
  }

  /**
   * 아이템명에 `|` 가 있으면 그 앞만 표시(뒤는 생략).
   * @param {string} name
   * @returns {string}
   */
  function itemNameBeforeFirstPipe(name) {
    const s = String(name ?? "").trim();
    if (!s) return "";
    const i = s.indexOf("|");
    return (i >= 0 ? s.slice(0, i) : s).trim();
  }

  const TARGET_NAME_FALLBACK = "";

  /**
   * @param {number} pen
   * @returns {string}
   */
  function formatPenetrateChatDisplay(pen) {
    return String(Math.trunc(Number(pen) || 0));
  }

  /**
   * 현재 사용자 타겟 토큰 표시 이름(복수면 `, ` 연결) — 공격 판정 채팅과 동일 규칙.
   * @returns {string}
   */
  function currentUserTargetNamesDisplay() {
    try {
      const targets = game.user?.targets;
      if (!targets || targets.size === 0) return TARGET_NAME_FALLBACK;
      const names = [];
      for (const token of targets) {
        const nm = token?.name ?? token?.document?.name;
        const s = nm != null ? String(nm).trim() : "";
        if (s) names.push(s);
      }
      return names.length ? names.join(", ") : TARGET_NAME_FALLBACK;
    } catch {
      return TARGET_NAME_FALLBACK;
    }
  }

  /** @see docs/dx3rd-fvtt-disable-hooks.md — `timingValue` `afterDamageRoll` */
  const DISABLE_TIMING_AFTER_DAMAGE_ROLL = "afterDamageRoll";

  /**
   * 데미지 롤 다이얼로그에서 굴림·명중 실패 확정 시, 해당 액터 임베디드 아이템 해제 타이밍 처리.
   * @param {foundry.documents.Actor} actor
   */
  async function runAfterDamageRollDisableHook(actor) {
    const H = window.DX3rdDisableHooks;
    if (!actor || typeof H?.runForActor !== "function") return;
    try {
      await H.runForActor(actor, DISABLE_TIMING_AFTER_DAMAGE_ROLL);
    } catch (err) {
      console.error(err);
    }
  }

  /**
   * 명중 실패 채팅 HTML (다이얼로그/채팅 버튼 공통).
   * @param {foundry.documents.Actor} actor
   * @param {{ message?: ChatMessage, attackKind: string }} ctx
   * @returns {string}
   */
  function buildDamageRollMissChatSummaryHtml(actor, ctx) {
    const message = ctx?.message;
    const flags = message?.flags?.[FLAG_SCOPE];
    const attackKindRaw = String(ctx?.attackKind ?? "").trim();
    const attackKind =
      attackKindRaw === "ranged" ? "ranged" : attackKindRaw === "melee" ? "melee" : attackKindRaw === "spell" ? "spell" : "";

    const fb = game.i18n.localize("Dialogs.DamageRoll.SummaryItemFallback");
    let itemName = fb;
    const sid = String(flags?.sheetSourceItemId ?? "").trim();
    const wid = String(flags?.sheetWeaponItemId ?? "").trim();
    if (actor?.items?.get) {
      const preferId = sid || wid;
      if (preferId) {
        const it = actor.items.get(preferId);
        const cut = itemNameBeforeFirstPipe(String(it?.name ?? ""));
        if (cut) itemName = cut;
      }
    }

    const attackType =
      attackKind === "ranged"
        ? game.i18n.localize("DX3rd.CommonData.AttackRanged")
        : attackKind === "melee"
          ? game.i18n.localize("DX3rd.CommonData.AttackMelee")
          : attackKind === "spell"
            ? game.i18n.localize("DX3rd.Spells.AttackSpell")
            : "";

    const esc = foundry.utils.escapeHTML;
    const missLabel = esc(game.i18n.localize("Dialogs.DamageRoll.MissAnnounce"));
    const head = `${esc(itemName)} | ${esc(attackType)}`;
    return `<div class="dx3rd-roll-damage-summary"><div class="dx3rd-roll-damage-summary__line"><span class="dx3rd-roll-damage-summary__text">${head}<span class="dx3rd-damage-miss-label">${missLabel}</span></span></div></div>`;
  }

  class DX3rdDamageRollDialog extends HandlebarsApplicationMixin(ApplicationV2) {
    static DEFAULT_OPTIONS = {
      id: "dx3rd-fvtt-damage-roll-dialog",
      classes: ["dx3rd-fvtt", "dialog", "damage-roll-dialog"],
      position: { width: 560, height: "auto" },
      window: {
        resizable: true,
        contentClasses: ["standard-form"]
      },
      actions: {}
    };

    static PARTS = {
      content: {
        root: true,
        template: `systems/${SYSTEM_ID}/templates/dialogs/damage-roll-dialog.hbs`
      }
    };

    /**
     * @param {object} options
     * @param {foundry.documents.Actor} options.document
     * @param {string} [options.attackKind]
     * @param {string} [options.rollKind]
     * @param {string} [options.rollId]
     * @param {number} [options.achievementDefault]
     * @param {number} [options.attackPowerDefault]
     * @param {number} [options.damageDiceExtraDefault]
     * @param {number} [options.penetrateDefault]
     * @param {string} [options.weaponItemId] 공격 메시지 플래그의 대표 무기 id — 채팅 요약 첫 칸에 아이템명
     * @param {string[]} [options.weaponItemIds] 이번 공격에서 실제 사용한 무기/비클 id 배열
     * @param {string} [options.useId] 공격 사용 인스턴스 id
     * @param {string[]} [options.hitTargetActorIds] 데미지 다이얼로그를 연 시점에 확정한 명중 대상 actor id 배열
   * @param {boolean} [options.ignoreGuardDefault]
   * @param {boolean} [options.ignoreArmorDefault]
   * @param {boolean} [options.ignoreReduceDefault]
     */
    constructor(options = {}) {
      const actor = options.document;
      const title = game.i18n.format("Dialogs.DamageRoll.WindowTitle", {
        actor: actor?.name ?? ""
      });
      super({
        document: options.document,
        window: { title }
      });
      this.attackKind = String(options.attackKind ?? "").trim();
      this.rollKind = String(options.rollKind ?? "").trim();
      this.rollId = String(options.rollId ?? "").trim();
      this.weaponItemId = String(options.weaponItemId ?? "").trim();
      this.weaponItemIds = Array.isArray(options.weaponItemIds)
        ? [...new Set(options.weaponItemIds.map((v) => String(v ?? "").trim()).filter(Boolean))]
        : this.weaponItemId ? [this.weaponItemId] : [];
      this.sourceItemId = String(options.sourceItemId ?? "").trim();
      this.useId = String(options.useId ?? "").trim() || foundry.utils.randomID();
      this.hitTargetActorIds = Array.isArray(options.hitTargetActorIds)
        ? [...new Set(options.hitTargetActorIds.map((v) => String(v ?? "").trim()).filter(Boolean))]
        : [];

      const numOr = (v, fallback) => {
        const n = Number(v);
        return Number.isFinite(n) ? n : fallback;
      };
      this._base = {
        achievement: numOr(options.achievementDefault, 0),
        attackPower: numOr(options.attackPowerDefault, 0),
        damageDiceExtra: numOr(options.damageDiceExtraDefault, 0),
        penetrate: numOr(options.penetrateDefault, 0)
      };

      // 제한 플래그 기본값(아이템 확장 설정에서 주입)
      this._restrictionIgnoreGuard = options.ignoreGuardDefault === true;
      this._restrictionIgnoreArmor = options.ignoreArmorDefault === true;
      this._restrictionIgnoreReduce = options.ignoreReduceDefault === true;
      /** @type {boolean} 일반 〔공포〕 데미지 −10 이 기본 공격력에 반영된 경우 */
      this._conditionFearApplied = options.conditionFearApplied === true;
    }

    get actor() {
      return this.options.document;
    }

    /**
     * 다이얼로그 상단 — `{달성치}/10+{데미지롤}+1D10+{공격력} ({장갑 무시}: n)` (적용값·수정 반영)
     * @param {{ achievement: number, attackPower: number, damageDiceExtra: number, penetrate: number }} eff
     * @returns {string}
     * @private
     */
    _buildFormulaPreviewText(eff) {
      const achievement = Math.trunc(Number(eff.achievement) || 0);
      const attackPower = Math.trunc(Number(eff.attackPower) || 0);
      const damageDiceExtra = Math.trunc(Number(eff.damageDiceExtra) || 0);
      const penetrate = Math.trunc(Number(eff.penetrate) || 0);

      // 술식 공격: 고정 공식 — `{데미지롤}D10+{공격력}` (달성치/장갑무시 표시 없음)
      if (this.attackKind === "spell") {
        const nDice = Math.max(0, Math.trunc(Number(damageDiceExtra) || 0));
        const modPart = formatD10ModifierPart(Math.trunc(attackPower));
        return `${nDice}D10${modPart}`;
      }

      const ignoreArmor = game.i18n.localize("DX3rd.Attributes.Penetrate");
      return game.i18n.format("Dialogs.DamageRoll.FormulaPreview", {
        achievement,
        damageDiceExtra,
        attackPower,
        ignoreArmor,
        penetrate: formatPenetrateChatDisplay(penetrate)
      });
    }

    /**
     * 무기·공격 타입 요약 — 데미지 롤/명중 실패 채팅 공통.
     * @param {foundry.documents.Actor} actor
     * @returns {{ itemName: string, attackType: string }}
     * @private
     */
    _attackRollSummaryParts(actor) {
      const fb = game.i18n.localize("Dialogs.DamageRoll.SummaryItemFallback");
      let itemName = fb;
      const sid = this.sourceItemId;
      const wid = this.weaponItemId;
      if (actor?.items?.get) {
        const preferId = sid || wid;
        if (preferId) {
          const it = actor.items.get(preferId);
          const cut = itemNameBeforeFirstPipe(String(it?.name ?? ""));
          if (cut) itemName = cut;
        }
      }

      const ak = this.attackKind;
      const attackType =
        ak === "ranged"
          ? game.i18n.localize("DX3rd.CommonData.AttackRanged")
          : ak === "melee"
            ? game.i18n.localize("DX3rd.CommonData.AttackMelee")
            : ak === "spell"
              ? game.i18n.localize("DX3rd.Spells.AttackSpell")
            : "";

      return { itemName, attackType };
    }

    /**
     * 채팅 요약 — 1행 `{아이템(|앞만)} | 공격 타입 | 장갑 무시: n` · 2행 `Notes.ToTarget`
     * @param {foundry.documents.Actor} actor
     * @param {{ achievement: number, attackPower: number, damageDiceExtra: number, penetrate: number }} eff
     * @returns {string}
     * @private
     */
    _buildDamageChatSummaryText(actor, eff) {
      const { itemName, attackType } = this._attackRollSummaryParts(actor);

      const achievement = Math.trunc(Number(eff.achievement) || 0);
      const penetrate = Math.max(0, Math.trunc(Number(eff.penetrate) || 0));

      const line1 = `${itemName} | ${attackType}`;

      const parts = [];
      parts.push(game.i18n.format("Dialogs.DamageRoll.ChatHit", { n: achievement }));

      // 제한 플래그(데미지 적용 다이얼로그와 동일 라벨 사용)
      if (game?.i18n) {
        const guardLabel = game.i18n.localize("DX3rd.Attributes.IgnoreGuard");
        const armorLabel = game.i18n.localize("DX3rd.Attributes.Penetrate");
        const reduceLabel = game.i18n.localize("DX3rd.Attributes.IgnoreReduce");

        // 출력 순서: 장갑 무시 → 가드 불가 → 경감 불가 (명중 뒤)

        // 장갑 무시: 체크면 ∞, 아니면 penetrate가 1+일 때 n, 둘 다 아니면 X
        if (this._restrictionIgnoreArmor === true) {
          parts.push(`${armorLabel} ∞`);
        } else if (penetrate >= 1) {
          parts.push(`${armorLabel} ${formatPenetrateChatDisplay(penetrate)}`);
        } else {
          parts.push(`${armorLabel} X`);
        }

        // 가드 불가: 체크면 O, 미체크면 X
        // (술식 공격은 기본적으로 가드 불가이므로 기본값이 O로 들어온다)
        parts.push(this._restrictionIgnoreGuard === true ? `${guardLabel} O` : `${guardLabel} X`);

        // 경감 불가: 체크면 O, 미체크면 X
        parts.push(this._restrictionIgnoreReduce === true ? `${reduceLabel} O` : `${reduceLabel} X`);
      }

      const line2 = parts.join(" | ");
      const line3 = game.i18n.format("Notes.ToTarget", { target: currentUserTargetNamesDisplay() });
      return `${line1}\n${line2}\n${line3}`;
    }

    /**
     * 명중 실패 — 데미지 롤 요약과 동일 `pre-line` 리듬. 라벨 앞 `|` 없음(판정 outcome 과 같이 `margin-left` 간격).
     * @param {foundry.documents.Actor} actor
     * @returns {string}
     * @private
     */
    _buildMissChatSummaryHtml(actor) {
      return buildDamageRollMissChatSummaryHtml(actor, { message: this.options.message, attackKind: this.attackKind });
    }

    /** @inheritDoc */
    async _prepareContext(options) {
      const base = await super._prepareContext(options);
      const b = this._base;
      const actor = this.actor;
      const showFear = this._conditionFearApplied === true;
      const fearTargetEsc = foundry.utils.escapeHTML(
        String(actor?.system?.conditions?.fear?.target ?? "").trim() || "—"
      );
      const conditionFearDamageNotice = showFear
        ? game.i18n.format("DX3rd.Conditions.FearDamageNotice", { fearTarget: fearTargetEsc })
        : "";
      return foundry.utils.mergeObject(base ?? {}, {
        isSpellDamageRoll: this.attackKind === "spell",
        achievementBaseDisplay: formatBaseCellDisplay(b.achievement),
        attackPowerBaseDisplay: formatBaseCellDisplay(b.attackPower),
        damageDiceExtraBaseDisplay: formatBaseCellDisplay(b.damageDiceExtra),
      penetrateBaseDisplay: formatPenetrateChatDisplay(Number(b.penetrate) || 0),
      ignoreGuard: this._restrictionIgnoreGuard === true,
      ignoreArmor: this._restrictionIgnoreArmor === true,
      ignoreReduce: this._restrictionIgnoreReduce === true,
      showConditionFearNotice: showFear,
      conditionFearDamageNotice
      });
    }

    /**
     * @param {HTMLElement} root
     * @private
     */
    _effectiveValues(root) {
      const b = this._base;
      const adjAch = readAdjustInput(root.querySelector('[name="dx3rd-damage-adjust-achievement"]'));
      const adjAtk = readAdjustInput(root.querySelector('[name="dx3rd-damage-adjust-attack"]'));
      const adjDice = readAdjustInput(root.querySelector('[name="dx3rd-damage-adjust-dice-extra"]'));
      const adjPen = readAdjustInput(root.querySelector('[name="dx3rd-damage-adjust-penetrate"]'));

      const achievement = Number(b.achievement) + adjAch;
      const attackPower = Number(b.attackPower) + adjAtk;
      const damageDiceExtra = Math.trunc(Number(b.damageDiceExtra) || 0) + adjDice;
      const penetrate = Math.trunc(Number(b.penetrate) || 0) + adjPen;

      return {
        achievement,
        attackPower,
        damageDiceExtra,
        penetrate
      };
    }

    /**
     * @param {HTMLElement} root
     * @private
     */
    _updateFormulaPreview(root) {
      const eff = this._effectiveValues(root);
      const el = root.querySelector("[data-dx3rd-damage-formula]");
      if (!el) return;
      el.textContent = this._buildFormulaPreviewText(eff);
    }

    /**
     * @private
     */
    _executeRoll() {
      const root = this.element;
      if (!root) return;

      const ignoreGuard =
        root.querySelector('[data-dx3rd-restriction-flag="ignoreGuard"]')?.checked === true;
      const ignoreArmor =
        root.querySelector('[data-dx3rd-restriction-flag="ignoreArmor"]')?.checked === true;
      const ignoreReduce =
        root.querySelector('[data-dx3rd-restriction-flag="ignoreReduce"]')?.checked === true;
      // 채팅 요약에서 사용(명시적으로 보존)
      this._restrictionIgnoreGuard = ignoreGuard;
      this._restrictionIgnoreArmor = ignoreArmor;
      this._restrictionIgnoreReduce = ignoreReduce;

      const eff = this._effectiveValues(root);
      const { achievement, attackPower, damageDiceExtra, penetrate } = eff;

      const nDice =
        this.attackKind === "spell"
          ? Math.trunc(Number(damageDiceExtra) || 0)
          : Math.floor(achievement / 10) + 1 + damageDiceExtra;
      if (nDice <= 0) {
        ui.notifications?.warn?.(game.i18n.localize("Dialogs.DamageRoll.NoDice"));
        return;
      }

      const modPart = formatD10ModifierPart(Math.trunc(attackPower));
      const formula = `${nDice}d10${modPart}`;

      const actor = this.actor;
      if (!actor) {
        ui.notifications?.warn?.(game.i18n.localize("Dialogs.DamageRoll.NoActor"));
        return;
      }
      if (typeof window.DX3rdClientCanvas?.selectTokenForActorOnScene === "function") {
        window.DX3rdClientCanvas.selectTokenForActorOnScene(actor);
      }

      const summaryText = this._buildDamageChatSummaryText(actor, eff);

      // afterDamage는 이 데미지 롤이 생성된 Main에만 귀속한다. 이후 Initiative로 넘어간 뒤 늦게 적용된 피해는 자동화에서 제외한다.
      const combat = game.combat ?? null;
      const combatPhase = String(combat?.getFlag?.(FLAG_SCOPE, "phase") ?? "");
      const damageCombatId = combat?.started && combatPhase === "main" ? String(combat.id ?? "") : "";
      const damageInitiativeEpoch = damageCombatId
        ? Math.max(0, Math.trunc(Number(combat.getFlag?.(FLAG_SCOPE, "initiativeEpoch") ?? 0) || 0))
        : null;

      // 명중 대상은 다이얼로그 open 시점에 snapshot한 actor id만 사용한다. 이후 UI target 변경은 영향을 주지 않는다.
      const hitTargetActors = this.hitTargetActorIds
        .map((aid) => game.actors?.get?.(aid))
        .filter(Boolean);

      void (async () => {
        try {
          const roll = await Roll.create(formula).evaluate();
          await roll.toMessage({
            speaker: { ...ChatMessage.getSpeaker({ actor }), token: null },
            flavor: "",
            flags: {
              [FLAG_SCOPE]: {
                sheetDamageRoll: true,
                sheetDamageRollSummary: summaryText,
                sheetDamagePenetrate: penetrate,
                sheetDamageIgnoreGuard: ignoreGuard,
                sheetDamageIgnoreArmor: ignoreArmor,
                sheetDamageIgnoreReduce: ignoreReduce,
                sheetDamageAttackerActorId: actor.id,
                sheetDamageUseId: this.useId,
                ...(damageCombatId ? { sheetDamageCombatId: damageCombatId, sheetDamageInitiativeEpoch: damageInitiativeEpoch } : {}),
                ...(this.sourceItemId ? { sheetDamageSourceItemId: this.sourceItemId } : {}),
                ...(this.weaponItemIds.length ? { sheetDamageWeaponItemIds: this.weaponItemIds } : {}),
                ...(this.hitTargetActorIds.length ? { sheetDamageHitTargetActorIds: this.hitTargetActorIds } : {}),
                ...(this._conditionFearApplied ? { sheetConditionFearDamage: true } : {})
              }
            }
          });
          await runAfterDamageRollDisableHook(actor);

          // afterHit 자동 처리는 이번 공격 실행 컨텍스트에 귀속된 source + combo members에만 실행한다.
          // 보유 중인 protect/connection/etc/expendable을 runTiming만으로 전역 검색하지 않는다.

          // 공격 source의 afterHit 처리: source + 실제 콤보 멤버만 사용한다.
          // 확장은 각 아이템별 독립 실행, main effect는 runTiming=afterHit일 때만 활성/전달한다.
          try {
            const srcId = String(this.sourceItemId ?? "").trim();
            const srcItem = srcId ? actor.items?.get?.(srcId) : null;
            const executionItems =
              window.DX3rdComboUtils?.getExecutionSourceItems?.(actor, srcId) ??
              (srcItem ? [srcItem] : []);
            const comboTargetBatchToken =
              srcItem?.type === "combo"
                ? window.DX3rdTargetApplied?.beginComboTargetAppliedBatch?.(srcItem, "afterHit") ?? ""
                : "";
            const comboSelfBatchToken =
              srcItem?.type === "combo"
                ? window.DX3rdActorUtils?.beginComboSelfRollSnapshotBatch?.(srcItem, "afterHit") ?? ""
                : "";
            try {
              for (const itemDoc of executionItems) {
                if (!itemDoc || itemDoc.system?.broken === true) continue;

                await window.DX3rdComboUtils?.runExecutionExtensionsForTiming?.(actor, itemDoc, "afterHit", {
                  targetActors: hitTargetActors,
                  useId: this.useId,
                  suppressNoTargetsWarning: true
                });

                // Power/Combo/Psionic macro only. Weapon/Vehicle macro is manual-use only.
                try {
                  await window.DX3rdItemMacros?.runForItem?.(
                    actor,
                    actor.items?.get?.(itemDoc.id) ?? itemDoc,
                    "afterHit"
                  );
                } catch (e) {
                  console.warn("dx3rd-fvtt | execution item macro (afterHit) failed", itemDoc?.id, e);
                }

                const rt =
                  typeof window.DX3rdItemUtils?.itemEffectRunTimingForRules === "function"
                    ? window.DX3rdItemUtils.itemEffectRunTimingForRules(itemDoc)
                    : String(itemDoc.system?.runTiming ?? "").trim();

                if (rt === "afterHit") {
                  const disable = String(itemDoc.system?.disable ?? "").trim();
                  if (disable && itemDoc.system?.active?.state !== true) {
                    await itemDoc.update({ "system.active.state": true });
                    await window.DX3rdActorUtils?.refreshSelfRollSnapshotApplied?.(itemDoc, {
                      comboBatchToken: comboSelfBatchToken
                    });
                  }
                }

                const targetRt =
                  typeof window.DX3rdItemUtils?.targetAppliedRunTimingForRules === "function"
                    ? window.DX3rdItemUtils.targetAppliedRunTimingForRules(itemDoc)
                    : String(itemDoc.system?.targetApplied?.runTiming ?? "").trim();
                if (targetRt === "afterHit" && itemDoc.system?.targetApplied?.check === true && hitTargetActors.length) {
                  const delivered = await window.DX3rdTargetApplied?.requestCreateAppliedItemsForTargets?.(
                    itemDoc,
                    hitTargetActors,
                    { batchToken: comboTargetBatchToken, runTiming: "afterHit" }
                  );
                  if (delivered === true && srcItem?.type !== "combo") {
                    const sc = window.DX3rdSystemChat;
                    if (sc?.post && typeof sc.post === "function") {
                      const fmt = sc.formatItemEffectRecipientNamesHtml;
                      const tHtml =
                        typeof fmt === "function"
                          ? fmt(actor, false, hitTargetActors)
                          : hitTargetActors.map((t) => foundry.utils.escapeHTML(String(t?.name ?? ""))).join(", ");
                      const rawName = String(itemDoc.name ?? "");
                      const itemName = foundry.utils.escapeHTML((rawName.split("|")[0]?.trim() || rawName.trim()) || "");
                      const kindKey =
                        itemDoc.type === "psionic" ? "DX3rd.Items.Psionic"
                        : itemDoc.type === "combo" ? "DX3rd.Items.Combo"
                        : "DX3rd.Items.Power";
                      await sc.post(
                        game.i18n.format("Chat.ItemEffectAppliedSystemBook", {
                          actor: tHtml,
                          kind: foundry.utils.escapeHTML(game.i18n.localize(kindKey)),
                          item: itemName
                        }),
                        { actor: hitTargetActors[0] ?? actor }
                      );
                    }
                  }
                }
              }

              if (comboTargetBatchToken) {
                await window.DX3rdTargetApplied?.flushComboTargetAppliedBatch?.(comboTargetBatchToken);
              }
              if (comboSelfBatchToken) {
                await window.DX3rdActorUtils?.flushComboSelfRollSnapshotBatch?.(comboSelfBatchToken);
              }
            } catch (e) {
              if (comboTargetBatchToken) {
                window.DX3rdTargetApplied?.cancelComboTargetAppliedBatch?.(comboTargetBatchToken);
              }
              if (comboSelfBatchToken) {
                window.DX3rdActorUtils?.cancelComboSelfRollSnapshotBatch?.(comboSelfBatchToken);
              }
              throw e;
            }
          } catch (e) {
            console.warn("dx3rd-fvtt | attack source afterHit execution failed", e);
          }

          void this.close();
        } catch (err) {
          const msg = err && typeof err === "object" && "message" in err ? err.message : String(err);
          ui.notifications?.error?.(msg);
          console.error(err);
        }
      })();
    }

    /**
     * 데미지 롤 없이 명중 실패를 채팅에 올리고 다이얼로그를 닫는다.
     * @private
     */
    _executeMiss() {
      const root = this.element;
      if (!root) return;

      const actor = this.actor;
      if (!actor) {
        ui.notifications?.warn?.(game.i18n.localize("Dialogs.DamageRoll.NoActor"));
        return;
      }

      void (async () => {
        try {
          const content = this._buildMissChatSummaryHtml(actor);
          await ChatMessage.create({
            user: game.user.id,
            speaker: { ...ChatMessage.getSpeaker({ actor }), token: null },
            content,
            flags: {
              [FLAG_SCOPE]: {
                sheetDamageMiss: true
              }
            }
          });
          await runAfterDamageRollDisableHook(actor);
          void this.close();
        } catch (err) {
          const msg = err && typeof err === "object" && "message" in err ? err.message : String(err);
          ui.notifications?.error?.(msg);
          console.error(err);
        }
      })();
    }

    /** @inheritDoc */
    async _onRender(context, options) {
      await super._onRender(context, options);
      const root = this.element;
      if (!root) return;

      this._updateFormulaPreview(root);

      const $root = $(root);
      $root
        .find(".dx3rd-damage-roll-dialog__adjust")
        .off("input.dx3rdDamageFormula change.dx3rdDamageFormula")
        .on("input.dx3rdDamageFormula change.dx3rdDamageFormula", () => {
          this._updateFormulaPreview(root);
        });

      $root
        .find('[data-action="damageRollExecute"]')
        .off("click.dx3rdDamageRoll")
        .on("click.dx3rdDamageRoll", (ev) => {
          ev.preventDefault();
          this._executeRoll();
        });

    }
  }

  /**
   * @param {foundry.documents.Actor} actor
   * @param {{ message?: ChatMessage, attackKind: string }} ctx
   */
  function open(actor, ctx) {
    if (!actor || !ctx) return;
    const attackKindRaw = String(ctx.attackKind ?? "").trim();
    const attackKind =
      attackKindRaw === "ranged" ? "ranged" : attackKindRaw === "melee" ? "melee" : attackKindRaw === "spell" ? "spell" : "";
    if (!attackKind) return;

    const message = ctx.message;
    const flags = message?.flags?.[FLAG_SCOPE];
    const useId = String(flags?.sheetUseId ?? "").trim() || foundry.utils.randomID();
    const originalTargetIds = Array.isArray(flags?.sheetTargetActorIds)
      ? new Set(flags.sheetTargetActorIds.map((v) => String(v ?? "").trim()).filter(Boolean))
      : null;
    const currentHitIds = [...new Set(
      [...(game.user?.targets ?? [])].map((t) => String(t?.actor?.id ?? "").trim()).filter(Boolean)
    )];
    const hitTargetActorIds = originalTargetIds
      ? currentHitIds.filter((id) => originalTargetIds.has(id))
      : currentHitIds;
    if (!hitTargetActorIds.length) {
      ui.notifications?.info?.(game.i18n.localize("Notes.NotificationSelectTarget"));
      return;
    }
    const rollKind = String(flags?.sheetRollKind ?? "").trim();
    const rollId = String(flags?.sheetRollTargetId ?? "").trim();

    let achievementDefault = Number(flags?.sheetAttackAchievement);
    if (!Number.isFinite(achievementDefault) && message?.rolls?.[0]) {
      const t = message.rolls[0].total;
      achievementDefault = typeof t === "number" ? t : Number(t);
    }
    if (!Number.isFinite(achievementDefault)) achievementDefault = 0;

    const Utils = window.DX3rdActorUtils;
    let attackPowerDefault = 0;
    let damageDiceExtraDefault = 0;
    let penetrateDefault = 0;
    if (
      Utils?.dx3rdCombatSnapshotForDamageRoll &&
      (rollKind === "ability" || rollKind === "skill") &&
      rollId
    ) {
      const snap = Utils.dx3rdCombatSnapshotForDamageRoll(actor, {
        rollKind,
        rollId,
        attackKind
      });
      if (snap) {
        attackPowerDefault = snap.attackPower;
        damageDiceExtraDefault = snap.damageDiceBonus;
        penetrateDefault = snap.penetrate;
      }
    }

    const weaponItemId = String(flags?.sheetWeaponItemId ?? "").trim();
    const sourceItemId = String(flags?.sheetSourceItemId ?? "").trim();
    // weaponItemIds: 복수 무기/비클 배열(weaponSlot). 없으면 단일 weaponItemId 로 대체.
    const weaponItemIdsRaw = Array.isArray(flags?.sheetWeaponItemIds) ? flags.sheetWeaponItemIds : [];
    const weaponItemIds = weaponItemIdsRaw.length > 0
      ? weaponItemIdsRaw.map((id) => String(id ?? "").trim()).filter(Boolean)
      : weaponItemId ? [weaponItemId] : [];

    // 술식 공격: 아이템(=spell) 입력의 피해 공식( D / 수정치 )을 데미지 롤 다이얼로그 기본값으로 매핑
    if (attackKind === "spell" && weaponItemId && actor?.items?.get) {
      const it = actor.items.get(weaponItemId);
      if (it?.type === "spell") {
        const sys = it.system ?? {};
        const magicTotal = Math.trunc(Number(achievementDefault) || 0);
        const tokenDice = Math.max(0, Math.floor(magicTotal / 10));
        const diceRaw0 = String(sys.spellDamageDice ?? "").trim();
        const replaceSpellResult = Utils?.replaceSpellRollResultFormulaToken;
        const diceExpr = (typeof replaceSpellResult === "function"
          ? replaceSpellResult(diceRaw0, tokenDice)
          : diceRaw0
              .split("[DX3rd.Spells.Roll]").join(String(tokenDice))
              .split(`[${game.i18n.localize("DX3rd.Spells.Roll")}]`).join(String(tokenDice)))
          .trim();
        let diceN = 0;
        try {
          if (diceExpr) {
            let t = diceExpr;
            if (t.startsWith("{") && t.endsWith("}")) t = t.slice(1, -1).trim();
            const m = t.match(/^(.+?)[dD]\b/);
            if (m && m[1]) t = String(m[1]).trim();
            const r = Roll.create(t);
            r.evaluateSync();
            const n = Number(r.total);
            if (Number.isFinite(n)) diceN = Math.max(0, Math.trunc(n));
          }
        } catch {
          diceN = Math.max(0, Math.trunc(Number(diceExpr) || 0));
        }
        const modRaw = String(sys.spellDamageModify ?? "").trim();
        const modN = Math.trunc(Number(modRaw) || 0);
        damageDiceExtraDefault = diceN;
        attackPowerDefault = modN;
        penetrateDefault = 0;
      }
    }
    // 무기/비클 공격력 합산 (weaponItemIds 배열 전체)
    if (Utils?.dx3rdWeaponAttackBonusesForRoll) {
      for (const wid of weaponItemIds) {
        const wItem = actor.items.get(wid);
        if (wItem?.type === "weapon") {
          attackPowerDefault += Utils.dx3rdWeaponAttackBonusesForRoll(actor, wItem).attackPowerBonus;
        } else if (wItem?.type === "vehicle") {
          attackPowerDefault += Math.trunc(evalItemAddFormulaLocal(actor, wItem, wItem.system?.attack));
        }
      }
    }

    // 제한 플래그: 공격 source(콤보 본체+멤버)와 실제 사용 무기/비클을 모두 OR한다.
    const restriction = window.DX3rdComboUtils?.getAggregatedRestriction?.(
      actor,
      sourceItemId,
      weaponItemIds
    ) ?? { ignoreGuard: false, ignoreArmor: false, ignoreReduce: false };
    let ignoreGuardDefault = restriction.ignoreGuard === true;
    let ignoreArmorDefault = restriction.ignoreArmor === true;
    let ignoreReduceDefault = restriction.ignoreReduce === true;
    if (attackKind === "spell") {
      // 기본 규칙상 술식 공격은 가드 불가로 취급(요약 줄 요구사항과 동일)
      ignoreGuardDefault = true;
    }

    let conditionFearApplied = false;
    const fearFn = window.DX3rdConditions?.isFearTargetIncludedInUserTargets;
    if (typeof fearFn === "function" && fearFn(actor)) {
      attackPowerDefault -= 10;
      conditionFearApplied = true;
    }

    const dlg = new DX3rdDamageRollDialog({
      document: actor,
      attackKind,
      rollKind,
      rollId,
      achievementDefault,
      attackPowerDefault,
      damageDiceExtraDefault,
      penetrateDefault,
      weaponItemId,
      weaponItemIds,
      sourceItemId,
      useId,
      hitTargetActorIds,
      ignoreGuardDefault,
      ignoreArmorDefault,
      ignoreReduceDefault,
      conditionFearApplied
    });
    void dlg.render({ force: true });
  }

  window.DX3rdDamageRollDialog = {
    open,
    DX3rdDamageRollDialog
  };

  Hooks.once("init", () => {
    Hooks.on("dx3rdAttackDamageRoll", (message, { actorId, attackKind }) => {
      const id = String(actorId ?? "").trim();
      const actor = id ? game.actors.get(id) : null;
      if (!actor) {
        ui.notifications?.warn?.(game.i18n.localize("Dialogs.DamageRoll.NoActor"));
        return;
      }
      // 확장 상태이상(afterHit)은 실제 데미지 롤 확정 시점에 한 번만 처리한다.
      // 여기서 미리 실행하면 다이얼로그 내부 처리와 중복되고, 비동기 중 target 변경에도 취약하다.
      open(actor, { message, attackKind });
    });

    Hooks.on("dx3rdAttackDamageMiss", async (message, { actorId, attackKind }) => {
      const id = String(actorId ?? "").trim();
      const actor = id ? game.actors.get(id) : null;
      if (!actor) {
        ui.notifications?.warn?.(game.i18n.localize("Dialogs.DamageRoll.NoActor"));
        return;
      }
      try {
        const content = buildDamageRollMissChatSummaryHtml(actor, { message, attackKind });
        await ChatMessage.create({
          user: game.user.id,
          speaker: { ...ChatMessage.getSpeaker({ actor }), token: null },
          content,
          flags: {
            [FLAG_SCOPE]: {
              sheetDamageMiss: true
            }
          }
        });
        await runAfterDamageRollDisableHook(actor);
      } catch (err) {
        const msg = err && typeof err === "object" && "message" in err ? err.message : String(err);
        ui.notifications?.error?.(msg);
        console.error(err);
      }
    });
  });
})();
