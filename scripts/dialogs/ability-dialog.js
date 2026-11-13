/* global game, ui, foundry, $ */

(function () {
  const SYSTEM_ID = "dx3rd-fvtt";
  const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

  const ABILITY_KEYS = ["body", "sense", "mind", "social"];
  const ABILITY_I18N = {
    body: "DX3rd.Body",
    sense: "DX3rd.Sense",
    mind: "DX3rd.Mind",
    social: "DX3rd.Social"
  };

  function getAbilityData(actor, abilityId) {
    const a = actor.system?.attributes?.[abilityId] ?? {};
    return {
      value: a.value ?? 0,
      dice: a.dice ?? 0,
      syndrome: a.syndrome ?? 0,
      works: a.works ?? 0,
      item: a.item ?? 0,
      point: a.point ?? 0,
      add: a.add ?? 0
    };
  }

  class DX3rdAbilityDialog extends HandlebarsApplicationMixin(ApplicationV2) {
    static DEFAULT_OPTIONS = {
      id: "dx3rd-fvtt-ability-dialog",
      classes: ["dx3rd-fvtt", "dialog", "ability-dialog"],
      position: { width: 720, height: "auto" },
      window: {
        resizable: true,
        contentClasses: ["standard-form"]
      },
      actions: {}
    };

    static PARTS = {
      content: {
        root: true,
        template: `systems/${SYSTEM_ID}/templates/dialogs/ability-dialog.hbs`
      }
    };

    constructor(options = {}) {
      const abilityId = options.abilityId;
      const actor = options.document;
      const abilityName = game.i18n.localize(ABILITY_I18N[abilityId] ?? "DX3rd.CommonData.Ability");
      const title = game.i18n.format("Dialogs.Ability.WindowTitleEdit", {
        ability: abilityName,
        actor: actor?.name ?? ""
      });
      super(
        foundry.utils.mergeObject(
          {
            window: { title }
          },
          options
        )
      );
      this.abilityId = abilityId;
    }

    get actor() {
      return this.options.document;
    }

    async _prepareContext(options) {
      const base = await super._prepareContext(options);
      return foundry.utils.mergeObject(base ?? {}, await this._buildRenderContext());
    }

    async _buildRenderContext() {
      const actor = this.actor;
      const abilityId = this.abilityId;
      const d = getAbilityData(actor, abilityId);
      const isNpc = actor.type === "npc";
      return {
        isNpc,
        showWorksSyndrome: !isNpc,
        showGrowth: !isNpc,
        ...d
      };
    }

    async _onRender(context, options) {
      await super._onRender(context, options);
      const root = this.element;
      if (!root) return;
      const $root = $(root);
      $root.find('button[data-button="save"]').off("click.dx3rdFvttAbility").on("click.dx3rdFvttAbility", () => this._onSave($root));
      $root.find('button[data-button="cancel"]').off("click.dx3rdFvttAbility").on("click.dx3rdFvttAbility", () => this.close());

      const parseN = (sel) => {
        const $el = $root.find(sel);
        if (!$el.length) return 0;
        const n = Number.parseInt(String($el.val() ?? "0"), 10);
        return Number.isFinite(n) ? n : 0;
      };
      const syncAbilityValue = () => {
        const syn = parseN("#ability-syndrome");
        const wor = parseN("#ability-works");
        const item = parseN("#ability-item");
        const point = parseN("#ability-point");
        const add = parseN("#ability-add");
        const v = Math.trunc(syn + wor + item + point + add);
        $root.find("#ability-value").val(Number.isFinite(v) ? v : 0);
      };
      $root
        .find("#ability-point, #ability-add")
        .off("input.dx3rdFvttAbilityLive change.dx3rdFvttAbilityLive")
        .on("input.dx3rdFvttAbilityLive change.dx3rdFvttAbilityLive", syncAbilityValue);
      syncAbilityValue();
    }

    async _onSave($root) {
      const abilityId = this.abilityId;
      const actor = this.actor;
      const attrs = foundry.utils.duplicate(actor.system.attributes?.[abilityId] ?? {});
      const $point = $root.find("#ability-point");
      if ($point.length) {
        attrs.point = Number.parseInt(String($point.val() ?? "0"), 10) || 0;
      }
      attrs.add = Number.parseInt(String($root.find("#ability-add").val() ?? "0"), 10) || 0;
      await actor.update({ [`system.attributes.${abilityId}`]: attrs });
      ui.notifications.info(game.i18n.localize("Dialogs.Ability.AbilityDialogSaved"));
      this.close();
    }
  }

  function open(actor, abilityId) {
    const id = String(abilityId ?? "");
    if (!ABILITY_KEYS.includes(id)) return;
    const dlg = new DX3rdAbilityDialog({ document: actor, abilityId: id });
    void dlg.render({ force: true });
  }

  window.DX3rdAbilityDialog = {
    open,
    DX3rdAbilityDialog
  };
})();
