/* global game, ui, foundry, $ */

/**
 * NPC 전용 수치 기본값 편집 — `mode`별로 저장 경로·기본값이 다름.
 * - `hpMax`: `system.attributes.hp.npcMaxBase` → 파생 `hp.max`
 * - `init`: `system.attributes.init.npcBase` → 파생 `init.value`
 * - `moveBattle`: `system.attributes.move.npcBattleBase` → 파생 `move.battle` (다이얼로그에 전력 이동 행도 표시: 기본=전투 이동 합계×2 고정, 효과=아이템 fullMove)
 * - `armor`: `system.attributes.armor.npcBase` → 파생 `armor.value`
 * - `evasion`: `system.attributes.evasion.npcBase` → 파생 `evasion.value`, `evasion.active`(표시 여부)
 */
(function () {
  const SYSTEM_ID = "dx3rd-fvtt";
  const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

  const MODE_HP_MAX = "hpMax";
  const MODE_INIT = "init";
  const MODE_MOVE_BATTLE = "moveBattle";
  const MODE_ARMOR = "armor";
  const MODE_EVASION = "evasion";

  /** @param {string} mode */
  function modeToPrefix(mode) {
    if (mode === MODE_INIT) return "Dialogs.NpcAttributesSetting.Init";
    if (mode === MODE_MOVE_BATTLE) return "Dialogs.NpcAttributesSetting.Move";
    if (mode === MODE_ARMOR) return "Dialogs.NpcAttributesSetting.Armor";
    if (mode === MODE_EVASION) return "Dialogs.NpcAttributesSetting.Evasion";
    return "Dialogs.NpcAttributesSetting.Hp";
  }

  /** @param {string} mode */
  function modeToTotalLabelKey(mode) {
    if (mode === MODE_INIT) return "DX3rd.Attributes.Initiative";
    if (mode === MODE_MOVE_BATTLE) return "Basic.Total";
    if (mode === MODE_ARMOR) return "DX3rd.Attributes.Armor";
    if (mode === MODE_EVASION) return "DX3rd.Attributes.Evasion";
    return "DX3rd.Attributes.HpMax";
  }

  /** @param {unknown} m */
  function normalizeMode(m) {
    if (m === MODE_INIT) return MODE_INIT;
    if (m === MODE_MOVE_BATTLE) return MODE_MOVE_BATTLE;
    if (m === MODE_ARMOR) return MODE_ARMOR;
    if (m === MODE_EVASION) return MODE_EVASION;
    return MODE_HP_MAX;
  }

  class DX3rdNpcAttributesSettingDialog extends HandlebarsApplicationMixin(ApplicationV2) {
    static DEFAULT_OPTIONS = {
      id: "dx3rd-fvtt-npc-attributes-setting-dialog",
      classes: ["dx3rd-fvtt", "dialog", "npc-attributes-setting-dialog"],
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
        template: `systems/${SYSTEM_ID}/templates/dialogs/npc-attributes-setting-dialog.hbs`
      }
    };

    constructor(options = {}) {
      const actor = options.document;
      const mode = normalizeMode(options.mode);
      const prefix = modeToPrefix(mode);
      const title = game.i18n.format(`${prefix}.WindowTitle`, { actor: actor?.name ?? "" });
      super(
        foundry.utils.mergeObject(
          {
            window: { title },
            mode
          },
          options
        )
      );
    }

    get actor() {
      return this.options.document;
    }

    get mode() {
      return normalizeMode(this.options.mode);
    }

    async _prepareContext(options) {
      const base = await super._prepareContext(options);
      const actor = this.actor;
      const mode = this.mode;
      const prefix = modeToPrefix(mode);
      const canEdit = actor?.canUserModify?.(game.user, "update") === true;

      let totalValue = 0;
      let baseValue = 0;
      let itemBonus = 0;
      let fullTotalValue = 0;
      let fullBaseValue = 0;
      let fullItemBonus = 0;

      if (mode === MODE_HP_MAX) {
        const hp = actor?.system?.attributes?.hp ?? {};
        const raw = hp.npcMaxBase;
        baseValue = raw === undefined || raw === null ? 10 : Math.trunc(Number(raw) || 0);
        const maxDerived = Number(hp.max);
        totalValue = Number.isFinite(maxDerived) ? Math.trunc(maxDerived) : 0;
        itemBonus =
          Number.isFinite(maxDerived) && Number.isFinite(baseValue) ? Math.trunc(maxDerived - baseValue) : 0;
      } else if (mode === MODE_INIT) {
        const init = actor?.system?.attributes?.init ?? {};
        const raw = init.npcBase;
        baseValue = raw === undefined || raw === null ? 0 : Math.trunc(Number(raw) || 0);
        const valDerived = Number(init.value);
        totalValue = Number.isFinite(valDerived) ? Math.trunc(valDerived) : 0;
        itemBonus =
          Number.isFinite(valDerived) && Number.isFinite(baseValue) ? Math.trunc(valDerived - baseValue) : 0;
      } else if (mode === MODE_MOVE_BATTLE) {
        const move = actor?.system?.attributes?.move ?? {};
        const raw = move.npcBattleBase;
        baseValue = raw === undefined || raw === null ? 0 : Math.trunc(Number(raw) || 0);
        const battleDerived = Number(move.battle);
        totalValue = Number.isFinite(battleDerived) ? Math.trunc(battleDerived) : 0;
        itemBonus =
          Number.isFinite(battleDerived) && Number.isFinite(baseValue) ? Math.trunc(battleDerived - baseValue) : 0;
        const fullDerived = Number(move.full);
        fullTotalValue = Number.isFinite(fullDerived) ? Math.trunc(fullDerived) : 0;
        fullBaseValue = Number.isFinite(battleDerived) ? Math.trunc(battleDerived * 2) : 0;
        fullItemBonus =
          Number.isFinite(fullDerived) && Number.isFinite(fullBaseValue)
            ? Math.trunc(fullDerived - fullBaseValue)
            : 0;
      } else if (mode === MODE_ARMOR) {
        const armor = actor?.system?.attributes?.armor ?? {};
        const raw = armor.npcBase;
        baseValue = raw === undefined || raw === null ? 0 : Math.trunc(Number(raw) || 0);
        const armorDerived = Number(armor.value);
        totalValue = Number.isFinite(armorDerived) ? Math.trunc(armorDerived) : 0;
        itemBonus =
          Number.isFinite(armorDerived) && Number.isFinite(baseValue) ? Math.trunc(armorDerived - baseValue) : 0;
      } else if (mode === MODE_EVASION) {
        const evasion = actor?.system?.attributes?.evasion ?? {};
        const raw = evasion.npcBase;
        baseValue = raw === undefined || raw === null ? 0 : Math.trunc(Number(raw) || 0);
        const evasionDerived = Number(evasion.value);
        totalValue = Number.isFinite(evasionDerived) ? Math.trunc(evasionDerived) : 0;
        itemBonus =
          Number.isFinite(evasionDerived) && Number.isFinite(baseValue) ? Math.trunc(evasionDerived - baseValue) : 0;
      }

      const evasionForUi = actor?.system?.attributes?.evasion ?? {};
      const evasionActive = evasionForUi.active !== false;

      const movePrefix = "Dialogs.NpcAttributesSetting.Move";
      return foundry.utils.mergeObject(base ?? {}, {
        mode,
        colTotalLabel: game.i18n.localize(modeToTotalLabelKey(mode)),
        colBaseLabel: game.i18n.localize("Basic.Base"),
        colItemLabel: game.i18n.localize("Basic.Effect"),
        totalValue,
        baseValue,
        itemBonus,
        fullTotalValue,
        fullBaseValue,
        fullItemBonus,
        showMoveBattleFull: mode === MODE_MOVE_BATTLE,
        rowBattleMoveLabel: game.i18n.localize("DX3rd.BattleMove"),
        rowFullMoveLabel: game.i18n.localize("DX3rd.FullMove"),
        rowBattleAriaLabel: game.i18n.localize(`${movePrefix}.AriaBattleTotal`),
        rowFullAriaLabel: game.i18n.localize(`${movePrefix}.AriaFullTotal`),
        fullBaseAriaLabel: game.i18n.localize(`${movePrefix}.AriaFullBase`),
        canEdit,
        showEvasionActive: mode === MODE_EVASION,
        evasionActive,
        evasionActiveColLabel: game.i18n.localize("Dialogs.NpcAttributesSetting.Evasion.ColActive")
      });
    }

    async _onRender(context, options) {
      await super._onRender(context, options);
      const root = this.element;
      if (!root) return;
      const $root = $(root);
      $root.find('button[data-button="save"]').off("click.dx3rdNpcAttrSetting").on("click.dx3rdNpcAttrSetting", () => this._onSave($root));
      $root.find('button[data-button="cancel"]').off("click.dx3rdNpcAttrSetting").on("click.dx3rdNpcAttrSetting", () => this.close());
      const $base = $root.find("#npc-attr-setting-base-input");
      const $total = $root.find("#npc-attr-setting-total");
      const $item = $root.find("#npc-attr-setting-item");
      if (this.mode === MODE_MOVE_BATTLE) {
        const $fullTotal = $root.find("#npc-attr-setting-full-total");
        const $fullBase = $root.find("#npc-attr-setting-full-base");
        const $fullItem = $root.find("#npc-attr-setting-full-item");
        const syncMoveBattleFull = () => {
          const def = 0;
          let b = Number.parseInt(String($base.val() ?? String(def)), 10);
          if (!Number.isFinite(b)) b = def;
          b = Math.trunc(b);
          const itemBattle = Number.parseInt(String($item.val() ?? "0"), 10) || 0;
          const battleTotal = Math.trunc(b + itemBattle);
          $total.val(battleTotal);
          const fullBase = Math.trunc(battleTotal * 2);
          $fullBase.val(fullBase);
          const itemFull = Number.parseInt(String($fullItem.val() ?? "0"), 10) || 0;
          $fullTotal.val(Math.trunc(fullBase + itemFull));
        };
        $base.off("input.dx3rdNpcAttrLive change.dx3rdNpcAttrLive").on("input.dx3rdNpcAttrLive change.dx3rdNpcAttrLive", syncMoveBattleFull);
        syncMoveBattleFull();
      } else {
        const syncTotal = () => {
          const def = this.mode === MODE_HP_MAX ? 10 : 0;
          let b = Number.parseInt(String($base.val() ?? String(def)), 10);
          if (!Number.isFinite(b)) b = def;
          b = Math.trunc(b);
          const item = Number.parseInt(String($item.val() ?? "0"), 10) || 0;
          $total.val(Math.trunc(b + item));
        };
        $base.off("input.dx3rdNpcAttrLive change.dx3rdNpcAttrLive").on("input.dx3rdNpcAttrLive change.dx3rdNpcAttrLive", syncTotal);
        syncTotal();
      }

      const input = $base[0];
      if (input instanceof HTMLInputElement && !input.disabled) {
        input.focus();
        input.select?.();
      }
    }

    async _onSave($root) {
      const actor = this.actor;
      if (!actor?.canUserModify?.(game.user, "update")) return;
      const mode = this.mode;
      const prefix = modeToPrefix(mode);
      const def = mode === MODE_HP_MAX ? 10 : 0;
      const raw = $root.find("#npc-attr-setting-base-input").val();
      let n = Number.parseInt(String(raw ?? String(def)), 10);
      if (!Number.isFinite(n)) n = def;
      n = Math.trunc(n);
      /** @type {Record<string, unknown>} */
      let update;
      if (mode === MODE_INIT) update = { "system.attributes.init.npcBase": n };
      else if (mode === MODE_MOVE_BATTLE) update = { "system.attributes.move.npcBattleBase": n };
      else if (mode === MODE_ARMOR) update = { "system.attributes.armor.npcBase": n };
      else if (mode === MODE_EVASION) {
        const active = $root.find("#npc-attr-setting-evasion-active").prop("checked") === true;
        update = { "system.attributes.evasion.npcBase": n, "system.attributes.evasion.active": active };
      }
      else update = { "system.attributes.hp.npcMaxBase": n };
      await actor.update(update);
      ui.notifications.info(game.i18n.localize(`${prefix}.Saved`));
      this.close();
    }
  }

  /**
   * @param {Actor} actor
   * @param {typeof MODE_HP_MAX | typeof MODE_INIT | typeof MODE_MOVE_BATTLE | typeof MODE_ARMOR | typeof MODE_EVASION} mode
   */
  function open(actor, mode) {
    if (!actor || actor.type !== "npc") return;
    const dlg = new DX3rdNpcAttributesSettingDialog({ document: actor, mode: normalizeMode(mode) });
    void dlg.render({ force: true });
  }

  window.DX3rdNpcAttributesSettingDialog = {
    open,
    MODE_HP_MAX,
    MODE_INIT,
    MODE_MOVE_BATTLE,
    MODE_ARMOR,
    MODE_EVASION,
    DX3rdNpcAttributesSettingDialog
  };
})();
