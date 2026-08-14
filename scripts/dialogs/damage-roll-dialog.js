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
     * @param {string} [options.weaponItemId] 공격 메시지 플래그의 무기 id — 채팅 요약 첫 칸에 아이템명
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
      this.sourceItemId = String(options.sourceItemId ?? "").trim();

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
                ...(this._conditionFearApplied ? { sheetConditionFearDamage: true } : {})
              }
            }
          });
          await runAfterDamageRollDisableHook(actor);

          // 무기/비클/술식(플래그의 sheetWeaponItemId)·콤보 등: 데미지 롤이 채팅에 올라간 뒤 '명중 시' 아이템 매크로
          // (기존 protect·connection 등 자동적용 루프는 아래 `eligibleTypes` 와 별개 — 월드 매크로는 이 아이템들에 연동)
          try {
            const seen = new Set();
            for (const raw of [this.sourceItemId, this.weaponItemId]) {
              const iid = String(raw ?? "").trim();
              if (!iid || seen.has(iid)) continue;
              seen.add(iid);
              const it = actor.items?.get?.(iid);
              if (!it) continue;
              if (window.DX3rdItemMacros?.runForItem) {
                await window.DX3rdItemMacros.runForItem(actor, it, "afterHit");
              }
            }
          } catch (mErr) {
            console.warn("dx3rd-fvtt | item macro (afterHit, damage roll) failed", mErr);
          }

          // 명중 시(afterHit) 아이템 자동 적용 + 사용 횟수 +1 (소진 시 적용/증가 중단 + 경고)
          // - 무기/비클은 수동 처리로 변경되어 제외. protect·connection·etc·expendable만 해당.
          // - 데미지 롤 완료(채팅 출력 + afterDamageRoll 해제 처리) 이후에 실행해,
          //   해제 타이밍이 `afterDamageRoll`인 아이템이 "켜지자마자 꺼지는" 현상을 방지한다.
          try {
            const eligibleTypes = new Set(["protect", "connection", "etc", "expendable"]);
            /** @type {Record<string, unknown>[]} */
            const updates = [];
            /** @type {string[]} */
            const appliedNames = [];
            let exhaustedAny = false;

            for (const it of actor.items) {
              if (!eligibleTypes.has(String(it?.type ?? ""))) continue;
              const sys = it.system ?? {};
              if (sys.broken === true) continue;
              const rtNorm =
                typeof window.DX3rdItemUtils?.itemEffectRunTimingForRules === "function"
                  ? window.DX3rdItemUtils.itemEffectRunTimingForRules(it)
                  : String(sys.runTiming ?? "").trim();
              if (rtNorm !== "afterHit") continue;
              const effOpt =
                typeof window.DX3rdItemUtils?.itemOptionEffectivelyEnabled === "function"
                  ? window.DX3rdItemUtils.itemOptionEffectivelyEnabled(it)
                  : sys.option?.state === true;
              if (!effOpt) continue;
              if (sys.active?.state === true) continue;

              const used = sys.used ?? {};
              const tracked =
                typeof window.DX3rdItemUtils?.itemUsedResetTracksUses === "function"
                  ? window.DX3rdItemUtils.itemUsedResetTracksUses(used.reset)
                  : (() => {
                      const r = String(used.reset ?? "").trim();
                      return r !== "" && r !== "-";
                    })();
              const state = Math.trunc(Number(used.state) || 0);
              const dm = used.displayMax;
              const maxN = Number.isFinite(Number(dm)) ? Number(dm) : Number(used.max) || 0;
              const useExhausted = tracked && maxN > 0 && state >= maxN;
              if (useExhausted) {
                exhaustedAny = true;
                continue;
              }

              const patch = { _id: it.id, "system.active.state": true };
              if (tracked) patch["system.used.state"] = state + 1;
              updates.push(patch);
              const nm = String(it.name ?? "").trim();
              if (nm) appliedNames.push(nm);
            }

            if (exhaustedAny) {
              ui.notifications?.info?.(game.i18n.localize("DX3rd.Warn.ItemUseExhausted"));
            }
            if (updates.length) {
              await actor.updateEmbeddedDocuments("Item", updates);
              if (typeof window.DX3rdActorUtils?.refreshSelfRollSnapshotApplied === "function") {
                for (const u of updates) {
                  const activated = actor.items.get(u._id);
                  if (activated) await window.DX3rdActorUtils.refreshSelfRollSnapshotApplied(activated);
                }
              }
            }
            for (const u of updates) {
              try {
                const itHit = actor.items.get(u._id);
                if (itHit && window.DX3rdItemMacros?.runForItem) {
                  await window.DX3rdItemMacros.runForItem(actor, itHit, "afterHit");
                }
              } catch (mE) {
                console.warn("dx3rd-fvtt | item macro (afterHit, item auto-apply) failed", mE);
              }
            }

            const updateIdSetAfterHit = new Set(updates.map((u) => u._id));
            const targetsHit = [...(game.user?.targets ?? [])].map((t) => t?.actor).filter(Boolean);
            /** 명중 시: 본인은 이미 active라 updates에 없어도 대상에게 applied 전달 — 채팅·사용 횟수(추적) 동일 규칙 */
            /** @type {string[]} */
            const afterHitOverwriteChatItemIds = [];
            /** @type {Set<string>} */
            const afterHitSkippedTargetEffectItemIds = new Set();

            // 명중 시(afterHit): 대상 체크가 켜진 아이템은 applied 생성/덮어쓰기(한 번의 롤에 아이템당 전달 1회)
            try {
              const fn = window.DX3rdTargetApplied?.requestCreateAppliedItemsForTargets;
              if (typeof fn === "function" && targetsHit.length) {
                for (const it of actor.items) {
                  if (!eligibleTypes.has(String(it?.type ?? ""))) continue;
                  const sys = it.system ?? {};
                  if (sys.broken === true) continue;
                  const rtNorm2 =
                    typeof window.DX3rdItemUtils?.itemEffectRunTimingForRules === "function"
                      ? window.DX3rdItemUtils.itemEffectRunTimingForRules(it)
                      : String(sys.runTiming ?? "").trim();
                  if (rtNorm2 !== "afterHit") continue;
                  const effOpt2 =
                    typeof window.DX3rdItemUtils?.itemOptionEffectivelyEnabled === "function"
                      ? window.DX3rdItemUtils.itemOptionEffectivelyEnabled(it)
                      : sys.option?.state === true;
                  if (!effOpt2) continue;
                  if (sys.targetApplied?.check !== true) continue;
                  const shouldDeliver =
                    updateIdSetAfterHit.has(it.id) || (sys.active?.state === true && !updateIdSetAfterHit.has(it.id));
                  if (!shouldDeliver) continue;
                  const fresh = actor.items.get(it.id);
                  if (!fresh) continue;
                  const delivered = await fn(fresh, targetsHit);
                  if (delivered === true && !updateIdSetAfterHit.has(fresh.id)) {
                    afterHitOverwriteChatItemIds.push(fresh.id);
                  }
                }
              }
            } catch (e) {
              console.warn("dx3rd-fvtt | targetApplied(afterHit) request failed", e);
            }

            /** @type {Record<string, unknown>[]} */
            const afterHitOverwriteUsedPatches = [];
            for (const itemId of afterHitOverwriteChatItemIds) {
              const it = actor.items.get(itemId);
              if (!it) continue;
              const used = it.system?.used ?? {};
              const overwriteTracks =
                typeof window.DX3rdItemUtils?.itemUsedResetTracksUses === "function"
                  ? window.DX3rdItemUtils.itemUsedResetTracksUses(used.reset)
                  : (() => {
                      const r = String(used.reset ?? "").trim();
                      return r !== "" && r !== "-";
                    })();
              if (!overwriteTracks) continue;
              const state = Math.trunc(Number(used.state) || 0);
              const dm = used.displayMax;
              const maxN = Number.isFinite(Number(dm)) ? Number(dm) : Number(used.max) || 0;
              if (maxN > 0 && state >= maxN) continue;
              afterHitOverwriteUsedPatches.push({ _id: itemId, "system.used.state": state + 1 });
            }
            if (afterHitOverwriteUsedPatches.length) {
              await actor.updateEmbeddedDocuments("Item", afterHitOverwriteUsedPatches);
            }

            if (appliedNames.length || afterHitOverwriteChatItemIds.length) {
              const systemChat = window.DX3rdSystemChat;
              const fmt = systemChat?.formatItemEffectRecipientNamesHtml;
              if (systemChat?.post && typeof systemChat.post === "function") {
                const kind = foundry.utils.escapeHTML(game.i18n.localize("DX3rd.Items.Item"));
                if (appliedNames.length) {
                  for (const patch of updates) {
                    const it = actor.items.get(patch._id);
                    if (!it) continue;
                    const nm = String(it.name ?? "").trim();
                    if (!nm) continue;
                    const taCheck = it.system?.targetApplied?.check === true;
                    if (taCheck && targetsHit.length && !afterHitSkippedTargetEffectItemIds.has(it.id)) {
                      const itemName = foundry.utils.escapeHTML(itemNameBeforeFirstPipe(nm) || "");
                      const fmtKey =
                        it.type === "combo" || it.type === "power" || it.type === "spell" || it.type === "psionic"
                          ? "Chat.ItemEffectAppliedSystemBook"
                          : "Chat.ItemEffectAppliedSystem";
                      const targetHtml =
                        typeof fmt === "function"
                          ? fmt(actor, false, targetsHit)
                          : targetsHit.map((t) => foundry.utils.escapeHTML(String(t?.name ?? ""))).join(", ");
                      // 포트레잇: 타겟(첫 번째) 액터
                      const portraitActor = targetsHit[0] ?? actor;
                      await systemChat.post(
                        game.i18n.format(fmtKey, { actor: targetHtml, kind, item: itemName }),
                        { actor: portraitActor }
                      );
                    }
                  }
                }
                if (afterHitOverwriteChatItemIds.length && targetsHit.length) {
                  for (const itemId of afterHitOverwriteChatItemIds) {
                    const it = actor.items.get(itemId);
                    if (!it) continue;
                    const nm = String(it.name ?? "").trim();
                    if (!nm) continue;
                    const itemName = foundry.utils.escapeHTML(itemNameBeforeFirstPipe(nm) || "");
                    const fmtKey =
                      it.type === "combo" || it.type === "power" || it.type === "spell" || it.type === "psionic"
                        ? "Chat.ItemEffectAppliedSystemBook"
                        : "Chat.ItemEffectAppliedSystem";
                    const targetHtml =
                      typeof fmt === "function"
                        ? fmt(actor, false, targetsHit)
                        : targetsHit.map((t) => foundry.utils.escapeHTML(String(t?.name ?? ""))).join(", ");
                    // 포트레잇: 타겟(첫 번째) 액터
                    const portraitActorOw = targetsHit[0] ?? actor;
                    await systemChat.post(
                      game.i18n.format(fmtKey, { actor: targetHtml, kind, item: itemName }),
                      { actor: portraitActorOw }
                    );
                  }
                }
              }
            }
          } catch (e) {
            console.warn("dx3rd-fvtt | afterHit auto-apply failed", e);
          }

          // 콤보: 멤버 파워 데미지 롤 시 처리
          // - 확장 HP 데미지/회복「명중 시」: 각 멤버 파워에 대해 데미지 롤 단계에서 항상 평가
          // - active·조건·매크로·targetApplied(runTiming=afterHit): 기존처럼 메인 이펙트 타이밍이 명중 시인 멤버만
          try {
            const srcId = String(this.sourceItemId ?? "").trim();
            if (srcId) {
              const srcItem = actor.items?.get?.(srcId);
              if (srcItem?.type === "combo") {
                const comboItem = srcItem;
                const comboAfterHitBatchToken =
                  window.DX3rdTargetApplied?.beginComboTargetAppliedBatch?.(comboItem, "afterHit") ?? "";
                const comboAfterHitSelfRollBatchToken =
                  window.DX3rdActorUtils?.beginComboSelfRollSnapshotBatch?.(comboItem, "afterHit") ?? "";
                const C = window.DX3rdComboUtils;
                if (C?.getComboMemberPowerIds) {
                  const targetsHitMember = [...(game.user?.targets ?? [])].map((t) => t?.actor).filter(Boolean);
                  const memberActivePatches = [];
                  for (const pid of C.getComboMemberPowerIds(comboItem)) {
                    const p = actor.items?.get?.(pid);
                    if (!p || p.type !== "power") continue;
                    const pSys = p.system ?? {};
                    if (pSys.broken === true) continue;
                    const pRt =
                      typeof window.DX3rdItemUtils?.itemEffectRunTimingForRules === "function"
                        ? window.DX3rdItemUtils.itemEffectRunTimingForRules(p)
                        : String(pSys.runTiming ?? "").trim();

                    // 확장 HP 데미지/회복「명중 시」: 데미지 롤 단계에서 평가 — 메인 이펙트 runTiming 과 무관(무기·비클은 허용 타이밍상 해당 행 없음)
                    if (typeof window.DX3rdExtensionHpDamage?.postRowsForItem === "function") {
                      try {
                        await window.DX3rdExtensionHpDamage.postRowsForItem(actor, p, "afterHit");
                        if (typeof window.DX3rdExtensionHpDamage?.postHealRowsForItem === "function") {
                          await window.DX3rdExtensionHpDamage.postHealRowsForItem(actor, p, "afterHit");
                        }
                      } catch (e2) {
                        console.warn("dx3rd-fvtt | combo member power afterHit HP extension failed", e2);
                      }
                    }

                    if (pRt !== "afterHit") continue;

                    // active.state = true (아직 미활성인 경우)
                    if (pSys.active?.state !== true) {
                      memberActivePatches.push({ _id: p.id, "system.active.state": true });
                    }

                    // 조건 확장
                    if (typeof window.DX3rdExtensionCondition?.applyConditionRowsForItem === "function") {
                      try {
                        await window.DX3rdExtensionCondition.applyConditionRowsForItem(actor, p, "afterHit");
                      } catch (e2) {
                        console.warn("dx3rd-fvtt | combo member power afterHit condition extension failed", e2);
                      }
                    }
                    try {
                      if (window.DX3rdItemMacros?.runForItem) {
                        const pF = actor.items?.get?.(p.id) ?? p;
                        await window.DX3rdItemMacros.runForItem(actor, pF, "afterHit");
                      }
                    } catch (e2) {
                      console.warn("dx3rd-fvtt | item macro (afterHit, combo member) failed", e2);
                    }

                    // 대상 전달(targetApplied)
                    if (pSys.targetApplied?.check === true && targetsHitMember.length) {
                      try {
                        const fn = window.DX3rdTargetApplied?.requestCreateAppliedItemsForTargets;
                        if (typeof fn === "function") {
                          const fresh = actor.items.get(p.id);
                          if (fresh) {
                            const delivered = await fn(fresh, targetsHitMember);
                            // 전달 성공 시 시스템 채팅 메시지
                            if (delivered) {
                              const sc = window.DX3rdSystemChat;
                              if (sc?.post && typeof sc.post === "function") {
                                const scFmt = sc.formatItemEffectRecipientNamesHtml;
                                const pName = foundry.utils.escapeHTML(
                                  (String(p.name ?? "").split("|")[0]?.trim() || String(p.name ?? "").trim()) || ""
                                );
                                const pKind = foundry.utils.escapeHTML(game.i18n.localize("DX3rd.Items.Power"));
                                const tHtml =
                                  typeof scFmt === "function"
                                    ? scFmt(actor, false, targetsHitMember)
                                    : targetsHitMember.map((t) => foundry.utils.escapeHTML(String(t?.name ?? ""))).join(", ");
                                const portraitActor = targetsHitMember[0] ?? actor;
                                await sc.post(
                                  game.i18n.format("Chat.ItemEffectAppliedSystemBook", { actor: tHtml, kind: pKind, item: pName }),
                                  { actor: portraitActor }
                                );
                              }
                            }
                          }
                        }
                      } catch (e2) {
                        console.warn("dx3rd-fvtt | combo member power afterHit target delivery failed", e2);
                      }
                    }
                  }
                  // 콤보 본체: 확장 HP「명중 시」+ runTiming=afterHit 시 active·조건·매크로·대상(멤버만 처리하던 것 보완)
                  {
                    const cSys = comboItem.system ?? {};
                    if (cSys.broken !== true) {
                      const cRt =
                        typeof window.DX3rdItemUtils?.itemEffectRunTimingForRules === "function"
                          ? window.DX3rdItemUtils.itemEffectRunTimingForRules(comboItem)
                          : String(cSys.runTiming ?? "").trim();
                      if (typeof window.DX3rdExtensionHpDamage?.postRowsForItem === "function") {
                        try {
                          await window.DX3rdExtensionHpDamage.postRowsForItem(actor, comboItem, "afterHit");
                          if (typeof window.DX3rdExtensionHpDamage?.postHealRowsForItem === "function") {
                            await window.DX3rdExtensionHpDamage.postHealRowsForItem(actor, comboItem, "afterHit");
                          }
                        } catch (e2) {
                          console.warn("dx3rd-fvtt | combo self afterHit HP extension failed", e2);
                        }
                      }
                      if (cRt === "afterHit") {
                        if (cSys.active?.state !== true) {
                          memberActivePatches.push({ _id: comboItem.id, "system.active.state": true });
                        }
                        if (typeof window.DX3rdExtensionCondition?.applyConditionRowsForItem === "function") {
                          try {
                            await window.DX3rdExtensionCondition.applyConditionRowsForItem(actor, comboItem, "afterHit");
                          } catch (e2) {
                            console.warn("dx3rd-fvtt | combo self afterHit condition extension failed", e2);
                          }
                        }
                        try {
                          if (window.DX3rdItemMacros?.runForItem) {
                            const cF = actor.items?.get?.(comboItem.id) ?? comboItem;
                            await window.DX3rdItemMacros.runForItem(actor, cF, "afterHit");
                          }
                        } catch (e2) {
                          console.warn("dx3rd-fvtt | item macro (afterHit, combo self) failed", e2);
                        }
                        if (cSys.targetApplied?.check === true && targetsHitMember.length) {
                          try {
                            const fn = window.DX3rdTargetApplied?.requestCreateAppliedItemsForTargets;
                            if (typeof fn === "function") {
                              const fresh = actor.items.get(comboItem.id);
                              if (fresh) {
                                const delivered = await fn(fresh, targetsHitMember);
                                if (delivered) {
                                  const sc = window.DX3rdSystemChat;
                                  if (sc?.post && typeof sc.post === "function") {
                                    const scFmt = sc.formatItemEffectRecipientNamesHtml;
                                    const cName = foundry.utils.escapeHTML(
                                      (String(comboItem.name ?? "").split("|")[0]?.trim() ||
                                        String(comboItem.name ?? "").trim()) ||
                                        ""
                                    );
                                    const cKind = foundry.utils.escapeHTML(game.i18n.localize("DX3rd.Items.Combo"));
                                    const tHtml =
                                      typeof scFmt === "function"
                                        ? scFmt(actor, false, targetsHitMember)
                                        : targetsHitMember.map((t) => foundry.utils.escapeHTML(String(t?.name ?? ""))).join(", ");
                                    const portraitActor = targetsHitMember[0] ?? actor;
                                    await sc.post(
                                      game.i18n.format("Chat.ItemEffectAppliedSystemBook", {
                                        actor: tHtml,
                                        kind: cKind,
                                        item: cName
                                      }),
                                      { actor: portraitActor }
                                    );
                                  }
                                }
                              }
                            }
                          } catch (e2) {
                            console.warn("dx3rd-fvtt | combo self afterHit target delivery failed", e2);
                          }
                        }
                      }
                    }
                  }
                  if (comboAfterHitBatchToken) {
                    try {
                      await window.DX3rdTargetApplied?.flushComboTargetAppliedBatch?.(comboAfterHitBatchToken);
                    } catch (e2) {
                      console.warn("dx3rd-fvtt | combo afterHit merged targetApplied failed", e2);
                    }
                  }
                  if (memberActivePatches.length) {
                    await actor.updateEmbeddedDocuments("Item", memberActivePatches);
                    if (typeof window.DX3rdActorUtils?.refreshSelfRollSnapshotApplied === "function") {
                      for (const u of memberActivePatches) {
                        const activated = actor.items.get(u._id);
                        if (activated) await window.DX3rdActorUtils.refreshSelfRollSnapshotApplied(activated);
                      }
                    }
                  }
                  if (comboAfterHitSelfRollBatchToken) {
                    try {
                      await window.DX3rdActorUtils?.flushComboSelfRollSnapshotBatch?.(comboAfterHitSelfRollBatchToken);
                    } catch (e2) {
                      console.warn("dx3rd-fvtt | combo afterHit merged roll-on-apply failed", e2);
                    }
                  }
                }
              } else if (srcItem?.type === "power" || srcItem?.type === "psionic") {
                const p = srcItem;
                const pSys = p.system ?? {};
                if (pSys.broken !== true) {
                  const pRt =
                    typeof window.DX3rdItemUtils?.itemEffectRunTimingForRules === "function"
                      ? window.DX3rdItemUtils.itemEffectRunTimingForRules(p)
                      : String(pSys.runTiming ?? "").trim();

                  // 확장 HP 데미지/회복「명중 시」: 명중 후 데미지 롤 시점 — 메인 runTiming 이 즉시/성공 등이어도 확장 행은 여기서 처리
                  if (typeof window.DX3rdExtensionHpDamage?.postRowsForItem === "function") {
                    try {
                      await window.DX3rdExtensionHpDamage.postRowsForItem(actor, p, "afterHit");
                      if (typeof window.DX3rdExtensionHpDamage?.postHealRowsForItem === "function") {
                        await window.DX3rdExtensionHpDamage.postHealRowsForItem(actor, p, "afterHit");
                      }
                    } catch (e2) {
                      console.warn("dx3rd-fvtt | source power/psionic afterHit HP extension failed", e2);
                    }
                  }

                  if (pRt === "afterHit") {
                    const targetsHitMember = [...(game.user?.targets ?? [])].map((t) => t?.actor).filter(Boolean);
                    /** @type {Record<string, unknown>[]} */
                    const memberActivePatches = [];
                    if (pSys.active?.state !== true) {
                      memberActivePatches.push({ _id: p.id, "system.active.state": true });
                    }
                    if (typeof window.DX3rdExtensionCondition?.applyConditionRowsForItem === "function") {
                      try {
                        await window.DX3rdExtensionCondition.applyConditionRowsForItem(actor, p, "afterHit");
                      } catch (e2) {
                        console.warn("dx3rd-fvtt | source power/psionic afterHit condition extension failed", e2);
                      }
                    }
                    // sourceItemId 에 대한 afterHit 매크로는 위쪽 공통 루프에서 이미 실행됨
                    if (pSys.targetApplied?.check === true && targetsHitMember.length) {
                      try {
                        const fn = window.DX3rdTargetApplied?.requestCreateAppliedItemsForTargets;
                        if (typeof fn === "function") {
                          const fresh = actor.items.get(p.id);
                          if (fresh) {
                            const delivered = await fn(fresh, targetsHitMember);
                            if (delivered) {
                              const sc = window.DX3rdSystemChat;
                              if (sc?.post && typeof sc.post === "function") {
                                const scFmt = sc.formatItemEffectRecipientNamesHtml;
                                const pName = foundry.utils.escapeHTML(
                                  (String(p.name ?? "").split("|")[0]?.trim() || String(p.name ?? "").trim()) || ""
                                );
                                const pKind = foundry.utils.escapeHTML(game.i18n.localize("DX3rd.Items.Power"));
                                const tHtml =
                                  typeof scFmt === "function"
                                    ? scFmt(actor, false, targetsHitMember)
                                    : targetsHitMember.map((t) => foundry.utils.escapeHTML(String(t?.name ?? ""))).join(", ");
                                const portraitActor = targetsHitMember[0] ?? actor;
                                await sc.post(
                                  game.i18n.format("Chat.ItemEffectAppliedSystemBook", {
                                    actor: tHtml,
                                    kind: pKind,
                                    item: pName
                                  }),
                                  { actor: portraitActor }
                                );
                              }
                            }
                          }
                        }
                      } catch (e2) {
                        console.warn("dx3rd-fvtt | source power/psionic afterHit target delivery failed", e2);
                      }
                    }
                    if (memberActivePatches.length) {
                      await actor.updateEmbeddedDocuments("Item", memberActivePatches);
                      if (typeof window.DX3rdActorUtils?.refreshSelfRollSnapshotApplied === "function") {
                        for (const u of memberActivePatches) {
                          const activated = actor.items.get(u._id);
                          if (activated) await window.DX3rdActorUtils.refreshSelfRollSnapshotApplied(activated);
                        }
                      }
                    }
                  }
                }
              }
            }
          } catch (e) {
            console.warn("dx3rd-fvtt | attack source afterHit (combo / member / power) failed", e);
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
    _onRender(context, options) {
      super._onRender(context, options);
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

    const targets = game.user?.targets;
    if (!targets || targets.size === 0) {
      ui.notifications?.info?.(game.i18n.localize("Notes.NotificationSelectTarget"));
      return;
    }

    const message = ctx.message;
    const flags = message?.flags?.[FLAG_SCOPE];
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

    // 아이템 확장(제한 플래그): 무기/비클 중 하나라도 해당 제한이 있으면 기본 체크
    let ignoreGuardDefault = false;
    let ignoreArmorDefault = false;
    let ignoreReduceDefault = false;
    for (const wid of weaponItemIds) {
      if (!actor?.items?.get) break;
      const it = actor.items.get(wid);
      const r = it?.system?.restriction;
      if (r && typeof r === "object") {
        if (r.ignoreGuard === true) ignoreGuardDefault = true;
        if (r.ignoreArmor === true) ignoreArmorDefault = true;
        if (r.ignoreReduce === true) ignoreReduceDefault = true;
      }
    }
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
      sourceItemId,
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
      try {
        const flags = message?.flags?.[FLAG_SCOPE] ?? {};
        const sid = String(flags.sheetSourceItemId ?? "").trim();
        const wid = String(flags.sheetWeaponItemId ?? "").trim();
        /** 판정 롤에 소스(콤보·이펙트·사이오닉)가 있으면 무기보다 우선 — 확장 조건(afterHit) 대상 */
        let it = null;
        if (sid && actor.items?.get) {
          const s = actor.items.get(sid);
          if (s && ["combo", "power", "psionic"].includes(String(s.type ?? ""))) it = s;
        }
        if (!it && wid && actor.items?.get) it = actor.items.get(wid);
        if (it && typeof window.DX3rdExtensionCondition?.applyConditionRowsForItem === "function") {
          void window.DX3rdExtensionCondition.applyConditionRowsForItem(actor, it, "afterHit");
        }
      } catch (e) {
        console.warn("dx3rd-fvtt | extension condition(afterHit) failed", e);
      }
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
