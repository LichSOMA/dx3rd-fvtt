/* global Hooks, $, foundry, game, ui, console */

/** 문서 `flags` 네임스페이스 — `actor-sheet.js`의 전역 `DX3RD_SYSTEM_ID`와 충돌하지 않는 이름만 쓴다(시스템 스크립트는 한 스코프에서 연속 로드). */
const DX3RD_IM_FLAG_SCOPE = "dx3rd-fvtt";
const DX3RD_ITEM_MACRO_FLAG = "itemRunTiming";

/** 아이템 `system.macro`·확장 타이밍과 동일한 키. */
const DX3RD_ITEM_MACRO_TIMINGS = new Set(["immediate", "afterSuccess", "afterHit", "afterDamage"]);

/**
 * `[이름1][이름2]` → 각 대괄호 안 문자열(앞→뒤). 대괄호가 없으면 전체를 하나의 토큰으로.
 * @param {unknown} raw
 * @returns {string[]}
 */
function dx3rdParseItemMacroField(raw) {
  const s = String(raw ?? "");
  if (!s.trim()) return [];
  const re = /\[([^\]]*)\]/g;
  const out = [];
  let m;
  while ((m = re.exec(s)) !== null) {
    const t = String(m[1] ?? "").trim();
    if (t) out.push(t);
  }
  if (out.length) return out;
  const t = s.trim();
  return t ? [t] : [];
}

/**
 * @param {string} ref — 매크로 이름(정확 일치) 또는 id
 * @returns {foundry.documents.Macro | null}
 */
function dx3rdResolveMacroByRef(ref) {
  const r = String(ref ?? "").trim();
  if (!r) return null;
  const byName = game?.macros?.getName?.(r) ?? null;
  if (byName) return byName;
  const byId = game?.macros?.get?.(r) ?? null;
  if (byId) return byId;
  return null;
}

/**
 * @param {foundry.documents.Macro} macro
 * @returns {string}
 */
function dx3rdGetItemMacroRunTiming(macro) {
  const v = macro?.getFlag?.(DX3RD_IM_FLAG_SCOPE, DX3RD_ITEM_MACRO_FLAG);
  const t = String(v ?? "immediate").trim();
  if (DX3RD_ITEM_MACRO_TIMINGS.has(t)) return t;
  return "immediate";
}

/**
 * 아이템에 연동된 월드/엔티티 매크로 중 `timing`에 맞는 것만, 앞에서부터 순서대로 `execute`합니다.
 * @param {foundry.documents.Actor} actor
 * @param {foundry.documents.Item} item
 * @param {"immediate"|"afterSuccess"|"afterHit"|"afterDamage"} timing
 * @param {Record<string, unknown>} [extraScope] — `macro.execute`에 합쳐짐
 * @returns {Promise<void>}
 */
async function dx3rdRunItemMacrosForTiming(actor, item, timing, extraScope) {
  if (!DX3RD_ITEM_MACRO_TIMINGS.has(timing)) return;
  if (!actor || !item) return;
  if (typeof window.DX3rdClientCanvas?.selectTokenForActorOnScene === "function") {
    window.DX3rdClientCanvas.selectTokenForActorOnScene(actor);
  }
  if (typeof actor.isOwner === "boolean" && !actor.isOwner && !game.user?.isGM) return;

  const raw = item.system?.macro;
  if (typeof raw !== "string" || !raw.trim()) return;

  const tokens = dx3rdParseItemMacroField(raw);
  if (!tokens.length) return;

  const baseScope = { actor, item, ...(extraScope && typeof extraScope === "object" ? extraScope : {}) };

  for (const ref of tokens) {
    const macro = dx3rdResolveMacroByRef(ref);
    if (!macro) continue;
    if (dx3rdGetItemMacroRunTiming(macro) !== timing) continue;
    if (!macro.canExecute) {
      const msg = game.i18n?.format ? game.i18n.format("DX3rd.Macros.ExecutePermissionDenied", { name: String(macro.name ?? "") }) : "";
      if (msg) ui.notifications?.warn?.(msg);
      continue;
    }
    try {
      await macro.execute(baseScope);
    } catch (e) {
      console.error(`dx3rd-fvtt | item-linked macro failed (${String(macro.name ?? "")})`, e);
    }
  }
}

/**
 * 무기/비클처럼 자동 공격 lifecycle에서 제외한 아이템의 연동 매크로를
 * 채팅의 명시적 「아이템 사용」버튼으로 실행합니다.
 *
 * 수동 실행은 사용자가 실행 시점을 직접 결정하므로 Macro의 itemRunTiming flag로
 * 다시 필터하지 않습니다. 단, 아이템 `system.macro`에 실제로 연결된 매크로만
 * 앞에서부터 한 번씩 실행합니다.
 *
 * @param {foundry.documents.Actor} actor
 * @param {foundry.documents.Item} item
 * @param {Record<string, unknown>} [extraScope]
 * @returns {Promise<void>}
 */
async function dx3rdRunItemMacrosManual(actor, item, extraScope) {
  if (!actor || !item) return;
  if (typeof window.DX3rdClientCanvas?.selectTokenForActorOnScene === "function") {
    window.DX3rdClientCanvas.selectTokenForActorOnScene(actor);
  }
  if (typeof actor.isOwner === "boolean" && !actor.isOwner && !game.user?.isGM) return;

  const raw = item.system?.macro;
  if (typeof raw !== "string" || !raw.trim()) return;

  const tokens = dx3rdParseItemMacroField(raw);
  if (!tokens.length) return;

  const baseScope = { actor, item, ...(extraScope && typeof extraScope === "object" ? extraScope : {}) };
  for (const ref of tokens) {
    const macro = dx3rdResolveMacroByRef(ref);
    if (!macro) continue;
    if (!macro.canExecute) {
      const msg = game.i18n?.format
        ? game.i18n.format("DX3rd.Macros.ExecutePermissionDenied", { name: String(macro.name ?? "") })
        : "";
      if (msg) ui.notifications?.warn?.(msg);
      continue;
    }
    try {
      await macro.execute(baseScope);
    } catch (e) {
      console.error(`dx3rd-fvtt | manually executed item-linked macro failed (${String(macro.name ?? "")})`, e);
    }
  }
}

/**
 * 가해자 액터의 **모든** 아이템에 대해, `system.macro`에 적힌 매크로 중 `afterDamage`만 실행(데미지 적용 확정 시 1회 등).
 * @param {foundry.documents.Actor} attacker
 * @returns {Promise<void>}
 */
async function dx3rdRunItemMacrosForAllItemsWithTiming(attacker, timing) {
  if (!DX3RD_ITEM_MACRO_TIMINGS.has(timing)) return;
  if (!attacker?.items) return;
  if (typeof window.DX3rdClientCanvas?.selectTokenForActorOnScene === "function") {
    window.DX3rdClientCanvas.selectTokenForActorOnScene(attacker);
  }
  for (const it of attacker.items) {
    try {
      await dx3rdRunItemMacrosForTiming(attacker, it, timing);
    } catch (e) {
      console.error("dx3rd-fvtt | runItemMacrosForAllItemsWithTiming", e);
    }
  }
}

/**
 * `renderMacroConfig` / `renderApplicationV2(MacroConfig)` — advanced-macros 와 같이
 * `html` 은 (재렌더 시) 폼 루트이며, 보통 `querySelector` 를 직접 쓴다.
 * jQuery / 일부 v2 콜백만 예외로 언랩.
 * @param {unknown} app
 * @param {unknown} html
 * @returns {HTMLElement|ParentNode|null}
 */
function dx3rdMacroConfigFormRootForHook(app, html) {
  if (html && typeof html === "object" && "querySelector" in html && typeof html.querySelector === "function") {
    if (html.querySelector("select[name=type]")) return /** @type {HTMLElement} */ (html);
  }
  if (html && typeof html === "object" && "jquery" in html && html[0] instanceof HTMLElement) {
    const f = html[0];
    if (f.classList?.contains("macro-config") || f.querySelector?.("select[name=type]")) return f;
  }
  if (html && typeof html === "object" && "0" in html && html[0] instanceof HTMLElement) {
    const f = html[0];
    if (f.classList?.contains("macro-config") || f.querySelector?.("select[name=type]")) return f;
  }
  if (app && typeof app === "object" && "element" in app) {
    const raw = app.element;
    const el = raw && typeof raw === "object" && "jquery" in raw && raw[0] instanceof HTMLElement ? raw[0] : raw;
    if (el instanceof HTMLElement) {
      if (el.classList?.contains("macro-config")) return el;
      return el.querySelector("form.macro-config") ?? el.querySelector("form.sheet.macro-config");
    }
  }
  return null;
}

/**
 * @param {unknown} app
 * @param {unknown} html
 * @param {unknown} _data
 */
function dx3rdInjectMacroItemRunTimingInMacroConfig(app, html, _data) {
  try {
    const macro = app && typeof app === "object" && "document" in app ? app.document : null;
    if (!macro) return;

    const root = dx3rdMacroConfigFormRootForHook(app, html);
    if (!root) return;
    if (root.querySelector?.("[data-dx3rd-macro-item-timing]")) return;

    const typeSelect = root.querySelector("select[name=type]");
    if (!typeSelect) return;
    const typeGroup = typeSelect.closest(".form-group");
    if (!typeGroup) return;

    const options = [
      { value: "immediate", label: "DX3rd.CommonData.RunImmediate" },
      { value: "afterSuccess", label: "DX3rd.CommonData.RunAfterSuccess" },
      { value: "afterHit", label: "DX3rd.CommonData.RunAfterHit" },
      { value: "afterDamage", label: "DX3rd.CommonData.RunAfterDamage" }
    ];
    const select = foundry.applications.fields.createSelectInput({
      name: `flags.${DX3RD_IM_FLAG_SCOPE}.${DX3RD_ITEM_MACRO_FLAG}`,
      options,
      value: macro.getFlag(DX3RD_IM_FLAG_SCOPE, DX3RD_ITEM_MACRO_FLAG) ?? "immediate",
      labelAttr: "label",
      localize: true
    });
    const fieldHtml = select?.outerHTML ?? String(select ?? "");
    if (!fieldHtml) return;

    const labelText = game.i18n?.localize ? game.i18n.localize("DX3rd.Macros.ItemRunTiming") : "DX3rd.Macros.ItemRunTiming";
    const row = $(`
      <div class="form-group" data-dx3rd-macro-item-timing="1">
        <label>${foundry.utils.escapeHTML(labelText)}</label>
        <div class="form-fields">${fieldHtml}</div>
      </div>
    `);
    row.insertAfter($(typeGroup));
  } catch (e) {
    console.error("dx3rd-fvtt | MacroConfig item run timing UI failed", e);
  }
}

/**
 * advanced-macros `Hooks.once("ready", () => { Hooks.on("renderMacroConfig", ...) })` 와 동일한 타이밍.
 * (시스템 `init` 에 걸면 훅만 일찍 달 뿐, UI 미출력의 직접 원인은 `canUserModify` 등 조기 return 이었음)
 */
function dx3rdRegisterMacroConfigItemRunTimingHooks() {
  const h = (obj, html, data) => dx3rdInjectMacroItemRunTimingInMacroConfig(obj, html, data);
  Hooks.on("renderMacroConfig", h);

  const C = foundry.applications?.sheets?.MacroConfig;
  if (typeof C === "function") {
    Hooks.on("renderApplicationV2", (ap, inner) => {
      if (ap instanceof C) h(ap, inner, undefined);
    });
  }
}

Hooks.once("ready", () => {
  dx3rdRegisterMacroConfigItemRunTimingHooks();
});

window.DX3rdItemMacros = {
  TIMINGS: DX3RD_ITEM_MACRO_TIMINGS,
  parseItemMacroField: dx3rdParseItemMacroField,
  resolveMacroByRef: dx3rdResolveMacroByRef,
  getItemRunTiming: dx3rdGetItemMacroRunTiming,
  runForItem: dx3rdRunItemMacrosForTiming,
  runManualForItem: dx3rdRunItemMacrosManual,
  runForAllItems: dx3rdRunItemMacrosForAllItemsWithTiming
};
