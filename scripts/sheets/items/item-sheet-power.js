/* global foundry, game, ui, $, Handlebars */
// _buildWeaponSlotRows / _bindWeaponSlotTab: item-sheet-combo.js에 정의된 공용 헬퍼를 window 경유로 사용

/**
 * 효과 옵션 탭: 판정 `-`/닷지 → 공격 `-`; 비활성 `-` → 활성 끔; 사용 초기화 `-` → 0/0·+레벨 끔.
 * 공용 옵션 탭 컨텍스트·폼 병합은 `item-sheet.js` — `DX3rdSharedItemSheet.optionTab`.
 * @param {object} system
 */
function _applyPowerOptionRulesToSystem(system) {
  if (!system) return;
  const rt = String(system.rollType ?? "");
  if (rt === "" || rt === "dodge" || rt === "refer") system.attackType = "";
  system.used ??= {};
  system.active ??= {};
  if (String(system.disable ?? "") === "") {
    system.active.state = false;
  }
  // 사용 초기화가 `-`여도 사용 카운트 표시/증가는 유지(문서 기본값 규칙과 동일).
  system.targetApplied ??= {};
}

/**
 * 이펙트(`power`) 아이템 시트 — 상단은 신드롬과 유사하나 이름 열에 레벨 행 추가, 탭만 초안.
 * `DX3rd.Items.Power` 로컬라이징을 참고한다.
 */
class DX3rdPowerSheet extends window.DX3rdSheets.DX3rdBaseItemSheet {
  /** `mergeObject`는 `classes` 배열을 이어붙일 수 있어 `syndrome`과 동시에 붙지 않도록 통째로 교체 */
  static DEFAULT_OPTIONS = (() => {
    const opts = foundry.utils.duplicate(window.DX3rdSheets.DX3rdBaseItemSheet.DEFAULT_OPTIONS);
    opts.classes = ["dx3rd-fvtt", "sheet", "item", "power"];
    opts.position = { width: 600, height: 620 };
    return opts;
  })();

  static PARTS = {
    content: { template: "systems/dx3rd-fvtt/templates/items/items-sheet-power.hbs" }
  };

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const item = context.document ?? this.item;
    context.item = item;
    context.system ??= item?.system ?? {};
    context.owner = item?.isOwner ?? false;
    window.DX3rdItemUtils?.ensurePowerSystemDefaults?.(context.system, item);
    const enrich = window.DX3rdSharedItemSheet?.optionTab?.enrichOptionTabContext;
    if (typeof enrich === "function") enrich(context, item, "power");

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
        classes: "power-description-editor editor sized",
        dataset: {
          documentUuid: item.uuid
        }
      });
      context.descriptionField = new Handlebars.SafeString(el.outerHTML);
    }

    context.canEdit = this._isSheetEditing();
    context.owner = item?.isOwner ?? false;
    context.editable = this._isSheetEditing();

    // 무기 탭: weaponSlot 연결 목록
    const buildWS = window.DX3rdSheets?.buildWeaponSlotRows;
    context.weaponSlotRows = typeof buildWS === "function" ? buildWS(item) : [];

    return context;
  }

  /**
   * @override
   */
  async _updateObject(event, formData) {
    const expanded = foundry.utils.expandObject(formData);
    const proc = window.DX3rdSharedItemSheet?.optionTab?.processSystemUpdate;
    if (typeof proc === "function") {
      proc(this.item, expanded, formData, _applyPowerOptionRulesToSystem, (s, it) => {
        window.DX3rdItemUtils?.ensurePowerSystemDefaults?.(s, it);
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
      dataGroup: "power",
      navClass: "dx3rd-sheet-tabs",
      panelClass: "dx3rd-sheet-tab-panel",
      clickNamespace: "dx3rdFvttPowerTabs",
      activeTabKey: "_activePowerTab"
    });
    ot?.bindAttributeEffectButtons?.($el, this, {
      attrNs: "dx3rdPowerAttrFx",
      targetNs: "dx3rdPowerTargetAttrFx"
    });
    this._bindPowerOptionFieldLocks($el);
    ot?.bindTargetAppliedFieldLocks?.($el, this, ".dx3rdPowerTargetAppliedLock");
    window.DX3rdSheets?.bindWeaponSlotTab?.($el, this, "power");
  }

  /**
   * 옵션 탭: 판정/비활성/사용 초기화 변경 시 잠금 필드 DOM 동기화(저장 전에도 표시 일치).
   * @param {JQuery} $el
   */
  _bindPowerOptionFieldLocks($el) {
    const ns = ".dx3rdPowerOptLock";
    const $roll = $el.find('select[name="system.rollType"]');
    const $atk = $el.find('select[name="system.attackType"]');
    const $disable = $el.find('select[name="system.disable"]');
    const $runTiming = $el.find('select[name="system.runTiming"]');
    const $active = $el.find('input[type="checkbox"][name="system.active.state"]');
    const $reset = $el.find('select[name="system.used.reset"]');
    const $state = $el.find('input[name="system.used.state"]');
    const $max = $el.find('input[name="system.used.max"]');
    const $useLevel = $el.find('input[type="checkbox"][name="system.used.useLevel"]');

    const applyRoll = () => {
      const v = String($roll.val() ?? "");
      const locked = v === "" || v === "dodge" || v === "refer";
      if (locked) {
        $atk.val("").prop("disabled", true);
      } else {
        $atk.prop("disabled", false);
        const a = String(this.item.system?.attackType ?? "");
        if (a) $atk.val(a);
      }
    };
    const applyDisable = () => {
      const d = $disable.length
        ? String($disable.val() ?? "")
        : String(this.item.system?.disable ?? "");
      if (d === "") {
        $active.prop("checked", false).prop("disabled", true);
        if ($runTiming.length) $runTiming.val("").prop("disabled", true);
      } else {
        $active.prop("disabled", false);
        if ($runTiming.length) $runTiming.prop("disabled", false);
      }
    };
    const applyReset = () => {
      const r = $reset.length
        ? String($reset.val() ?? "")
        : String(this.item.system?.used?.reset ?? "");
      const editing = this._isSheetEditing();
      if (r === "") {
        if (editing) {
          $state.val(0).prop("disabled", true);
          $max.val(0).prop("disabled", true);
          $useLevel.prop("checked", false).prop("disabled", true);
        } else {
          // 플레이 모드: 사용 횟수 state는 조정 가능(무기 등과 동일 패턴). max/+레벨은 편집 불가.
          const u = this.item.system?.used ?? {};
          $state.val(Number(u.state) || 0).prop("disabled", false);
          $max.val(Number(u.max) || 0).prop("disabled", true);
          $useLevel.prop("checked", !!u.useLevel).prop("disabled", true);
        }
      } else {
        const u = this.item.system?.used ?? {};
        $state.val(Number(u.state) || 0).prop("disabled", false);
        $max.val(Number(u.max) || 0).prop("disabled", false);
        // +레벨 체크는 에딧 모드에서만 변경 가능
        $useLevel.prop("checked", !!u.useLevel).prop("disabled", !editing);
      }
    };

    if (!this._isSheetEditing()) {
      if ($active.length) applyDisable();
      if ($state.length && $max.length) applyReset();
      return;
    }

    $roll.off(`change${ns}`).on(`change${ns}`, applyRoll);
    $disable.off(`change${ns}`).on(`change${ns}`, applyDisable);
    $reset.off(`change${ns}`).on(`change${ns}`, applyReset);
    applyRoll();
    applyDisable();
    applyReset();
  }
}

window.DX3rdSheets = window.DX3rdSheets || {};
window.DX3rdSheets.DX3rdPowerSheet = DX3rdPowerSheet;
