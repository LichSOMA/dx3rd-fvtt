/* global foundry, game, ui, $, Handlebars */

/**
 * weaponSlot 탭: 아이템에 연결된 무기/비클 목록을 컨텍스트용 배열로 반환.
 * 무기와 비클 각각 타입에 맞는 메타데이터를 포함한다.
 * @param {foundry.documents.Item|null} item
 */
function _buildWeaponSlotRows(item) {
  const actor = item?.actor;
  const ids = Array.isArray(item?.system?.weaponSlot?.weaponItemIds)
    ? item.system.weaponSlot.weaponItemIds
    : [];

  const au = window.DX3rdActorUtils;
  const evalFn =
    typeof au?.evalItemAddFormula === "function"
      ? (wItem, formula) => {
          try {
            const v = au.evalItemAddFormula(actor, wItem, formula);
            return v !== undefined && v !== null ? String(v) : String(formula ?? "");
          } catch (_e) {
            return String(formula ?? "");
          }
        }
      : (_wItem, formula) => String(formula ?? "");
  const skillLabelFn =
    typeof au?.formatItemSkillKeyLabel === "function"
      ? (key) => au.formatItemSkillKeyLabel(key)
      : (key) => String(key ?? "-");

  return ids.map((id) => {
    const wItem = actor?.items?.get?.(id);
    if (!wItem) {
      return { id, missing: true, name: id, img: "icons/svg/unknown.svg", itemType: "" };
    }
    const base = {
      id,
      missing: false,
      name: wItem.name ?? "",
      img: wItem.img ?? "icons/svg/unknown.svg",
      itemType: wItem.type
    };
    if (wItem.type === "weapon") {
      const loc = game.i18n.localize.bind(game.i18n);
      const wt = String(wItem.system?.weaponType ?? "");
      return {
        ...base,
        weaponTypeLabel: wt === "closed" ? loc("DX3rd.Items.ClosedWeapon") : loc("DX3rd.Items.RangedWeapon"),
        skillLabel: skillLabelFn(wItem.system?.skill),
        modify: evalFn(wItem, wItem.system?.modify),
        attack: evalFn(wItem, wItem.system?.attack),
        guard: evalFn(wItem, wItem.system?.guard),
        range: String(wItem.system?.range ?? "-")
      };
    } else if (wItem.type === "vehicle") {
      return {
        ...base,
        skillLabel: skillLabelFn(wItem.system?.skill),
        attack: evalFn(wItem, wItem.system?.attack),
        initiative: evalFn(wItem, wItem.system?.initiative),
        armor: evalFn(wItem, wItem.system?.armor),
        move: evalFn(wItem, wItem.system?.move)
      };
    }
    return base;
  });
}

/**
 * weaponSlot 탭: 무기/비클 검색·추가·제거 이벤트 바인딩.
 * @param {JQuery} $el
 * @param {object} sheet - 시트 인스턴스
 * @param {string} dataGroup - 탭 데이터 그룹 ("combo"|"power"|"psionic")
 */
function _bindWeaponSlotTab($el, sheet, dataGroup) {
  const $panel = $el.find(`.dx3rd-sheet-tab-panel[data-group="${dataGroup}"][data-tab="weapon"]`);
  if (!$panel.length) return;

  const $input = $panel.find("input.dx3rd-weapon-slot-search-input");
  const $results = $panel.find(".dx3rd-weapon-slot-search-results");
  if (!$input.length || !$results.length) return;

  const addAria = game.i18n.localize("Basic.Add");
  const noneLabel = game.i18n.localize("Basic.NoSearchResults");
  const actor = sheet.item?.actor;

  const renderResults = () => {
    const q = String($input.val() ?? "")
      .trim()
      .toLowerCase();
    const current = new Set(sheet.item?.system?.weaponSlot?.weaponItemIds ?? []);
    const weapons = actor
      ? Array.from(actor.items.filter((i) => i.type === "weapon" || i.type === "vehicle"))
      : [];
    const matches = !q
      ? []
      : weapons
          .filter((w) => !current.has(w.id) && String(w.name ?? "").toLowerCase().includes(q))
          .slice(0, 40);

    $results.empty();
    if (!q) {
      $results.attr("hidden", "hidden");
      return;
    }
    $results.removeAttr("hidden");
    if (!matches.length) {
      $results.append(
        `<li class="dx3rd-weapon-slot-search-empty">${foundry.utils.escapeHTML(noneLabel)}</li>`
      );
      return;
    }
    const addAriaEsc = foundry.utils.escapeHTML(addAria);
    for (const w of matches) {
      const id = w.id;
      const title = foundry.utils.escapeHTML(w.name ?? "");
      const img = foundry.utils.escapeHTML(w.img ?? "icons/svg/unknown.svg");
      const $li = $(
        `<li class="dx3rd-weapon-slot-search-row" data-item-id="${foundry.utils.escapeHTML(id)}"></li>`
      );
      $li.append(`<img class="dx3rd-weapon-slot-search-icon" src="${img}" alt="" />`);
      $li.append(`<span class="dx3rd-weapon-slot-search-name">${title}</span>`);
      const $btn = $(
        `<button type="button" class="dx3rd-weapon-slot-add-btn" aria-label="${addAriaEsc}"><i class="fas fa-plus" aria-hidden="true"></i></button>`
      );
      $li.append($btn);
      $results.append($li);
    }
  };

  $input.off("input.dx3rdWeaponSlotSearch").on("input.dx3rdWeaponSlotSearch", () => renderResults());

  $panel
    .off("click.dx3rdWeaponSlotAdd")
    .on("click.dx3rdWeaponSlotAdd", ".dx3rd-weapon-slot-add-btn", async (ev) => {
      ev.preventDefault();
      const $row = $(ev.currentTarget).closest(".dx3rd-weapon-slot-search-row");
      const id = String($row.data("item-id") ?? "").trim();
      if (!id || !sheet.isEditable) return;
      const wItem = actor?.items?.get?.(id);
      if (!wItem || (wItem.type !== "weapon" && wItem.type !== "vehicle")) return;
      const ids = foundry.utils.duplicate(sheet.item?.system?.weaponSlot?.weaponItemIds ?? []);
      if (ids.includes(id)) return;
      ids.push(id);
      try {
        await sheet.item.update({ "system.weaponSlot.weaponItemIds": ids });
      } catch (err) {
        ui.notifications?.error?.(err instanceof Error ? err.message : String(err));
      }
    });

  $panel
    .off("click.dx3rdWeaponSlotRemove")
    .on("click.dx3rdWeaponSlotRemove", ".dx3rd-weapon-slot-remove-btn", async (ev) => {
      ev.preventDefault();
      const id = String($(ev.currentTarget).data("item-id") ?? "").trim();
      if (!id || !sheet.isEditable) return;
      const ids = (sheet.item?.system?.weaponSlot?.weaponItemIds ?? []).filter(
        (i) => String(i) !== id
      );
      try {
        await sheet.item.update({ "system.weaponSlot.weaponItemIds": ids });
      } catch (err) {
        ui.notifications?.error?.(err instanceof Error ? err.message : String(err));
      }
    });

  renderResults();
}

/**
 * 콤보 전용: 등록 이펙트(power) 행(마도서/무기와 별도 partial·클래스).
 * @param {foundry.documents.Item|null} item
 */
function _buildComboPowerRows(item) {
  const actor = item?.actor;
  const ids = Array.isArray(item?.system?.comboPowers?.powerItemIds)
    ? item.system.comboPowers.powerItemIds
    : [];

  const au = window.DX3rdActorUtils;
  const skillLabelFn =
    typeof au?.formatItemSkillKeyLabel === "function"
      ? (key) => au.formatItemSkillKeyLabel(key)
      : (key) => String(key ?? "-");

  /** 타이밍 value → 표시 레이블 */
  const timingLabel = (val) => {
    const v = String(val ?? "").trim();
    if (!v) return "-";
    const MAP = {
      setup: "DX3rd.Timings.Setup",
      initiative: "DX3rd.Timings.Initiative",
      minor: "DX3rd.Timings.Minor",
      major: "DX3rd.Timings.Major",
      reaction: "DX3rd.Timings.Reaction",
      majorReaction: "DX3rd.Timings.MajorReaction",
      auto: "DX3rd.Timings.Auto",
      cleanup: "DX3rd.Timings.Cleanup",
      always: "DX3rd.Timings.Always",
      refer: "DX3rd.CommonData.Refer"
    };
    return MAP[v] ? game.i18n.localize(MAP[v]) : v;
  };

  return ids.map((id) => {
    const p = actor?.items?.get?.(id);
    if (!p || p.type !== "power") {
      return { id, missing: true, name: id, img: "icons/svg/unknown.svg" };
    }
    const levelVal = String(p.system?.level?.value ?? "-").trim() || "-";
    return {
      id,
      missing: false,
      name: p.name ?? "",
      img: p.img ?? "icons/svg/unknown.svg",
      level: levelVal,
      timingLabel: timingLabel(p.system?.timing),
      skillLabel: skillLabelFn(p.system?.skill),
      target: String(p.system?.target ?? "-").trim() || "-",
      range: String(p.system?.range ?? "-").trim() || "-",
      encroachCost: String(p.system?.encroach?.cost ?? "0").trim() || "0",
      limit: String(p.system?.limit ?? "-").trim() || "-"
    };
  });
}

/**
 * 콤보 파워 탭: 이펙트 검색·추가(중복 불가).
 * @param {JQuery} $el
 * @param {object} sheet
 * @param {string} dataGroup
 */
function _bindComboPowerTab($el, sheet, dataGroup) {
  const $panel = $el.find(`.dx3rd-sheet-tab-panel[data-group="${dataGroup}"][data-tab="power"]`);
  if (!$panel.length) return;

  const $input = $panel.find("input.dx3rd-combo-powers-search-input");
  const $results = $panel.find(".dx3rd-combo-powers-search-results");
  if (!$input.length || !$results.length) return;

  const addAria = game.i18n.localize("DX3rd.Combo.PowerAdd");
  const noneLabel = game.i18n.localize("Basic.NoSearchResults");
  const actor = sheet.item?.actor;

  const renderResults = () => {
    const q = String($input.val() ?? "")
      .trim()
      .toLowerCase();
    const current = new Set(sheet.item?.system?.comboPowers?.powerItemIds ?? []);
    const powers = actor ? Array.from(actor.items.filter((i) => i.type === "power")) : [];
    const matches = !q
      ? []
      : powers
          .filter((p) => !current.has(p.id) && String(p.name ?? "").toLowerCase().includes(q))
          .slice(0, 40);

    $results.empty();
    if (!q) {
      $results.attr("hidden", "hidden");
      return;
    }
    $results.removeAttr("hidden");
    if (!matches.length) {
      $results.append(
        `<li class="dx3rd-combo-powers-search-empty">${foundry.utils.escapeHTML(noneLabel)}</li>`
      );
      return;
    }
    const addAriaEsc = foundry.utils.escapeHTML(addAria);
    for (const p of matches) {
      const id = p.id;
      const title = foundry.utils.escapeHTML(p.name ?? "");
      const img = foundry.utils.escapeHTML(p.img ?? "icons/svg/unknown.svg");
      const $li = $(
        `<li class="dx3rd-combo-powers-search-row" data-item-id="${foundry.utils.escapeHTML(id)}"></li>`
      );
      $li.append(`<img class="dx3rd-combo-powers-search-icon" src="${img}" alt="" />`);
      $li.append(`<span class="dx3rd-combo-powers-search-name">${title}</span>`);
      const $btn = $(
        `<button type="button" class="dx3rd-combo-powers-add-btn" aria-label="${addAriaEsc}"><i class="fas fa-plus" aria-hidden="true"></i></button>`
      );
      $li.append($btn);
      $results.append($li);
    }
  };

  $input.off("input.dx3rdComboPowersSearch").on("input.dx3rdComboPowersSearch", () => renderResults());

  $panel
    .off("click.dx3rdComboPowersAdd")
    .on("click.dx3rdComboPowersAdd", ".dx3rd-combo-powers-add-btn", async (ev) => {
      ev.preventDefault();
      const $row = $(ev.currentTarget).closest(".dx3rd-combo-powers-search-row");
      const id = String($row.data("item-id") ?? "").trim();
      if (!id || !sheet.isEditable) return;
      const p = actor?.items?.get?.(id);
      if (!p || p.type !== "power") return;
      const ids = foundry.utils.duplicate(sheet.item?.system?.comboPowers?.powerItemIds ?? []);
      if (ids.includes(id)) return;
      ids.push(id);
      try {
        await sheet.item.update({ "system.comboPowers.powerItemIds": ids });
      } catch (err) {
        ui.notifications?.error?.(err instanceof Error ? err.message : String(err));
      }
    });

  $panel
    .off("click.dx3rdComboPowersRemove")
    .on("click.dx3rdComboPowersRemove", ".dx3rd-combo-powers-remove-btn", async (ev) => {
      ev.preventDefault();
      const id = String($(ev.currentTarget).data("item-id") ?? "").trim();
      if (!id || !sheet.isEditable) return;
      const ids = (sheet.item?.system?.comboPowers?.powerItemIds ?? []).filter(
        (i) => String(i) !== id
      );
      try {
        await sheet.item.update({ "system.comboPowers.powerItemIds": ids });
      } catch (err) {
        ui.notifications?.error?.(err instanceof Error ? err.message : String(err));
      }
    });

  renderResults();
}

/**
 * 콤보(`combo`) 아이템 시트 — 상세/파워/효과/확장/대상/무기 탭.
 * 효과/대상 탭은 `DX3rdSharedItemSheet.optionTab` 공용 컨텍스트를 사용하며,
 * 콤보는 `used.*`(사용 횟수/레벨/사용 초기화)를 노출하지 않는다.
 *
 * @param {object} system
 */
function _applyComboEffectRulesToSystem(system) {
  if (!system) return;
  const rt = String(system.rollType ?? "");
  if (rt === "" || rt === "dodge" || rt === "refer") system.attackType = "";
  const atk = String(system.attackType ?? "").trim();
  if (atk !== "melee" && atk !== "ranged") system.fixedHit = false;
  system.active ??= {};
  if (String(system.disable ?? "") === "") {
    system.active.state = false;
  }
  system.targetApplied ??= {};
}

class DX3rdComboSheet extends window.DX3rdSheets.DX3rdBaseItemSheet {
  static DEFAULT_OPTIONS = (() => {
    const opts = foundry.utils.duplicate(window.DX3rdSheets.DX3rdBaseItemSheet.DEFAULT_OPTIONS);
    opts.classes = ["dx3rd-fvtt", "sheet", "item", "combo"];
    opts.position = { width: 600, height: 620 };
    return opts;
  })();

  static PARTS = {
    content: { template: "systems/dx3rd-fvtt/templates/items/items-sheet-combo.hbs" }
  };

  async _prepareContext(options) {
    await window.DX3rdItemPartialsReady;
    const context = await foundry.applications.api.HandlebarsApplicationMixin(
      foundry.applications.sheets.ItemSheetV2
    ).prototype._prepareContext.call(this, options);

    const item = context.document ?? this.item;
    context.item = item;
    context.system ??= item?.system ?? {};
    window.DX3rdItemUtils?.ensureComboSystemDefaults?.(context.system, item);

    const enrich = window.DX3rdSharedItemSheet?.optionTab?.enrichOptionTabContext;
    if (typeof enrich === "function") enrich(context, item, "power");

    // 콤보 상세 탭: 기능 선택지에서 '신드롬' 제외
    const au = window.DX3rdActorUtils;
    if (typeof au?.getSkillSelectOptionsWithoutSyndrome === "function") {
      context.itemSkillSelectOptions = au.getSkillSelectOptionsWithoutSyndrome();
      context.itemSkillLabel =
        typeof au?.formatItemSkillKeyLabel === "function"
          ? au.formatItemSkillKeyLabel(context.system?.skill)
          : "-";
    }

    // 콤보 상세 탭: 타이밍에서 '상시(always)' 및 '효과참조(refer)' 제외
    if (Array.isArray(context.itemTimingSelectOptions)) {
      context.itemTimingSelectOptions = context.itemTimingSelectOptions.filter(
        (o) => !["always", "refer"].includes(String(o?.value ?? ""))
      );
      const tVal = String(context.system?.timing ?? "");
      const allowed = context.itemTimingSelectOptions.some((o) => String(o?.value ?? "") === tVal);
      if (!tVal || allowed) {
        const hit = context.itemTimingSelectOptions.find((o) => String(o?.value ?? "") === tVal);
        context.itemTimingLabel = hit?.label ?? (tVal || "-");
      } else {
        context.itemTimingLabel = "-";
      }
    }

    const loc = game.i18n.localize.bind(game.i18n);
    context.comboAbilitySelectOptions = [
      { value: "", label: "-" },
      { value: "body", label: loc("DX3rd.Body") },
      { value: "sense", label: loc("DX3rd.Sense") },
      { value: "mind", label: loc("DX3rd.Mind") },
      { value: "social", label: loc("DX3rd.Social") },
      { value: "refer", label: loc("DX3rd.CommonData.Refer") }
    ];
    const ab = String(context.system?.ability ?? "");
    context.comboAbilityLabel =
      context.comboAbilitySelectOptions.find((o) => o.value === ab)?.label ?? (ab || "-");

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

    context.canEdit = this._isSheetEditing();
    context.owner = item?.isOwner ?? false;
    context.editable = this._isSheetEditing();
    context.canUpdateItem = this.isEditable;

    // 무기 탭: weaponSlot 연결 목록
    context.weaponSlotRows = _buildWeaponSlotRows(item);

    // 파워 탭: 콤보 멤버(power) — 별도 partial
    const comboPowerRows = _buildComboPowerRows(item);
    context.comboPowerRows = comboPowerRows;
    const memberIds = window.DX3rdComboUtils?.getComboMemberPowerIds?.(item) ?? [];
    const hasM = memberIds.length > 0;
    context.hasComboMemberPowers = hasM;
    const act = item?.actor;
    context.comboAggregatedEncroach = hasM
      ? (window.DX3rdComboUtils?.getAggregatedBookEncroachString?.(act, item) ?? "0")
      : String(context.system?.encroach?.cost ?? "0");
    context.comboAggregatedUseHp = hasM
      ? (window.DX3rdComboUtils?.getAggregatedBookUseHpString?.(act, item) ?? "0")
      : String(context.system?.extension?.actionCosts?.useHpCost ?? "0");

    const atkOpt = String(context.system?.attackType ?? "").trim();
    context.comboFixedHitAllowed = atkOpt === "melee" || atkOpt === "ranged";
    context.comboFixedHitAchievementEnabled =
      context.comboFixedHitAllowed === true && context.system?.fixedHit === true;

    return context;
  }

  async _updateObject(event, formData) {
    const expanded = foundry.utils.expandObject(formData);
    const proc = window.DX3rdSharedItemSheet?.optionTab?.processSystemUpdate;
    if (typeof proc === "function") {
      proc(
        this.item,
        expanded,
        formData,
        _applyComboEffectRulesToSystem,
        (s, it) => window.DX3rdItemUtils?.ensureComboSystemDefaults?.(s, it)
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
      dataGroup: "combo",
      navClass: "dx3rd-sheet-tabs",
      panelClass: "dx3rd-sheet-tab-panel",
      clickNamespace: "dx3rdFvttComboTabs",
      activeTabKey: "_activeComboTab"
    });
    ot?.bindAttributeEffectButtons?.($el, this, {
      attrNs: "dx3rdComboAttrFx",
      targetNs: "dx3rdComboTargetAttrFx"
    });
    ot?.bindTargetAppliedFieldLocks?.($el, this, ".dx3rdComboTargetAppliedLock");
    _bindWeaponSlotTab($el, this, "combo");
    _bindComboPowerTab($el, this, "combo");
  }
}

window.DX3rdSheets = window.DX3rdSheets || {};
window.DX3rdSheets.DX3rdComboSheet = DX3rdComboSheet;
window.DX3rdSheets.buildWeaponSlotRows = _buildWeaponSlotRows;
window.DX3rdSheets.bindWeaponSlotTab = _bindWeaponSlotTab;

