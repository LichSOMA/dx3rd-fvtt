/* global foundry, game, $, Handlebars */

/**
 * 일회용(`type: "expendable"`) 아이템 시트 — 상세 그리드 · 효과(Option) · 대상(TargetApplied).
 * 효과 사용 체크 없음(`option.state` 항상 true, 커넥션과 동일).
 */
class DX3rdExpendableSheet extends window.DX3rdSheets.DX3rdBaseItemSheet {
  static DEFAULT_OPTIONS = (() => {
    const opts = foundry.utils.duplicate(window.DX3rdSheets.DX3rdBaseItemSheet.DEFAULT_OPTIONS);
    opts.classes = ["dx3rd-fvtt", "sheet", "item", "expendable"];
    opts.position = { width: 600, height: 620 };
    return opts;
  })();

  static PARTS = {
    content: { template: "systems/dx3rd-fvtt/templates/items/items-sheet-expendable.hbs" }
  };

  async _prepareContext(options) {
    await window.DX3rdItemPartialsReady;
    const context = await foundry.applications.api.HandlebarsApplicationMixin(
      foundry.applications.sheets.ItemSheetV2
    ).prototype._prepareContext.call(this, options);
    const item = context.document ?? this.item;
    context.item = item;
    context.system ??= item?.system ?? {};
    window.DX3rdItemUtils?.ensureExpendableSystemDefaults?.(context.system, item);
    context.weaponOptionEffectEnabled = true;

    context.sheetTabGroup = "expendable";
    context.sheetTopAriaKey = "DX3rd.Items.Expendable";

    context.canEdit = this._isSheetEditing();
    context.owner = item?.isOwner ?? false;
    context.editable = this._isSheetEditing();
    context.canUpdateItem = this.isEditable;

    const enrich = window.DX3rdSharedItemSheet?.optionTab?.enrichOptionTabContext;
    if (typeof enrich === "function") enrich(context, item, "weapon");
    /** 일회용은 플레이 모드에서도 사용 횟수/상한을 다른 아이템처럼 조정 가능 */
    context.powerUseLockedByReset = false;

    // 실행 타이밍(표시): 일회용은 항상 즉시
    const imm = game.i18n.localize("DX3rd.CommonData.RunImmediate");
    context.itemRunTimingDisplayLabel = imm;
    context.itemTargetAppliedRunTimingDisplayLabel = imm;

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
      proc(
        this.item,
        expanded,
        formData,
        (system) => window.DX3rdItemUtils?.applyExpendableOptionRulesToSystem?.(system),
        (s, it) => window.DX3rdItemUtils?.ensureExpendableSystemDefaults?.(s, it)
      );
    }
    if (expanded.system && typeof expanded.system === "object") {
      expanded.system.option ??= {};
      expanded.system.option.state = true;
      expanded.system.used ??= {};
      expanded.system.used.reset = "afterScenario";
      expanded.system.runTiming = "immediate";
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
      dataGroup: "expendable",
      navClass: "dx3rd-sheet-tabs",
      panelClass: "dx3rd-sheet-tab-panel",
      clickNamespace: "dx3rdFvttExpendableTabs",
      activeTabKey: "_activeExpendableTab"
    });
    ot?.bindAttributeEffectButtons?.($el, this, {
      attrNs: "dx3rdExpendableAttrFx",
      targetNs: "dx3rdExpendableTargetAttrFx"
    });
    this._bindExpendableOptionFieldLocks($el);
    ot?.bindTargetAppliedFieldLocks?.($el, this, ".dx3rdExpendableTargetAppliedLock");
  }

  /**
   * 효과 탭 — 효과 사용 체크 없음(커넥션과 동일): 실행 타이밍·해제·활성·사용 횟수만 잠금. 상한은 소지 개수 표시.
   * @param {JQuery} $el
   */
  _bindExpendableOptionFieldLocks($el) {
    const ns = ".dx3rdExpendableOptLock";
    const $runTiming = $el.find('select[name="system.runTiming"]');
    const $disable = $el.find('select[name="system.disable"]');
    const $active = $el.find('input[type="checkbox"][name="system.active.state"]');
    const $split = $el.find(".dx3rd-sheet-tab-panel--option .item-option-split");
    const $state = $split.find('input[name="system.used.state"]');
    const $max = $split.find('input[name="system.used.max"]');

    const applyActiveLock = () => {
      const d = $disable.length
        ? String($disable.val() ?? "")
        : String(this.item.system?.disable ?? "");
      if ($runTiming.length && this._isSheetEditing()) {
        $runTiming.val("immediate").prop("disabled", true);
      }
      if ($disable.length && this._isSheetEditing()) {
        $disable.prop("disabled", false);
      }

      if (d === "") {
        $active.prop("checked", false).prop("disabled", true);
      } else {
        $active.prop("disabled", false);
      }
    };

    const applyReset = () => {
      const u = this.item.system?.used ?? {};
      const mx = Math.max(0, Math.floor(Number(u.max) || 0));
      $state.val(Number(u.state) || 0).prop("disabled", false);
      if ($max.length) $max.val(mx).prop("disabled", false);
    };

    if (!this._isSheetEditing()) {
      if ($active.length) applyActiveLock();
      if ($state.length) applyReset();
      return;
    }

    $disable.off(`change${ns}`).on(`change${ns}`, () => {
      applyActiveLock();
      applyReset();
    });
    applyActiveLock();
    applyReset();
  }
}

window.DX3rdSheets = window.DX3rdSheets || {};
window.DX3rdSheets.DX3rdExpendableSheet = DX3rdExpendableSheet;
