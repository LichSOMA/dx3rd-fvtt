/* global foundry, game, ui, $ */

/**
 * 판정 기능이 신드롬·효과참조이거나 콤보의 기능/능력치가 효과참조일 때,
 * 롤 타입 선택 전에 실제 판정 능력치·기능을 한 화면에서 선택한다.
 * ApplicationV2 / DialogV2 관용.
 */
(function () {
  const SYSTEM_ID = "dx3rd-fvtt";
  const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

  class DX3rdEffectReferPickDialog extends HandlebarsApplicationMixin(ApplicationV2) {
    static DEFAULT_OPTIONS = {
      id: "dx3rd-fvtt-effect-refer-pick-dialog",
      classes: ["dx3rd-fvtt", "dialog", "effect-refer-pick-dialog"],
      position: { width: 440, height: "auto" },
      window: {
        resizable: true,
        contentClasses: ["standard-form"]
      },
      actions: {}
    };

    static PARTS = {
      content: {
        root: true,
        template: `systems/${SYSTEM_ID}/templates/dialogs/effect-refer-pick-dialog.hbs`
      }
    };

    constructor(options = {}) {
      const actor = options.document;
      const needSkill = options.needSkill === true;
      const needAbility = options.needAbility === true;
      const skillOptions = Array.isArray(options.skillOptions) ? options.skillOptions : [];
      const abilityOptions = Array.isArray(options.abilityOptions) ? options.abilityOptions : [];

      const title =
        typeof options.window?.title === "string" && options.window.title.trim()
          ? options.window.title
          : game.i18n.format("Dialogs.EffectReferPick.WindowTitle", { actor: actor?.name ?? "" });

      const win =
        options.window && typeof options.window === "object"
          ? { ...options.window, title }
          : { title };
      super({
        document: actor,
        window: win
      });

      this._needSkill = needSkill;
      this._needAbility = needAbility;
      this._skillOptions = skillOptions;
      this._abilityOptions = abilityOptions;
      /** @private */
      this._resolve = options._resolve;
      /** @private */
      this._finished = false;
    }

    /** @inheritDoc */
    async _prepareContext(options) {
      const base = await super._prepareContext(options);
      // `value: ""` 인 `-` 행은 truthy 필터에 걸려 제거되면 안 됨(기본 선택).
      const skillOpts = this._skillOptions.filter((o) => {
        const v = String(o?.value ?? "").trim();
        return v !== "refer";
      });
      const abilityOpts = this._abilityOptions.filter((o) => String(o?.value ?? "").trim());
      const hasSkillOptions = skillOpts.length > 0;
      const hasAbilityOptions = abilityOpts.length > 0;
      const canConfirm =
        (!this._needSkill || hasSkillOptions) && (!this._needAbility || hasAbilityOptions);

      return foundry.utils.mergeObject(base ?? {}, {
        showSkill: this._needSkill,
        showAbility: this._needAbility,
        labelSkill: game.i18n.localize("DX3rd.CommonData.Skill"),
        labelAbility: game.i18n.localize("DX3rd.CommonData.Ability"),
        skillOptions: skillOpts,
        abilityOptions: abilityOpts,
        hasSkillOptions,
        hasAbilityOptions,
        canConfirm,
        confirmLabel: game.i18n.localize("Basic.Confirm")
      });
    }

    /** @inheritDoc */
    async _onRender(context, options) {
      await super._onRender(context, options);
      const root = this.element;
      if (!root) return;
      const $root = $(root);
      $root.off("click.dx3rdEffectReferPick");
      $root.on("click.dx3rdEffectReferPick", '[data-action="confirm"]', (ev) => {
        ev.preventDefault();
        /** @type {{ skillKey?: string, abilityId?: string }} */
        const out = {};

        if (this._needAbility) {
          const selA = root.querySelector('select[name="dx3rd-effect-refer-ability"]');
          if (!(selA instanceof HTMLSelectElement) || selA.disabled) return;
          const ab = String(selA.value ?? "").trim();
          if (!ab) return;
          out.abilityId = ab;
        }
        if (this._needSkill) {
          const selS = root.querySelector('select[name="dx3rd-effect-refer-skill"]');
          if (!(selS instanceof HTMLSelectElement) || selS.disabled) return;
          const sk = String(selS.value ?? "").trim();
          if (this._needAbility) {
            if (sk) out.skillKey = sk;
          } else {
            if (!sk) return;
            out.skillKey = sk;
          }
        }

        this._finished = true;
        this._resolve?.(out);
        void this.close();
      });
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
   * 실제 판정에 사용할 기능·능력치를 한 다이얼로그에서 선택.
   * @param {foundry.documents.Actor} actor
   * @param {{ needSkill?: boolean, needAbility?: boolean }} spec
   * @returns {Promise<{ skillKey?: string, abilityId?: string } | null>}
   */
  function pickComboEffectRefer(actor, spec = {}) {
    const needSkill = spec.needSkill === true;
    const needAbility = spec.needAbility === true;
    if (!actor || (!needSkill && !needAbility)) return Promise.resolve(null);

    let skillOptions = [];
    if (needSkill) {
      const Utils = window.DX3rdActorUtils;
      const raw =
        typeof Utils?.getConnectionSkillSelectOptions === "function"
          ? Utils.getConnectionSkillSelectOptions()
          : [];
      skillOptions = raw.filter((o) => String(o?.value ?? "").trim() !== "refer");
      const hasDash = skillOptions.some((o) => String(o?.value ?? "").trim() === "");
      if (!hasDash) {
        skillOptions.unshift({
          value: "",
          label: game.i18n.localize("Basic.None")
        });
      } else {
        const di = skillOptions.findIndex((o) => String(o?.value ?? "").trim() === "");
        if (di > 0) {
          const [d] = skillOptions.splice(di, 1);
          skillOptions.unshift(d);
        }
      }
      const hasRealSkill = skillOptions.some((o) => {
        const v = String(o?.value ?? "").trim();
        return v !== "";
      });
      if (!needAbility && !hasRealSkill) {
        ui.notifications?.warn?.(game.i18n.localize("Dialogs.EffectReferPick.EmptySkill"));
        return Promise.resolve(null);
      }
      if (needAbility && skillOptions.length === 0) {
        ui.notifications?.warn?.(game.i18n.localize("Dialogs.EffectReferPick.EmptySkill"));
        return Promise.resolve(null);
      }
    }

    let abilityOptions = [];
    if (needAbility) {
      const Utils = window.DX3rdActorUtils;
      const keys = Utils?.DX3RD_ABILITY_LABEL_KEYS;
      if (!keys || typeof keys !== "object") {
        ui.notifications?.error?.(game.i18n.localize("DX3rd.Error.EffectReferPickDialogUnavailable"));
        return Promise.resolve(null);
      }
      for (const id of ["body", "sense", "mind", "social"]) {
        const lk = keys[id];
        if (!lk) continue;
        abilityOptions.push({
          value: id,
          label: game.i18n.localize(String(lk))
        });
      }
    }

    return new Promise((resolve) => {
      const dlg = new DX3rdEffectReferPickDialog({
        document: actor,
        needSkill,
        needAbility,
        skillOptions,
        abilityOptions,
        _resolve: resolve
      });
      void dlg.render({ force: true });
    });
  }

  /**
   * 이펙트·사이오닉·콤보에서 실제 판정에 사용할 능력치/기능을 선택한다.
   * 기존 `pickComboEffectRefer`와 동일한 결과 형식을 사용한다.
   * @param {foundry.documents.Actor} actor
   * @param {{ needSkill?: boolean, needAbility?: boolean }} spec
   * @returns {Promise<{ skillKey?: string, abilityId?: string } | null>}
   */
  function pickRollBasis(actor, spec = {}) {
    return pickComboEffectRefer(actor, spec);
  }

  /**
   * @param {foundry.documents.Actor} actor
   * @returns {Promise<string|null>}
   */
  function pickSkill(actor) {
    return pickComboEffectRefer(actor, { needSkill: true, needAbility: false }).then(
      (r) => r?.skillKey ?? null
    );
  }

  /**
   * @param {foundry.documents.Actor} actor
   * @returns {Promise<string|null>}
   */
  function pickAbility(actor) {
    return pickComboEffectRefer(actor, { needSkill: false, needAbility: true }).then(
      (r) => r?.abilityId ?? null
    );
  }

  window.DX3rdEffectReferPickDialog = {
    pickRollBasis,
    pickComboEffectRefer,
    pickSkill,
    pickAbility,
    DX3rdEffectReferPickDialog
  };
})();
