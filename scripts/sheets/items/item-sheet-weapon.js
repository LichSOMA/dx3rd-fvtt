/* global foundry, game, $, Handlebars */

/**
 * 무기 아이템 시트 — 상세 / 효과(Option) / 대상(TargetApplied).
 * `item-sheet-syndrome.js`의 Play·Edit·설명 처리를 상속하되 `system`은 `item-weapon.js` 기본값을 쓴다.
 */
class DX3rdWeaponSheet extends window.DX3rdSheets.DX3rdBaseItemSheet {
  /** `mergeObject`는 `classes` 배열을 이어붙일 수 있어 시트 클래스는 통째로 교체 */
  static DEFAULT_OPTIONS = (() => {
    const opts = foundry.utils.duplicate(window.DX3rdSheets.DX3rdBaseItemSheet.DEFAULT_OPTIONS);
    opts.classes = ["dx3rd-fvtt", "sheet", "item", "weapon"];
    opts.position = { width: 600, height: 620 };
    return opts;
  })();

  static PARTS = {
    content: { template: "systems/dx3rd-fvtt/templates/items/items-sheet-weapon.hbs" }
  };

  /** 신드롬 능력치 기본값을 넣지 않기 위해 독립 컨텍스트(시트 템플릿에 신드롬 그리드 없음). */
  async _prepareContext(options) {
    await window.DX3rdItemPartialsReady;
    const context = await foundry.applications.api.HandlebarsApplicationMixin(
      foundry.applications.sheets.ItemSheetV2
    ).prototype._prepareContext.call(this, options);
    const item = context.document ?? this.item;
    context.item = item;
    context.system ??= item?.system ?? {};
    window.DX3rdItemUtils?.ensureWeaponSystemDefaults?.(context.system, item);
    context.weaponOptionEffectEnabled = context.system?.option?.state === true;

    const actorUtils = window.DX3rdActorUtils;
    context.weaponSkillSelectOptions =
      typeof actorUtils?.getWeaponSkillSelectOptions === "function"
        ? actorUtils.getWeaponSkillSelectOptions()
        : [{ value: "", label: "-" }];
    context.weaponSkillLabel =
      typeof actorUtils?.formatItemSkillKeyLabel === "function"
        ? actorUtils.formatItemSkillKeyLabel(context.system?.skill)
        : "-";

    context.weaponTypeSelectOptions = [
      { value: "", label: "-" },
      { value: "closed", label: game.i18n.localize("DX3rd.Items.ClosedWeapon") },
      { value: "ranged", label: game.i18n.localize("DX3rd.Items.RangedWeapon") }
    ];
    const wtVal = String(context.system?.weaponType ?? "");
    context.weaponTypeLabel =
      context.weaponTypeSelectOptions.find((o) => o.value === wtVal)?.label ?? (wtVal || "-");

    context.canEdit = this._isSheetEditing();
    context.owner = item?.isOwner ?? false;
    context.editable = this._isSheetEditing();
    context.canUpdateItem = this.isEditable;

    const enrich = window.DX3rdSharedItemSheet?.optionTab?.enrichOptionTabContext;
    if (typeof enrich === "function") enrich(context, item, "weapon");

    // 무기/비클: 실행 타이밍에서 "성공 시" 숨김
    const rt = Array.isArray(context.itemRunTimingSelectOptions) ? context.itemRunTimingSelectOptions : [];
    const filtered = rt.filter((o) => String(o?.value ?? "") !== "afterSuccess");
    context.itemRunTimingSelectOptions = filtered;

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
        (s, it) => window.DX3rdItemUtils?.ensureWeaponSystemDefaults?.(s, it)
      );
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
      dataGroup: "weapon",
      navClass: "dx3rd-sheet-tabs",
      panelClass: "dx3rd-sheet-tab-panel",
      clickNamespace: "dx3rdFvttWeaponTabs",
      activeTabKey: "_activeWeaponTab"
    });
    ot?.bindAttributeEffectButtons?.($el, this, {
      attrNs: "dx3rdWeaponAttrFx",
      targetNs: "dx3rdWeaponTargetAttrFx"
    });
    this._bindWeaponOptionFieldLocks($el);
    ot?.bindTargetAppliedFieldLocks?.($el, this, ".dx3rdWeaponTargetAppliedLock");
  }

  /**
   * 효과 탭 — 비활성/사용 초기화(무기는 +레벨 없음).
   * @param {JQuery} $el
   */
  _bindWeaponOptionFieldLocks($el) {
    const ns = ".dx3rdWeaponOptLock";
    const $opt = $el.find('input[name="system.option.state"]');
    const $runTiming = $el.find('select[name="system.runTiming"]');
    const $disable = $el.find('select[name="system.disable"]');
    const $broken = $el.find('input[name="system.broken"]');
    const $equip = $el.find("input.weapon-equip-checkbox");
    const $active = $el.find('input[type="checkbox"][name="system.active.state"]');
    const $reset = $el.find('select[name="system.used.reset"]');
    const $state = $el.find('input[name="system.used.state"]');
    const $max = $el.find('input[name="system.used.max"]');
    const $attackReset = $el.find('select[name="system.used.attackReset"]');
    const $attackState = $el.find('input[name="system.used.attackState"]');
    const $attackMax = $el.find('input[name="system.used.attackMax"]');

    /** 효과 미사용 시 타이밍·해제·사용 초기화 잠금 · 비활성(disable 공백) · 파괴(broken) */
    const applyActiveLock = () => {
      const optOn = $opt.length ? $opt.prop("checked") : Boolean(this.item.system?.option?.state);
      const d = $disable.length
        ? String($disable.val() ?? "")
        : String(this.item.system?.disable ?? "");
      const rt = $runTiming.length
        ? String($runTiming.val() ?? "")
        : String(this.item.system?.runTiming ?? "");
      const broken =
        $broken.length > 0 ? $broken.prop("checked") : Boolean(this.item.system?.broken);

      if ($runTiming.length && this._isSheetEditing()) {
        $runTiming.prop("disabled", !optOn);
      }
      if ($disable.length && this._isSheetEditing()) {
        $disable.prop("disabled", !optOn);
      }
      if ($reset.length && this._isSheetEditing()) {
        $reset.prop("disabled", !optOn);
      }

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
    const applyAttackReset = () => {
      const r = $attackReset.length
        ? String($attackReset.val() ?? "")
        : String(this.item.system?.used?.attackReset ?? "");
      const editing = this._isSheetEditing();
      if (r === "") {
        if (editing) {
          if ($attackState.length) $attackState.val(0).prop("disabled", true);
          if ($attackMax.length) $attackMax.val(0).prop("disabled", true);
        } else {
          // 플레이 모드: 공격 횟수 state는 조정 가능(무기 사용 횟수와 동일 패턴).
          const u = this.item.system?.used ?? {};
          if ($attackState.length) $attackState.val(Number(u.attackState) || 0).prop("disabled", false);
          if ($attackMax.length) $attackMax.val(Number(u.attackMax) || 0).prop("disabled", true);
        }
      } else {
        const u = this.item.system?.used ?? {};
        if ($attackState.length) $attackState.val(Number(u.attackState) || 0).prop("disabled", false);
        if ($attackMax.length) $attackMax.val(Number(u.attackMax) || 0).prop("disabled", false);
      }
    };

    if (!this._isSheetEditing()) {
      if ($active.length) applyActiveLock();
      if ($state.length && $max.length) applyReset();
      if ($attackState.length && $attackMax.length) applyAttackReset();
      return;
    }

    $opt.off(`change${ns}`).on(`change${ns}`, async (ev) => {
      const input = ev.currentTarget;
      if (!(input instanceof HTMLInputElement)) return;
      if (!this.isEditable || !this._isSheetEditing()) {
        applyActiveLock();
        applyReset();
        applyAttackReset();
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
      applyAttackReset();
    });
    $disable.off(`change${ns}`).on(`change${ns}`, applyActiveLock);
    $broken.off(`change${ns}`).on(`change${ns}`, applyActiveLock);
    $reset.off(`change${ns}`).on(`change${ns}`, applyReset);
    $runTiming.off(`change${ns}`).on(`change${ns}`, applyActiveLock);
    $attackReset.off(`change${ns}`).on(`change${ns}`, applyAttackReset);
    applyActiveLock();
    applyReset();
    applyAttackReset();
  }
}

window.DX3rdSheets = window.DX3rdSheets || {};
window.DX3rdSheets.DX3rdWeaponSheet = DX3rdWeaponSheet;
