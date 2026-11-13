/* global foundry, game, Handlebars */

/**
 * 로이스(`lois`) — 기타/무기 계열 레이아웃(탭 없음) + 해설.
 * `item-sheet.js`(ProseMirror 헬퍼) / `item-sheet-spell.js`(SimpleDesc) 이후 로드.
 */
class DX3rdLoisSheet extends window.DX3rdSheets.DX3rdBaseItemSheet {
  static DEFAULT_OPTIONS = (() => {
    const opts = foundry.utils.duplicate(window.DX3rdSheets.DX3rdBaseItemSheet.DEFAULT_OPTIONS);
    opts.classes = ["dx3rd-fvtt", "sheet", "item", "lois"];
    opts.position = { width: 600, height: 620 };
    return opts;
  })();

  static PARTS = {
    content: { template: "systems/dx3rd-fvtt/templates/items/items-sheet-lois.hbs" }
  };

  async _prepareContext(options) {
    const context = await foundry.applications.api.HandlebarsApplicationMixin(
      foundry.applications.sheets.ItemSheetV2
    ).prototype._prepareContext.call(this, options);
    const item = context.document ?? this.item;
    context.item = item;
    context.system ??= item?.system ?? {};
    window.DX3rdItemUtils?.ensureLoisSystemDefaults?.(context.system, item);

    context.sheetTopAriaKey = "DX3rd.Items.Lois";
    context.canEdit = this._isSheetEditing();
    context.owner = item?.isOwner ?? false;
    context.editable = this._isSheetEditing();
    context.canUpdateItem = this.isEditable;

    const loc = game.i18n.localize.bind(game.i18n);
    context.loisTypeSelectOptions = [
      { value: "-", label: "-" },
      { value: "S", label: loc("DX3rd.Lois.TypeS") },
      { value: "D", label: loc("DX3rd.Lois.TypeD") },
      { value: "E", label: loc("DX3rd.Lois.TypeE") },
      { value: "M", label: loc("DX3rd.Lois.Memory") }
    ];
    context.loisIsMemoryType = String(context.system?.type ?? "-") === "M";

    try {
      context.colorLoisOption = Boolean(game.settings.get("dx3rd-fvtt", "ColorLoisOption"));
    } catch (_e) {
      context.colorLoisOption = false;
    }

    context.loisColorSelectOptions = [
      { value: "-", label: "-" },
      { value: "Black", label: loc("DX3rd.Lois.Black") },
      { value: "Blue", label: loc("DX3rd.Lois.Blue") },
      { value: "Green", label: loc("DX3rd.Lois.Green") },
      { value: "Orange", label: loc("DX3rd.Lois.Orange") },
      { value: "Purple", label: loc("DX3rd.Lois.Purple") },
      { value: "Red", label: loc("DX3rd.Lois.Red") },
      { value: "White", label: loc("DX3rd.Lois.White") },
      { value: "Yellow", label: loc("DX3rd.Lois.Yellow") }
    ];
    const currentColor = String(context.system?.color ?? "Black") || "Black";
    context.loisColorReadonlyLabel =
      currentColor === "-" ? "-" : loc(`DX3rd.Lois.${currentColor}`);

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

  async _updateObject(event, formData) {
    const expanded = foundry.utils.expandObject(formData);
    const system = expanded?.system;
    if (system && typeof system === "object") {
      window.DX3rdItemUtils?.ensureLoisSystemDefaults?.(system, this.item);
    }
    const flattened = foundry.utils.flattenObject(expanded);
    return super._updateObject(event, flattened);
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    const el = this.element;
    if (!el) return;
    const $el = el.jquery ? el : $(el);
    this._bindLoisEmotionControls($el);
  }

  /**
   * 로이스 감정(긍정/부정) 상태 체크 — 상호배타 및 타입별 잠금 규칙.
   * @param {JQuery} $el
   */
  _bindLoisEmotionControls($el) {
    const ns = ".dx3rdLoisEmotion";
    const $type = $el.find('select[name="system.type"]');
    const $posCheck = $el.find('input[name="system.positive.state"]');
    const $negCheck = $el.find('input[name="system.negative.state"]');
    const $posFeeling = $el.find('input[name="system.positive.feeling"]');
    const $negFeeling = $el.find('input[name="system.negative.feeling"]');
    if (!$posCheck.length || !$negCheck.length) return;

    const applyLocks = () => {
      if (!this._isSheetEditing()) return;
      const t = String(($type.val?.() ?? this.item?.system?.type ?? "-")).trim() || "-";
      const isDE = t === "D" || t === "E";
      const isM = t === "M";

      if (isDE) {
        $posCheck.prop("checked", false);
        $negCheck.prop("checked", false);
        $posFeeling.val("-").prop("disabled", true);
        $negFeeling.val("-").prop("disabled", true);
        return;
      }

      $posFeeling.prop("disabled", false);
      $negFeeling.prop("disabled", false);

      const posOn = Boolean($posCheck.prop("checked"));
      const negOn = Boolean($negCheck.prop("checked"));

      // 상호배타(둘 다 켜짐 방지): UI에서 즉시 반영
      if (posOn && negOn) {
        $negCheck.prop("checked", false);
      }

      if (isM) {
        if (!Boolean($posCheck.prop("checked"))) $posFeeling.val("-").prop("disabled", true);
        if (!Boolean($negCheck.prop("checked"))) $negFeeling.val("-").prop("disabled", true);
      }
    };

    $posCheck
      .off(`change${ns}`)
      .on(`change${ns}`, () => {
        if (!this._isSheetEditing()) return;
        if ($posCheck.prop("checked")) $negCheck.prop("checked", false);
        applyLocks();
      });

    $negCheck
      .off(`change${ns}`)
      .on(`change${ns}`, () => {
        if (!this._isSheetEditing()) return;
        if ($negCheck.prop("checked")) $posCheck.prop("checked", false);
        applyLocks();
      });

    $type.off(`change${ns}`).on(`change${ns}`, applyLocks);
    applyLocks();
  }
}

window.DX3rdSheets = window.DX3rdSheets || {};
window.DX3rdSheets.DX3rdLoisSheet = DX3rdLoisSheet;
