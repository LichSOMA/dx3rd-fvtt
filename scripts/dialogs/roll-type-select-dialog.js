/* global game, foundry, $, Hooks, ui */

/**
 * 플레이 모드 능력/기능 판정 — 메이저·리액션·닷지 선택 (ApplicationV2 / DialogV2 관용).
 * 선택 시 `Hooks.callAll("dx3rdRollTypeSelected", actor, payload)` 호출.
 * `open(actor, { kind, id })` 는 선택 결과를 `Promise` 로 반환(취소·닫기 시 `null`).
 * `open(actor, { kind, id, majorOnly: true, weaponItemId })` — 리액션·닷지 버튼을 숨기고 메이저만 표시(무기 공격 등). `weaponItemId` 가 있으면 무기 `modify` 가 수정(가산) 미리보기에 반영된다(무기 `attack` 은 데미지 롤 다이얼로그의 공격력 적용값에 반영).
 * `weaponItemIds`(string[]) 가 있으면 복수 무기/비클의 수정치(명중) 미리보기에 반영한다.
 * `skillBaseAbilityId`(기능 판정 + 콤보 능력치 효과참조): 지정 시 해당 능력치 베이스로 기능 행을 재계산한다.
 */
(function () {
  const SYSTEM_ID = "dx3rd-fvtt";
  const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

  const ABILITY_LABEL_KEYS = Object.freeze({
    body: "DX3rd.Body",
    sense: "DX3rd.Sense",
    mind: "DX3rd.Mind",
    social: "DX3rd.Social"
  });

  /**
   * @param {foundry.documents.Actor} actor
   * @param {"ability"|"skill"} kind
   * @param {string} id
   * @returns {string}
   */
  /**
   * @param {unknown} n
   * @returns {string}
   */
  function formatDiceCellDisplay(n) {
    if (n === "" || n === null || n === undefined) return "";
    const num = Number(n);
    if (Number.isFinite(num)) return String(num);
    const s = String(n).trim();
    return s || "";
  }

  /**
   * @param {string} view
   * @returns {"major"|"reaction"|"dodge"}
   */
  function normalizePreviewView(view) {
    const v = String(view ?? "major").trim();
    if (v === "reaction" || v === "dodge") return v;
    return "major";
  }

  function resolveRollTargetLabel(actor, kind, id) {
    const k = String(kind ?? "").trim();
    const i = String(id ?? "").trim();
    if (!i) return "-";
    if (k === "ability") {
      const key = ABILITY_LABEL_KEYS[i];
      return key ? game.i18n.localize(key) : i;
    }
    if (k === "skill") {
      if (typeof window.DX3rdActorUtils?.formatItemSkillKeyLabel === "function") {
        return window.DX3rdActorUtils.formatItemSkillKeyLabel(i);
      }
      return i;
    }
    return i;
  }

  class DX3rdRollTypeSelectDialog extends HandlebarsApplicationMixin(ApplicationV2) {
    static DEFAULT_OPTIONS = {
      id: "dx3rd-fvtt-roll-type-select-dialog",
      classes: ["dx3rd-fvtt", "dialog", "roll-type-select-dialog"],
      position: { width: 480, height: "auto" },
      window: {
        resizable: true,
        contentClasses: ["standard-form"]
      },
      actions: {}
    };

    static PARTS = {
      content: {
        root: true,
        template: `systems/${SYSTEM_ID}/templates/dialogs/roll-type-select-dialog.hbs`
      }
    };

    constructor(options = {}) {
      const actor = options.document;
      const kind = String(options.kind ?? "ability");
      /** 능력치 id / 기능 키 — `ApplicationV2#id`(윈도우 id)와 충돌하지 않게 별도 필드 */
      const rollTargetId = String(options.rollTargetId ?? "");
      /** @type {boolean} 메이저만 표시(무기 공격 판정 등) */
      const majorOnly = options.majorOnly === true;
      const label = resolveRollTargetLabel(actor, kind, rollTargetId);
      const title = game.i18n.format("Dialogs.RollTypeSelect.WindowTitle", {
        label,
        actor: actor?.name ?? ""
      });
      super({
        document: options.document,
        window: { title }
      });
      this.kind = kind;
      this.rollTargetId = rollTargetId;
      this.majorOnly = majorOnly;
      /** @type {""|"major"|"reaction"|"dodge"|"urge"|"fear"} 판정 타입 고정(버튼 1개만 표시) */
      const fr = String(options.fixedRollType ?? "").trim();
      this.fixedRollType = fr === "reaction" || fr === "dodge" || fr === "major" || fr === "urge" || fr === "fear" ? fr : "";
      /** @type {string} 난이도 입력 기본값(무기 공격 등) */
      this.defaultDifficulty = String(options.defaultDifficulty ?? "");
      /** @type {""|"melee"|"ranged"} 공격 판정 시 채팅 라벨 접두어(무기 채팅 버튼 등) */
      const ak = String(options.attackKind ?? "").trim();
      this.attackKind = ak === "ranged" ? "ranged" : ak === "melee" ? "melee" : "";
      /** @type {string} 무기 공격 시 채팅에서 넘긴 임베디드 무기 id — 수정 미리보기·데미지 롤 연동 */
      this.weaponItemId = String(options.weaponItemId ?? "").trim();
      /** @type {string[]} 복수 무기/비클 id — 명중 수정치 합산(미리보기 및 payload 전달) */
      this.weaponItemIds = Array.isArray(options.weaponItemIds)
        ? options.weaponItemIds.map((id) => String(id ?? "").trim()).filter(Boolean)
        : [];
      /** @type {string} (아이템 사용) 후처리용 소스 아이템 id — 침식 비용 등 */
      this.sourceItemId = String(options.sourceItemId ?? "").trim();
      /** 이번 사용 인스턴스 id + 최초 대상 스냅샷 */
      this.useId = String(options.useId ?? "").trim();
      this.targetActorIds = Array.isArray(options.targetActorIds)
        ? [...new Set(options.targetActorIds.map((id) => String(id ?? "").trim()).filter(Boolean))]
        : [];
      /** 판정 미리보기를 위해 선활성화된 아이템. 비용 실패 시 롤 처리부가 원복한다. */
      this.preActivatedItemIds = Array.isArray(options.preActivatedItemIds)
        ? [...new Set(options.preActivatedItemIds.map((id) => String(id ?? "").trim()).filter(Boolean))]
        : [];
      this.comboSelfRollBatchToken = String(options.comboSelfRollBatchToken ?? "").trim();
      /** @type {string} 기능 판정 시 능력치 베이스 덮어쓰기(콤보 능력치 효과참조) — `body`|`sense`|`mind`|`social` */
      const sba = String(options.skillBaseAbilityId ?? "").trim();
      this.skillBaseAbilityId = ["body", "sense", "mind", "social"].includes(sba) ? sba : "";
      /** @private */
      this._resolve = options._resolve;
      /** @private */
      this._finished = false;
    }

    get actor() {
      return this.options.document;
    }

    /**
     * @param {"major"|"reaction"|"dodge"} view
     * @returns {{ diceCurrent: string, criticalCurrent: string, addCurrent: string }}
     */
    _computeDiceDisplayForView(view) {
      const v = normalizePreviewView(view);
      const Utils = window.DX3rdActorUtils;
      const actor = this.actor;
      const rb = actor?.system?.attributes?.sheetRollBreakdown;
      if (!Utils?.dx3rdDiceInfoValuesForView || !rb || typeof rb !== "object") {
        return { diceCurrent: "", criticalCurrent: "", addCurrent: "" };
      }
      let row = null;
      if (this.kind === "skill" && this.skillBaseAbilityId && typeof Utils.dx3rdSkillRollRowForAbilityBase === "function") {
        row = Utils.dx3rdSkillRollRowForAbilityBase(actor, this.rollTargetId, this.skillBaseAbilityId);
      }
      if (!row) {
        row =
          this.kind === "skill"
            ? rb.skillsByKey?.[this.rollTargetId]
            : rb.abilitiesById?.[this.rollTargetId];
      }
      if (!row || typeof row !== "object") {
        return { diceCurrent: "", criticalCurrent: "", addCurrent: "" };
      }
      const includeHit = this.attackKind === "melee" || this.attackKind === "ranged";
      const vals =
        typeof Utils.dx3rdDiceInfoValuesForViewWithOptions === "function"
          ? Utils.dx3rdDiceInfoValuesForViewWithOptions(row, v, { includeHit })
          : Utils.dx3rdDiceInfoValuesForView(row, v);
      let diceForDisplay = vals.dice;
      const fearFn = window.DX3rdConditions?.isFearTargetIncludedInUserTargets;
      if (
        v === "major" &&
        (this.attackKind === "melee" || this.attackKind === "ranged") &&
        typeof fearFn === "function" &&
        fearFn(actor)
      ) {
        const raw = Number(vals.dice);
        const base = Number.isFinite(raw) ? Math.max(0, Math.trunc(raw)) : 0;
        diceForDisplay = Math.max(1, base - 2);
      }
      const depFn = window.DX3rdConditions?.isHorrorDependencePenaltyActive;
      if (typeof depFn === "function" && depFn(actor)) {
        const raw = Number(diceForDisplay);
        const base = Number.isFinite(raw) ? Math.max(0, Math.trunc(raw)) : 0;
        // 의존 패널티는 "최소 1" 보장을 하지 않는다. (0 이하면 판정 불가 경고 경로를 탄다)
        diceForDisplay = Math.max(0, base - 4);
      }
      const paranoiaFn = window.DX3rdConditions?.isMadnessParanoiaPenaltyActive;
      if (typeof paranoiaFn === "function" && paranoiaFn(actor)) {
        const raw = Number(diceForDisplay);
        const base = Number.isFinite(raw) ? Math.max(0, Math.trunc(raw)) : 0;
        diceForDisplay = Math.max(0, base - 2);
      }
      const base = Number(vals.add);
      const b = Number.isFinite(base) ? base : 0;
      let weaponModifyBonus = 0;
      const ids = this.weaponItemIds.length > 0 ? this.weaponItemIds : (this.weaponItemId ? [this.weaponItemId] : []);
      weaponModifyBonus = Utils.dx3rdWeaponHitModifyBonusForAttack(actor, ids, this.attackKind);
      let addNumeric = b + weaponModifyBonus;
      const distasteFn = window.DX3rdConditions?.isUrgeDistasteAdjacentPenaltyActive;
      if (typeof distasteFn === "function" && distasteFn(actor)) {
        addNumeric -= 10;
      }
      return {
        diceCurrent: formatDiceCellDisplay(diceForDisplay),
        criticalCurrent: formatDiceCellDisplay(vals.critical),
        addCurrent: formatDiceCellDisplay(addNumeric)
      };
    }

    /** @inheritDoc */
    async _prepareContext(options) {
      const base = await super._prepareContext(options);
      const actor = this.actor;
      const initialView = normalizePreviewView(
        this.majorOnly ? "major" : actor?.system?.attributes?.dice?.view
      );
      const display = this._computeDiceDisplayForView(initialView);
      const fearFn = window.DX3rdConditions?.isFearTargetIncludedInUserTargets;
      const showConditionFearNotice =
        (this.attackKind === "melee" || this.attackKind === "ranged") &&
        typeof fearFn === "function" &&
        fearFn(actor);
      const majorOnly = this.majorOnly === true;
      const fixed = this.fixedRollType;
      const showMajor = !fixed || fixed === "major";
      const showReaction = (!majorOnly && (!fixed || fixed === "reaction")) || (fixed === "reaction" && majorOnly === false);
      const showDodge = (!majorOnly && (!fixed || fixed === "dodge")) || (fixed === "dodge" && majorOnly === false);
      const showUrge = fixed === "urge";
      const showFear = fixed === "fear";
      const fearTargetEsc = foundry.utils.escapeHTML(
        String(actor?.system?.conditions?.fear?.target ?? "").trim() || "—"
      );
      const conditionFearAccuracyNotice = showConditionFearNotice
        ? game.i18n.format("DX3rd.Conditions.FearAccuracyNotice", { fearTarget: fearTargetEsc })
        : "";
      const showUrgeDistasteNotice =
        typeof window.DX3rdConditions?.isUrgeDistasteAdjacentPenaltyActive === "function" &&
        window.DX3rdConditions.isUrgeDistasteAdjacentPenaltyActive(actor);
      const showHorrorDependenceNotice =
        typeof window.DX3rdConditions?.isHorrorDependencePenaltyActive === "function" &&
        window.DX3rdConditions.isHorrorDependencePenaltyActive(actor);
      const showMadnessParanoiaNotice =
        typeof window.DX3rdConditions?.isMadnessParanoiaPenaltyActive === "function" &&
        window.DX3rdConditions.isMadnessParanoiaPenaltyActive(actor);
      const isHitAttackRoll = this.attackKind === "melee" || this.attackKind === "ranged";
      const DxC = window.DX3rdConditions;
      const stealthRows =
        isHitAttackRoll && typeof DxC?.collectStealthTargetsFromUserTargets === "function"
          ? DxC.collectStealthTargetsFromUserTargets()
          : [];
      const stealthTargetNoticeHtml =
        stealthRows.length && typeof DxC?.buildStealthTargetNoticeHtml === "function"
          ? DxC.buildStealthTargetNoticeHtml(stealthRows)
          : "";
      const showStealthTargetNotice = stealthTargetNoticeHtml.length > 0;
      return foundry.utils.mergeObject(base ?? {}, {
        ...display,
        showConditionFearNotice,
        conditionFearAccuracyNotice,
        showUrgeDistasteNotice,
        showHorrorDependenceNotice,
        showMadnessParanoiaNotice,
        showStealthTargetNotice,
        stealthTargetNoticeHtml,
        showRollTypeMajor: showMajor,
        showRollTypeReaction: showReaction,
        showRollTypeDodge: showDodge,
        showRollTypeUrge: showUrge,
        showRollTypeFear: showFear,
        defaultDifficulty: this.defaultDifficulty
      });
    }

    /**
     * @param {"major"|"reaction"|"dodge"} view
     * @private
     */
    _applyStatPreviewToDom(view) {
      const root = this.element;
      if (!root) return;
      const d = this._computeDiceDisplayForView(view);
      const set = (attr, text) => {
        const el = root.querySelector(`[data-dx3rd-stat="${attr}"]`);
        if (el) el.textContent = text;
      };
      set("dice", d.diceCurrent);
      set("critical", d.criticalCurrent);
      set("add", d.addCurrent);
    }

    /** @inheritDoc */
    async _onRender(context, options) {
      await super._onRender(context, options);
      const root = this.element;
      if (!root) return;
      const panel = root.querySelector(".dx3rd-roll-type-select");
      if (panel) panel.classList.toggle("dx3rd-roll-type-select--major-only", this.majorOnly === true);
      const $root = $(root);
      $root
        .find(".dx3rd-roll-type-select__btn[data-roll-type]")
        .off("click.dx3rdRollType pointerenter.dx3rdRollTypePreview")
        .on("pointerenter.dx3rdRollTypePreview", (ev) => {
          const t = String(ev.currentTarget?.getAttribute("data-roll-type") ?? "").trim();
          if (t !== "major" && t !== "reaction" && t !== "dodge" && t !== "urge" && t !== "fear") return;
          this._applyStatPreviewToDom(t === "urge" || t === "fear" ? "major" : t);
        })
        .on("click.dx3rdRollType", (ev) => {
          ev.preventDefault();
          const t = String(ev.currentTarget?.getAttribute("data-roll-type") ?? "").trim();
          if (t !== "major" && t !== "reaction" && t !== "dodge" && t !== "urge" && t !== "fear") return;
          this._pick(t);
        });
    }

    /**
     * @param {"major"|"reaction"|"dodge"|"urge"|"fear"} rollType
     * @private
     */
    /**
     * @param {HTMLElement} root
     * @param {string} name
     * @returns {number}
     * @private
     */
    _readAdjustInput(root, name) {
      const el = root.querySelector(`[name="${name}"]`);
      if (!(el instanceof HTMLInputElement)) return 0;
      const raw = String(el.value ?? "").trim();
      if (raw === "") return 0;
      const n = Number(raw);
      return Number.isFinite(n) ? Math.trunc(n) : 0;
    }

    /**
     * 난이도 — 자유 입력(숫자·메모 등)
     * @param {HTMLElement} root
     * @returns {string}
     * @private
     */
    _readDifficultyInput(root) {
      const el = root.querySelector('[name="dx3rd-roll-difficulty"]');
      if (!(el instanceof HTMLInputElement)) return "";
      return String(el.value ?? "").trim();
    }

    _pick(rollType) {
      if (this._finished) return;
      if ((this.attackKind === "melee" || this.attackKind === "ranged") && this.targetActorIds.length === 0) {
        ui.notifications?.info?.(game.i18n.localize("Notes.NotificationSelectTarget"));
        return;
      }
      const root = this.element;
      const difficultyNow = root ? this._readDifficultyInput(root) : "";
      if ((rollType === "urge" || rollType === "fear") && !String(difficultyNow ?? "").trim()) {
        ui.notifications?.warn?.(game.i18n.localize("DX3rd.NarrativeRoll.ImpulseDifficultyHint"));
        return;
      }

      this._finished = true;
      const actor = this.actor;
      const payload = {
        kind: this.kind,
        id: this.rollTargetId,
        rollType,
        adjustDice: root ? this._readAdjustInput(root, "dx3rd-roll-adjust-dice") : 0,
        adjustCritical: root ? this._readAdjustInput(root, "dx3rd-roll-adjust-critical") : 0,
        adjustModify: root ? this._readAdjustInput(root, "dx3rd-roll-adjust-modify") : 0,
        difficulty: difficultyNow
      };
      if (this.attackKind === "melee" || this.attackKind === "ranged") {
        payload.attackKind = this.attackKind;
      }
      if (this.weaponItemId) {
        payload.weaponItemId = this.weaponItemId;
      }
      if (this.weaponItemIds.length > 0) {
        payload.weaponItemIds = this.weaponItemIds.slice();
      }
      if (this.sourceItemId) payload.sourceItemId = this.sourceItemId;
      if (this.useId) payload.useId = this.useId;
      if (this.targetActorIds.length) payload.targetActorIds = this.targetActorIds.slice();
      if (this.preActivatedItemIds.length) payload.preActivatedItemIds = this.preActivatedItemIds.slice();
      if (this.comboSelfRollBatchToken) payload.comboSelfRollBatchToken = this.comboSelfRollBatchToken;
      if (this.skillBaseAbilityId) {
        payload.skillBaseAbilityId = this.skillBaseAbilityId;
      }
      if (typeof window.DX3rdClientCanvas?.selectTokenForActorOnScene === "function") {
        window.DX3rdClientCanvas.selectTokenForActorOnScene(actor);
      }
      Hooks.callAll("dx3rdRollTypeSelected", actor, payload);
      this._resolve?.(payload);
      void this.close({ dx3rdRollTypePicked: true });
    }

    /** @inheritDoc */
    async close(options = {}) {
      if (!this._finished) {
        this._finished = true;
        this._resolve?.(null);
      }
      return super.close(options);
    }
  }

  /**
   * @param {foundry.documents.Actor} actor
   * @param {{ kind: "ability"|"skill", id: string, majorOnly?: boolean, fixedRollType?: "major"|"reaction"|"dodge"|"urge"|"fear", defaultDifficulty?: string, attackKind?: "melee"|"ranged", weaponItemId?: string, weaponItemIds?: string[], sourceItemId?: string, useId?: string, targetActorIds?: string[], preActivatedItemIds?: string[], comboSelfRollBatchToken?: string, skillBaseAbilityId?: string }} payload
   * @returns {Promise<object | null>}
   */
  function open(actor, payload) {
    if (!actor || !payload) return Promise.resolve(null);
    const id = String(payload.id ?? "").trim();
    if (!id) return Promise.resolve(null);
    const kind = String(payload.kind ?? "ability").trim();
    if (kind !== "ability" && kind !== "skill") return Promise.resolve(null);
    const attackKindRaw = String(payload.attackKind ?? "").trim();
    const attackKindNorm =
      attackKindRaw === "ranged" ? "ranged" : attackKindRaw === "melee" ? "melee" : "";
    let targetActorIds = Array.isArray(payload.targetActorIds)
      ? [...new Set(payload.targetActorIds.map((id) => String(id ?? "").trim()).filter(Boolean))]
      : [];
    if ((attackKindNorm === "melee" || attackKindNorm === "ranged") && targetActorIds.length === 0) {
      targetActorIds = [...new Set(
        [...(game.user?.targets ?? [])].map((t) => String(t?.actor?.id ?? "").trim()).filter(Boolean)
      )];
      if (targetActorIds.length === 0) {
        ui.notifications?.info?.(game.i18n.localize("Notes.NotificationSelectTarget"));
        return Promise.resolve(null);
      }
    }
    const majorOnly = payload.majorOnly === true;
    const fr = String(payload.fixedRollType ?? "").trim();
    const fixedRollType =
      fr === "reaction" || fr === "dodge" || fr === "major" || fr === "urge" || fr === "fear" ? fr : "";
    const defaultDifficulty = String(payload.defaultDifficulty ?? "");
    const attackKind = attackKindRaw;
    const weaponItemId = String(payload.weaponItemId ?? "").trim();
    const weaponItemIds = Array.isArray(payload.weaponItemIds)
      ? payload.weaponItemIds.map((id) => String(id ?? "").trim()).filter(Boolean)
      : [];
    const sourceItemId = String(payload.sourceItemId ?? "").trim();
    const useId = String(payload.useId ?? "").trim();
    const preActivatedItemIds = Array.isArray(payload.preActivatedItemIds) ? payload.preActivatedItemIds : [];
    const comboSelfRollBatchToken = String(payload.comboSelfRollBatchToken ?? "").trim();
    const skillBaseAbilityIdRaw = String(payload.skillBaseAbilityId ?? "").trim();
    const skillBaseAbilityId = ["body", "sense", "mind", "social"].includes(skillBaseAbilityIdRaw)
      ? skillBaseAbilityIdRaw
      : "";

    return new Promise((resolve) => {
      const dlg = new DX3rdRollTypeSelectDialog({
        document: actor,
        kind,
        rollTargetId: id,
        majorOnly,
        fixedRollType,
        defaultDifficulty,
        attackKind,
        weaponItemId,
        weaponItemIds,
        sourceItemId,
        useId,
        targetActorIds,
        preActivatedItemIds,
        comboSelfRollBatchToken,
        skillBaseAbilityId,
        _resolve: resolve
      });
      void dlg.render({ force: true });
    });
  }

  window.DX3rdRollTypeSelectDialog = {
    open,
    DX3rdRollTypeSelectDialog,
    resolveRollTargetLabel
  };
})();
