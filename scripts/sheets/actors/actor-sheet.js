/* global ChatMessage, Handlebars, foundry, game, $ */

/**
 * 공통 액터 시트 (`sheets/actors/actor-sheet.js`)
 *
 * `DX3rdRenderActorSheet` — 옵션·수명주기, Play/Edit, 드래그, primary 탭·임베디드 아이템·레코드 UI.
 * 캐릭터/NPC 전용 시트 클래스는 `actor-sheet-character.js`, `actor-sheet-npc.js`.
 *
 * ---------------------------------------------------------------------------
 * 문서 구조 가이드 (줄 번호는 수정 시 갱신)
 * ---------------------------------------------------------------------------
 * 약 10–513      모듈 상수·임베디드 타입·채팅/아이템 박스 연동 헬퍼
 * 약 515–1112    모듈 헬퍼(템플릿 라벨·`applySelectOptionContext` 등)
 * 약 1113–1375   `registerHandlebarsHelpers` — 액터 시트 전용 핸들바
 * 약 1377–2593   `DX3rdRenderActorSheet` — 공통 시트 클래스(`_prepareCharacterNpcSheetContext` 포함)
 * 약 2594–끝     `DX3rdActorSheetShared` · `DX3rdSheets` export
 * ---------------------------------------------------------------------------
 */

// =============================================================================
// 모듈 상수
// =============================================================================

const DX3RD_SYSTEM_ID = "dx3rd-fvtt";

/** 캐릭터 액터에 부착 가능한 워크스 / 신드롬 개수 상한 */
const DX3RD_MAX_WORKS_ON_ACTOR = 1;
const DX3RD_MAX_SYNDROME_ON_ACTOR = 3;

/**
 * 액터 시트 `+` — `createEmbeddedDocuments`로만 처리하는 단순 아이템 타입.
 * `power` / `weapon` / `vehicle`은 별도 분기.
 */
const DX3RD_SIMPLE_EMBED_ITEM_TYPES = new Set([
  "combo",
  "spell",
  "psionic",
  "protect",
  "grimoire",
  "connection",
  "etc",
  "expendable",
  "applied"
]);

/** @type {Record<string, string>} 기본 이름 `game.i18n.localize` 키 */
const DX3RD_SIMPLE_EMBED_ITEM_NAME_KEYS = {
  combo: "DX3rd.Items.Combo",
  spell: "DX3rd.Items.Spell",
  psionic: "DX3rd.Items.Psionic",
  protect: "DX3rd.Items.Protect",
  grimoire: "DX3rd.Items.Grimoire",
  connection: "DX3rd.Items.Connection",
  etc: "DX3rd.Items.Etc",
  expendable: "DX3rd.Items.Expendable",
  applied: "DX3rd.Items.Applied"
};

/** 기본 기능 키 — name이 비었을 때 DX3rd.{key}로 복구 */
const DX3RD_BUILTIN_SKILL_KEYS = new Set([
  "melee",
  "evade",
  "shot",
  "perception",
  "rc",
  "will",
  "cthulhu",
  "negotiation",
  "procure"
]);

/**
 * 액터 시트 primary 탭 `data-tab` — `.dx3rd-item-title-text` 클릭 시 채팅 박스로 출력할 탭.
 * 콤보·로이스 등 추가 시 탭 id와 `_bindEmbeddedItemNameToChat` 타입 분기를 맞춘다.
 * @type {readonly string[]}
 */
const DX3RD_ACTOR_SHEET_NAME_CHAT_PRIMARY_TABS = Object.freeze([
  "record",
  "applied",
  "combo",
  "power",
  "special",
  "equipment",
  "lois"
]);

/**
 * 재렌더 후 스크롤 복원 대상 — 코어 `.window-content` 외에 primary 탭 패널·상세 그리드·해설 영역 등 내부 스크롤이 있다.
 * @type {readonly string[]}
 */
const DX3RD_ACTOR_SHEET_SCROLL_SELECTORS = Object.freeze([
  ".window-content",
  ".sheet-body .tab[data-group=\"primary\"].active",
  ".sheet-attributes.sheet-details-tab",
  ".character-description-view.editor-content",
  ".character-description-editor .editor-content.ProseMirror"
]);

/**
 * @returns {string} 위 탭들에 대한 `.dx3rd-item-title-text` 위임 선택자(쉼표 구분)
 */
function dx3rdActorSheetNameChatItemTitleSelector() {
  return DX3RD_ACTOR_SHEET_NAME_CHAT_PRIMARY_TABS.map(
    (tab) => `.tab[data-group='primary'][data-tab='${tab}'] .dx3rd-item-title-text`
  ).join(", ");
}

/**
 * 액터 시트의 "아이템 이름 클릭 → 채팅 박스 출력"과 동일한 형식으로 아이템을 채팅에 출력.
 * Action UI 등 외부 UI에서도 동일한 카드 포맷을 재사용하기 위해 공용으로 제공한다.
 *
 * @param {Actor} actor
 * @param {Item} item
 */
async function dx3rdPostItemToChat(actor, item) {
  if (!actor || !item) return;
  if (typeof dx3rdItemUseExhausted === "function" && dx3rdItemUseExhausted(item)) return;

  /**
   * 마술 재액 #3 / 마술 대폭주 #5: 술식 카드 출력 시 경고 chat-info 추가.
   * @returns {{ kind: "scenario" } | { kind: "rounds", count: number } | null}
   */
  function spellUseRestrictionForChat() {
    const items = actor.items ?? [];
    if (!items || typeof items[Symbol.iterator] !== "function") return null;
    const applied = [...items].filter((it) => String(it?.type ?? "") === "applied" && it?.system?.active?.state === true);
    if (!applied.length) return null;

    const catastrophe3 = `${game.i18n.localize("DX3rd.Spells.Catastrophe")} #3`;
    // 우선순위: 재액 #3이 있으면 대폭주 #5는 무시
    if (applied.some((it) => String(it?.name ?? "").trim() === catastrophe3)) return { kind: "scenario" };

    const calamity5 = `${game.i18n.localize("DX3rd.Spells.Calamity")} #5`;
    const it5 = applied.find((it) => String(it?.name ?? "").trim() === calamity5);
    if (it5) {
      const raw = String(it5?.system?.count ?? "").trim();
      const n = Math.trunc(Number(raw) || 0);
      return { kind: "rounds", count: Math.max(1, n || 1) };
    }
    return null;
  }

  const build = window.DX3rdChatItemBox?.buildHtml;
  if (typeof build !== "function") {
    ui.notifications?.error?.(game.i18n.localize("DX3rd.Error.ChatItemBoxUnavailable"));
    return;
  }

  const rawDesc = String(item.system?.description ?? "");
  const TextEditor = foundry.applications.ux.TextEditor;
  const enriched = await TextEditor.enrichHTML(rawDesc, {
    async: true,
    relativeTo: item,
    secrets: item.isOwner
  });

  let html;
  if (item.type === "record") {
    const exp = Number(item.system?.exp ?? 0) || 0;
    const enc = Number(item.system?.encroach?.init ?? 0) || 0;
    const expL = game.i18n.localize("DX3rd.Record.ExpAppend");
    const encL = game.i18n.localize("DX3rd.Record.EcroachmentIncrease");
    /** @type {{ label: string, value: string|number }[]} */
    const rows = [{ label: expL, value: exp }];
    if (enc !== 0) rows.push({ label: encL, value: enc });
    html = build({ name: item.name, imgSrc: item.img, rows, descriptionHtml: enriched });
  } else if (item.type === "power") {
    html = build({
      name: item.name,
      imgSrc: item.img,
      tableInnerHtml: buildPowerItemChatTableInnerHtml(actor, item),
      tableClass: "item-table item-table--power",
      colgroupHtml: window.DX3rdChatItemBox?.COLGROUP_FOUR_EQUAL ?? "",
      descriptionHtml: enriched,
      actionsHtml: buildPowerChatActionsHtml(actor, item)
    });
  } else if (item.type === "combo") {
    html = build({
      name: item.name,
      imgSrc: item.img,
      tableInnerHtml: buildComboItemChatTableInnerHtml(actor, item),
      tableClass: "item-table item-table--power",
      colgroupHtml: window.DX3rdChatItemBox?.COLGROUP_FOUR_EQUAL ?? "",
      descriptionHtml: enriched,
      actionsHtml: buildComboChatActionsHtml(actor, item)
    });
  } else if (item.type === "spell") {
    html = build({
      name: item.name,
      imgSrc: item.img,
      tableInnerHtml: buildSpellItemChatTableInnerHtml(actor, item),
      tableClass: "item-table item-table--power",
      colgroupHtml: window.DX3rdChatItemBox?.COLGROUP_FOUR_EQUAL ?? "",
      descriptionHtml: enriched,
      actionsHtml: buildSpellChatActionsHtml(actor, item)
    });
  } else if (item.type === "psionic") {
    html = build({
      name: item.name,
      imgSrc: item.img,
      tableInnerHtml: buildPsionicItemChatTableInnerHtml(actor, item),
      tableClass: "item-table item-table--power",
      colgroupHtml: window.DX3rdChatItemBox?.COLGROUP_FOUR_EQUAL ?? "",
      descriptionHtml: enriched,
      actionsHtml: buildPsionicChatActionsHtml(actor, item)
    });
  } else if (item.type === "weapon") {
    html = build({
      name: item.name,
      imgSrc: item.img,
      tableInnerHtml: buildWeaponItemChatTableInnerHtml(actor, item),
      tableClass: "item-table item-table--weapon",
      colgroupHtml: window.DX3rdChatItemBox?.COLGROUP_FOUR_EQUAL ?? "",
      descriptionHtml: enriched,
      actionsHtml: buildWeaponChatActionsHtml(actor, item)
    });
  } else if (item.type === "vehicle") {
    html = build({
      name: item.name,
      imgSrc: item.img,
      tableInnerHtml: buildVehicleItemChatTableInnerHtml(actor, item),
      tableClass: "item-table item-table--vehicle",
      colgroupHtml: window.DX3rdChatItemBox?.COLGROUP_FOUR_EQUAL ?? "",
      descriptionHtml: enriched,
      actionsHtml: buildVehicleChatActionsHtml(actor, item)
    });
  } else if (item.type === "protect") {
    html = build({
      name: item.name,
      imgSrc: item.img,
      tableInnerHtml: buildProtectItemChatTableInnerHtml(actor, item),
      tableClass: "item-table item-table--protect",
      colgroupHtml: window.DX3rdChatItemBox?.COLGROUP_FOUR_EQUAL ?? "",
      descriptionHtml: enriched,
      actionsHtml: buildItemUseChatActionsHtml(actor, item)
    });
  } else if (item.type === "connection") {
    html = build({
      name: item.name,
      imgSrc: item.img,
      tableInnerHtml: buildConnectionItemChatTableInnerHtml(actor, item),
      tableClass: "item-table item-table--connection",
      colgroupHtml: window.DX3rdChatItemBox?.COLGROUP_FOUR_EQUAL ?? "",
      descriptionHtml: enriched,
      actionsHtml: buildItemUseChatActionsHtml(actor, item)
    });
  } else if (item.type === "etc") {
    html = build({
      name: item.name,
      imgSrc: item.img,
      tableInnerHtml: buildEtcItemChatTableInnerHtml(actor, item),
      tableClass: "item-table item-table--etc",
      colgroupHtml: window.DX3rdChatItemBox?.COLGROUP_FOUR_EQUAL ?? "",
      descriptionHtml: enriched,
      actionsHtml: buildItemUseChatActionsHtml(actor, item)
    });
  } else if (item.type === "expendable") {
    html = build({
      name: item.name,
      imgSrc: item.img,
      tableInnerHtml: buildExpendableItemChatTableInnerHtml(actor, item),
      tableClass: "item-table item-table--expendable",
      colgroupHtml: window.DX3rdChatItemBox?.COLGROUP_FOUR_EQUAL ?? "",
      descriptionHtml: enriched,
      actionsHtml: buildItemUseChatActionsHtml(actor, item)
    });
  } else if (item.type === "lois") {
    html = build({
      name: item.name,
      imgSrc: item.img,
      tableInnerHtml: buildLoisItemChatTableInnerHtml(actor, item),
      tableClass: "item-table item-table--lois",
      colgroupHtml: window.DX3rdChatItemBox?.COLGROUP_FOUR_EQUAL ?? "",
      descriptionHtml: enriched,
      actionsHtml: buildLoisChatActionsHtml(actor, item)
    });
  } else if (item.type === "grimoire") {
    html = build({
      name: item.name,
      imgSrc: item.img,
      tableInnerHtml: buildGrimoireItemChatTableInnerHtml(actor, item),
      tableClass: "item-table item-table--grimoire",
      colgroupHtml: window.DX3rdChatItemBox?.COLGROUP_FOUR_EQUAL ?? "",
      descriptionHtml: enriched,
      actionsHtml: buildGrimoireChatActionsHtml(actor, item)
    });
  } else if (item.type === "applied") {
    const dtL = game.i18n.localize("DX3rd.DisableTiming");
    const dRaw = String(item.system?.targetApplied?.disable ?? "");
    const dLabel =
      typeof window.DX3rdLabelItemDisableOption === "function"
        ? window.DX3rdLabelItemDisableOption(dRaw)
        : dRaw || "-";
    html = build({
      name: item.name,
      imgSrc: item.img,
      rows: [{ label: dtL, value: dLabel }],
      descriptionHtml: enriched
    });
  } else {
    return;
  }

  await ChatMessage.create({
    user: game.user.id,
    speaker: { ...ChatMessage.getSpeaker({ actor }), token: null },
    content: html
  });

  // 술식 출력 경고(재액 #3 / 대폭주 #5)
  try {
    if (item.type === "spell" && typeof window.DX3rdInfoChat?.post === "function") {
      const r = spellUseRestrictionForChat();
      if (r?.kind === "scenario") {
        const line = foundry.utils.escapeHTML(game.i18n.localize("DX3rd.Spells.ChatWarnNoSpellScenario"));
        await window.DX3rdInfoChat.post(actor, line, { variant: "error" });
      } else if (r?.kind === "rounds") {
        const line = foundry.utils.escapeHTML(
          game.i18n.format("DX3rd.Spells.ChatWarnNoSpellRoundsFormat", { count: r.count })
        );
        await window.DX3rdInfoChat.post(actor, line, { variant: "error" });
      }
    }
  } catch (_e) {
    /* ignore */
  }
}

/**
 * 사용 횟수 소진(Exhausted) 여부.
 * - 공통(무기 제외): `used.reset`이 비어 있지 않고 상한이 0보다 클 때 `used.state` ≥ 상한이면 true.
 * - 무기(`type === "weapon"`):
 *   - `used.reset`·`used.attackReset` **둘 다** 추적 중일 때만, 사용·공격 **모두** 소진하면 true.
 *   - 한쪽만 추적이면 횟수를 다 써도 false(Exhausted 아님).
 *   - `system.broken`이면 횟수와 무관하게 true.
 * - 비클(`type === "vehicle"`)·방어구(`type === "protect"`): `system.broken`이면 true(무기와 동일 표시).
 * @param {{ type?: string; system?: object } | null} item
 * @returns {boolean}
 */
function dx3rdItemUseExhausted(item) {
  // 로이스: 승화되면(사용 처리) exhausted로 표시
  if (item?.type === "lois" && item.system?.sublimation === true) return true;
  if (item?.type === "weapon" && item.system?.broken === true) return true;
  if (item?.type === "vehicle" && item.system?.broken === true) return true;
  if (item?.type === "protect" && item.system?.broken === true) return true;

  if (!item?.system?.used || typeof item.system.used !== "object") return false;
  const u = item.system.used;

  const reset = String(u.reset ?? "").trim();
  const useTracked = reset !== "" && reset !== "-";
  const state = Math.trunc(Number(u.state) || 0);
  const dm = u.displayMax;
  const maxN = Number.isFinite(Number(dm)) ? Number(dm) : Number(u.max) || 0;
  const useExhausted = useTracked && maxN > 0 && state >= maxN;

  if (item.type !== "weapon") {
    return useExhausted;
  }

  const aReset = String(u.attackReset ?? "").trim();
  const attackTracked = aReset !== "" && aReset !== "-";
  const attackState = Math.trunc(Number(u.attackState) || 0);
  const adm = u.attackDisplayMax;
  const attackMaxN = Number.isFinite(Number(adm)) ? Number(adm) : Number(u.attackMax) || 0;
  const attackExhausted = attackTracked && attackMaxN > 0 && attackState >= attackMaxN;

  if (useTracked && attackTracked) return useExhausted && attackExhausted;
  return false;
}

/**
 * 무기 — 공격 횟수만 추적 중일 때, 상한이 0보다 크고 `attackState`가 상한 이상이면 true.
 * (공격 추적이 없으면 false — 채팅 액션 버튼은 숨기지 않음.)
 * @param {{ type?: string; system?: object } | null} item
 * @returns {boolean}
 */
function dx3rdWeaponAttackCountDepleted(item) {
  if (item?.type !== "weapon") return false;
  const u = item.system?.used;
  if (!u || typeof u !== "object") return false;
  const aReset = String(u.attackReset ?? "").trim();
  const attackTracked = aReset !== "" && aReset !== "-";
  if (!attackTracked) return false;
  const attackState = Math.trunc(Number(u.attackState) || 0);
  const adm = u.attackDisplayMax;
  const attackMaxN = Number.isFinite(Number(adm)) ? Number(adm) : Number(u.attackMax) || 0;
  return attackMaxN > 0 && attackState >= attackMaxN;
}

/**
 * 무기 채팅 박스 — 표 하단 버튼 HTML. 공격 횟수 소진 시 빈 문자열.
 * @param {foundry.documents.Actor} actor
 * @param {foundry.documents.Item} item
 * @returns {string}
 */
function buildWeaponChatActionsHtml(actor, item) {
  const wt = String(item.system?.weaponType ?? "").trim();
  const labelKey = wt === "ranged" ? "DX3rd.CommonData.AttackRanged" : "DX3rd.CommonData.AttackMelee";
  const label = foundry.utils.escapeHTML(game.i18n.localize(labelKey));
  const actorId = foundry.utils.escapeHTML(String(actor?.id ?? ""));
  const itemId = foundry.utils.escapeHTML(String(item?.id ?? ""));
  const attackBtn = dx3rdWeaponAttackCountDepleted(item)
    ? ""
    : `<button type="button" class="dx3rd-box__btn dx3rd-box__btn--weapon-attack" data-actor-id="${actorId}" data-item-id="${itemId}" data-dx3rd-btn-key="${itemId}:attack">${label}</button>`;
  const useBtn = buildItemUseChatActionsHtml(actor, item);
  return [attackBtn, useBtn].filter(Boolean).join(" ");
}

/**
 * 커넥션/일회용/기타 — 항상(사용 횟수 제한·파괴 조건만). 무기/방어구/비클 — `system.option.state`만 켜지면 실행 타이밍과 무관하게 노출.
 * @param {foundry.documents.Actor} actor
 * @param {foundry.documents.Item} item
 * @returns {string}
 */
function buildItemUseChatActionsHtml(actor, item) {
  const type = String(item?.type ?? "").trim();
  if (!type) return "";
  const alwaysShow = type === "connection" || type === "expendable" || type === "etc";
  const needsOption = type === "weapon" || type === "vehicle" || type === "protect";
  if (!alwaysShow && !needsOption) return "";
  const hasImmediateHpExt =
    needsOption &&
    typeof window.DX3rdSharedItem?.itemHasExtensionHpDamageRowWithTiming === "function" &&
    window.DX3rdSharedItem.itemHasExtensionHpDamageRowWithTiming(item, "immediate");
  const hasManualWeaponMacro =
    (type === "weapon" || type === "vehicle") && String(item?.system?.macro ?? "").trim() !== "";
  if (needsOption && item?.system?.option?.state !== true && !hasImmediateHpExt && !hasManualWeaponMacro) return "";
  if (item?.system?.broken === true) return "";
  const u = item?.system?.used;
  if (u && typeof u === "object") {
    // `used.reset`이 추적 중일 때만 "사용 횟수 소진"으로 버튼 숨김
    const reset = String(u.reset ?? "").trim();
    const useTracked = reset !== "" && reset !== "-";
    if (useTracked) {
      const state = Math.trunc(Number(u.state) || 0);
      const dm = u.displayMax;
      const maxN = Number.isFinite(Number(dm)) ? Number(dm) : Number(u.max) || 0;
      const useExhausted = maxN > 0 && state >= maxN;
      if (useExhausted) return "";
    }
  }
  const label = foundry.utils.escapeHTML(game.i18n.localize("Buttons.UseItem"));
  const actorId = foundry.utils.escapeHTML(String(actor?.id ?? ""));
  const itemId = foundry.utils.escapeHTML(String(item?.id ?? ""));
  return `<button type="button" class="dx3rd-box__btn dx3rd-box__btn--item-use" data-actor-id="${actorId}" data-item-id="${itemId}" data-dx3rd-btn-key="${itemId}:use">${label}</button>`;
}

/**
 * 술식 채팅 박스 — 표 하단「술식 사용」버튼. 사용 횟수 소진 시 빈 문자열.
 * @param {foundry.documents.Actor} actor
 * @param {foundry.documents.Item} item
 * @returns {string}
 */
function buildSpellChatActionsHtml(actor, item) {
  if (item?.type !== "spell") return "";
  if (dx3rdItemUseExhausted(item)) return "";
  const sys = item.system ?? {};
  const rt = String(sys.rollType ?? "execute").trim();
  const invokeV = String(sys.invoke?.value ?? "").trim();
  const evoV = String(sys.evocation?.value ?? "").trim();
  const invOk = invokeV !== "" && invokeV !== "-" && invokeV !== "0";
  const evoOk = sys.evocation?.check === true && evoV !== "" && evoV !== "-" && evoV !== "0";
  const showKindButtons = rt === "autoSuccess" && invOk && evoOk;

  const labelInvoke = foundry.utils.escapeHTML(game.i18n.localize("Buttons.UseSpell"));
  const labelEvo = foundry.utils.escapeHTML(game.i18n.localize("DX3rd.CombatControls.Buttons.UseEvocation"));
  const actorId = foundry.utils.escapeHTML(String(actor?.id ?? ""));
  const itemId = foundry.utils.escapeHTML(String(item?.id ?? ""));
  if (!showKindButtons) {
    return `<button type="button" class="dx3rd-box__btn dx3rd-box__btn--spell" data-actor-id="${actorId}" data-item-id="${itemId}">${labelInvoke}</button>`;
  }
  return [
    `<button type="button" class="dx3rd-box__btn dx3rd-box__btn--spell" data-actor-id="${actorId}" data-item-id="${itemId}" data-spell-cast-kind="invoke">${labelInvoke}</button>`,
    `<button type="button" class="dx3rd-box__btn dx3rd-box__btn--spell" data-actor-id="${actorId}" data-item-id="${itemId}" data-spell-cast-kind="evocation">${labelEvo}</button>`
  ].join(" ");
}

function buildPowerChatActionsHtml(actor, item) {
  if (item?.type !== "power") return "";
  if (dx3rdItemUseExhausted(item)) return "";
  const label = foundry.utils.escapeHTML(game.i18n.localize("Buttons.UsePower"));
  const actorId = foundry.utils.escapeHTML(String(actor?.id ?? ""));
  const itemId = foundry.utils.escapeHTML(String(item?.id ?? ""));
  return `<button type="button" class="dx3rd-box__btn dx3rd-box__btn--power" data-actor-id="${actorId}" data-item-id="${itemId}">${label}</button>`;
}

function buildComboChatActionsHtml(actor, item) {
  if (item?.type !== "combo") return "";
  if (dx3rdItemUseExhausted(item)) return "";
  const label = foundry.utils.escapeHTML(game.i18n.localize("Buttons.UseCombo"));
  const actorId = foundry.utils.escapeHTML(String(actor?.id ?? ""));
  const itemId = foundry.utils.escapeHTML(String(item?.id ?? ""));
  return `<button type="button" class="dx3rd-box__btn dx3rd-box__btn--combo" data-actor-id="${actorId}" data-item-id="${itemId}">${label}</button>`;
}

function buildPsionicChatActionsHtml(actor, item) {
  if (item?.type !== "psionic") return "";
  if (dx3rdItemUseExhausted(item)) return "";
  const label = foundry.utils.escapeHTML(game.i18n.localize("Buttons.UsePsionic"));
  const actorId = foundry.utils.escapeHTML(String(actor?.id ?? ""));
  const itemId = foundry.utils.escapeHTML(String(item?.id ?? ""));
  return `<button type="button" class="dx3rd-box__btn dx3rd-box__btn--psionic" data-actor-id="${actorId}" data-item-id="${itemId}">${label}</button>`;
}

function buildVehicleChatActionsHtml(actor, item) {
  if (item?.type !== "vehicle") return "";
  if (dx3rdItemUseExhausted(item)) return "";
  const label = foundry.utils.escapeHTML(game.i18n.localize("DX3rd.CommonData.AttackMelee"));
  const actorId = foundry.utils.escapeHTML(String(actor?.id ?? ""));
  const itemId = foundry.utils.escapeHTML(String(item?.id ?? ""));
  const attackBtn = `<button type="button" class="dx3rd-box__btn dx3rd-box__btn--vehicle-attack" data-actor-id="${actorId}" data-item-id="${itemId}">${label}</button>`;
  const useBtn = buildItemUseChatActionsHtml(actor, item);
  return [attackBtn, useBtn].filter(Boolean).join(" ");
}

function buildGrimoireChatActionsHtml(actor, item) {
  if (item?.type !== "grimoire") return "";
  if (dx3rdItemUseExhausted(item)) return "";
  const label = foundry.utils.escapeHTML(game.i18n.localize("Buttons.UseGrimoire"));
  const actorId = foundry.utils.escapeHTML(String(actor?.id ?? ""));
  const itemId = foundry.utils.escapeHTML(String(item?.id ?? ""));
  return `<button type="button" class="dx3rd-box__btn dx3rd-box__btn--grimoire" data-actor-id="${actorId}" data-item-id="${itemId}">${label}</button>`;
}
const { HandlebarsApplicationMixin } = foundry.applications.api;

// =============================================================================
// 모듈 헬퍼 (템플릿 / 컨텍스트)
// =============================================================================

/**
 * 이펙트 아이템 `system.timing` — 아이템 시트 상세 탭(`item-sheet.js` `_DX3RD_POWER_TIMING_OPTIONS`)과 동일 키.
 * @param {unknown} raw
 * @returns {string}
 */
function formatPowerTimingLabel(raw) {
  const v = String(raw ?? "").trim();
  const rows = [
    { value: "", label: "-" },
    { value: "setup", labelKey: "DX3rd.Timings.Setup" },
    { value: "initiative", labelKey: "DX3rd.Timings.Initiative" },
    { value: "minor", labelKey: "DX3rd.Timings.Minor" },
    { value: "major", labelKey: "DX3rd.Timings.Major" },
    { value: "reaction", labelKey: "DX3rd.Timings.Reaction" },
    { value: "majorReaction", labelKey: "DX3rd.Timings.MajorReaction" },
    { value: "auto", labelKey: "DX3rd.Timings.Auto" },
    { value: "cleanup", labelKey: "DX3rd.Timings.Cleanup" },
    { value: "always", labelKey: "DX3rd.Timings.Always" },
    { value: "refer", labelKey: "DX3rd.CommonData.Refer" }
  ];
  const row = rows.find((r) => r.value === v);
  if (row) return row.labelKey ? game.i18n.localize(row.labelKey) : row.label ?? "-";
  return v || "-";
}

function resolveSkillDisplayName(name, skillKey) {
  let s = String(name ?? "").trim();
  if (!s && skillKey) {
    const k = String(skillKey);
    s = DX3RD_BUILTIN_SKILL_KEYS.has(k) ? `DX3rd.${k}` : k;
  }
  if (!s) return "";
  if (s.startsWith("DX3rd.")) {
    const shortKey = s.slice(6);
    const custom = game.settings.get("dx3rd-fvtt", "customSkills")?.[shortKey];
    if (custom) {
      const n = typeof custom === "object" ? custom.name : custom;
      if (n != null && String(n).trim() !== "") return String(n).trim();
    }
    return game.i18n.localize(s);
  }
  return s;
}

/**
 * `skillByKey` 헬퍼와 동일 — 임베디드 이펙트 채팅 표 행용.
 * @param {foundry.documents.Actor | null | undefined} actor
 * @param {unknown} key
 */
function formatEmbeddedItemSkillByKey(actor, key) {
  if (key === undefined || key === null || key === "" || key === "-") return "-";
  const k = String(key);
  if (["body", "sense", "mind", "social", "refer", "syndrome"].includes(k)) {
    return window.DX3rdActorUtils?.formatItemSkillKeyLabel?.(k) ?? k;
  }
  const sk = actor?.system?.attributes?.skills?.[k];
  const name = sk?.name ?? `DX3rd.${k}`;
  return resolveSkillDisplayName(name, k);
}

/**
 * 채팅 카드 표시용: 수식 뒤쪽의 제한 표기(`<=10`, `>= 5`, `≤10`, `≥ 5`)를 제거한다.
 * 계산 로직(클램프)은 그대로 유지하고, UI 표시에만 숨긴다.
 * @param {unknown} raw
 * @returns {string}
 */
function stripDx3rdClampSuffixForChatDisplay(raw) {
  const s = String(raw ?? "").trim();
  if (!s) return "";
  // 끝에 붙는 clamp만 제거(본문 중간의 <= 비교식 등은 건드리지 않음)
  return s.replace(/\s*(<=|>=|≤|≥)\s*[-+]?\d+(?:\.\d+)?\s*$/, "").trimEnd();
}

/**
 * 이펙트(`type: power`) — 채팅 박스 `tbody` HTML(레벨·타이밍·기능·난이도 각 1행 / 대상·사정거리 / 침식치·제한).
 * @param {foundry.documents.Actor} actor
 * @param {foundry.documents.Item} item
 * @returns {string}
 */
function buildPowerItemChatTableInnerHtml(actor, item) {
  const sys = item?.system ?? {};
  const esc = (s) => foundry.utils.escapeHTML(String(s ?? ""));
  const L = (key) => foundry.utils.escapeHTML(game.i18n.localize(key));
  const dash = (v) => esc(stripDx3rdClampSuffixForChatDisplay(v) || "-");

  const lv = sys.level?.value;
  const levelDisp = lv === undefined || lv === null ? "-" : String(lv);
  const timing = esc(formatPowerTimingLabel(sys.timing));
  const skill = esc(formatEmbeddedItemSkillByKey(actor, sys.skill));

  return [
    `<tr><th scope="row">${L("DX3rd.CommonData.Level")}</th><td colspan="3">${esc(levelDisp)}</td></tr>`,
    `<tr><th scope="row">${L("DX3rd.CommonData.Timing")}</th><td colspan="3">${timing}</td></tr>`,
    `<tr><th scope="row">${L("DX3rd.CommonData.Skill")}</th><td colspan="3">${skill}</td></tr>`,
    `<tr><th scope="row">${L("DX3rd.CommonData.Difficulty")}</th><td colspan="3">${dash(sys.difficulty)}</td></tr>`,
    `<tr><th scope="row">${L("DX3rd.CommonData.Target")}</th><td>${dash(sys.target)}</td><th scope="row">${L(
      "DX3rd.CommonData.Range"
    )}</th><td>${dash(sys.range)}</td></tr>`,
    `<tr><th scope="row">${L("DX3rd.CommonData.Encroach")}</th><td>${dash(sys.encroach?.cost)}</td><th scope="row">${L(
      "DX3rd.CommonData.Limit"
    )}</th><td>${dash(sys.limit)}</td></tr>`
  ].join("");
}

/**
 * 사이오닉(`type: psionic`) — 이펙트와 동일 구조, 마지막 행은 HP 비용(`hp.cost`).
 * @param {foundry.documents.Actor} actor
 * @param {foundry.documents.Item} item
 * @returns {string}
 */
function buildPsionicItemChatTableInnerHtml(actor, item) {
  const sys = item?.system ?? {};
  const esc = (s) => foundry.utils.escapeHTML(String(s ?? ""));
  const L = (key) => foundry.utils.escapeHTML(game.i18n.localize(key));
  const dash = (v) => esc(stripDx3rdClampSuffixForChatDisplay(v) || "-");

  const lv = sys.level?.value;
  const levelDisp = lv === undefined || lv === null ? "-" : String(lv);
  const timing = esc(formatPowerTimingLabel(sys.timing));
  const skill = esc(formatEmbeddedItemSkillByKey(actor, sys.skill));
  const hpCost = dash(sys.hp?.cost ?? sys.encroach?.cost);

  return [
    `<tr><th scope="row">${L("DX3rd.CommonData.Level")}</th><td colspan="3">${esc(levelDisp)}</td></tr>`,
    `<tr><th scope="row">${L("DX3rd.CommonData.Timing")}</th><td colspan="3">${timing}</td></tr>`,
    `<tr><th scope="row">${L("DX3rd.CommonData.Skill")}</th><td colspan="3">${skill}</td></tr>`,
    `<tr><th scope="row">${L("DX3rd.CommonData.Difficulty")}</th><td colspan="3">${dash(sys.difficulty)}</td></tr>`,
    `<tr><th scope="row">${L("DX3rd.CommonData.Target")}</th><td>${dash(sys.target)}</td><th scope="row">${L(
      "DX3rd.CommonData.Range"
    )}</th><td>${dash(sys.range)}</td></tr>`,
    `<tr><th scope="row">${L("DX3rd.CommonData.HpCost")}</th><td>${hpCost}</td><th scope="row">${L(
      "DX3rd.CommonData.Limit"
    )}</th><td>${dash(sys.limit)}</td></tr>`
  ].join("");
}

/**
 * 콤보(`type: combo`) — 채팅 박스 `tbody` HTML(타이밍·기능·능력치·난이도 / 대상·사정거리 / 침식치·제한).
 * @param {foundry.documents.Actor} actor
 * @param {foundry.documents.Item} item
 * @returns {string}
 */
function buildComboItemChatTableInnerHtml(actor, item) {
  const sys = item?.system ?? {};
  const esc = (s) => foundry.utils.escapeHTML(String(s ?? ""));
  const L = (key) => foundry.utils.escapeHTML(game.i18n.localize(key));
  const dash = (v) => esc(stripDx3rdClampSuffixForChatDisplay(v) || "-");

  const timing = esc(formatPowerTimingLabel(sys.timing));
  const skill = esc(formatEmbeddedItemSkillByKey(actor, sys.skill));

  // 침식치: 멤버 이펙트가 있으면 합산 값, 없으면 콤보 자체 필드
  const C = window.DX3rdComboUtils;
  const memberIds = C?.getComboMemberPowerIds?.(item) ?? [];
  const encroachDisplay =
    memberIds.length > 0 && C
      ? C.getAggregatedBookEncroachString(actor, item)
      : String(sys.encroach?.cost ?? "0");

  return [
    `<tr><th scope="row">${L("DX3rd.CommonData.Timing")}</th><td colspan="3">${timing}</td></tr>`,
    `<tr><th scope="row">${L("DX3rd.CommonData.Skill")}</th><td colspan="3">${skill}</td></tr>`,
    `<tr><th scope="row">${L("DX3rd.CommonData.Difficulty")}</th><td colspan="3">${dash(sys.difficulty)}</td></tr>`,
    `<tr><th scope="row">${L("DX3rd.CommonData.Target")}</th><td>${dash(sys.target)}</td><th scope="row">${L(
      "DX3rd.CommonData.Range"
    )}</th><td>${dash(sys.range)}</td></tr>`,
    `<tr><th scope="row">${L("DX3rd.CommonData.Encroach")}</th><td>${esc(encroachDisplay)}</td><th scope="row">${L(
      "DX3rd.CommonData.Limit"
    )}</th><td>${dash(sys.limit)}</td></tr>`
  ].join("");
}

/**
 * `spelltype` — 액터 시트 `spelltype` 헬퍼와 동일 키.
 * @param {unknown} raw
 * @returns {string} 비이스케이프 표시 문자열
 */
function formatSpellTypeLabelForChat(raw) {
  const k = String(raw ?? "").trim();
  if (!k) return "-";
  const keyMap = {
    normal: "DX3rd.Spells.Normal",
    normalKeep: "DX3rd.Spells.NormalKeep",
    sign: "DX3rd.Spells.Sign",
    ritual: "DX3rd.Spells.Ritual",
    ritualKeep: "DX3rd.Spells.RitualKeep",
    curse: "DX3rd.Spells.Curse",
    curseRitual: "DX3rd.Spells.CurseRitual",
    summon: "DX3rd.CommonData.Summon",
    summonRitual: "DX3rd.Spells.SummonRitual",
    evocation: "DX3rd.Spells.Evocation",
    evocationRitual: "DX3rd.Spells.EvocationRitual",
    contact: "DX3rd.Spells.Contact"
  };
  const locKey = keyMap[k];
  return locKey ? game.i18n.localize(locKey) : k;
}

/**
 * 술식(`type: spell`) — 액터 시트 목록 메타와 맞춤: 종별·발동값·발동 체크(미사용 시 행 생략)·침식.
 * @param {foundry.documents.Actor} _actor
 * @param {foundry.documents.Item} item
 * @returns {string}
 */
function buildSpellItemChatTableInnerHtml(_actor, item) {
  const sys = item?.system ?? {};
  const esc = (s) => foundry.utils.escapeHTML(String(s ?? ""));
  const L = (key) => foundry.utils.escapeHTML(game.i18n.localize(key));
  const dash = (v) => esc(stripDx3rdClampSuffixForChatDisplay(v) || "-");

  const typeLabel = esc(formatSpellTypeLabelForChat(sys.spelltype));
  const timingLabel = esc(formatPowerTimingLabel(sys.timing));
  const evoRaw = String(sys.evocation?.value ?? "").trim();
  const showEvocation = evoRaw !== "" && evoRaw !== "-";
  const invoke = dash(sys.invoke?.value);
  const invokeDisp = showEvocation ? `${invoke}/${dash(sys.evocation?.value)}` : invoke;
  const encroach = dash(sys.encroach?.value);

  const rows = [
    `<tr><th scope="row">${L("Basic.Type")}</th><td colspan="3">${typeLabel}</td></tr>`,
    `<tr><th scope="row">${L("DX3rd.CommonData.Timing")}</th><td colspan="3">${timingLabel}</td></tr>`,
    `<tr><th scope="row">${L("DX3rd.Spells.InvokeValue")}</th><td colspan="3">${invokeDisp}</td></tr>`
  ];
  rows.push(`<tr><th scope="row">${L("DX3rd.CommonData.Encroach")}</th><td colspan="3">${encroach}</td></tr>`);
  return rows.join("");
}

/**
 * 무기(`type: weapon`) — 채팅 박스: 종별·기능 / 수정치·공격력 / 가드·사정거리 (4열 2+2).
 * @param {foundry.documents.Actor} actor
 * @param {foundry.documents.Item} item
 * @returns {string}
 */
function buildWeaponItemChatTableInnerHtml(actor, item) {
  const sys = item?.system ?? {};
  const esc = (s) => foundry.utils.escapeHTML(String(s ?? ""));
  const L = (key) => foundry.utils.escapeHTML(game.i18n.localize(key));
  const dash = (v) => esc(stripDx3rdClampSuffixForChatDisplay(v) || "-");

  const wt = String(sys.weaponType ?? "").trim();
  let weaponTypeDisp = "-";
  if (wt === "closed") weaponTypeDisp = game.i18n.localize("DX3rd.Items.ClosedWeapon");
  else if (wt === "ranged") weaponTypeDisp = game.i18n.localize("DX3rd.Items.RangedWeapon");
  else if (wt) weaponTypeDisp = wt;
  const weaponType = esc(weaponTypeDisp);

  const skill = esc(formatEmbeddedItemSkillByKey(actor, sys.skill));
  const modify = dash(sys.modify);
  const attack = dash(sys.attack);
  const guard = dash(sys.guard);
  const range = dash(sys.range);

  return [
    `<tr><th scope="row">${L("Basic.Type")}</th><td>${weaponType}</td><th scope="row">${L(
      "DX3rd.CommonData.Skill"
    )}</th><td>${skill}</td></tr>`,
    `<tr><th scope="row">${L("DX3rd.Attributes.Modify")}</th><td>${modify}</td><th scope="row">${L(
      "DX3rd.Attributes.Attack"
    )}</th><td>${attack}</td></tr>`,
    `<tr><th scope="row">${L("DX3rd.Attributes.Guard")}</th><td>${guard}</td><th scope="row">${L(
      "DX3rd.CommonData.Range"
    )}</th><td>${range}</td></tr>`
  ].join("");
}

/**
 * 비클(`type: vehicle`) — 채팅 박스: 종별·기능 / 공격·행동치 / 장갑·이동 (4열 2+2).
 * @param {foundry.documents.Actor} actor
 * @param {foundry.documents.Item} item
 * @returns {string}
 */
function buildVehicleItemChatTableInnerHtml(actor, item) {
  const sys = item?.system ?? {};
  const esc = (s) => foundry.utils.escapeHTML(String(s ?? ""));
  const L = (key) => foundry.utils.escapeHTML(game.i18n.localize(key));
  const dash = (v) => esc(stripDx3rdClampSuffixForChatDisplay(v) || "-");

  const typeLabel = esc(game.i18n.localize("DX3rd.Items.Vehicle"));
  const skill = esc(formatEmbeddedItemSkillByKey(actor, sys.skill));
  const attack = dash(sys.attack);
  const initiative = dash(sys.initiative);
  const armor = dash(sys.armor);
  const move = dash(sys.move);

  return [
    `<tr><th scope="row">${L("Basic.Type")}</th><td>${typeLabel}</td><th scope="row">${L(
      "DX3rd.CommonData.Skill"
    )}</th><td>${skill}</td></tr>`,
    `<tr><th scope="row">${L("DX3rd.Attributes.Attack")}</th><td>${attack}</td><th scope="row">${L(
      "DX3rd.Attributes.Initiative"
    )}</th><td>${initiative}</td></tr>`,
    `<tr><th scope="row">${L("DX3rd.Attributes.Armor")}</th><td>${armor}</td><th scope="row">${L(
      "DX3rd.Move"
    )}</th><td>${move}</td></tr>`
  ].join("");
}

/**
 * 방어구(`type: protect`) — 채팅 박스 `tbody` HTML.
 * @param {foundry.documents.Actor} actor
 * @param {foundry.documents.Item} item
 * @returns {string}
 */
function buildProtectItemChatTableInnerHtml(actor, item) {
  const sys = item?.system ?? {};
  const esc = (s) => foundry.utils.escapeHTML(String(s ?? ""));
  const L = (key) => foundry.utils.escapeHTML(game.i18n.localize(key));
  const dash = (v) => esc(stripDx3rdClampSuffixForChatDisplay(v) || "-");

  const pk = String(sys.protectType ?? "normal").trim();
  const kindLabel =
    pk === "aid"
      ? game.i18n.localize("DX3rd.Items.AidProtect")
      : game.i18n.localize("DX3rd.Items.NormalProtect");
  const typeLabel = esc(kindLabel);

  const dodge = dash(sys.dodge);
  const init = dash(sys.init);
  const armor = dash(sys.armor);

  return [
    `<tr><th scope="row">${L("Basic.Type")}</th><td>${typeLabel}</td><th scope="row">${L(
      "DX3rd.Dodge"
    )}</th><td>${dodge}</td></tr>`,
    `<tr><th scope="row">${L("DX3rd.Attributes.Initiative")}</th><td>${init}</td><th scope="row">${L(
      "DX3rd.Attributes.Armor"
    )}</th><td>${armor}</td></tr>`
  ].join("");
}

/**
 * 커넥션(`type: connection`) — 채팅 박스 `tbody` HTML.
 * @param {foundry.documents.Actor} actor
 * @param {foundry.documents.Item} item
 * @returns {string}
 */
function buildConnectionItemChatTableInnerHtml(actor, item) {
  const sys = item?.system ?? {};
  const esc = (s) => foundry.utils.escapeHTML(String(s ?? ""));
  const L = (key) => foundry.utils.escapeHTML(game.i18n.localize(key));

  const typeLabel = esc(game.i18n.localize("DX3rd.Items.Connection"));
  const skill = esc(formatEmbeddedItemSkillByKey(actor, sys.skill));

  return [
    `<tr><th scope="row">${L("Basic.Type")}</th><td colspan="3">${typeLabel}</td></tr>`,
    `<tr><th scope="row">${L("DX3rd.CommonData.Skill")}</th><td colspan="3">${skill}</td></tr>`
  ].join("");
}

/**
 * 로이스 종류 라벨 — 채팅 표 `tbody`용.
 * @param {string} typeRaw
 * @returns {string}
 */
function formatLoisTypeLabelForChat(typeRaw) {
  const t = String(typeRaw ?? "").trim();
  const keyMap = {
    D: "DX3rd.Lois.TypeD",
    S: "DX3rd.Lois.TypeS",
    M: "DX3rd.Lois.Memory",
    E: "DX3rd.Lois.TypeE"
  };
  const locKey = keyMap[t];
  if (locKey) return game.i18n.localize(locKey);
  if (t === "-" || t === "") return "-";
  return t;
}

/**
 * 로이스 채팅 표 — 활성 감정 셀만 액터 시트와 동일 색(`.dx3rd-chat-lois-emotion--*` + `chat-item.css`).
 * @param {boolean} active
 * @param {"positive" | "negative"} polarity
 * @param {string} textEsc — 이미 escape된 표시 문자열
 */
function loisChatEmotionValueHtml(active, polarity, textEsc) {
  if (!active) return textEsc;
  const cls =
    polarity === "positive" ? "dx3rd-chat-lois-emotion--positive" : "dx3rd-chat-lois-emotion--negative";
  return `<span class="dx3rd-chat-lois-emotion ${cls}">${textEsc}</span>`;
}

/**
 * 로이스 채팅 표 — 컬러 행(`system.color`가 있고 `-`가 아닐 때).
 * @param {object} sys
 * @param {(key: string) => string} L — `game.i18n.localize` 후 escape
 * @returns {string}
 */
function buildLoisColorRowForChat(sys, L) {
  const c = String(sys?.color ?? "").trim();
  if (!c || c === "-") return "";
  const label = foundry.utils.escapeHTML(game.i18n.localize(`DX3rd.Lois.${c}`));
  return `<tr><th scope="row">${L("DX3rd.Lois.Color")}</th><td colspan="3">${label}</td></tr>`;
}

/**
 * 로이스(`type: lois`) — 채팅 박스 `tbody` HTML. M은 체크된 감정만; D/E는 종류만; 그 외는 긍·부 행. 활성 감정 색은 액터 시트와 동일.
 * @param {foundry.documents.Actor} _actor
 * @param {foundry.documents.Item} item
 * @returns {string}
 */
function buildLoisItemChatTableInnerHtml(_actor, item) {
  const sys = item?.system ?? {};
  const esc = (s) => foundry.utils.escapeHTML(String(s ?? ""));
  const L = (key) => foundry.utils.escapeHTML(game.i18n.localize(key));
  const dash = (v) => esc(stripDx3rdClampSuffixForChatDisplay(v) || "-");

  const typeLabel = esc(formatLoisTypeLabelForChat(sys.type));
  const typeRow = `<tr><th scope="row">${L("DX3rd.Lois.Type")}</th><td colspan="3">${typeLabel}</td></tr>`;
  const colorRow = buildLoisColorRowForChat(sys, L);
  const loisType = String(sys.type ?? "").trim();

  /** 메모리: 긍·부 중 체크된 쪽만 한 줄로 출력 */
  if (loisType === "M") {
    const rows = [typeRow];
    if (colorRow) rows.push(colorRow);
    if (sys.positive?.state) {
      const val = loisChatEmotionValueHtml(true, "positive", dash(sys.positive?.feeling));
      rows.push(`<tr><th scope="row">${L("DX3rd.Lois.Positive")}</th><td colspan="3">${val}</td></tr>`);
    } else if (sys.negative?.state) {
      const val = loisChatEmotionValueHtml(true, "negative", dash(sys.negative?.feeling));
      rows.push(`<tr><th scope="row">${L("DX3rd.Lois.Negative")}</th><td colspan="3">${val}</td></tr>`);
    }
    return rows.join("");
  }

  /** D / E로이스: 긍정·부정 행 없음(액터 시트와 동일) */
  if (loisType === "D" || loisType === "E") {
    return [typeRow, colorRow].filter(Boolean).join("");
  }

  const posVal = loisChatEmotionValueHtml(
    !!sys.positive?.state,
    "positive",
    sys.positive?.state ? dash(sys.positive?.feeling) : esc("-")
  );
  const negVal = loisChatEmotionValueHtml(
    !!sys.negative?.state,
    "negative",
    sys.negative?.state ? dash(sys.negative?.feeling) : esc("-")
  );

  const rows = [typeRow];
  if (colorRow) rows.push(colorRow);
  rows.push(
    `<tr><th scope="row">${L("DX3rd.Lois.Positive")}</th><td colspan="3">${posVal}</td></tr>`,
    `<tr><th scope="row">${L("DX3rd.Lois.Negative")}</th><td colspan="3">${negVal}</td></tr>`
  );
  return rows.join("");
}

/**
 * 로이스 채팅 — 타이터스/승화 버튼 (`DX3rdChatItemBox.buildHtml` 의 `actionsHtml`).
 * 타이터스 미적용: 타이터스만, 타이터스 적용 후 승화 전: 승화만, 승화 완료: 없음.
 * @param {foundry.documents.Actor} actor
 * @param {foundry.documents.Item} item
 * @returns {string}
 */
function buildLoisChatActionsHtml(actor, item) {
  if (!actor || !item || item.type !== "lois") return "";
  const sys = item.system ?? {};
  const loisType = String(sys.type ?? "-").trim();
  // D/E/메모리(M): 채팅에는 타이터스·승화 버튼을 노출하지 않는다.
  if (loisType === "D" || loisType === "E" || loisType === "M") return "";
  const titus = sys.titus === true;
  const sub = sys.sublimation === true;

  const esc = foundry.utils.escapeHTML;
  const actorId = esc(actor.id);
  const itemId = esc(item.id);

  if (!titus) {
    const label = esc(game.i18n.localize("DX3rd.Lois.Titus"));
    return `<button type="button" class="dx3rd-box__btn dx3rd-box__btn--lois-titus" data-actor-id="${actorId}" data-item-id="${itemId}">${label}</button>`;
  }
  if (!sub) {
    const label = esc(game.i18n.localize("DX3rd.Lois.Sublimation"));
    return `<button type="button" class="dx3rd-box__btn dx3rd-box__btn--lois-sublimation" data-actor-id="${actorId}" data-item-id="${itemId}">${label}</button>`;
  }
  return "";
}

/**
 * 마도서(`type: grimoire`) — 채팅 박스 `tbody` HTML(종별·해독 난이도·포함 술식). 매입/상비화·경험점 행 없음.
 * @param {foundry.documents.Actor} _actor
 * @param {foundry.documents.Item} item
 * @returns {string}
 */
function buildGrimoireItemChatTableInnerHtml(_actor, item) {
  const sys = item?.system ?? {};
  const esc = (s) => foundry.utils.escapeHTML(String(s ?? ""));
  const L = (key) => foundry.utils.escapeHTML(game.i18n.localize(key));
  const dash = (v) => esc(stripDx3rdClampSuffixForChatDisplay(v) || "-");

  const typeLabel = esc(game.i18n.localize("DX3rd.Items.Grimoire"));
  const diff = dash(sys.grimoireDifficulty);

  const names = [];
  const uuids = sys.spellUuids;
  if (Array.isArray(uuids)) {
    for (const raw of uuids) {
      const u = String(raw ?? "").trim();
      if (!u) continue;
      let doc;
      try {
        doc = foundry.utils.fromUuidSync(u);
      } catch {
        doc = null;
      }
      if (doc?.name) names.push(String(doc.name));
    }
  }
  const spellsLine = names.length ? esc(names.join(", ")) : "";

  const rows = [
    `<tr><th scope="row">${L("Basic.Type")}</th><td colspan="3">${typeLabel}</td></tr>`,
    `<tr><th scope="row">${L("DX3rd.Items.GrimoireDifficulty")}</th><td colspan="3">${diff}</td></tr>`
  ];
  if (spellsLine) {
    rows.push(`<tr><th scope="row">${L("DX3rd.Items.Spell")}</th><td colspan="3">${spellsLine}</td></tr>`);
  }
  return rows.join("");
}

/**
 * 기타(`type: etc`) — 채팅 박스 `tbody` HTML.
 * @param {foundry.documents.Actor} _actor
 * @param {foundry.documents.Item} item
 * @returns {string}
 */
function buildEtcItemChatTableInnerHtml(_actor, item) {
  const esc = (s) => foundry.utils.escapeHTML(String(s ?? ""));
  const L = (key) => foundry.utils.escapeHTML(game.i18n.localize(key));

  const typeLabel = esc(game.i18n.localize("DX3rd.Items.Etc"));

  return [`<tr><th scope="row">${L("Basic.Type")}</th><td colspan="3">${typeLabel}</td></tr>`].join("");
}

/**
 * 일회용(`type: expendable`) — 채팅 박스 `tbody` HTML.
 * @param {foundry.documents.Actor} _actor
 * @param {foundry.documents.Item} item
 * @returns {string}
 */
function buildExpendableItemChatTableInnerHtml(_actor, item) {
  const esc = (s) => foundry.utils.escapeHTML(String(s ?? ""));
  const L = (key) => foundry.utils.escapeHTML(game.i18n.localize(key));

  const typeLabel = esc(game.i18n.localize("DX3rd.Items.Expendable"));

  return [`<tr><th scope="row">${L("Basic.Type")}</th><td colspan="3">${typeLabel}</td></tr>`].join("");
}

function applySelectOptionContext(context) {
  context.encroachmentTypeOptions = [
    { value: "-", label: "DX3rd.EncroachmentCore" },
    { value: "ea", label: "DX3rd.EncroachmentEA" },
    { value: "origin", label: "DX3rd.EncroachmentOrigin" }
  ];

  context.diceViewOptions = [
    { value: "major", label: "DX3rd.Timings.Major" },
    { value: "reaction", label: "DX3rd.Timings.Reaction" },
    { value: "dodge", label: "DX3rd.Dodge" }
  ];

  const urgeEnabled = typeof game !== "undefined" && game.settings?.get?.("dx3rd-fvtt", "urgeOption") === true;

  const urgeMutationBerserkOptions = [
    { value: "release", label: "DX3rd.Conditions.UrgeRelease" },
    { value: "hunger", label: "DX3rd.Conditions.UrgeHunger" },
    { value: "bloodsucking", label: "DX3rd.Conditions.UrgeBloodsucking" },
    { value: "slaughter", label: "DX3rd.Conditions.UrgeSlaughter" },
    { value: "destruction", label: "DX3rd.Conditions.UrgeDestruction" },
    { value: "tourture", label: "DX3rd.Conditions.UrgeTourture" },
    { value: "distaste", label: "DX3rd.Conditions.UrgeDistaste" },
    { value: "battlelust", label: "DX3rd.Conditions.UrgeBattlelust" },
    { value: "delusion", label: "DX3rd.Conditions.UrgeDelusion" },
    { value: "selfmutilation", label: "DX3rd.Conditions.UrgeSelfmutilation" },
    { value: "fear", label: "DX3rd.Conditions.UrgeFear" },
    { value: "hatred", label: "DX3rd.Conditions.UrgeHatred" }
  ];

  const baseBerserk = { value: "-", label: "-" };
  context.berserkTypeOptions = urgeEnabled ? [baseBerserk, ...urgeMutationBerserkOptions] : [baseBerserk];
  /** 월드 설정「변이 충동 규칙 적용」— 시트에서 변이폭주 헤더 토글 표시 여부 */
  context.urgeEnabled = urgeEnabled;

  /** 디테일 탭 충동: 플레이 모드에서 셀렉트 대신 표시할 문자열(로컬라이즈된 라벨) */
  if (urgeEnabled) {
    const impulseRaw = context.system?.details?.impulse;
    const impulseVal = impulseRaw === undefined || impulseRaw === null ? "-" : String(impulseRaw);
    const row = context.berserkTypeOptions.find((o) => String(o.value) === impulseVal);
    if (row) {
      context.detailsImpulseDisplay =
        row.label === "-"
          ? "-"
          : typeof game !== "undefined" && game.i18n?.localize
            ? game.i18n.localize(row.label)
            : row.label;
    } else {
      context.detailsImpulseDisplay = impulseVal;
    }
  }
}

function registerHandlebarsHelpers() {
  Handlebars.registerHelper("subtract", (a, b) => Number(a ?? 0) - Number(b ?? 0));
  Handlebars.registerHelper("add", (a, b) => Number(a ?? 0) + Number(b ?? 0));
  Handlebars.registerHelper("min", (a, b) => Math.min(Number(a ?? 0), Number(b ?? 0)));
  Handlebars.registerHelper("max", (a, b) => Math.max(Number(a ?? 0), Number(b ?? 0)));
  Handlebars.registerHelper("lt", (a, b) => Number(a ?? 0) < Number(b ?? 0));

  Handlebars.registerHelper("ifEquals", function (a, b, options) {
    return a === b ? options.fn(this) : options.inverse(this);
  });
  Handlebars.registerHelper("ifNotEquals", function (a, b, options) {
    return a !== b ? options.fn(this) : options.inverse(this);
  });
  Handlebars.registerHelper("ifIn", function (container, value, options) {
    const c = container ?? {};
    const v = value;
    const ok = Array.isArray(c) ? c.includes(v) : Object.prototype.hasOwnProperty.call(c, v);
    return ok ? options.fn(this) : options.inverse(this);
  });
  Handlebars.registerHelper("eq", (a, b) => a === b);
  Handlebars.registerHelper("startsWith", (s, prefix) => String(s ?? "").startsWith(prefix));

  Handlebars.registerHelper("sortSkills", (skills, abilityId) => {
    if (!skills || typeof skills !== "object") return [];
    const keys = window.DX3rdActorUtils?.getSkillKeysForAbility?.(String(abilityId ?? ""));
    if (!keys?.length) return Object.entries(skills);
    const entries = [];
    for (const k of keys) if (skills[k]) entries.push([k, skills[k]]);
    return entries;
  });

  /** NPC 시트 전용: CRC 크툴루 스킬은 표시하지 않음 */
  Handlebars.registerHelper("sortSkillsNpc", (skills, abilityId) => {
    if (!skills || typeof skills !== "object") return [];
    let keys = window.DX3rdActorUtils?.getSkillKeysForAbility?.(String(abilityId ?? ""));
    if (!keys?.length) {
      return Object.entries(skills).filter(([k]) => k !== "cthulhu");
    }
    keys = keys.filter((k) => k !== "cthulhu");
    const entries = [];
    for (const k of keys) if (skills[k]) entries.push([k, skills[k]]);
    return entries;
  });

  Handlebars.registerHelper("skill", (name, skillKey) => resolveSkillDisplayName(name, skillKey));
  Handlebars.registerHelper("timing", (t) => formatPowerTimingLabel(t));
  Handlebars.registerHelper("skillByKey", (actor, key) => {
    if (key === undefined || key === null || key === "" || key === "-") return "-";
    const k = String(key);
    /** 능력·효과참조·신드롬 — 액터 `skills` 커스텀 표기보다 `formatItemSkillKeyLabel` 고정 라벨 */
    if (["body", "sense", "mind", "social", "refer", "syndrome"].includes(k)) {
      return window.DX3rdActorUtils?.formatItemSkillKeyLabel?.(k) ?? k;
    }
    const sk = actor?.system?.attributes?.skills?.[k];
    const name = sk?.name ?? `DX3rd.${k}`;
    return resolveSkillDisplayName(name, k);
  });
  Handlebars.registerHelper("spelltype", (t) => {
    const k = String(t ?? "").trim();
    if (!k) return "-";
    const keyMap = {
      normal: "DX3rd.Spells.Normal",
      normalKeep: "DX3rd.Spells.NormalKeep",
      sign: "DX3rd.Spells.Sign",
      ritual: "DX3rd.Spells.Ritual",
      ritualKeep: "DX3rd.Spells.RitualKeep",
      curse: "DX3rd.Spells.Curse",
      curseRitual: "DX3rd.Spells.CurseRitual",
      summon: "DX3rd.CommonData.Summon",
      summonRitual: "DX3rd.Spells.SummonRitual",
      evocation: "DX3rd.Spells.Evocation",
      evocationRitual: "DX3rd.Spells.EvocationRitual",
      contact: "DX3rd.Spells.Contact"
    };
    const locKey = keyMap[k];
    return locKey ? game.i18n.localize(locKey) : k;
  });
  Handlebars.registerHelper("itemType", (t) => t ?? "-");
  /**
   * 임베디드 마도서 — 해설 펼침 영역에 표시: `spellUuids`가 가리키는 술식 이름(쉼표 구분). 미해석 UUID는 생략.
   * @param {foundry.documents.Item} item
   * @returns {string}
   */
  Handlebars.registerHelper("dx3rdGrimoireActorSpellNamesPreview", (item) => {
    if (!item || item.type !== "grimoire") return "";
    const uuids = item.system?.spellUuids;
    if (!Array.isArray(uuids) || !uuids.length) return "";
    const names = [];
    for (const raw of uuids) {
      const u = String(raw ?? "").trim();
      if (!u) continue;
      let doc;
      try {
        doc = foundry.utils.fromUuidSync(u);
      } catch {
        doc = null;
      }
      if (doc?.name) names.push(String(doc.name));
    }
    return names.length ? names.join(", ") : "";
  });
  /** `system.color`가 있고 `-`가 아닐 때 액터 시트 메타에 컬러 표시 */
  Handlebars.registerHelper("dx3rdLoisShowColorMeta", (item) => {
    if (!item || item.type !== "lois") return false;
    const c = String(item.system?.color ?? "").trim();
    return c !== "" && c !== "-";
  });
  Handlebars.registerHelper("dx3rdLoisColorLabel", (item) => {
    if (!item || item.type !== "lois") return "";
    const c = String(item.system?.color ?? "").trim();
    if (!c || c === "-") return "";
    return game.i18n.localize(`DX3rd.Lois.${c}`);
  });
  /** 무기 `system.weaponType` — 액터 시트 목록용 라벨 */
  Handlebars.registerHelper("dx3rdWeaponTypeLabel", (weaponType) => {
    const w = String(weaponType ?? "").trim();
    if (w === "closed") return game.i18n.localize("DX3rd.Items.ClosedWeapon");
    if (w === "ranged") return game.i18n.localize("DX3rd.Items.RangedWeapon");
    if (!w) return "-";
    return w;
  });
  Handlebars.registerHelper("disable", (v) => v ?? "-");
  /** 아이템 시트와 동일 — 해제 타이밍 저장값 → 표시 라벨(`item-sheet.js` 로드 후 사용). */
  Handlebars.registerHelper("dx3rdDisableOptionLabel", (v) => {
    if (typeof window.DX3rdLabelItemDisableOption === "function") {
      return window.DX3rdLabelItemDisableOption(v);
    }
    const s = String(v ?? "").trim();
    return s || "-";
  });
  /** 적용 효과 등 — `system.active.state` 메타 줄 표시 */
  /** 이펙트 등 `system.disable`이 비어 있을 때 — 커넥션 등 표시 여부(`#unless`)용 */
  Handlebars.registerHelper("dx3rdUsedDisableNoTrack", (v) => String(v ?? "").trim() === "");
  /** `system.disable` 드롭다운에서 UI `-` → 저장값 `""` (`item-sheet.js` 해제 옵션 행). 구 데이터 `"-"` 도 동일 취급. CRC 시 `afterSpell`(리액션 직후 다음). */
  const _dx3rdDisableUnset = (d) => {
    const s = String(d ?? "").trim();
    return s === "" || s === "-";
  };
  /** `used.reset` / `used.attackReset` — `-`·공백이면 사용 횟수 미추적(`item.js` SSOT와 동일). */
  const _dx3rdUsedResetTracks = (raw) =>
    typeof window.DX3rdItemUtils?.itemUsedResetTracksUses === "function"
      ? window.DX3rdItemUtils.itemUsedResetTracksUses(raw)
      : (() => {
          const r = String(raw ?? "").trim();
          return r !== "" && r !== "-";
        })();
  /**
   * 액터 시트 아이템 행 — `효과 적용`(Active) 열: 해제 타이밍이 선택된 때(빈 문자열·`-` 아님).
   * 아이템 시트 `powerActiveLockedByDisable` 와 동일 — `disable === ""` 이면 적용 불가.
   */
  Handlebars.registerHelper("dx3rdItemActorApplyColumnVisible", (item) =>
    !_dx3rdDisableUnset(item?.system?.disable)
  );
  /**
   * 이펙트·술식·사이오닉 행 — 적용·사용 횟수 둘 다 없을 때 빈 `item-addon`을 렌더하지 않음.
   * 술식은 액터 시트에 사용 횟수 열 없음(`dx3rdPowerHideUsedCount`).
   */
  Handlebars.registerHelper("dx3rdActorPowerAddonVisible", (item) => {
    if (!item) return false;
    const showApply = !_dx3rdDisableUnset(item?.system?.disable);
    const t = item.type;
    const reset = item?.system?.used?.reset;
    if (t === "spell") return showApply;
    if (t !== "power" && t !== "psionic") return false;
    const hideUsed = !_dx3rdUsedResetTracks(reset);
    return showApply || !hideUsed;
  });
  /**
   * 아이템 시트 `powerUseLockedByReset`와 동일 — `used.reset`이 비어 있으면 사용 횟수 state 편집 불가.
   * 일회용은 `reset`이 항상 있으므로, 해제(`disable`) 미선택 시에만 잠금.
   */
  Handlebars.registerHelper("dx3rdActorSheetUsedCountLocked", (item) => {
    const r = item?.system?.used?.reset;
    if (!_dx3rdUsedResetTracks(r)) return true;
    return false;
  });
  /** 무기 `used.attackReset`이 비어 있으면 공격 횟수 state 편집 불가 */
  Handlebars.registerHelper("dx3rdActorSheetWeaponAttackCountLocked", (item) => {
    if (item?.type !== "weapon") return true;
    const r = item?.system?.used?.attackReset;
    return !_dx3rdUsedResetTracks(r);
  });
  /**
   * 무기·비클·방어구: 장착+파괴(2) 또는 +적용(3). 적용 열 없을 때 빈 칸을 두지 않음.
   * @returns {2|3}
   */
  Handlebars.registerHelper("dx3rdWeaponActorBaseCols", (item) => (!_dx3rdDisableUnset(item?.system?.disable) ? 3 : 2));
  /**
   * 공격 초기화·사용 초기화 추적 열 개수(각 74px 열).
   * @returns {0|1|2}
   */
  Handlebars.registerHelper("dx3rdWeaponActorExtrasCount", (item) => {
    const u = item?.system?.used ?? {};
    let n = 0;
    if (_dx3rdUsedResetTracks(u.attackReset)) n += 1;
    if (_dx3rdUsedResetTracks(u.reset)) n += 1;
    return n;
  });
  /**
   * 기타 아이템 액터 행 토글 열 배치(`grid-template-columns`와 대응, 이펙트 단일 열 규칙과 구분).
   * `b` 파괴만 · `ab` 적용+파괴 · `bu` 파괴+사용 · `abu` 적용+파괴+사용
   * 적용 열: 해제 타이밍 선택됨 · 사용 횟수 열: `used.reset` 있고 `disable` 비어 있지 않을 때(`#unless dx3rdUsedDisableNoTrack`).
   */
  Handlebars.registerHelper("dx3rdEtcActorToggleLayout", (item) => {
    const showApply = !_dx3rdDisableUnset(item?.system?.disable);
    const ur = _dx3rdUsedResetTracks(item?.system?.used?.reset);
    const disableNoTrack = String(item?.system?.disable ?? "").trim() === "";
    const usedVisible = ur && !disableNoTrack;
    if (showApply && usedVisible) return "abu";
    if (showApply) return "ab";
    if (usedVisible) return "bu";
    return "b";
  });
  /** 일회용: 적용+남은 개수(`au`) / 남은 개수만(`u`) — 적용 없을 때 빈 열 없음 */
  Handlebars.registerHelper("dx3rdExpendableActorToggleLayout", (item) =>
    !_dx3rdDisableUnset(item?.system?.disable) ? "au" : "u"
  );
  /** 이펙트·사이오닉: `used.reset`이 `-`(빈 문자열)이면 액터 시트에서 사용 횟수 UI 숨김 */
  Handlebars.registerHelper("dx3rdPowerHideUsedCount", (itemType, reset) => {
    /** 술식은 액터 시트에 사용 횟수 열 없음 */
    if (itemType === "spell") return true;
    if (itemType !== "power" && itemType !== "psionic") return false;
    return !_dx3rdUsedResetTracks(reset);
  });
  /** `표기|루비` — 액터 시트 목록에는 표기만 */
  Handlebars.registerHelper("dx3rdItemNameSheet", (raw) => {
    const split = window.DX3rdChatItemBox?.splitItemNameRuby;
    if (typeof split === "function") return split(raw).base;
    const s = String(raw ?? "");
    const i = s.indexOf("|");
    return i === -1 ? s : s.slice(0, i).trimEnd();
  });
  /** 플레이 모드 아이템 시트: 이름에 `<ruby>` */
  Handlebars.registerHelper("dx3rdItemNameRubyHtml", (raw) => {
    const fmt = window.DX3rdChatItemBox?.formatItemNameRubyHtml;
    const html =
      typeof fmt === "function" ? fmt(raw) : foundry.utils.escapeHTML(String(raw ?? ""));
    return new Handlebars.SafeString(html);
  });
  // 아이템 메타데이터용: (formula)만 오면 기존처럼 원문을 표시하고,
  // (formula, item, actor)이 오면 `[토큰]`/`<=` 규칙으로 평가된 숫자를 표시한다.
  Handlebars.registerHelper("evalFormula", (formula, item, actor) => {
    const f = formula ?? "-";
    if (!item || !actor) return f;
    const fn = window.DX3rdActorUtils?.evalItemDetailNumericFormula;
    if (typeof fn !== "function") return f;
    const n = fn(actor, item, f);
    return Number.isFinite(Number(n)) ? String(Math.trunc(Number(n))) : f;
  });
  Handlebars.registerHelper("usedFull", (_used, _level, options) => options.inverse(this));
  Handlebars.registerHelper("usedFullForCombo", (_actor, _item, options) => options.inverse(this));
  /** 행 클래스 `item-exhausted` — `dx3rdItemUseExhausted`와 동일 판정 */
  Handlebars.registerHelper("isItemExhausted", (item, _actor) => dx3rdItemUseExhausted(item));
  Handlebars.registerHelper("dx3rdItemUseExhausted", (item) => dx3rdItemUseExhausted(item));

  /** 임베디드 아이템 아이콘/이름: 액터 시트 에딧 모드면 EditItem, 아니면 OpenItem */
  Handlebars.registerHelper("dx3rdEmbeddedItemTooltipKey", (canEdit) =>
    canEdit ? "DX3rd.Items.Tooltip.EditItem" : "DX3rd.Items.Tooltip.OpenItem"
  );
  Handlebars.registerHelper("dx3rdEmbeddedItemTooltipLabel", (canEdit) =>
    game.i18n.localize(
      canEdit ? "DX3rd.Items.Tooltip.EditItem" : "DX3rd.Items.Tooltip.OpenItem"
    )
  );

  /** 신드롬 3칸 슬롯용 — 항상 길이 3 배열(빈 칸은 `null`) */
  Handlebars.registerHelper("syndromeSlots", (list) => {
    const src = Array.isArray(list) ? list : [];
    return [src[0] ?? null, src[1] ?? null, src[2] ?? null];
  });
}

// =============================================================================
// DX3rdRenderActorSheet — 공통 액터 시트
// =============================================================================

class DX3rdRenderActorSheet extends HandlebarsApplicationMixin(foundry.applications.sheets.ActorSheetV2) {
  // 코어 `ActorSheetV2._dragDrop`는 `dragSelector: ".draggable"`만 연결한다.
  // 임베디드 아이템 행에는 템플릿에 `class="... draggable"`을 둔다(`draggable="true"` 속성만으로는 부족).

  // --- 모드·상태 필드 ---

  /** @enum {number} */
  static MODES = {
    PLAY: 1,
    EDIT: 2
  };

  /** @type {number|null} */
  _mode = null;

  /** 레코드 탭에서 펼쳐 둔 아이템 id — 재렌더 후에도 펼침 유지 */
  _recordDescExpandedIds = new Set();

  /** `_preRender`에서 저장 → `_postRender`에서 복원(임베디드 아이템 `update` 등 `render()`만으로는 타이밍이 어긋날 수 있음) */
  /** @type {Record<string, number>|undefined} */
  _dx3rdPendingScrollRestore;

  // --- 수명주기 · 애플리케이션 옵션 ---

  /** @inheritDoc */
  _configureRenderOptions(options) {
    super._configureRenderOptions(options);
    const uuid = this.actor?.uuid ?? this.document?.uuid;
    const MODES = this.constructor.MODES;
    /** 코어가 첫 렌더에 `mode: PLAY`를 넘기는 경우가 있어, 신규 생성 한정 EDIT는 그보다 우선 */
    if (uuid && window.DX3rdSheetEditModeOnce?.consume(uuid)) {
      this._mode = MODES.EDIT;
      return;
    }
    const { mode } = options;
    if (mode !== undefined && mode !== null) {
      this._mode = mode;
    } else {
      this._mode = this._mode ?? MODES.PLAY;
    }
  }

  /**
   * 캐릭터·NPC 시트 공통 컨텍스트.
   * `ActorSheetV2` 기본 컨텍스트 + 시스템 기본값·전기·ProseMirror·임베디드 목록.
   * 캐릭터 전용(신드롬·브리드 등)은 각 시트 ` _prepareContext`에서 본 호출 **이후** 추가한다.
   * @protected
   */
  async _prepareCharacterNpcSheetContext(options) {
    const context = await super._prepareContext(options);

    const actorData = context.actor ?? context.document ?? this.actor;
    context.actor = actorData;
    context.system ??= actorData?.system ?? {};
    window.DX3rdActorUtils?.ensureActorSystemDefaults?.(context.system);
    window.DX3rdActorUtils?.ensureActorPresentationDefaults?.(context.actor);
    context.canEdit = this._isSheetEditing();
    context.editable = this._isSheetEditing();
    context.stageCRCDisabled = !game.settings.get("dx3rd-fvtt", "crcMode");
    context.dice ??= "";
    context.critical ??= "";
    context.add ??= "";
    window.DX3rdActorSheetShared.applySelectOptionContext(context);
    context.owner = actorData?.isOwner ?? false;

    const rawBio = String(context.system?.description ?? context.system?.details?.biography ?? "");
    const TextEditor = foundry.applications.ux.TextEditor;
    context.enrichedBiographyView = await TextEditor.enrichHTML(rawBio, {
      async: true,
      relativeTo: actorData,
      secrets: actorData.isOwner
    });

    const PM = foundry.applications.elements?.HTMLProseMirrorElement;
    context.descriptionBiographyField = null;
    if (this._isSheetEditing() && PM?.create) {
      const el = PM.create({
        name: "system.description",
        value: rawBio,
        toggled: false,
        disabled: false,
        collaborate: false,
        rootId: context.rootId,
        classes: "character-description-editor editor sized",
        dataset: {
          documentUuid: actorData.uuid
        }
      });
      context.descriptionBiographyField = new Handlebars.SafeString(el.outerHTML);
    }

    window.DX3rdActorUtils?.assignActorEmbeddedItemListsForSheet?.(context.actor);

    return context;
  }

  /**
   * ApplicationV2는 클래스 상속마다 배열 옵션을 이어붙입니다(`_initializeApplicationOptions` 문서:
   * "Array-based options are concatenated"). `HandlebarsApplicationMixin(ActorSheetV2)`는
   * 믹스인 측과 `ActorSheetV2` 쪽이 각각 `window.controls`를 기여해 동일 `action` 항목이
   * 두 번 붙을 수 있습니다. 여기서는 병합이 끝난 설정을 `action` 기준으로 한 번만 남겨
   * 의도된 단일 헤더 메뉴로 맞춥니다(중복 억제용이 아니라 잘못 이어붙인 결과를 바로잡음).
   * @param {Partial<foundry.applications.types.ApplicationConfiguration>} options
   * @returns {foundry.applications.types.ApplicationConfiguration}
   */
  _initializeApplicationOptions(options) {
    const config = super._initializeApplicationOptions(options);
    const controls = config.window?.controls;
    if (!Array.isArray(controls) || controls.length < 2) return config;

    const seen = new Set();
    const deduped = [];
    for (const c of controls) {
      const id = c?.action ?? c?.label;
      if (id == null || id === "") {
        deduped.push(c);
        continue;
      }
      if (seen.has(id)) continue;
      seen.add(id);
      deduped.push(c);
    }
    if (deduped.length !== controls.length) {
      config.window.controls = deduped;
    }
    return config;
  }

  /**
   * FVTT v14 `DocumentSheetV2`의 submitOnChange 경로에서 HP/침식률을 사용자가 시트 입력칸으로
   * 직접 수정한 경우만 리소스 변경 채팅을 억제한다. 매크로·HUD·아이템 비용 등 다른
   * `Actor.update()` 경로에는 이 옵션이 붙지 않는다.
   * @inheritDoc
   */
  async _processSubmitData(event, form, submitData, options = {}) {
    const fieldName = String(event?.target?.name ?? "").trim();
    if (fieldName !== "system.attributes.hp.value" && fieldName !== "system.attributes.encroachment.value") {
      return super._processSubmitData(event, form, submitData, options);
    }

    const updateOptions = {
      ...options,
      dx3rdSheetDirectResourceEdit: true
    };

    if (fieldName === "system.attributes.hp.value") {
      updateOptions.dx3rdSilentHpChat = true;
      // HP 0 경계에서 자동 동기화되는 전투불능 상태 알림도 수동 시트 편집에서는 내보내지 않는다.
      updateOptions.dx3rdSilentConditionDialog = true;
    } else {
      updateOptions.dx3rdSilentEncroachmentChat = true;
    }

    return super._processSubmitData(event, form, submitData, updateOptions);
  }

  // --- 재렌더 시 스크롤 유지 (submitOnChange·액터 데이터 갱신 시 창 상단으로 점프 방지) ---

  /**
   * @returns {HTMLElement|null}
   */
  _dx3rdGetActorSheetRoot() {
    return this.element?.jquery ? this.element[0] : this.element;
  }

  /** @returns {Record<string, number>} */
  _dx3rdReadActorSheetScrollState() {
    const root = this._dx3rdGetActorSheetRoot();
    if (!root?.querySelector) return {};
    /** @type {Record<string, number>} */
    const state = {};
    for (const sel of DX3RD_ACTOR_SHEET_SCROLL_SELECTORS) {
      const el = root.querySelector(sel);
      if (el) state[sel] = el.scrollTop;
    }
    return state;
  }

  /** @param {Record<string, number>} state */
  _dx3rdWriteActorSheetScrollState(state) {
    const root = this._dx3rdGetActorSheetRoot();
    if (!root?.querySelector || !state) return;
    const apply = () => {
      for (const sel of DX3RD_ACTOR_SHEET_SCROLL_SELECTORS) {
        if (!Object.prototype.hasOwnProperty.call(state, sel)) continue;
        const el = root.querySelector(sel);
        const top = state[sel];
        if (el != null && typeof top === "number") el.scrollTop = Math.max(0, top);
      }
    };
    requestAnimationFrame(() => {
      apply();
      requestAnimationFrame(() => {
        apply();
        requestAnimationFrame(apply);
      });
    });
    queueMicrotask(apply);
    setTimeout(apply, 0);
  }

  /** @inheritDoc — DOM 교체 직전에 스크롤 저장(`render()` 시작보다 안정적) */
  async _preRender(context, options) {
    this._dx3rdPendingScrollRestore = this._dx3rdReadActorSheetScrollState();
    await super._preRender(context, options);
  }

  /** @inheritDoc — `_onRender`·탭 복구·바인딩 이후 최종 복원 */
  async _postRender(context, options) {
    await super._postRender(context, options);
    const st = this._dx3rdPendingScrollRestore;
    this._dx3rdPendingScrollRestore = undefined;
    if (st && Object.keys(st).length) this._dx3rdWriteActorSheetScrollState(st);
  }

  // --- Play / Edit 시트 모드 ---

  /**
   * 편집 가능(소유)이면서 EDIT 모드일 때만 시트 구조·기능·이름 등 수정 허용 (신드롬 시트와 동일).
   */
  _isSheetEditing() {
    return this.isEditable && this._mode === this.constructor.MODES.EDIT;
  }

  /**
   * 창 헤더에 Play/Edit 전환 스위치 (아이템 시트와 동일 패턴).
   */
  _renderModeToggle() {
    const header = this.element?.querySelector?.(".window-header");
    if (!header) return;

    let wrap = header.querySelector(".dx3rd-sheet-mode-toggle");
    if (this.isEditable && !wrap) {
      wrap = document.createElement("label");
      wrap.className = "dx3rd-sheet-mode-toggle";
      wrap.addEventListener("dblclick", (ev) => ev.stopPropagation());
      wrap.addEventListener("pointerdown", (ev) => ev.stopPropagation());

      const input = document.createElement("input");
      input.type = "checkbox";
      input.className = "dx3rd-sheet-mode-input";
      input.addEventListener("change", this._onChangeSheetMode.bind(this));

      const visual = document.createElement("span");
      visual.className = "dx3rd-sheet-mode-visual";
      visual.setAttribute("aria-hidden", "true");

      wrap.appendChild(input);
      wrap.appendChild(visual);
      header.prepend(wrap);
    } else if (!this.isEditable && wrap) {
      wrap.remove();
      return;
    }

    if (!this.isEditable) return;

    const input = header.querySelector(".dx3rd-sheet-mode-input");
    wrap = header.querySelector(".dx3rd-sheet-mode-toggle");
    if (!input || !wrap) return;

    const { MODES } = this.constructor;
    input.checked = this._mode === MODES.EDIT;
    const tipKey =
      this._mode === MODES.EDIT ? "DX3rd.SheetMode.SwitchToPlay" : "DX3rd.SheetMode.SwitchToEdit";
    const tip = game.i18n.localize(tipKey);
    wrap.dataset.tooltip = tipKey;
    wrap.setAttribute("aria-label", tip);
    input.setAttribute("aria-label", tip);
  }

  async _onChangeSheetMode(event) {
    const input = event.currentTarget;
    const { MODES } = this.constructor;
    this._mode = input.checked ? MODES.EDIT : MODES.PLAY;
    const tipKey =
      this._mode === MODES.EDIT ? "DX3rd.SheetMode.SwitchToPlay" : "DX3rd.SheetMode.SwitchToEdit";
    const tip = game.i18n.localize(tipKey);
    const wrap = input.closest(".dx3rd-sheet-mode-toggle");
    if (wrap) {
      wrap.dataset.tooltip = tipKey;
      wrap.setAttribute("aria-label", tip);
    }
    input.setAttribute("aria-label", tip);
    await this.submit();
    this.render();
  }

  // --- 드래그: 신드롬 슬롯 재정렬용 MIME과 병행할 `text/plain` (캐릭터 시트 `dragstart`) ---

  /**
   * `Item#toDragData` → `text/plain`. 코어는 `.draggable` 행에서 처리; 신드롬 슬롯은 별도 `dragstart`에서 호출.
   * @param {DataTransfer} dataTransfer
   * @param {string} itemId
   */
  _embeddedItemToDragPlain(dataTransfer, itemId) {
    const item = this.actor.items.get(itemId);
    if (!item) return;
    const dragData = item.toDragData();
    if (dragData) dataTransfer.setData("text/plain", JSON.stringify(dragData));
  }

  /**
   * 임베디드 `+` — 이펙트·무기·비클·방어구·마도서 등(`data-type`).
   * ApplicationV2에서는 코어 `item-create` 처리가 기대대로 안 붙는 경우가 있어 캡처 단계에서 처리한다.
   */
  _dx3rdOnCaptureEmbeddedItemCreate = (ev) => {
    const btn = ev.target?.closest?.(".item-control.item-create[data-type]");
    if (!btn || !this.element?.contains(btn)) return;
    if (!this._isSheetEditing()) return;
    const t = String(btn.dataset.type ?? "");
    if (t === "power") {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      void this._createEmbeddedPowerItem(btn);
      return;
    }
    if (t === "weapon") {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      void this._createEmbeddedWeaponItem(btn);
      return;
    }
    if (t === "vehicle") {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      void this._createEmbeddedVehicleItem(btn);
      return;
    }
    if (t === "lois") {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      void this._createEmbeddedLoisItem(btn);
      return;
    }
    if (DX3RD_SIMPLE_EMBED_ITEM_TYPES.has(t)) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      void this._createEmbeddedSimpleTypeItem(t);
    }
  };

  /**
   * @param {HTMLButtonElement} btn
   */
  async _createEmbeddedPowerItem(btn) {
    const powerType = String(btn.dataset.powerType ?? "normal");
    const nameBySubtype = {
      normal: "DX3rd.Items.Power",
      easy: "DX3rd.Powers.Easy",
      extra: "Basic.Etc"
    };
    const nameKey = nameBySubtype[powerType] ?? "DX3rd.Items.Power";
    const Cls = CONFIG.Item.documentClass;
    const { img } = Cls.getDefaultArtwork({ type: "power" });
    await this.actor.createEmbeddedDocuments("Item", [
      {
        name: game.i18n.localize(nameKey),
        type: "power",
        img,
        system: { powerType }
      }
    ]);
  }

  /**
   * @param {HTMLButtonElement} btn
   */
  async _createEmbeddedWeaponItem(btn) {
    const Cls = CONFIG.Item.documentClass;
    const { img } = Cls.getDefaultArtwork({ type: "weapon" });
    await this.actor.createEmbeddedDocuments("Item", [
      {
        name: game.i18n.localize("DX3rd.Items.Weapon"),
        type: "weapon",
        img
      }
    ]);
  }

  /**
   * @param {HTMLButtonElement} btn
   */
  async _createEmbeddedVehicleItem(btn) {
    const Cls = CONFIG.Item.documentClass;
    const { img } = Cls.getDefaultArtwork({ type: "vehicle" });
    await this.actor.createEmbeddedDocuments("Item", [
      {
        name: game.i18n.localize("DX3rd.Items.Vehicle"),
        type: "vehicle",
        img
      }
    ]);
  }

  /**
   * 방어구·마도서·커넥션·기타·일회용 등 — 기본 이름·`getDefaultArtwork`만 적용.
   * @param {string} type `protect` | `grimoire` | `connection` | `etc` | `expendable`
   */
  async _createEmbeddedSimpleTypeItem(type) {
    const nameKey = DX3RD_SIMPLE_EMBED_ITEM_NAME_KEYS[type];
    if (!nameKey) return;
    const Cls = CONFIG.Item.documentClass;
    const { img } = Cls.getDefaultArtwork({ type });
    await this.actor.createEmbeddedDocuments("Item", [
      {
        name: game.i18n.localize(nameKey),
        type,
        img
      }
    ]);
  }

  /**
   * 로이스: 생성 버튼의 `data-lois-type`로 기본 타입 설정.
   * @param {HTMLButtonElement} btn
   */
  async _createEmbeddedLoisItem(btn) {
    const loisType = String(btn.dataset.loisType ?? "-").trim() || "-";
    const isFixed = String(btn.dataset.loisFixed ?? "") === "true";
    const Cls = CONFIG.Item.documentClass;
    const { img } = Cls.getDefaultArtwork({ type: "lois" });
    const nameKey = loisType === "M" ? "DX3rd.Lois.Memory" : "DX3rd.Items.Lois";
    await this.actor.createEmbeddedDocuments("Item", [
      {
        name: game.i18n.localize(nameKey),
        type: "lois",
        img,
        system: isFixed ? { type: loisType, fixedCheck: true } : { type: loisType }
      }
    ]);
  }

  // --- primary 탭 · 임베디드 아이템 행 · 레코드 탭 (DOM 바인딩) ---

  /**
   * ApplicationV2 시트에서 코어 `Tabs` 바인딩이 없을 수 있어, primary 탭 전환을 명시적으로 처리한다.
   * @param {JQuery} $el
   */
  _bindPrimarySheetTabs($el) {
    const $nav = $el.find("nav.sheet-tabs.tabs[data-group='primary']");
    if (!$nav.length) return;
    const $panels = $el.find(".sheet-body .tab[data-group='primary']");
    $nav
      .find("a.item")
      .off("click.dx3rdFvttPrimaryTabs")
      .on("click.dx3rdFvttPrimaryTabs", (ev) => {
        ev.preventDefault();
        const name = ev.currentTarget?.dataset?.tab;
        if (!name) return;
        this._activePrimaryTab = name;
        $nav.find("a.item").removeClass("active");
        $(ev.currentTarget).addClass("active");
        $panels.each((_, panel) => {
          const on = panel.dataset.tab === name;
          panel.classList.toggle("active", on);
        });
      });

    // submitOnChange 재렌더 시 템플릿이 다시 상세 탭을 active로 그리므로, 마지막으로 연 탭을 복구 (item-sheet 워크스 탭과 동일)
    const activeName = this._activePrimaryTab ?? "description";
    const $tabLink = $nav.find(`a.item[data-tab='${activeName}']`);
    if ($tabLink.length) {
      $nav.find("a.item").removeClass("active");
      $tabLink.addClass("active");
      $panels.each((_, panel) => {
        const on = panel.dataset.tab === activeName;
        panel.classList.toggle("active", on);
      });
    }
  }

  /**
   * 액터에 심어진 아이템 시트 열기 — `DX3rdSyndromeSheet` 계열은 PLAY/EDIT 모드 전달.
   * @param {foundry.documents.Item | undefined} item
   * @param {{ itemEditMode?: boolean }} [opts]
   */
  _renderEmbeddedItemSheet(item, opts = {}) {
    const { itemEditMode = false } = opts;
    if (!item?.sheet) return;
    const C = item.sheet.constructor;
    const MODES = C.MODES;
    if (MODES && typeof MODES.PLAY === "number" && typeof MODES.EDIT === "number") {
      const mode = itemEditMode ? MODES.EDIT : MODES.PLAY;
      item.sheet.render(true, { mode });
    } else {
      item.sheet.render(true);
    }
  }

  /**
   * 임베디드 아이템 행: 썸네일 클릭 → 액터 시트가 플레이 모드면 플레이, 에딧 모드면 아이템도 에딧 모드로 열기.
   * 워크스·신드롬은 상세 탭 이름 줄(`.item-label`) 클릭으로 동일.
   * @param {JQuery} $el
   */
  _bindEmbeddedItemListControls($el) {
    const itemEditModeFromActor = () => this._isSheetEditing();

    $el
      .off("click.dx3rdFvttItemIconOpen")
      .on("click.dx3rdFvttItemIconOpen", "li[data-item-id] .echo-item img", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const li = ev.currentTarget.closest("li[data-item-id]");
        if (!li) return;
        const id = li.dataset.itemId;
        const item = id ? this.actor.items.get(id) : null;
        if (!item) return;
        this._renderEmbeddedItemSheet(item, { itemEditMode: itemEditModeFromActor() });
      });

    $el
      .off("click.dx3rdFvttWorksSyndromeNameOpen")
      .on(
        "click.dx3rdFvttWorksSyndromeNameOpen",
        "ol.dx3rd-drop-works li[data-item-id] .item-label, ol.dx3rd-syndrome-slots li[data-item-id] .item-label",
        (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          const li = ev.currentTarget.closest("li[data-item-id]");
          if (!li) return;
          const id = li.dataset.itemId;
          const item = id ? this.actor.items.get(id) : null;
          if (!item) return;
          const t = item.type;
          if (t !== "works" && t !== "syndrome") return;
          this._renderEmbeddedItemSheet(item, { itemEditMode: itemEditModeFromActor() });
        }
      );

    $el
      .off("click.dx3rdFvttItemEdit")
      .on("click.dx3rdFvttItemEdit", "a.item-control.item-edit", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const li = ev.currentTarget.closest("[data-item-id]");
        if (!li) return;
        const id = li.dataset.itemId;
        const item = this.actor.items.get(id);
        if (!item) return;
        this._renderEmbeddedItemSheet(item, { itemEditMode: itemEditModeFromActor() });
      });

    $el
      .off("click.dx3rdFvttItemDelete")
      .on("click.dx3rdFvttItemDelete", "a.item-control.item-delete", async (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const li = ev.currentTarget.closest("[data-item-id]");
        if (!li) return;
        const id = li.dataset.itemId;
        const item = this.actor.items.get(id);
        if (!item?.isOwner) return;
        await item.delete();
        if (id) this._recordDescExpandedIds?.delete(id);
      });
  }

  /**
   * 임베디드 아이템 행 `active-check` ↔ `Item#system.active.state` 동기화.
   * 액터 시트에서 토글 시 `item.update`, 아이템 시트에서 바꾼 값은 액터/아이템 갱신으로 재렌더 시 반영.
   * @param {JQuery} $el
   */
  _bindEmbeddedItemActiveCheckboxes($el) {
    $el
      .off("change.dx3rdFvttEmbeddedActive")
      .on("change.dx3rdFvttEmbeddedActive", "input.active-check", async (ev) => {
        const input = ev.currentTarget;
        if (!(input instanceof HTMLInputElement)) return;
        const li = input.closest("li[data-item-id]");
        if (!li) return;
        const id = li.dataset.itemId;
        if (!id) return;
        const item = this.actor.items.get(id);
        if (!item?.isOwner) return;
        const next = input.checked;
        const prev = Boolean(item.system?.active?.state);
        if (next === prev) return;
        if (
          (item.type === "weapon" ||
            item.type === "vehicle" ||
            item.type === "protect" ||
            item.type === "etc" ||
            item.type === "expendable") &&
          Boolean(item.system?.broken) &&
          next === true
        )
          return;
        try {
          const payload =
            (item.type === "weapon" ||
              item.type === "vehicle" ||
              item.type === "protect" ||
              item.type === "etc" ||
              item.type === "expendable") &&
            next === true
              ? { "system.active.state": true, "system.broken": false }
              : { "system.active.state": next };
          await item.update(payload);
          if (next === true && typeof window.DX3rdActorUtils?.refreshSelfRollSnapshotApplied === "function") {
            await window.DX3rdActorUtils.refreshSelfRollSnapshotApplied(item);
          }
        } catch (err) {
          input.checked = prev;
          const msg = err instanceof Error ? err.message : String(err);
          ui.notifications?.error?.(msg);
        }
      });
  }

  /**
   * 임베디드 아이템 행 `active-equipment` ↔ `Item#system.equipment` 동기화 (무기·방어구·비클 등).
   * @param {JQuery} $el
   */
  _bindEmbeddedItemEquipmentCheckboxes($el) {
    $el
      .off("change.dx3rdFvttEmbeddedEquipment")
      .on("change.dx3rdFvttEmbeddedEquipment", "input.active-equipment", async (ev) => {
        const input = ev.currentTarget;
        if (!(input instanceof HTMLInputElement)) return;
        const li = input.closest("li[data-item-id]");
        if (!li) return;
        const id = li.dataset.itemId;
        if (!id) return;
        const item = this.actor.items.get(id);
        if (!item?.isOwner) return;
        const next = input.checked;
        const prev = Boolean(item.system?.equipment);
        if (next === prev) return;
        if (
          (item.type === "weapon" || item.type === "vehicle" || item.type === "protect") &&
          Boolean(item.system?.broken) &&
          next === true
        )
          return;
        try {
          const payload =
            (item.type === "weapon" || item.type === "vehicle" || item.type === "protect") && next === true
              ? { "system.equipment": true, "system.broken": false }
              : { "system.equipment": next };
          if (item.type === "vehicle" && next === true) {
            /** 비클은 1개만 장착 가능 — 새 비클 장착 시 기존 장착 해제 */
            const patches = [{ _id: item.id, ...payload }];
            for (const it of this.actor.items ?? []) {
              if (it.id === item.id) continue;
              if (it.type !== "vehicle") continue;
              if (it.system?.equipment === true) patches.push({ _id: it.id, "system.equipment": false });
            }
            await this.actor.updateEmbeddedDocuments("Item", patches);
          } else {
            await item.update(payload);
          }
        } catch (err) {
          input.checked = prev;
          const msg = err instanceof Error ? err.message : String(err);
          ui.notifications?.error?.(msg);
        }
      });
  }

  /**
   * 무기·비클·방어구 행 `weapon-broken-check` ↔ `Item#system.broken`.
   * @param {JQuery} $el
   */
  _bindEmbeddedItemWeaponBrokenCheckboxes($el) {
    $el
      .off("change.dx3rdFvttEmbeddedWeaponBroken")
      .on("change.dx3rdFvttEmbeddedWeaponBroken", "input.weapon-broken-check", async (ev) => {
        const input = ev.currentTarget;
        if (!(input instanceof HTMLInputElement)) return;
        const li = input.closest("li[data-item-id]");
        if (!li) return;
        const id = li.dataset.itemId;
        if (!id) return;
        const item = this.actor.items.get(id);
        if (
          !item?.isOwner ||
          (item.type !== "weapon" && item.type !== "vehicle" && item.type !== "protect" && item.type !== "etc")
        )
          return;
        const next = input.checked;
        const prev = Boolean(item.system?.broken);
        if (next === prev) return;
        try {
          if (next) {
            await item.update({
              "system.broken": true,
              "system.active.state": false,
              "system.equipment": false
            });
          } else {
            await item.update({ "system.broken": false });
          }
        } catch (err) {
          input.checked = prev;
          const msg = err instanceof Error ? err.message : String(err);
          ui.notifications?.error?.(msg);
        }
      });
  }

  /**
   * 임베디드 아이템 행 `used-input`(편집 가능한 쪽) ↔ `Item#system.used.state` 동기화.
   * 비활성·표시 전용 입력은 제외(`:not([disabled])`). 상한은 `used.displayMax` 또는 `used.max`.
   * @param {JQuery} $el
   */
  _bindEmbeddedItemUsedInputs($el) {
    $el
      .off("change.dx3rdFvttEmbeddedUsed")
      .on("change.dx3rdFvttEmbeddedUsed", "input.used-input:not(.used-max-input):not([disabled])", async (ev) => {
        const input = ev.currentTarget;
        if (!(input instanceof HTMLInputElement)) return;
        const li = input.closest("li[data-item-id]");
        if (!li) return;
        const id = li.dataset.itemId;
        if (!id) return;
        const item = this.actor.items.get(id);
        if (!item?.isOwner) return;

        let next = Number(input.value);
        if (!Number.isFinite(next)) next = 0;
        next = Math.trunc(next);
        if (next < 0) next = 0;

        const u = item.system?.used ?? {};
        const maxRaw = u.displayMax ?? u.max;
        const maxNum = Number(maxRaw);
        if (Number.isFinite(maxNum) && maxNum >= 0 && next > maxNum) next = maxNum;

        const prev = Number(u.state) || 0;
        if (next === prev) return;

        try {
          await item.update({ "system.used.state": next });
        } catch (err) {
          input.value = String(prev);
          const msg = err instanceof Error ? err.message : String(err);
          ui.notifications?.error?.(msg);
        }
      });

    // 일회용: 플레이 모드에서 상한(`used.max`)도 다른 아이템처럼 조정 가능
    $el
      .off("change.dx3rdFvttEmbeddedUsedMax")
      .on("change.dx3rdFvttEmbeddedUsedMax", "input.used-max-input:not([disabled])", async (ev) => {
        const input = ev.currentTarget;
        if (!(input instanceof HTMLInputElement)) return;
        const li = input.closest("li[data-item-id]");
        if (!li) return;
        const id = li.dataset.itemId;
        if (!id) return;
        const item = this.actor.items.get(id);
        if (!item?.isOwner) return;
        if (item.type !== "expendable") return;

        let next = Number(input.value);
        if (!Number.isFinite(next)) next = 0;
        next = Math.trunc(next);
        if (next < 0) next = 0;

        const u = item.system?.used ?? {};
        const prev = Math.max(0, Math.trunc(Number(u.max) || 0));
        if (next === prev) return;

        // max를 줄였을 때 state가 초과하면 함께 클램프
        const statePrev = Math.max(0, Math.trunc(Number(u.state) || 0));
        const stateNext = statePrev > next ? next : statePrev;

        try {
          await item.update({ "system.used.max": next, "system.used.state": stateNext });
        } catch (err) {
          input.value = String(prev);
          const msg = err instanceof Error ? err.message : String(err);
          ui.notifications?.error?.(msg);
        }
      });
  }

  /**
   * 로이스 행 `titus/sublimation` 체크박스 ↔ `Item#system.titus/sublimation` 동기화.
   * - 승화는 타이터스 이후만 가능: `sublimation=true` 시 `titus=true`도 함께 강제.
   * - `titus=false`로 끄면 `sublimation`도 함께 해제.
   * @param {JQuery} $el
   */
  _bindEmbeddedLoisCheckboxes($el) {
    $el
      .off("change.dx3rdFvttEmbeddedLoisTitus")
      .on("change.dx3rdFvttEmbeddedLoisTitus", "input.dx3rd-lois-titus-check:not([disabled])", async (ev) => {
        const input = ev.currentTarget;
        if (!(input instanceof HTMLInputElement)) return;
        const li = input.closest("li[data-item-id]");
        if (!li) return;
        const id = li.dataset.itemId;
        if (!id) return;
        const item = this.actor.items.get(id);
        if (!item?.isOwner || item.type !== "lois") return;
        const t = String(item.system?.type ?? "-");
        if (t === "D" || t === "M" || t === "E") return;

        const next = input.checked;
        const prev = Boolean(item.system?.titus);
        if (next === prev) return;

        try {
          if (next === false) {
            await item.update({ "system.titus": false, "system.sublimation": false });
          } else {
            await item.update({ "system.titus": true });
          }
        } catch (err) {
          input.checked = prev;
          const msg = err instanceof Error ? err.message : String(err);
          ui.notifications?.error?.(msg);
        }
      });

    $el
      .off("change.dx3rdFvttEmbeddedLoisSublimation")
      .on("change.dx3rdFvttEmbeddedLoisSublimation", "input.dx3rd-lois-sublimation-check:not([disabled])", async (ev) => {
        const input = ev.currentTarget;
        if (!(input instanceof HTMLInputElement)) return;
        const li = input.closest("li[data-item-id]");
        if (!li) return;
        const id = li.dataset.itemId;
        if (!id) return;
        const item = this.actor.items.get(id);
        if (!item?.isOwner || item.type !== "lois") return;
        const t = String(item.system?.type ?? "-");
        if (t === "D" || t === "M" || t === "E") return;

        const next = input.checked;
        const prev = Boolean(item.system?.sublimation);
        if (next === prev) return;

        try {
          if (next === true) {
            await item.update({ "system.sublimation": true, "system.titus": true });
          } else {
            await item.update({ "system.sublimation": false });
          }
        } catch (err) {
          input.checked = prev;
          const msg = err instanceof Error ? err.message : String(err);
          ui.notifications?.error?.(msg);
        }
      });
  }

  /**
   * 무기 행 `weapon-attack-state-input` ↔ `Item#system.used.attackState` (무기·공격 초기화 추적 시).
   * @param {JQuery} $el
   */
  _bindEmbeddedItemWeaponAttackInputs($el) {
    $el
      .off("change.dx3rdFvttEmbeddedWeaponAttack")
      .on("change.dx3rdFvttEmbeddedWeaponAttack", "input.weapon-attack-state-input", async (ev) => {
        const input = ev.currentTarget;
        if (!(input instanceof HTMLInputElement)) return;
        const li = input.closest("li[data-item-id]");
        if (!li) return;
        const id = li.dataset.itemId;
        if (!id) return;
        const item = this.actor.items.get(id);
        if (!item?.isOwner || item.type !== "weapon") return;

        let next = Number(input.value);
        if (!Number.isFinite(next)) next = 0;
        next = Math.trunc(next);
        if (next < 0) next = 0;

        const u = item.system?.used ?? {};
        const maxRaw = u.attackDisplayMax ?? u.attackMax;
        const maxNum = Number(maxRaw);
        if (Number.isFinite(maxNum) && maxNum >= 0 && next > maxNum) next = maxNum;

        const prev = Number(u.attackState) || 0;
        if (next === prev) return;

        try {
          await item.update({ "system.used.attackState": next });
        } catch (err) {
          input.value = String(prev);
          const msg = err instanceof Error ? err.message : String(err);
          ui.notifications?.error?.(msg);
        }
      });
  }

  /**
   * 레코드·이펙트·콤보·아이템(무기) 탭: 메타 줄의 `span` 클릭 시 해당 행의 `item-description` 펼침/접기.
   * @param {JQuery} $el
   */
  _bindRecordDescriptionToggle($el) {
    const descToggleRoots = $el.find(".tab[data-group='primary'] ol.dx3rd-embedded-items");
    if (descToggleRoots.length) {
      descToggleRoots.find("li.dx3rd-item-row[data-item-id]").each((_, el) => {
        const id = el.dataset.itemId;
        if (id && this._recordDescExpandedIds.has(id)) {
          el.classList.add("expanded");
          el.setAttribute("aria-expanded", "true");
        }
      });
    }

    $el
      .off("click.dx3rdFvttRecordDescToggle")
      .on(
        "click.dx3rdFvttRecordDescToggle",
        ".tab[data-group='primary'] ol.dx3rd-embedded-items .dx3rd-item-meta span",
        (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          const li = ev.currentTarget.closest("li.dx3rd-item-row[data-item-id]");
          if (!li) return;
          const id = li.dataset.itemId;
          li.classList.toggle("expanded");
          const open = li.classList.contains("expanded");
          li.setAttribute("aria-expanded", open ? "true" : "false");
          if (id) {
            if (open) this._recordDescExpandedIds.add(id);
            else this._recordDescExpandedIds.delete(id);
          }
        }
      );
  }

  /**
   * `DX3RD_ACTOR_SHEET_NAME_CHAT_PRIMARY_TABS` 탭: 이름 클릭 → 채팅 박스(타입별 표 행 + 해설).
   * @param {JQuery} $el
   */
  _bindEmbeddedItemNameToChat($el) {
    const titleSel = dx3rdActorSheetNameChatItemTitleSelector();
    $el.off("click.dx3rdFvttEmbeddedNameChat").on("click.dx3rdFvttEmbeddedNameChat", titleSel, async (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const li = ev.currentTarget.closest("li.dx3rd-item-row[data-item-id]");
      if (!li) return;
      const id = li.dataset.itemId;
      const item = id ? this.actor.items.get(id) : null;
      if (!item) return;
      await dx3rdPostItemToChat(this.actor, item);
    });
  }

  /**
   * 이름 줄(채팅 출력)·메타 줄(해설 보기/닫기): 포인터 근처 고정 툴팁(`TooltipManager#createLockedTooltip`).
   * 이름 선택자는 `dx3rdActorSheetNameChatItemTitleSelector()`와 동일 범위.
   * @param {JQuery} $el
   */
  _bindItemsCursorTooltips($el) {
    const TM = game.tooltip;
    if (!TM?.createLockedTooltip || !TM?.dismissLockedTooltips) return;

    $el.off(".dx3rdFvttItemsCursorTip");

    const offset = 14;
    /** @param {PointerEvent} ev */
    const pos = (ev) => ({
      top: `${Math.round(ev.clientY + offset)}px`,
      left: `${Math.round(ev.clientX + offset)}px`,
      right: "auto",
      bottom: "auto"
    });

    const cursorTipClass = "dx3rd-cursor-tooltip";
    const cursorTipOpts = { cssClass: cursorTipClass };

    const nameChatTitleSel = dx3rdActorSheetNameChatItemTitleSelector();
    /** 메타 줄 전체(타이밍·스킬 등 span + 화살표) — 클릭으로 해설 토글과 동일 영역 */
    const descMetaSel = ".tab[data-group='primary'] ol.dx3rd-embedded-items .dx3rd-item-meta span";

    let rafName = 0;
    let rafMeta = 0;

    const showNameTitleTooltip = (ev) => {
      TM.dismissLockedTooltips();
      const li = ev.currentTarget.closest("li.dx3rd-item-row[data-item-id]");
      const id = li?.dataset?.itemId;
      const item = id ? this.actor.items.get(id) : null;
      const key =
        item && dx3rdItemUseExhausted(item)
          ? "DX3rd.CommonData.Exhausted"
          : "DX3rd.Items.Tooltip.SendToChat";
      TM.createLockedTooltip(pos(ev), game.i18n.localize(key), cursorTipOpts);
    };

    const showDescToggle = (ev) => {
      const li = ev.currentTarget.closest("li.dx3rd-item-row[data-item-id]");
      const key = li?.classList.contains("expanded")
        ? "DX3rd.Items.Tooltip.CloseDescription"
        : "DX3rd.Items.Tooltip.ViewDescription";
      TM.dismissLockedTooltips();
      TM.createLockedTooltip(pos(ev), game.i18n.localize(key), cursorTipOpts);
    };

    $el
      .on("pointerenter.dx3rdFvttItemsCursorTip", nameChatTitleSel, (ev) => {
        showNameTitleTooltip(ev);
      })
      .on("pointermove.dx3rdFvttItemsCursorTip", nameChatTitleSel, (ev) => {
        cancelAnimationFrame(rafName);
        rafName = requestAnimationFrame(() => showNameTitleTooltip(ev));
      })
      .on("pointerleave.dx3rdFvttItemsCursorTip", nameChatTitleSel, () => {
        cancelAnimationFrame(rafName);
        TM.dismissLockedTooltips();
      });

    $el
      .on("pointerenter.dx3rdFvttItemsCursorTip", descMetaSel, (ev) => {
        showDescToggle(ev);
      })
      .on("pointermove.dx3rdFvttItemsCursorTip", descMetaSel, (ev) => {
        cancelAnimationFrame(rafMeta);
        rafMeta = requestAnimationFrame(() => showDescToggle(ev));
      })
      .on("pointerleave.dx3rdFvttItemsCursorTip", descMetaSel, () => {
        cancelAnimationFrame(rafMeta);
        TM.dismissLockedTooltips();
      });
  }

  /**
   * `.item-details-toggle` 바로 앞에 있는 `dx3rd-item-meta-dot`(파이프)를 DOM에서 제거.
   * (캐릭터/NPC, 모든 탭의 메타데이터 공통 적용)
   * @param {HTMLElement} root
   */
  _cleanupMetaDotBeforeDescriptionToggle(root) {
    if (!root?.querySelectorAll) return;
    root.querySelectorAll(".dx3rd-item-meta .item-details-toggle").forEach((toggle) => {
      const prev = toggle.previousElementSibling;
      if (prev?.classList?.contains("dx3rd-item-meta-dot")) prev.remove();
    });
  }

  /**
   * 상단 `dice-info`: 호버 중인 능력치/기능 행과 `dice.view`에 맞춰 D·C·M·크리 하한 표시.
   * @param {string} kind `ability`|`skill`
   * @param {string} id 능력치 id 또는 기능 키
   * @param {string} [viewOverride] 셀렉트 `change` 직후 등 액터 데이터보다 DOM 값이 앞설 때
   */
  _dx3rdApplyDiceInfoFromRow(kind, id, viewOverride) {
    const Utils = window.DX3rdActorUtils;
    if (!Utils?.dx3rdDiceInfoValuesForView) return;
    const rb = this.actor?.system?.attributes?.sheetRollBreakdown;
    const view = viewOverride ?? this.actor?.system?.attributes?.dice?.view ?? "major";
    const k = String(kind || "ability").trim();
    const rowId = String(id ?? "body").trim() || "body";
    const row = k === "skill" ? rb?.skillsByKey?.[rowId] : rb?.abilitiesById?.[rowId];
    const vals = Utils.dx3rdDiceInfoValuesForView(row, view);
    const root = this._dx3rdGetActorSheetRoot?.() ?? (this.element?.jquery ? this.element[0] : this.element);
    if (!root?.querySelector) return;
    const fmt = (n) => {
      if (n == null || n === "") return "";
      const num = Number(n);
      return Number.isFinite(num) ? String(num) : "";
    };
    const dice = root.querySelector("#dice");
    const critical = root.querySelector("#critical");
    const add = root.querySelector("#add");
    const critMin = root.querySelector(".addon-critical-min");
    if (dice) dice.value = fmt(vals.dice);
    if (critical) critical.value = fmt(vals.critical);
    if (add) add.value = fmt(vals.add);
    if (critMin) critMin.value = fmt(vals.critMin);
  }

  /**
   * 능력 그리드 호버·뷰 셀렉트 → 상단 dice-info 동기화.
   * @param {JQuery} $el
   */
  _bindDiceInfoHover($el) {
    const $scope = $el.find(".dx3rd-dice-info-hover-scope");
    if (!$scope.length) return;
    $scope.off("pointerover.dx3rdDiceInfo pointerout.dx3rdDiceInfo");
    $scope.on("pointerover.dx3rdDiceInfo", (ev) => {
      const t = ev.target;
      if (!t || typeof t.closest !== "function") return;
      const skillEl = t.closest("label.skill[data-dx3rd-roll-kind]");
      const box = t.closest(".stat-box.ability[data-dx3rd-roll-kind]");
      let rk = null;
      let rid = null;
      if (skillEl) {
        rk = skillEl.getAttribute("data-dx3rd-roll-kind");
        rid = skillEl.getAttribute("data-dx3rd-roll-id");
      } else if (box) {
        rk = box.getAttribute("data-dx3rd-roll-kind");
        rid = box.getAttribute("data-dx3rd-roll-id");
      }
      if (!rk || rid == null || rid === "") return;
      this._dx3rdDiceInfoHoverKind = rk;
      this._dx3rdDiceInfoHoverId = rid;
      this._dx3rdApplyDiceInfoFromRow(rk, rid);
    });
    $scope.on("pointerout.dx3rdDiceInfo", (ev) => {
      const rel = ev.relatedTarget;
      if (rel && ev.currentTarget.contains(rel)) return;
      this._dx3rdDiceInfoHoverKind = null;
      this._dx3rdDiceInfoHoverId = null;
      this._dx3rdApplyDiceInfoFromRow("ability", "body");
    });
    $el.find('select[name="system.attributes.dice.view"]').off("change.dx3rdDiceInfo").on("change.dx3rdDiceInfo", (ev) => {
      const v = ev.currentTarget?.value;
      this._dx3rdApplyDiceInfoFromRow(
        this._dx3rdDiceInfoHoverKind ?? "ability",
        this._dx3rdDiceInfoHoverId ?? "body",
        v
      );
    });
    queueMicrotask(() => {
      this._dx3rdDiceInfoHoverKind = null;
      this._dx3rdDiceInfoHoverId = null;
      this._dx3rdApplyDiceInfoFromRow("ability", "body");
    });
  }

  // --- 렌더: 모드 UI + 폼/입력 + 능력·기능 + 위 바인딩 연결 ---

  async _onRender(context, options) {
    await super._onRender?.(context, options);
    const el = this.element;
    if (!el) return;
    const $el = el.jquery ? el : $(el);

    this._renderModeToggle();
    const { MODES } = this.constructor;
    el.classList.toggle("mode-edit", this.isEditable && this._mode === MODES.EDIT);
    el.classList.toggle("mode-play", this.isEditable && this._mode === MODES.PLAY);
    el.classList.toggle("locked", !this.isEditable);

    // `<form>` 안 텍스트 입력에서 Enter 시 기본 동작이 폼 제출(페이지 새로고침)이 될 수 있음.
    const $form = this.form ? $(this.form) : $el.is("form") ? $el : $el.find("form").first();
    $form.off("submit.dx3rdFvttNoReload").on("submit.dx3rdFvttNoReload", (ev) => {
      ev.preventDefault();
    });

    // 한 줄 입력에서 Enter는 `change`(blur)보다 먼저 submit이 나가거나 순서가 꼬일 수 있음.
    // blur로 change를 확실히 낸 뒤 submitOnChange 경로가 처리하도록 함.
    $el
      .off("keydown.dx3rdFvttEnterCommit")
      .on("keydown.dx3rdFvttEnterCommit", "input", (ev) => {
        if (ev.key !== "Enter") return;
        if (!this.isEditable) return;
        const input = ev.currentTarget;
        if (input.tagName !== "INPUT") return;
        const t = input.type;
        if (
          t === "checkbox" ||
          t === "radio" ||
          t === "file" ||
          t === "button" ||
          t === "submit" ||
          t === "reset" ||
          t === "hidden"
        ) {
          return;
        }
        ev.preventDefault();
        ev.stopPropagation();
        input.blur();
      });

    // FVTT v14: 일부 환경에서 `data-edit="img"` 기본 동작이 시트에서 자동으로
    // FilePicker를 열지 않는 경우가 있어, 명시적으로 포트레잇 편집 동작을 바인딩한다.
    // (Public API: foundry.applications.apps.FilePicker, actor.update)
    $el.find('img.profile-img[data-edit="img"]')
      .off("click.dx3rdFvttPortrait")
      .on("click.dx3rdFvttPortrait", async (ev) => {
        if (!this._isSheetEditing()) return;
        ev.preventDefault();
        ev.stopPropagation();
        const FilePickerApp = foundry?.applications?.apps?.FilePicker ?? globalThis.FilePicker;
        if (!FilePickerApp) {
          ui?.notifications?.error?.(game.i18n.localize("DX3rd.Error.FilePickerUnavailable"));
          return;
        }
        const fp = new FilePickerApp({
          type: "image",
          current: this.actor?.img,
          callback: async (path) => {
            if (!path) return;
            await this.actor.update({ img: path });
          }
        });
        fp.browse();
      });

    // 캐릭터 시트(.skill-box 있음): 편집 모드에서 능력 열(검은 헤더·주사위 줄) 클릭 → 기능 추가(다이아·기능 목록 제외)
    $el
      .off("click.dx3rdFvttAbilitySkillCreate")
      .on("click.dx3rdFvttAbilitySkillCreate", ".stat-box.ability", (ev) => {
        if (!this._isSheetEditing()) return;
        const $box = $(ev.currentTarget);
        if (!$box.find(".skill-box").length) return;
        if ($(ev.target).closest(".skill-box").length) return;
        if ($(ev.target).closest(".diamond[data-ability]").length) return;
        ev.preventDefault();
        ev.stopPropagation();
        const abilityId = $box.data("ability-id");
        if (abilityId == null || abilityId === "") return;
        window.DX3rdSkillDialog?.openCreate?.(this.actor, String(abilityId));
      });
    $el.off("click.dx3rdFvttSkillRow").on("click.dx3rdFvttSkillRow", ".skill", (ev) => {
      if (this._isSheetEditing()) {
        ev.preventDefault();
        ev.stopPropagation();
        const skillKey = $(ev.currentTarget).data("skill-id");
        window.DX3rdSkillDialog?.openEdit?.(this.actor, skillKey);
        return;
      }
      if (this._mode === this.constructor.MODES.PLAY && this.isEditable) {
        ev.preventDefault();
        ev.stopPropagation();
        const el = ev.currentTarget;
        const rid = el.getAttribute("data-dx3rd-roll-id") ?? $(el).data("skill-id");
        if (rid == null || rid === "") return;
        const kind = el.getAttribute("data-dx3rd-roll-kind") || "skill";
        void window.DX3rdRollTypeSelectDialog?.open?.(this.actor, { kind, id: String(rid) });
      }
    });
    $el
      .off("click.dx3rdFvttAbilityHeaderRoll")
      .on("click.dx3rdFvttAbilityHeaderRoll", ".ability-col-title.ability-roll", (ev) => {
        if (this._isSheetEditing()) return;
        if (this._mode !== this.constructor.MODES.PLAY || !this.isEditable) return;
        ev.preventDefault();
        ev.stopPropagation();
        const box = ev.currentTarget.closest(".stat-box.ability[data-dx3rd-roll-id]");
        const id = box?.getAttribute("data-dx3rd-roll-id");
        if (!id) return;
        void window.DX3rdRollTypeSelectDialog?.open?.(this.actor, { kind: "ability", id });
      });
    $el.find(".diamond[data-ability]").off("click.dx3rdFvttAbility").on("click.dx3rdFvttAbility", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const $d = $(ev.currentTarget);
      if ($d.hasClass("diamond--readonly")) return;
      const abilityId = $d.data("ability");
      if (this._isSheetEditing()) {
        window.DX3rdAbilityDialog?.open?.(this.actor, abilityId);
        return;
      }
      if (this._mode === this.constructor.MODES.PLAY && this.isEditable) {
        void window.DX3rdRollTypeSelectDialog?.open?.(this.actor, { kind: "ability", id: String(abilityId) });
      }
    });

    // 캐릭터 시트: 백트랙 버튼
    $el
      .find("button.backtrack-roll")
      .off("click.dx3rdFvttBacktrack")
      .on("click.dx3rdFvttBacktrack", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        if (typeof window.DX3rdBacktrack?.run === "function") {
          void window.DX3rdBacktrack.run(this.actor);
        } else {
          ui.notifications?.warn?.(game.i18n.localize("DX3rd.BacktrackNotFound"));
        }
      });

    const dom = el.jquery ? el[0] : el;
    if (dom?.addEventListener) {
      dom.removeEventListener("click", this._dx3rdOnCaptureEmbeddedItemCreate, true);
      dom.addEventListener("click", this._dx3rdOnCaptureEmbeddedItemCreate, true);
    }

    this._bindPrimarySheetTabs($el);
    this._bindEmbeddedItemListControls($el);
    this._bindEmbeddedItemActiveCheckboxes($el);
    this._bindEmbeddedItemEquipmentCheckboxes($el);
    this._bindEmbeddedItemWeaponBrokenCheckboxes($el);
    this._bindEmbeddedItemUsedInputs($el);
    this._bindEmbeddedLoisCheckboxes($el);
    this._bindEmbeddedItemWeaponAttackInputs($el);
    this._bindRecordDescriptionToggle($el);
    this._bindEmbeddedItemNameToChat($el);
    this._bindItemsCursorTooltips($el);
    this._bindDiceInfoHover($el);

    // 메타데이터 마지막 구분자 `|`(dx3rd-item-meta-dot) 중, 디스크립션 화살표 바로 앞은 제거
    this._cleanupMetaDotBeforeDescriptionToggle(el.jquery ? el[0] : el);
  }

}

// =============================================================================
// 전역 (타입별 시트·문서 스크립트에서 사용)
// =============================================================================

window.DX3rdActorSheetShared = {
  DX3RD_SYSTEM_ID,
  DX3RD_MAX_WORKS_ON_ACTOR,
  DX3RD_MAX_SYNDROME_ON_ACTOR,
  applySelectOptionContext,
  /** @see DX3RD_ACTOR_SHEET_NAME_CHAT_PRIMARY_TABS */
  NAME_CHAT_PRIMARY_TABS: DX3RD_ACTOR_SHEET_NAME_CHAT_PRIMARY_TABS,
  dx3rdItemUseExhausted,
  postItemToChat: dx3rdPostItemToChat
};
window.DX3rdRenderActorSheet = DX3rdRenderActorSheet;
window.DX3rdSheets = Object.assign(window.DX3rdSheets || {}, {
  registerHandlebarsHelpers,
  resolveSkillDisplayName
});
