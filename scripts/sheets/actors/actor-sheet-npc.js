/* global foundry, game, $ */

/**
 * NPC 액터 시트 — `DX3rdRenderActorSheet` 상속.
 * `sheets/actors/actor-sheet.js` 이후 로드.
 *
 * - `_prepareContext`는 캐릭터와 동일한 ` _prepareCharacterNpcSheetContext`만 사용(중복 제거).
 * - NPC 수치 클릭 → `DX3rdNpcAttributesSettingDialog`: `_onRender` 참고.
 */

const _dx3rdNpcSheetShared = window.DX3rdActorSheetShared ?? {};

class DX3rdNpcSheet extends window.DX3rdRenderActorSheet {
  static DEFAULT_OPTIONS = foundry.utils.mergeObject(foundry.utils.deepClone(super.DEFAULT_OPTIONS), {
    classes: ["dx3rd-fvtt", "sheet", "actor", "npc"],
    position: { width: 850, height: 800 },
    window: { contentTag: "div", contentClasses: ["dx3rd-fvtt-sheet-content"] },
    form: { submitOnChange: true } // DocumentSheetV2 기본 false — 변경 반영용
  });

  static PARTS = {
    content: { template: `systems/${_dx3rdNpcSheetShared.DX3RD_SYSTEM_ID}/templates/actors/npc-sheet.hbs` }
  };

  async _prepareContext(options) {
    return this._prepareCharacterNpcSheetContext(options);
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    const el = this.element;
    if (!el) return;
    const $el = el.jquery ? el : $(el);
    const D = window.DX3rdNpcAttributesSettingDialog;
    $el
      .off("click.dx3rdFvttNpcAttrSetting")
      .on("click.dx3rdFvttNpcAttrSetting", "[data-npc-attr]", (ev) => {
        if (!this._isSheetEditing?.() || !this.actor?.isOwner) return;
        const attr = ev.currentTarget?.dataset?.npcAttr;
        if (!attr) return;
        ev.preventDefault();
        ev.stopPropagation();
        if (attr === "hpMax") D?.open?.(this.actor, D.MODE_HP_MAX);
        else if (attr === "init") D?.open?.(this.actor, D.MODE_INIT);
        else if (attr === "moveBattle") D?.open?.(this.actor, D.MODE_MOVE_BATTLE);
        else if (attr === "armor") D?.open?.(this.actor, D.MODE_ARMOR);
        else if (attr === "evasion") D?.open?.(this.actor, D.MODE_EVASION);
      });
  }
}

window.DX3rdSheets = Object.assign(window.DX3rdSheets || {}, {
  DX3rdNpcSheet
});
