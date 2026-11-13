/* global foundry, game, $, Handlebars */

/**
 * 적용 효과(`applied`) 아이템 시트 — 상세(해설)·효과(`targetApplied` 단순).
 */
function _applyAppliedOptionRulesToSystem(system) {
  if (!system) return;
  system.targetApplied ??= {};
}

class DX3rdAppliedSheet extends window.DX3rdSheets.DX3rdBaseItemSheet {
  static DEFAULT_OPTIONS = (() => {
    const opts = foundry.utils.duplicate(window.DX3rdSheets.DX3rdBaseItemSheet.DEFAULT_OPTIONS);
    opts.classes = ["dx3rd-fvtt", "sheet", "item", "applied"];
    opts.position = { width: 600, height: 560 };
    return opts;
  })();

  static PARTS = {
    content: { template: "systems/dx3rd-fvtt/templates/items/items-sheet-applied.hbs" }
  };

  async _prepareContext(options) {
    const context = await foundry.applications.api.HandlebarsApplicationMixin(
      foundry.applications.sheets.ItemSheetV2
    ).prototype._prepareContext.call(this, options);
    const item = context.document ?? this.item;
    context.item = item;
    context.system ??= item?.system ?? {};
    window.DX3rdItemUtils?.ensureAppliedSystemDefaults?.(context.system, item);

    context.sheetTabGroup = "applied";
    context.sheetTopAriaKey = "DX3rd.Items.Applied";

    context.canEdit = this._isSheetEditing();
    context.owner = item?.isOwner ?? false;
    context.editable = this._isSheetEditing();
    context.canUpdateItem = this.isEditable;

    const enrich = window.DX3rdSharedItemSheet?.optionTab?.enrichOptionTabContext;
    if (typeof enrich === "function") enrich(context, item, "applied");

    const TextEditor = foundry.applications.ux.TextEditor;
    const rawDesc = context.system.description ?? "";
    context.enrichedDescription = await TextEditor.enrichHTML(rawDesc, {
      async: true,
      relativeTo: item,
      secrets: item.isOwner
    });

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

  /**
   * @override
   */
  async _updateObject(event, formData) {
    const expanded = foundry.utils.expandObject(formData);
    const proc = window.DX3rdSharedItemSheet?.optionTab?.processSystemUpdate;
    if (typeof proc === "function") {
      proc(this.item, expanded, formData, _applyAppliedOptionRulesToSystem, (s, it) => {
        window.DX3rdItemUtils?.ensureAppliedSystemDefaults?.(s, it);
      });
    }
    const flattened = foundry.utils.flattenObject(expanded);
    return super._updateObject(event, flattened);
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    const el = this.element;
    if (!el) return;
    const $el = el.jquery ? el : $(el);
    const ot = window.DX3rdSharedItemSheet?.optionTab;
    ot?.bindTabs?.($el, this, {
      dataGroup: "applied",
      navClass: "dx3rd-sheet-tabs",
      panelClass: "dx3rd-sheet-tab-panel",
      clickNamespace: "dx3rdFvttAppliedTabs",
      activeTabKey: "_activeAppliedTab",
      defaultTab: "option"
    });
    ot?.bindAttributeEffectButtons?.($el, this, {
      attrNs: "dx3rdAppliedAttrFx",
      targetNs: "dx3rdAppliedTargetAttrFx"
    });
  }
}

window.DX3rdSheets = window.DX3rdSheets || {};
window.DX3rdSheets.DX3rdAppliedSheet = DX3rdAppliedSheet;
