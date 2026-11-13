/* global foundry, game, $, Handlebars, ui */

/**
 * 커넥션 아이템 시트 — 상세 4열 · 효과(실행 타이밍·해제 1행, 이하 비클과 동일). 대상 탭 없음.
 * 효과 사용 체크 없음(`option.state` 항상 true, 시트에 체크박스 없음).
 */
class DX3rdConnectionSheet extends window.DX3rdSheets.DX3rdBaseItemSheet {
  static DEFAULT_OPTIONS = (() => {
    const opts = foundry.utils.duplicate(window.DX3rdSheets.DX3rdBaseItemSheet.DEFAULT_OPTIONS);
    opts.classes = ["dx3rd-fvtt", "sheet", "item", "connection"];
    opts.position = { width: 600, height: 620 };
    return opts;
  })();

  static PARTS = {
    content: { template: "systems/dx3rd-fvtt/templates/items/items-sheet-connection.hbs" }
  };

  async _prepareContext(options) {
    const context = await foundry.applications.api.HandlebarsApplicationMixin(
      foundry.applications.sheets.ItemSheetV2
    ).prototype._prepareContext.call(this, options);
    const item = context.document ?? this.item;
    context.item = item;
    context.system ??= item?.system ?? {};
    window.DX3rdItemUtils?.ensureConnectionSystemDefaults?.(context.system, item);
    context.weaponOptionEffectEnabled = true;

    const actorUtils = window.DX3rdActorUtils;
    context.connectionSkillSelectOptions =
      typeof actorUtils?.getConnectionSkillSelectOptions === "function"
        ? actorUtils.getConnectionSkillSelectOptions()
        : [{ value: "", label: "-" }];
    context.connectionSkillLabel =
      typeof actorUtils?.formatItemSkillKeyLabel === "function"
        ? actorUtils.formatItemSkillKeyLabel(context.system?.skill)
        : "-";

    context.canEdit = this._isSheetEditing();
    context.owner = item?.isOwner ?? false;
    context.editable = this._isSheetEditing();
    context.canUpdateItem = this.isEditable;

    const enrich = window.DX3rdSharedItemSheet?.optionTab?.enrichOptionTabContext;
    if (typeof enrich === "function") enrich(context, item, "weapon");

    // 실행 타이밍(표시): 커넥션은 항상 즉시
    const imm = game.i18n.localize("DX3rd.CommonData.RunImmediate");
    context.itemRunTimingDisplayLabel = imm;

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
    expanded.system ??= {};
    if (expanded.system.buy === undefined) expanded.system.buy = false;
    const proc = window.DX3rdSharedItemSheet?.optionTab?.processSystemUpdate;
    if (typeof proc === "function") {
      proc(
        this.item,
        expanded,
        formData,
        (system) => window.DX3rdItemUtils?.applyWeaponOptionRulesToSystem?.(system),
        (s, it) => window.DX3rdItemUtils?.ensureConnectionSystemDefaults?.(s, it)
      );
    }
    if (expanded.system && typeof expanded.system === "object") {
      expanded.system.option ??= {};
      expanded.system.option.state = true;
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
      dataGroup: "connection",
      navClass: "dx3rd-sheet-tabs",
      panelClass: "dx3rd-sheet-tab-panel",
      clickNamespace: "dx3rdFvttConnectionTabs",
      activeTabKey: "_activeConnectionTab"
    });
    ot?.bindAttributeEffectButtons?.($el, this, {
      attrNs: "dx3rdConnectionAttrFx",
      targetNs: "dx3rdConnectionTargetAttrFx"
    });
    this._bindConnectionOptionFieldLocks($el);
  }

  /**
   * 효과 탭 — 효과 사용 체크 없음: 실행 타이밍·해제·활성·사용 횟수만 잠금.
   * @param {JQuery} $el
   */
  _bindConnectionOptionFieldLocks($el) {
    const ns = ".dx3rdConnectionOptLock";
    const $runTiming = $el.find('select[name="system.runTiming"]');
    const $disable = $el.find('select[name="system.disable"]');
    const $active = $el.find('input[type="checkbox"][name="system.active.state"]');
    const $reset = $el.find('select[name="system.used.reset"]');
    const $state = $el.find('input[name="system.used.state"]');
    const $max = $el.find('input[name="system.used.max"]');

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
      if ($reset.length && this._isSheetEditing()) {
        $reset.prop("disabled", false);
      }

      if (d === "") {
        $active.prop("checked", false).prop("disabled", true);
      } else {
        $active.prop("disabled", false);
      }
    };

    const applyReset = () => {
      const r = $reset.length
        ? String($reset.val() ?? "")
        : String(this.item.system?.used?.reset ?? "");
      if (r === "") {
        $state.val(0).prop("disabled", true);
        $max.val(0).prop("disabled", true);
      } else {
        const u = this.item.system?.used ?? {};
        $state.val(Number(u.state) || 0).prop("disabled", false);
        $max.val(Number(u.max) || 0).prop("disabled", false);
      }
    };

    if (!this._isSheetEditing()) {
      if ($active.length) applyActiveLock();
      if ($state.length && $max.length) applyReset();
      return;
    }

    $disable.off(`change${ns}`).on(`change${ns}`, () => {
      applyActiveLock();
      applyReset();
    });
    $reset.off(`change${ns}`).on(`change${ns}`, applyReset);
    applyActiveLock();
    applyReset();
  }
}

window.DX3rdSheets = window.DX3rdSheets || {};
window.DX3rdSheets.DX3rdConnectionSheet = DX3rdConnectionSheet;
