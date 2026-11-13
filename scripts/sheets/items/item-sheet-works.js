/* global foundry, game, $, ui */

/** 워크스 기능 탭 UI 슬롯 수(저장은 `system.attributes.skills.{키}.value` 객체). */
const DX3RD_WORKS_SKILL_UI_ROWS = 5;

/**
 * `system.attributes.skills` → 시트용 행(저장 순서 유지, 최대 5행).
 * 키를 `.sort()` 하면 알파벳 순으로 바뀌어 사용자가 배치한 행 순서가 깨진다.
 * @param {unknown} raw
 * @param {(k: string) => string} labelFn
 * @returns {{ key: string, value: number, label: string }[]}
 */
function worksSkillRowsFromAttributesSkills(raw, labelFn) {
  const rows = [];
  const attrSkills = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const keys = Object.keys(attrSkills);
  for (const k of keys) {
    const v = attrSkills[k];
    rows.push({
      key: k,
      value: Number(v?.value) || 0,
      label: labelFn(k)
    });
  }
  while (rows.length < DX3RD_WORKS_SKILL_UI_ROWS) {
    rows.push({ key: "", value: 0, label: "" });
  }
  return rows.slice(0, DX3RD_WORKS_SKILL_UI_ROWS);
}

/**
 * 시트 행 → `system.attributes.skills` 객체.
 * @param {{ key: string, value: number }[]} rows
 * @returns {Record<string, { value: number }>}
 */
function worksSkillRowsToAttributesSkills(rows) {
  const o = {};
  for (const row of rows) {
    const key = String(row?.key ?? "").trim();
    if (!key) continue;
    o[key] = { value: Number(row?.value) || 0 };
  }
  return o;
}

/**
 * Foundry `Item#update`가 `system.attributes.skills`를 깊게 병합해, 바꾼 기능의 이전 키가 남는다.
 * F13+: `skills.-=<키>` 레거시 대신 `foundry.data.operators.ForcedDeletion`을 해당 키 값으로 넣는다.
 * @see https://foundryvtt.com/api/classes/foundry.data.operators.ForcedDeletion.html
 * @param {object|undefined} previousSkills
 * @param {Record<string, { value: number }>} nextSkills
 * @returns {Record<string, unknown>}
 */
function mergeWorksSkillsWithForcedDeletions(previousSkills, nextSkills) {
  const prev =
    previousSkills && typeof previousSkills === "object" && !Array.isArray(previousSkills)
      ? previousSkills
      : {};
  const next =
    nextSkills && typeof nextSkills === "object" && !Array.isArray(nextSkills)
      ? foundry.utils.duplicate(nextSkills)
      : {};
  const FD = globalThis.foundry?.data?.operators?.ForcedDeletion;
  const out = foundry.utils.duplicate(next);
  for (const k of Object.keys(prev)) {
    if (!Object.prototype.hasOwnProperty.call(next, k)) {
      if (FD) out[k] = FD.create();
    }
  }
  return out;
}

/**
 * @param {object|undefined} previousSkills
 * @param {Record<string, { value: number }>} nextSkills
 * @returns {Record<string, unknown>}
 */
function buildWorksSkillsUpdateDiff(previousSkills, nextSkills) {
  const FD = globalThis.foundry?.data?.operators?.ForcedDeletion;
  if (FD) {
    return { "system.attributes.skills": mergeWorksSkillsWithForcedDeletions(previousSkills, nextSkills) };
  }
  const prev =
    previousSkills && typeof previousSkills === "object" && !Array.isArray(previousSkills)
      ? previousSkills
      : {};
  const next =
    nextSkills && typeof nextSkills === "object" && !Array.isArray(nextSkills)
      ? foundry.utils.duplicate(nextSkills)
      : {};
  /** @type {Record<string, unknown>} */
  const updates = { "system.attributes.skills": next };
  for (const k of Object.keys(prev)) {
    if (!Object.prototype.hasOwnProperty.call(next, k)) {
      updates[`system.attributes.skills.-=${k}`] = null;
    }
  }
  return updates;
}

/**
 * 워크스 아이템 — 신드롬 시트를 상속해 상세/기능 탭을 제공.
 * 신드롬 시트 클래스는 `sheets/items/item-sheet-syndrome.js`에서 window.DX3rdSheets에 등록된다.
 */
class DX3rdWorksSheet extends window.DX3rdSheets.DX3rdBaseItemSheet {
  /** `mergeObject`는 `classes` 배열을 이어붙여 form에 syndrome+works가 동시에 붙을 수 있음 → 배열은 통째로 교체 */
  static DEFAULT_OPTIONS = (() => {
    const opts = foundry.utils.duplicate(window.DX3rdSheets.DX3rdBaseItemSheet.DEFAULT_OPTIONS);
    opts.classes = ["dx3rd-fvtt", "sheet", "item", "works"];
    return opts;
  })();

  static PARTS = {
    content: { template: "systems/dx3rd-fvtt/templates/items/items-sheet-works.hbs" }
  };

  /**
   * 기능 키 → 표시 이름
   * - 기본 기능은 DX3rd.{key}를 로컬라이즈
   * - 커스텀 기능은 world 설정의 이름을 사용
   * - 없으면 key 그대로, 없는 경우 "-" 반환
   * @param {string} key
   */
  _getWorksSkillLabel(key) {
    const k = String(key ?? "").trim();
    if (!k) return "-";

    /** 기본 기능 정의 (skill-dialog.js와 동일 소스) */
    const defs = {
      melee: { name: "DX3rd.melee" },
      evade: { name: "DX3rd.evade" },
      shot: { name: "DX3rd.shot" },
      perception: { name: "DX3rd.perception" },
      rc: { name: "DX3rd.rc" },
      will: { name: "DX3rd.will" },
      negotiation: { name: "DX3rd.negotiation" },
      procure: { name: "DX3rd.procure" },
      cthulhu: { name: "DX3rd.cthulhu" }
    };

    const customSkills = game.settings.get("dx3rd-fvtt", "customSkills") || {};
    const cs = customSkills[k];
    let nameField;
    if (defs[k]?.name) {
      nameField = defs[k].name;
    } else if (typeof cs === "object" && cs?.name != null) {
      nameField = String(cs.name).trim() || k;
    } else if (typeof cs === "string") {
      nameField = cs.trim() || k;
    } else {
      nameField = k;
    }

    if (String(nameField).startsWith("DX3rd.")) {
      const loc = game.i18n.localize(nameField);
      return loc !== nameField ? loc : nameField;
    }
    return nameField;
  }

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const item = context.document ?? this.item;
    context.item = item;
    context.system ??= item?.system ?? {};
    window.DX3rdItemUtils?.ensureSyndromeSystemDefaults?.(context.system);

    /** 코어 `ItemSheetV2`의 `editable`은 소유자면 true — 템플릿은 시트 PLAY/EDIT와 맞추려면 `_isSheetEditing()`과 동일해야 한다(신드롬 시트와 동일). */
    context.canEdit = this._isSheetEditing();
    context.owner = item?.isOwner ?? false;
    context.editable = this._isSheetEditing();

    const rawDesc = context.system.description ?? "";
    const TextEditor = foundry.applications.ux.TextEditor;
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

    const system = context.system;
    const fromSourceSkills = item?._source?.system?.attributes?.skills;
    const fromSystemSkills = system.attributes?.skills;
    const srcSkills =
      fromSourceSkills && typeof fromSourceSkills === "object" ? fromSourceSkills : null;
    const sysSkills =
      fromSystemSkills && typeof fromSystemSkills === "object" ? fromSystemSkills : null;
    const rawAttrSkills = srcSkills && Object.keys(srcSkills).length > 0 ? srcSkills : sysSkills ?? {};

    const actorUtils = window.DX3rdActorUtils;
    /** @type {{ key: string, label: string }[]} */
    let optionsList = [];
    if (actorUtils && typeof actorUtils.getSkillKeysForAbility === "function") {
      const seen = new Set();
      const out = [];
      for (const abilityId of ["body", "sense", "mind", "social"]) {
        const keys = actorUtils.getSkillKeysForAbility(abilityId) || [];
        for (const k of keys) {
          if (seen.has(k)) continue;
          seen.add(k);
          const label = this._getWorksSkillLabel(k);
          out.push({ key: k, label });
        }
      }
      optionsList = out;
    }

    context.worksSkillOptions = optionsList;
    context.worksSkills = worksSkillRowsFromAttributesSkills(rawAttrSkills, (k) =>
      this._getWorksSkillLabel(k)
    );

    return context;
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    const el = this.element;
    if (!el) return;
    const $el = el.jquery ? el : $(el);
    this._bindWorksTabs($el);
    this._bindWorksSkillsAutoSubmit($el);
  }

  /**
   * 폼의 가상 `system.worksSkills` 행을 `system.attributes.skills`에 반영한다.
   * @override
   */
  async _updateObject(event, formData) {
    const hasWorksSkillsKeys = Object.keys(formData ?? {}).some((k) =>
      String(k).startsWith("system.worksSkills.")
    );
    if (!hasWorksSkillsKeys) {
      return super._updateObject(event, formData);
    }

    const expanded = foundry.utils.expandObject(formData);
    expanded.system = expanded.system || {};
    const works = expanded.system?.worksSkills || [];
    const cleaned = [];
    if (Array.isArray(works)) {
      for (let i = 0; i < works.length; i++) {
        const row = works[i] || {};
        const key = String(row.key ?? "").trim();
        const value = Number(row.value ?? 0) || 0;
        if (!key && !value) continue;
        cleaned.push({ key, value });
      }
    } else if (works && typeof works === "object") {
      for (const v of Object.values(works)) {
        const row = v || {};
        const key = String(row.key ?? "").trim();
        const value = Number(row.value ?? 0) || 0;
        if (!key && !value) continue;
        cleaned.push({ key, value });
      }
    }

    expanded.system.attributes ??= {};
    const prevSkills = this.item.system?.attributes?.skills;
    const nextSkills = worksSkillRowsToAttributesSkills(cleaned);
    const FD = globalThis.foundry?.data?.operators?.ForcedDeletion;
    expanded.system.attributes.skills = FD
      ? mergeWorksSkillsWithForcedDeletions(prevSkills, nextSkills)
      : nextSkills;
    delete expanded.system.worksSkills;

    const flattened = foundry.utils.flattenObject(expanded);
    if (!FD) {
      const prev =
        prevSkills && typeof prevSkills === "object" && !Array.isArray(prevSkills) ? prevSkills : {};
      for (const k of Object.keys(prev)) {
        if (!Object.prototype.hasOwnProperty.call(nextSkills, k)) {
          flattened[`system.attributes.skills.-=${k}`] = null;
        }
      }
    }
    return super._updateObject(event, flattened);
  }

  /**
   * 상세 / 기능 탭 전환 (액터 시트 primary 탭과 동일 패턴).
   * @param {JQuery} $el
   */
  _bindWorksTabs($el) {
    const $nav = $el.find("nav.works-tabs[data-group='works']");
    if (!$nav.length) return;
    const $panels = $el.find("[data-group='works'][data-tab]");
    $nav
      .find("a.item")
      .off("click.dx3rdFvttWorksTabs")
      .on("click.dx3rdFvttWorksTabs", (ev) => {
        ev.preventDefault();
        const name = ev.currentTarget?.dataset?.tab;
        if (!name) return;
        $nav.find("a.item").removeClass("active");
        $(ev.currentTarget).addClass("active");
        $panels.each((_, panel) => {
          const on = panel.dataset.tab === name;
          panel.classList.toggle("active", on);
        });
        this._activeWorksTab = name;
      });

    const activeName = this._activeWorksTab ?? "detail";
    $nav.find("a.item").removeClass("active");
    $nav.find(`a.item[data-tab='${activeName}']`).addClass("active");
    $panels.each((_, panel) => {
      const on = panel.dataset.tab === activeName;
      panel.classList.toggle("active", on);
    });
  }

  /**
   * 워크스 스킬 탭: 셀렉트/값 변경 시 즉시 저장.
   * @param {JQuery} $el
   */
  _bindWorksSkillsAutoSubmit($el) {
    const isEditable = this._isSheetEditing?.() ?? this.isEditable;
    if (!isEditable) return;

    const $skillTab = $el.find(".works-skill-tab");
    if (!$skillTab.length) return;

    $skillTab
      .off("change.dx3rdFvttWorksSkillAutoSubmit")
      .on(
        "change.dx3rdFvttWorksSkillAutoSubmit",
        ".works-skill-key-select, .works-skill-value",
        async (ev) => {
          ev.stopPropagation();
          const target = ev.target;
          const name = target?.name || "";
          const value = target?.value;

          const m = name.match(/^system\.worksSkills\.(\d+)\.(key|value)$/);
          if (!m) return;
          const idx = Number.parseInt(m[1], 10);
          const field = m[2];
          if (!Number.isInteger(idx) || idx < 0 || idx >= DX3RD_WORKS_SKILL_UI_ROWS) return;

          const attrSkills = this.item?.system?.attributes?.skills;
          let rows = worksSkillRowsFromAttributesSkills(attrSkills, (k) => this._getWorksSkillLabel(k));

          if (field === "key") {
            rows[idx] = {
              ...rows[idx],
              key: String(value ?? "").trim(),
              value: rows[idx]?.value ?? 0,
              label: this._getWorksSkillLabel(String(value ?? "").trim())
            };
          } else if (field === "value") {
            rows[idx] = {
              ...rows[idx],
              value: Number.parseInt(String(value ?? "0"), 10) || 0
            };
          }

          const skillsObj = worksSkillRowsToAttributesSkills(rows);
          const prevSkills = this.item.system?.attributes?.skills;
          await this.item.update(buildWorksSkillsUpdateDiff(prevSkills, skillsObj));
          this.render();
        }
      );
  }
}

window.DX3rdSheets = window.DX3rdSheets || {};
window.DX3rdSheets.DX3rdWorksSheet = DX3rdWorksSheet;
