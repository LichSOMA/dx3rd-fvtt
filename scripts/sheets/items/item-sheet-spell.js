/* global foundry, game, $, Handlebars */

/**
 * 무기형 상단 + 해설만 — 로이스(`lois`)용 `DX3rdSimpleDescItemSheet`.
 * 술식(`spell`) — 상세·효과·대상 탭 (`items-sheet-spell.hbs`). `item-sheet-lois.js`는 이 파일 이후 로드.
 */

const _SPELL_TYPE_ROWS = [
  { value: "normal", labelKey: "DX3rd.Spells.Normal" },
  { value: "normalKeep", labelKey: "DX3rd.Spells.NormalKeep" },
  { value: "sign", labelKey: "DX3rd.Spells.Sign" },
  { value: "ritual", labelKey: "DX3rd.Spells.Ritual" },
  { value: "ritualKeep", labelKey: "DX3rd.Spells.RitualKeep" },
  { value: "curse", labelKey: "DX3rd.Spells.Curse" },
  { value: "curseRitual", labelKey: "DX3rd.Spells.CurseRitual" },
  { value: "summon", labelKey: "DX3rd.CommonData.Summon" },
  { value: "summonRitual", labelKey: "DX3rd.Spells.SummonRitual" },
  { value: "evocation", labelKey: "DX3rd.Spells.Evocation" },
  { value: "evocationRitual", labelKey: "DX3rd.Spells.EvocationRitual" },
  { value: "contact", labelKey: "DX3rd.Spells.Contact" }
];

/** 상세 탭 — 종별 옆 타이밍(메이저·마이너만, `system.timing`) */
const _SPELL_DETAIL_TIMING_ROWS = [
  { value: "major", labelKey: "DX3rd.Timings.Major" },
  { value: "minor", labelKey: "DX3rd.Timings.Minor" }
];

class DX3rdSimpleDescItemSheet extends window.DX3rdSheets.DX3rdBaseItemSheet {
  /** @type {string} i18n 키 — `DX3rd.Items.Spell` 등 */
  static SIMPLE_TOP_ARIA_KEY = "DX3rd.Items.Item";

  static DEFAULT_OPTIONS = (() => {
    const opts = foundry.utils.duplicate(window.DX3rdSheets.DX3rdBaseItemSheet.DEFAULT_OPTIONS);
    opts.classes = ["dx3rd-fvtt", "sheet", "item", "simple-desc"];
    opts.position = { width: 600, height: 560 };
    return opts;
  })();

  static PARTS = {
    content: { template: "systems/dx3rd-fvtt/templates/items/items-sheet-simple-desc.hbs" }
  };

  async _prepareContext(options) {
    const context = await foundry.applications.api.HandlebarsApplicationMixin(
      foundry.applications.sheets.ItemSheetV2
    ).prototype._prepareContext.call(this, options);
    const item = context.document ?? this.item;
    context.item = item;
    context.system ??= item?.system ?? {};
    const t = item?.type;
    if (t === "spell") window.DX3rdItemUtils?.ensureSpellSystemDefaults?.(context.system, item);
    else if (t === "lois") window.DX3rdItemUtils?.ensureLoisSystemDefaults?.(context.system, item);
    if (t === "lois") {
      const loc = game.i18n.localize.bind(game.i18n);
      context.loisTypeSelectOptions = [
        { value: "-", label: "-" },
        { value: "D", label: loc("DX3rd.Lois.TypeD") },
        { value: "S", label: loc("DX3rd.Lois.TypeS") },
        { value: "M", label: loc("DX3rd.Lois.Memory") },
        { value: "E", label: loc("DX3rd.Lois.TypeE") }
      ];
      context.loisIsMemoryType = String(context.system?.type ?? "-") === "M";
    }
    context.simpleTopAriaKey = this.constructor.SIMPLE_TOP_ARIA_KEY;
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

class DX3rdSpellSheet extends window.DX3rdSheets.DX3rdBaseItemSheet {
  static DEFAULT_OPTIONS = (() => {
    const opts = foundry.utils.duplicate(window.DX3rdSheets.DX3rdBaseItemSheet.DEFAULT_OPTIONS);
    opts.classes = ["dx3rd-fvtt", "sheet", "item", "spell"];
    opts.position = { width: 600, height: 620 };
    return opts;
  })();

  static PARTS = {
    content: { template: "systems/dx3rd-fvtt/templates/items/items-sheet-spell.hbs" }
  };

  async _prepareContext(options) {
    const context = await foundry.applications.api.HandlebarsApplicationMixin(
      foundry.applications.sheets.ItemSheetV2
    ).prototype._prepareContext.call(this, options);
    const item = context.document ?? this.item;
    context.item = item;
    context.system ??= item?.system ?? {};
    window.DX3rdItemUtils?.ensureSpellSystemDefaults?.(context.system, item);

    context.sheetTabGroup = "spell";
    context.sheetTopAriaKey = "DX3rd.Items.Spell";

    context.spellSpellTypeSelectOptions = _SPELL_TYPE_ROWS.map((r) => ({
      value: r.value,
      label: game.i18n.localize(r.labelKey)
    }));
    const stVal = String(context.system?.spelltype ?? "normal");
    const stRow = _SPELL_TYPE_ROWS.find((r) => r.value === stVal);
    context.spellTypeLabel = stRow ? game.i18n.localize(stRow.labelKey) : stVal;
    context.spellTimingSelectOptions = _SPELL_DETAIL_TIMING_ROWS.map((r) => ({
      value: r.value,
      label: game.i18n.localize(r.labelKey)
    }));
    const timVal = String(context.system?.timing ?? "major");
    const timRow = _SPELL_DETAIL_TIMING_ROWS.find((r) => r.value === timVal);
    context.spellTimingLabel = timRow ? game.i18n.localize(timRow.labelKey) : timVal;
    context.spellShowSummonTab = stVal === "summon" || stVal === "summonRitual";

    // 소환 탭: 선택된 액터 표시
    context.summonActorName = "";
    context.summonActorImg = "";
    context.summonActorMetaLine = "";
    context.summonActorDescriptionHtml = "";
    try {
      const uuid = String(context.system?.summon?.actorUuid ?? "").trim();
      if (uuid) {
        const doc = await fromUuid(uuid);
        if (doc && doc.documentName === "Actor") {
          context.summonActorName = String(doc.name ?? "").trim();
          context.summonActorImg = String(doc.img ?? "").trim();
          const hpMax = Math.max(0, Math.trunc(Number(doc.system?.attributes?.hp?.max) || 0));
          const init = Math.max(0, Math.trunc(Number(doc.system?.attributes?.init?.value) || 0));
          const mvB = Math.max(0, Math.trunc(Number(doc.system?.attributes?.move?.battle) || 0));
          const mvF = Math.max(0, Math.trunc(Number(doc.system?.attributes?.move?.full) || 0));
          context.summonActorMetaLine = game.i18n.format("Dialogs.SummonActorSelect.MetaLine", {
            hpMax,
            init,
            battle: mvB,
            full: mvF
          });

          const TextEditor = foundry.applications.ux.TextEditor;
          const rawBio = String(doc.system?.description ?? doc.system?.details?.biography ?? "");
          context.summonActorDescriptionHtml = await TextEditor.enrichHTML(rawBio, {
            async: true,
            relativeTo: doc,
            secrets: false
          });
        }
      }
    } catch (_e) {
      /* ignore */
    }

    const enrich = window.DX3rdSharedItemSheet?.optionTab?.enrichOptionTabContext;
    if (typeof enrich === "function") enrich(context, item, "spell");

    const loc = game.i18n.localize.bind(game.i18n);
    context.spellRollSelectOptions = [
      { value: "execute", label: loc("Basic.Execute") },
      { value: "autoSuccess", label: loc("DX3rd.Spells.AutoSuccess") }
    ];
    const rt = String(context.system?.rollType ?? "execute");
    context.spellRollLabel = rt === "autoSuccess" ? loc("DX3rd.Spells.AutoSuccess") : loc("Basic.Execute");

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
        (system) => window.DX3rdItemUtils?.applySpellEffectTabRulesToSystem?.(system),
        (s, it) => window.DX3rdItemUtils?.ensureSpellSystemDefaults?.(s, it)
      );
    }
    const flattened = foundry.utils.flattenObject(expanded);
    return super._updateObject(event, flattened);
  }

  _onRender(context, options) {
    super._onRender(context, options);
    const el = this.element;
    if (!el) return;
    const $el = el.jquery ? el : $(el);
    const ot = window.DX3rdSharedItemSheet?.optionTab;
    ot?.bindTabs?.($el, this, {
      dataGroup: "spell",
      navClass: "dx3rd-sheet-tabs",
      panelClass: "dx3rd-sheet-tab-panel",
      clickNamespace: "dx3rdFvttSpellTabs",
      activeTabKey: "_activeSpellTab"
    });
    ot?.bindAttributeEffectButtons?.($el, this, {
      attrNs: "dx3rdSpellAttrFx",
      targetNs: "dx3rdSpellTargetAttrFx"
    });
    ot?.bindTargetAppliedFieldLocks?.($el, this, ".dx3rdSpellTargetAppliedLock");
    this._bindSpellEvocationCheckbox($el);
    this._bindSpellEffectOptionLocks($el);
    this._bindSpellEffectAttackSpellRow($el);
    this._bindSummonTab($el);
  }

  /**
   * 소환 탭: 액터 추가/삭제
   * @param {JQuery} $el
   */
  _bindSummonTab($el) {
    const ns = ".dx3rdSpellSummonTab";
    $el.off(`click${ns}`).off(`input${ns}`).off(`keydown${ns}`);

    const $panel = $el.find('.dx3rd-sheet-tab-panel[data-tab="summon"]');
    if (!$panel.length) return;
    const $input = $panel.find('input[data-action="spell-summon-search"]');
    const $results = $panel.find(".dx3rd-summon-search-results");
    if (!$input.length || !$results.length) return;

    const noneLabel = game.i18n.localize("Dialogs.SummonActorSelect.Empty");

    const scoreName = (nameLower, qLower) => {
      if (!qLower) return -1;
      const idx = nameLower.indexOf(qLower);
      if (idx < 0) return -1;
      // 앞쪽에 있을수록 점수 높게
      return 1000 - idx;
    };

    const renderResults = () => {
      if (!this._isSheetEditing()) return;
      const q = String($input.val() ?? "").trim().toLocaleLowerCase();
      $results.empty();
      if (!q) {
        $results.attr("hidden", "hidden");
        return;
      }
      $results.removeAttr("hidden");

      const rows = [];
      for (const a of game.actors ?? []) {
        if (!a) continue;
        if (!a.isOwner && !game.user.isGM) continue;
        const nm = String(a.name ?? "").trim();
        const nml = nm.toLocaleLowerCase();
        const sc = scoreName(nml, q);
        if (sc < 0) continue;
        const hpMax = Math.max(0, Math.trunc(Number(a.system?.attributes?.hp?.max) || 0));
        const init = Math.max(0, Math.trunc(Number(a.system?.attributes?.init?.value) || 0));
        const mvB = Math.max(0, Math.trunc(Number(a.system?.attributes?.move?.battle) || 0));
        const mvF = Math.max(0, Math.trunc(Number(a.system?.attributes?.move?.full) || 0));
        const meta = game.i18n.format("Dialogs.SummonActorSelect.MetaLine", { hpMax, init, battle: mvB, full: mvF });
        rows.push({
          uuid: a.uuid,
          name: nm,
          img: String(a.img ?? "").trim() || "icons/svg/mystery-man.svg",
          meta,
          score: sc
        });
      }

      rows.sort((a, b) => (b.score - a.score) || a.name.localeCompare(b.name, "ko"));
      const top = rows.slice(0, 40);

      if (!top.length) {
        $results.append(`<li class="dx3rd-summon-search-empty">${foundry.utils.escapeHTML(noneLabel)}</li>`);
        return;
      }

      for (const r of top) {
        const uuid = foundry.utils.escapeHTML(r.uuid);
        const title = foundry.utils.escapeHTML(r.name);
        const img = foundry.utils.escapeHTML(r.img);
        const meta = foundry.utils.escapeHTML(r.meta);
        const $li = $(`<li class="dx3rd-summon-search-row" data-uuid="${uuid}"></li>`);
        $li.append(`<img class="dx3rd-summon-search-icon" src="${img}" alt="" />`);
        const $body = $(`<div class="dx3rd-summon-search-body"></div>`);
        $body.append(`<div class="dx3rd-summon-search-name">${title}</div>`);
        $body.append(`<div class="dx3rd-summon-search-meta">${meta}</div>`);
        $li.append($body);
        $results.append($li);
      }
    };

    $input.off(`input${ns}`).on(`input${ns}`, () => renderResults());
    $input.off(`keydown${ns}`).on(`keydown${ns}`, (ev) => {
      if (ev.key === "Escape") {
        $results.attr("hidden", "hidden");
        return;
      }
    });

    $panel.off(`click${ns}`).on(`click${ns}`, ".dx3rd-summon-search-row", async (ev) => {
      ev.preventDefault();
      if (!this._isSheetEditing()) return;
      const uuid = String($(ev.currentTarget).data("uuid") ?? "").trim();
      if (!uuid) return;
      await this.item.update({ "system.summon.actorUuid": uuid });
      $input.val("");
      $results.attr("hidden", "hidden").empty();
    });

    $el.on(`click${ns}`, '[data-action="spell-summon-actor-clear"]', async (ev) => {
      ev.preventDefault();
      if (!this._isSheetEditing()) return;
      await this.item.update({ "system.summon.actorUuid": "" });
    });
  }

  /**
   * @param {JQuery} $el
   */
  _bindSpellEvocationCheckbox($el) {
    const ns = ".dx3rdSpellEvocationCheck";
    const $cb = $el.find('input[name="system.evocation.check"]');
    const $ev = $el.find('input[name="system.evocation.value"]');
    if (!$cb.length || !$ev.length) return;

    const apply = () => {
      if (!this._isSheetEditing()) return;
      const on = $cb.prop("checked");
      if (on) {
        $ev.prop("disabled", false);
      } else {
        $ev.val("-").prop("disabled", true);
      }
    };

    $cb.off(`change${ns}`).on(`change${ns}`, apply);
    apply();
  }

  /**
   * 효과 탭 — 비활성(disable 공백)이면 실행 타이밍·적용 잠금.
   * @param {JQuery} $el
   */
  _bindSpellEffectOptionLocks($el) {
    const ns = ".dx3rdSpellEffectOptLock";
    const $runTiming = $el.find('.dx3rd-sheet-tab-panel[data-tab="effect"] select[name="system.runTiming"]');
    const $disable = $el.find('.dx3rd-sheet-tab-panel[data-tab="effect"] select[name="system.disable"]');
    const $active = $el.find('.dx3rd-sheet-tab-panel[data-tab="effect"] input[name="system.active.state"]');
    if (!$disable.length) return;

    const apply = () => {
      if (!this._isSheetEditing()) return;
      const d = String($disable.val() ?? "");
      if ($runTiming.length) $runTiming.prop("disabled", false);
      if ($active.length) {
        if (d === "") {
          $active.prop("checked", false).prop("disabled", true);
        } else {
          $active.prop("disabled", false);
        }
      }
    };

    $disable.off(`change${ns}`).on(`change${ns}`, apply);
    apply();
  }

  /**
   * 공격 술식 체크 시 장갑/경감/저항 행·피해 공식 행 표시(매크로는 그 아래).
   * @param {JQuery} $el
   */
  _bindSpellEffectAttackSpellRow($el) {
    const ns = ".dx3rdSpellAttackSpellRow";
    const $panel = $el.find('.dx3rd-sheet-tab-panel[data-tab="effect"]');
    const $cb = $panel.find('input[data-spell-role="attack-spell-toggle"]');
    const $dmg = $panel.find("[data-spell-role='spell-dmg-row']");
    const $igArmor = $panel.find("input[data-spell-role='spell-ignore-armor']");
    const $igReduce = $panel.find("input[data-spell-role='spell-ignore-reduce']");
    const $dDice = $panel.find('input[name="system.spellDamageDice"]');
    const $dMod = $panel.find('input[name="system.spellDamageModify"]');
    const $res = $panel.find('input[name="system.resistance"]');
    if (!$cb.length || !$dmg.length) return;

    const apply = async () => {
      if (!this._isSheetEditing()) return;
      const on = $cb.prop("checked");
      if ($igArmor.length) {
        if (!on) $igArmor.prop("checked", false);
        $igArmor.prop("disabled", !on);
      }
      if ($igReduce.length) {
        if (!on) $igReduce.prop("checked", false);
        $igReduce.prop("disabled", !on);
      }
      if ($dDice.length) $dDice.prop("disabled", !on);
      if ($dMod.length) $dMod.prop("disabled", !on);
      if ($res.length) $res.prop("disabled", !on);

      if (!on) {
        if ($dDice.length) $dDice.val("");
        if ($dMod.length) $dMod.val("");
        if ($res.length) $res.val("");

        await this.item.update({
          "system.restriction.ignoreArmor": false,
          "system.restriction.ignoreReduce": false,
          "system.spellDamageFormula": "",
          "system.spellDamageDice": "",
          "system.spellDamageModify": "",
          "system.resistance": ""
        });
      }
    };

    $cb.off(`change${ns}`).on(`change${ns}`, () => apply());
    void apply();
  }
}

window.DX3rdSheets = window.DX3rdSheets || {};
window.DX3rdSheets.DX3rdSimpleDescItemSheet = DX3rdSimpleDescItemSheet;
window.DX3rdSheets.DX3rdSpellSheet = DX3rdSpellSheet;
