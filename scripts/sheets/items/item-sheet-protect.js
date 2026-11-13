/* global foundry, game, $, Handlebars, ui */

/**
 * 방어구 아이템 시트 — 상세 그리드 · 효과(Option) · 대상(TargetApplied).
 * 효과·대상 탭은 비클과 동일 마크업·컨텍스트(`enrichOptionTabContext` · `processSystemUpdate`).
 */
class DX3rdProtectSheet extends window.DX3rdSheets.DX3rdBaseItemSheet {
  static DEFAULT_OPTIONS = (() => {
    const opts = foundry.utils.duplicate(window.DX3rdSheets.DX3rdBaseItemSheet.DEFAULT_OPTIONS);
    opts.classes = ["dx3rd-fvtt", "sheet", "item", "protect"];
    opts.position = { width: 600, height: 620 };
    return opts;
  })();

  static PARTS = {
    content: { template: "systems/dx3rd-fvtt/templates/items/items-sheet-protect.hbs" }
  };

  async _prepareContext(options) {
    await window.DX3rdItemPartialsReady;
    const context = await foundry.applications.api.HandlebarsApplicationMixin(
      foundry.applications.sheets.ItemSheetV2
    ).prototype._prepareContext.call(this, options);
    const item = context.document ?? this.item;
    context.item = item;
    context.system ??= item?.system ?? {};
    window.DX3rdItemUtils?.ensureProtectSystemDefaults?.(context.system, item);
    context.weaponOptionEffectEnabled = context.system?.option?.state === true;

    const g = typeof game !== "undefined" ? game : null;
    const loc = (k) => (g?.i18n?.localize ? g.i18n.localize(k) : k);
    context.protectTypeSelectOptions = [
      { value: "normal", label: loc("DX3rd.Items.NormalProtect") },
      { value: "aid", label: loc("DX3rd.Items.AidProtect") }
    ];
    context.protectTypeLabelKey =
      context.system?.protectType === "aid" ? "DX3rd.Items.AidProtect" : "DX3rd.Items.NormalProtect";

    context.canEdit = this._isSheetEditing();
    context.owner = item?.isOwner ?? false;
    context.editable = this._isSheetEditing();
    context.canUpdateItem = this.isEditable;

    const enrich = window.DX3rdSharedItemSheet?.optionTab?.enrichOptionTabContext;
    if (typeof enrich === "function") enrich(context, item, "weapon");

    // 실행 타이밍(표시): 효과 사용 시 항상 즉시(옵션 해제 타이밍과 무관)
    const imm = game.i18n.localize("DX3rd.CommonData.RunImmediate");
    context.itemRunTimingDisplayLabel = context.system?.option?.state === true ? imm : "-";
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
        (system) => window.DX3rdItemUtils?.applyWeaponOptionRulesToSystem?.(system),
        (s, it) => window.DX3rdItemUtils?.ensureProtectSystemDefaults?.(s, it)
      );
    }
    if (expanded.system && typeof expanded.system === "object") {
      expanded.system.option ??= {};
      expanded.system.runTiming = expanded.system.option.state ? "immediate" : "";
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
      dataGroup: "protect",
      navClass: "dx3rd-sheet-tabs",
      panelClass: "dx3rd-sheet-tab-panel",
      clickNamespace: "dx3rdFvttProtectTabs",
      activeTabKey: "_activeProtectTab"
    });
    ot?.bindAttributeEffectButtons?.($el, this, {
      attrNs: "dx3rdProtectAttrFx",
      targetNs: "dx3rdProtectTargetAttrFx"
    });
    this._bindProtectOptionFieldLocks($el);
    ot?.bindTargetAppliedFieldLocks?.($el, this, ".dx3rdProtectTargetAppliedLock");
  }

  /**
   * 효과 탭 — 비활성/사용 초기화(비클과 동일, 공격 횟수·공격 초기화 없음).
   * @param {JQuery} $el
   */
  _bindProtectOptionFieldLocks($el) {
    const ns = ".dx3rdProtectOptLock";
    const $opt = $el.find('input[name="system.option.state"]');
    const $runTiming = $el.find('select[name="system.runTiming"]');
    const $disable = $el.find('select[name="system.disable"]');
    const $broken = $el.find('input[name="system.broken"]');
    const $equip = $el.find("input.weapon-equip-checkbox");
    const $active = $el.find('input[type="checkbox"][name="system.active.state"]');
    const $reset = $el.find('select[name="system.used.reset"]');
    const $state = $el.find('input[name="system.used.state"]');
    const $max = $el.find('input[name="system.used.max"]');

    const applyActiveLock = () => {
      const optOn = $opt.length ? $opt.prop("checked") : Boolean(this.item.system?.option?.state);
      const d = $disable.length
        ? String($disable.val() ?? "")
        : String(this.item.system?.disable ?? "");
      if ($runTiming.length && this._isSheetEditing()) {
        $runTiming.val("immediate").prop("disabled", true);
      }
      if ($disable.length && this._isSheetEditing()) {
        $disable.prop("disabled", !optOn);
      }
      if ($reset.length && this._isSheetEditing()) {
        $reset.prop("disabled", !optOn);
      }

      const broken =
        $broken.length > 0 ? $broken.prop("checked") : Boolean(this.item.system?.broken);
      if (!optOn) {
        $active.prop("checked", false).prop("disabled", true);
      } else if (d === "") {
        $active.prop("checked", false).prop("disabled", true);
      } else if (broken) {
        $active.prop("checked", false).prop("disabled", true);
      } else {
        $active.prop("disabled", false);
      }
      if ($equip.length && this.isEditable && this._isSheetEditing()) {
        if (broken) {
          $equip.prop("checked", false).prop("disabled", true);
        } else {
          $equip.prop("disabled", false);
        }
      }
    };
    const applyReset = () => {
      const optOn = $opt.length ? $opt.prop("checked") : Boolean(this.item.system?.option?.state);
      const r = $reset.length
        ? String($reset.val() ?? "")
        : String(this.item.system?.used?.reset ?? "");
      if (!optOn || r === "") {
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

    $opt.off(`change${ns}`).on(`change${ns}`, async (ev) => {
      const input = ev.currentTarget;
      if (!(input instanceof HTMLInputElement)) return;
      if (!this.isEditable || !this._isSheetEditing()) {
        applyActiveLock();
        applyReset();
        return;
      }
      const on = input.checked;
      const revert = !on;
      try {
        if (!on) {
          await this.item.update({
            "system.option.state": false,
            "system.runTiming": "",
            "system.disable": "",
            "system.used.reset": "",
            "system.active.state": false
          });
        } else {
          await this.item.update({ "system.option.state": true });
        }
      } catch (err) {
        input.checked = revert;
        const msg = err instanceof Error ? err.message : String(err);
        ui.notifications?.error?.(msg);
        return;
      }
      applyActiveLock();
      applyReset();
    });
    $disable.off(`change${ns}`).on(`change${ns}`, applyActiveLock);
    $broken.off(`change${ns}`).on(`change${ns}`, applyActiveLock);
    $reset.off(`change${ns}`).on(`change${ns}`, applyReset);
    applyActiveLock();
    applyReset();
  }
}

window.DX3rdSheets = window.DX3rdSheets || {};
window.DX3rdSheets.DX3rdProtectSheet = DX3rdProtectSheet;
