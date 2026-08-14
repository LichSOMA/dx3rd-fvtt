/* global foundry, game, ui, $, Handlebars */

/**
 * 신드롬 아이템 시트(설명 편집 + 신드롬 전용 컨텍스트).
 */
class DX3rdSyndromeSheet extends window.DX3rdSheets.DX3rdBaseItemSheet {

  static DEFAULT_OPTIONS = foundry.utils.mergeObject(super.DEFAULT_OPTIONS, {
    classes: ["dx3rd-fvtt", "sheet", "item", "syndrome"],
    position: { width: 480, height: 520 },
    window: { contentTag: "div", contentClasses: ["dx3rd-fvtt-sheet-content"] }
  });

  static PARTS = {
    content: { template: "systems/dx3rd-fvtt/templates/items/items-sheet-syndrome.hbs" }
  };

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const item = context.document ?? this.item;
    context.item = item;
    context.system ??= item?.system ?? {};
    window.DX3rdItemUtils?.ensureSyndromeSystemDefaults?.(context.system);
    context.canEdit = this._isSheetEditing();
    context.owner = item?.isOwner ?? false;
    context.editable = this._isSheetEditing();

    const TextEditor = foundry.applications.ux.TextEditor;
    const rawDesc = context.system.description ?? "";
    context.enrichedDescription = await TextEditor.enrichHTML(rawDesc, {
      async: true,
      relativeTo: item,
      secrets: item.isOwner
    });

    /**
     * ApplicationV2에서는 `{{editor}}`가 V1 `activateEditor`에 의존해 편집 버튼이 동작하지 않음(#12989).
     * `HTMLProseMirrorElement`(태그 `prose-mirror`)에 `toggled: false`로 바로 편집기를 연다.
     * @see https://github.com/foundryvtt/foundryvtt/issues/12989
     */
    const PM = foundry.applications.elements?.HTMLProseMirrorElement;
    context.descriptionField = null;
    if (this._isSheetEditing() && PM?.create) {
      const el = PM.create({
        name: "system.description",
        value: rawDesc,
        toggled: false,
        disabled: false,
        collaborate: false,
        rootId: context.rootId,
        classes: "dx3rd-desc__editor editor sized",
        dataset: {
          documentUuid: item.uuid
        }
      });
      context.descriptionField = new Handlebars.SafeString(el.outerHTML);
    }

    return context;
  }
}

window.DX3rdSheets = window.DX3rdSheets || {};
window.DX3rdSheets.DX3rdSyndromeSheet = DX3rdSyndromeSheet;
