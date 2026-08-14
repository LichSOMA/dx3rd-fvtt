/* global game, foundry, $, ui, Roll, ChatMessage, CONST */

/**
 * 술식 롤 다이얼로그 — 발동치가 있는 술식(rollType=execute) 사용 시 DS 굴림 옵션(에이본/수호천사) 선택.
 * - FVTT v14: ApplicationV2 / HandlebarsApplicationMixin 관용
 * - DS 옵션: `[{n}]`(에이본 n개 제거), `[a]`(수호천사: 폭주 1개 제거), 둘 다면 `[{n}, a]`
 */
(function () {
  const SYSTEM_ID = "dx3rd-fvtt";
  const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

  /**
   * @param {unknown} raw
   * @param {number} fallback
   */
  function toInt(raw, fallback) {
    const n = Number(raw);
    return Number.isFinite(n) ? Math.trunc(n) : fallback;
  }

  /**
   * @param {string} name
   */
  function itemNameBeforePipe(name) {
    const s = String(name ?? "").trim();
    if (!s) return "";
    const i = s.indexOf("|");
    return (i >= 0 ? s.slice(0, i) : s).trim();
  }

  /**
   * @param {foundry.documents.Actor} actor
   * @returns {{ dice: number, add: number, eibon: number }}
   */
  function spellTotals(actor) {
    const fn = window.DX3rdActorUtils?.dx3rdSpellTotalsForActor;
    if (typeof fn === "function") return fn(actor);
    const cast = actor?.system?.attributes?.cast;
    const src = cast && typeof cast === "object" ? cast : {};
    return {
      dice: Math.max(0, toInt(src.dice, 0)),
      add: toInt(src.add, 0),
      eibon: Math.max(1, toInt(src.eibon, 1))
    };
  }

  /**
   * @param {foundry.documents.Item} item
   * @returns {{ invokeText: string, hasInvokeOrEvocation: boolean }}
   */
  function buildInvokeDisplay(item) {
    const sys = item?.system ?? {};
    const inv = String(sys.invoke?.value ?? "").trim();
    const evo = String(sys.evocation?.value ?? "").trim();
    const invOk = inv !== "" && inv !== "-" && inv !== "0";
    const evoOn = sys.evocation?.check === true && evo !== "" && evo !== "-" && evo !== "0";
    const has = invOk || evoOn;
    const text = evoOn ? `${invOk ? inv : "-"} / ${evo}` : `${invOk ? inv : "-"}`;
    const hasBoth = invOk && evoOn;
    const onlyInvoke = invOk && !evoOn;
    const onlyEvocation = evoOn && !invOk;
    return {
      invokeText: text,
      hasInvokeOrEvocation: has,
      hasInvoke: invOk,
      hasEvocation: evoOn,
      hasBothInvokeEvocation: hasBoth,
      hasOnlyInvoke: onlyInvoke,
      hasOnlyEvocation: onlyEvocation,
      invokeValueText: invOk ? inv : "-",
      evocationValueText: evoOn ? evo : "-"
    };
  }

  class DX3rdSpellRollDialog extends HandlebarsApplicationMixin(ApplicationV2) {
    static DEFAULT_OPTIONS = {
      id: "dx3rd-fvtt-spell-roll-dialog",
      classes: ["dx3rd-fvtt", "dialog", "spell-roll-dialog"],
      position: { width: 520, height: "auto" },
      window: {
        resizable: true,
        contentClasses: ["standard-form"]
      },
      actions: {}
    };

    static PARTS = {
      content: {
        root: true,
        template: `systems/${SYSTEM_ID}/templates/dialogs/spell-roll-dialog.hbs`
      }
    };

    constructor(options = {}) {
      const actor = options.document;
      const item = options.item;
      const itemName = itemNameBeforePipe(String(item?.name ?? "")) || String(item?.name ?? "").trim() || "";
      const title = game.i18n.format("Dialogs.SpellRoll.WindowTitle", {
        spell: itemName,
        actor: actor?.name ?? ""
      });
      super({
        document: actor,
        window: { title }
      });
      this.item = item;
      this._resolve = options._resolve;
      this._finished = false;
    }

    get actor() {
      return this.options.document;
    }

    /** @override */
    async _prepareContext(options) {
      const base = await super._prepareContext(options);
      const actor = this.actor;
      const item = this.item;
      const totals = spellTotals(actor);
      const invoke = buildInvokeDisplay(item);

      const isAttackSpell = item?.system?.attackSpell === true;
      const fearFn = window.DX3rdConditions?.isFearTargetIncludedInUserTargets;
      const showConditionFearNotice = isAttackSpell && typeof fearFn === "function" && fearFn(actor);
      const fearTargetEsc = foundry.utils.escapeHTML(
        String(actor?.system?.conditions?.fear?.target ?? "").trim() || "—"
      );
      const conditionFearAccuracyNotice = showConditionFearNotice
        ? game.i18n.format("DX3rd.Conditions.FearAccuracyNotice", { fearTarget: fearTargetEsc })
        : "";
      const showUrgeDistasteNotice =
        typeof window.DX3rdConditions?.isUrgeDistasteAdjacentPenaltyActive === "function" &&
        window.DX3rdConditions.isUrgeDistasteAdjacentPenaltyActive(actor);
      const DxC = window.DX3rdConditions;
      const stealthRowsSpell =
        isAttackSpell && typeof DxC?.collectStealthTargetsFromUserTargets === "function"
          ? DxC.collectStealthTargetsFromUserTargets()
          : [];
      const stealthTargetNoticeHtml =
        stealthRowsSpell.length && typeof DxC?.buildStealthTargetNoticeHtml === "function"
          ? DxC.buildStealthTargetNoticeHtml(stealthRowsSpell)
          : "";
      const showStealthTargetNotice = stealthTargetNoticeHtml.length > 0;

      return foundry.utils.mergeObject(base ?? {}, {
        showConditionFearNotice,
        conditionFearAccuracyNotice,
        showUrgeDistasteNotice,
        showStealthTargetNotice,
        stealthTargetNoticeHtml,
        diceCurrent: totals.dice,
        addCurrent: totals.add,
        eibonDiceCount: totals.eibon,
        invokeText: invoke.invokeText,
        hasInvokeOrEvocation: invoke.hasInvokeOrEvocation,
        hasInvoke: invoke.hasInvoke,
        hasEvocation: invoke.hasEvocation,
        hasBothInvokeEvocation: invoke.hasBothInvokeEvocation,
        hasOnlyInvoke: invoke.hasOnlyInvoke,
        hasOnlyEvocation: invoke.hasOnlyEvocation,
        invokeValueText: invoke.invokeValueText,
        evocationValueText: invoke.evocationValueText,
        labelDice: game.i18n.localize("DX3rd.Attributes.SpellDice"),
        labelAdd: game.i18n.localize("DX3rd.Attributes.SpellModify"),
        labelInvokeHeader: game.i18n.localize("DX3rd.Spells.InvokeValue"),
        labelEvocationHeader: game.i18n.localize("DX3rd.Spells.EvocationCheck"),
        labelEibon: game.i18n.localize("DX3rd.Spells.Eibon"),
        labelAngel: game.i18n.localize("DiceTerm.GuarianAngel"),
        labelRollInvoke: game.i18n.localize("DX3rd.Spells.Roll"),
        labelRollEvocation: game.i18n.localize("Dialogs.SpellRoll.RollEvocation")
      });
    }

    /**
     * @param {HTMLElement} root
     */
    _readState(root) {
      const diceBaseEl = root.querySelector('[data-dx3rd-spell-roll-stat="dice"]');
      const addBaseEl = root.querySelector('[data-dx3rd-spell-roll-stat="add"]');
      const diceCurrent = toInt(diceBaseEl?.dataset?.base, 0);
      const addCurrent = toInt(addBaseEl?.dataset?.base, 0);
      const diceAdjust = toInt(root.querySelector('[name="dx3rd-spell-roll-adjust-dice"]')?.value, 0);
      const addAdjust = toInt(root.querySelector('[name="dx3rd-spell-roll-adjust-add"]')?.value, 0);
      const dice = Math.max(0, diceCurrent + diceAdjust);
      const add = addCurrent + addAdjust;
      const eibon = !!root.querySelector('[name="dx3rd-spell-roll-eibon"]')?.checked;
      const angel = !!root.querySelector('[name="dx3rd-spell-roll-angel"]')?.checked;
      return { dice, add, eibon, angel, diceCurrent, addCurrent, diceAdjust, addAdjust };
    }

    /**
     * @param {{ dice: number, add: number, eibon: boolean, angel: boolean }} st
     */
    _buildFormula(st) {
      const opts = [];
      const n = spellTotals(this.actor).eibon;
      const totalDice = st.dice + (st.eibon ? Math.max(0, n) : 0);
      if (st.eibon) {
        if (n > 0) opts.push(String(n));
      }
      if (st.angel) opts.push("a");
      const bracket = opts.length ? `[${opts.join(", ")}]` : "";
      const mod = st.add === 0 ? "" : st.add > 0 ? `+${st.add}` : `${st.add}`;
      return `${totalDice}ds${bracket}${mod}`;
    }

    /**
     * @param {HTMLElement} root
     * @param {{ dice: number, add: number, eibon: boolean, angel: boolean }} st
     */
    _applyComputedToDom(root, st) {
      const diceEl = root.querySelector('[data-dx3rd-spell-roll-stat="dice"]');
      const addEl = root.querySelector('[data-dx3rd-spell-roll-stat="add"]');
      if (diceEl) {
        const n = spellTotals(this.actor).eibon;
        const totalDice = st.dice + (st.eibon ? Math.max(0, n) : 0);
        diceEl.textContent = st.eibon ? `${totalDice} (+${n})` : `${totalDice}`;
      }
      if (addEl) {
        let addShow = st.add;
        const distasteFn = window.DX3rdConditions?.isUrgeDistasteAdjacentPenaltyActive;
        if (typeof distasteFn === "function" && distasteFn(this.actor)) {
          addShow -= 10;
        }
        addEl.textContent = `${addShow}`;
      }
    }

    /** @override */
    _onRender(context, options) {
      super._onRender(context, options);
      const root = this.element;
      if (!root) return;

      const $root = $(root);
      const apply = () => this._applyComputedToDom(root, this._readState(root));

      $root
        .find('input[name="dx3rd-spell-roll-adjust-dice"], input[name="dx3rd-spell-roll-adjust-add"], input[type="checkbox"]')
        .off("change.dx3rdSpellRoll keyup.dx3rdSpellRoll")
        .on("change.dx3rdSpellRoll keyup.dx3rdSpellRoll", apply);

      $root.find('button[data-action="roll-invoke"]').off("click.dx3rdSpellRoll").on("click.dx3rdSpellRoll", () => {
        void this._pick("invoke");
      });
      $root.find('button[data-action="roll-evocation"]').off("click.dx3rdSpellRoll").on("click.dx3rdSpellRoll", () => {
        void this._pick("evocation");
      });

      apply();
    }

    async _pick(kind) {
      if (this._finished) return;
      const actor = this.actor;
      const root = this.element;
      if (!actor || !root) return;

      let st = this._readState(root);
      const isAttackSpell = this.item?.system?.attackSpell === true;
      const fearFn = window.DX3rdConditions?.isFearTargetIncludedInUserTargets;
      if (isAttackSpell && typeof fearFn === "function" && fearFn(actor)) {
        st = { ...st, dice: Math.max(1, st.dice - 2) };
      }
      const distasteFn = window.DX3rdConditions?.isUrgeDistasteAdjacentPenaltyActive;
      if (typeof distasteFn === "function" && distasteFn(actor)) {
        st = { ...st, add: st.add - 10 };
      }
      if (st.dice <= 0) {
        ui.notifications?.warn?.(game.i18n.localize("Dialogs.RollTypeSelect.NoDice"));
        return;
      }
      const formula = this._buildFormula(st);
      const k = kind === "evocation" ? "evocation" : "invoke";
      this._finish({ ...st, kind: k, formula });
    }

    _finish(payload) {
      if (this._finished) return;
      this._finished = true;
      this._resolve?.(payload);
      void this.close({ dx3rdSpellRollPicked: true });
    }

    /** @override */
    async close(options = {}) {
      if (!this._finished) {
        this._finished = true;
        this._resolve?.(null);
      }
      return super.close(options);
    }

    /**
     * @param {foundry.documents.Actor} actor
     * @param {foundry.documents.Item} item
     * @returns {Promise<{ kind: "invoke"|"evocation", dice: number, add: number, eibon: boolean, angel: boolean, formula: string } | null>}
     */
    static async open(actor, item) {
      if (!actor || !item) return null;
      return new Promise((resolve) => {
        const app = new DX3rdSpellRollDialog({
          document: actor,
          item,
          _resolve: resolve
        });
        void app.render({ force: true });
      });
    }
  }

  window.DX3rdSpellRollDialog = {
    open: DX3rdSpellRollDialog.open,
    DX3rdSpellRollDialog
  };
})();

