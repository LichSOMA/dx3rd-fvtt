/* global foundry, Hooks, $, game, ui, console, ChatMessage, Roll */

const DX3RD_CHAT_FLAG_SCOPE = "dx3rd-fvtt";
const DX3RD_CHAT_BOX_EXPANDED_KEY = "chatBoxExpanded";
const DX3RD_CHAT_BTN_CLICKED_KEY = "btnClickedState";
const DX3RD_CHAT_ITEM_BOX_SETTING_NS = "dx3rd-fvtt";
const DX3RD_CHAT_ITEM_BOX_SETTING_KEY_ITEM_ICON = "ItemToChatWithIcon";

/** 이펙트 채팅 표 등 4열 균등(1:1:1:1) — `<table>` 직후에 둔다 */
const DX3RD_COLGROUP_FOUR_EQUAL =
  '<colgroup><col style="width:25%"><col style="width:25%"><col style="width:25%"><col style="width:25%"></colgroup>';

/**
 * `표기|루비` — 첫 `|`만 구분. 액터 시트는 표기만(`splitItemNameRuby().base`).
 * @param {unknown} raw
 * @returns {{ base: string, ruby: string }}
 */
function splitDx3rdItemNameRuby(raw) {
  const s = String(raw ?? "");
  const i = s.indexOf("|");
  if (i === -1) return { base: s, ruby: "" };
  return { base: s.slice(0, i).trimEnd(), ruby: s.slice(i + 1).trim() };
}

/**
 * 플레이 모드·채팅: `<ruby>` (내용 이스케이프)
 * @param {unknown} raw
 * @returns {string}
 */
function formatDx3rdItemNameRubyHtml(raw) {
  const { base, ruby } = splitDx3rdItemNameRuby(raw);
  const b = foundry.utils.escapeHTML(base);
  if (!ruby) return b;
  const r = foundry.utils.escapeHTML(ruby);
  return `<ruby class="dx3rd-item-name-ruby">${b}<rt>${r}</rt></ruby>`;
}

/**
 * 채팅 메시지 본문용 범용 아이템 박스 HTML.
 * — `.dx3rd-box` 래퍼, 이름(클릭 시 해설 접기/펼치기), `.item-table`, `.item-description`, 선택적 `.dx3rd-box__actions`
 * — 해설이 있을 때 DOM 순서: 표 → 해설 → 액션(해설이 표·버튼 사이에서 펼쳐짐)
 * — 해설이 비면 접기 UI 없이 이름만 고정 표시
 * — 펼침 상태는 `ChatMessage` 플래그(`chatBoxExpanded`)에 박스 id별로 저장(렌더 훅에서 복원)
 *
 * @param {object} opts
 * @param {string} opts.name - 아이템 이름(`표기|루비` 가능 — 채팅 헤더는 `<ruby>` HTML)
 * @param {{ label: string, value: string|number }[]} [opts.rows] - 표 행(라벨·값), 2열 표
 * @param {string} [opts.tableInnerHtml] - `tbody` 안에 넣을 HTML(복열·colspan 등). 지정 시 `rows` 대신 사용
 * @param {string} [opts.tableClass="item-table"] - 표 `class`(예: `item-table item-table--power`)
 * @param {string} [opts.colgroupHtml] - `<colgroup>...</colgroup>`(4열 균등 등). `tbody` 앞에 삽입
 * @param {string} [opts.descriptionHtml=""] - enrich된 해설 HTML(빈 문자열이면 접기 없음)
 * @param {string} [opts.imgSrc=""] - 아이템 아이콘 URL(`item.img`). 비어 있지 않으면 항상 `<img>` 포함, 표시는 설정·CSS(`dx3rd-box--hide-chat-item-icon`)로 제어
 * @param {string} [opts.actionsHtml=""] - 표·해설 아래에 넣을 HTML(버튼 등). 해설이 있으면 마크업 순서는 표 → 해설 → 액션. 비어 있으면 생략
 * @returns {string}
 */
function buildChatItemBoxHtml(opts) {
  const nameRaw = String(opts.name ?? "");
  const nameHtml = formatDx3rdItemNameRubyHtml(nameRaw);
  const rows = Array.isArray(opts.rows) ? opts.rows : [];
  const descriptionHtml = String(opts.descriptionHtml ?? "");
  const hasDesc = descriptionHtml.trim().length > 0;
  const imgSrc = String(opts.imgSrc ?? "").trim();
  const imgTag =
    imgSrc.length > 0
      ? `<img class="dx3rd-box__item-icon" src="${foundry.utils.escapeHTML(imgSrc)}" alt="" draggable="false" />`
      : "";

  const customInner = typeof opts.tableInnerHtml === "string" ? opts.tableInnerHtml : "";
  const tableClass = String(opts.tableClass ?? "item-table").trim() || "item-table";
  const colgroupHtml = typeof opts.colgroupHtml === "string" ? opts.colgroupHtml : "";
  const actionsInner = typeof opts.actionsHtml === "string" ? opts.actionsHtml.trim() : "";
  const actionsBlock =
    actionsInner.length > 0 ? `<div class="dx3rd-box__actions">${actionsInner}</div>` : "";

  let tableHtml;
  if (customInner.length > 0) {
    tableHtml = `<table class="${tableClass}">${colgroupHtml}<tbody>${customInner}</tbody></table>`;
  } else {
    const tableRows = rows
      .map((r) => {
        const th = foundry.utils.escapeHTML(String(r.label ?? ""));
        const td = foundry.utils.escapeHTML(String(r.value ?? ""));
        return `<tr><th scope="row">${th}</th><td>${td}</td></tr>`;
      })
      .join("");
    tableHtml = `<table class="item-table"><tbody>${tableRows}</tbody></table>`;
  }

  /** 아이콘 + 이름(정적 / 접기 가능) */
  const nameBlockStatic = `<div class="item-name item-name--static">${nameHtml}</div>`;
  const nameBlockToggle = `<div class="item-name" role="button" tabindex="0" aria-expanded="false">${nameHtml}</div>`;
  const headStatic = imgTag ? `<div class="dx3rd-box__head">${imgTag}${nameBlockStatic}</div>` : nameBlockStatic;
  const headToggle = imgTag ? `<div class="dx3rd-box__head">${imgTag}${nameBlockToggle}</div>` : nameBlockToggle;

  if (!hasDesc) {
    return `<div class="dx3rd-box">
${headStatic}
${tableHtml}
${actionsBlock}
</div>`;
  }

  const uid = foundry.utils.randomID();
  return `<div class="dx3rd-box" data-dx3rd-box-id="${uid}">
${headToggle}
${tableHtml}
<div class="item-description">${descriptionHtml}</div>
${actionsBlock}
</div>`;
}

/**
 * 월드 설정 `ItemToChatWithIcon`: false면 `.dx3rd-box__item-icon`을 `display:none`에 해당하도록 부모에 클래스 부착.
 * @param {ParentNode | JQuery | null} [root=document]
 */
function applyDx3rdChatItemIconVisibility(root) {
  const show =
    typeof game !== "undefined" && game.settings
      ? game.settings.get(DX3RD_CHAT_ITEM_BOX_SETTING_NS, DX3RD_CHAT_ITEM_BOX_SETTING_KEY_ITEM_ICON) === true
      : true;
  const el =
    root instanceof HTMLElement
      ? root
      : root && typeof root === "object" && "length" in root && root[0]
        ? root[0]
        : document;
  if (!el || typeof el.querySelectorAll !== "function") return;
  el.querySelectorAll(".dx3rd-box").forEach((box) => {
    if (!box.querySelector(".dx3rd-box__item-icon")) return;
    box.classList.toggle("dx3rd-box--hide-chat-item-icon", !show);
  });
}

/**
 * 채팅 무기 박스 `.dx3rd-box__btn` — 무기 기능(스킬) 판정, 메이저 전용 다이얼로그.
 * @param {JQuery.TriggeredEvent} ev
 */
async function onDx3rdChatSpellUseClick(ev) {
  const btn = ev.currentTarget;
  if (!(btn instanceof HTMLElement)) return;
  const actorId = btn.getAttribute("data-actor-id")?.trim();
  const itemId = btn.getAttribute("data-item-id")?.trim();
  const castKindRaw = btn.getAttribute("data-spell-cast-kind")?.trim();
  const castKind = castKindRaw === "evocation" || castKindRaw === "invoke" ? castKindRaw : undefined;
  if (!actorId || !itemId) return;
  ev.preventDefault();
  ev.stopPropagation();

  const actor = game.actors.get(actorId);
  if (!actor) {
    ui.notifications?.warn?.(game.i18n.localize("DX3rd.Error.SpellChatActorOrItemMissing"));
    return;
  }
  if (!actor.isOwner && !game.user.isGM) {
    ui.notifications?.warn?.(game.i18n.localize("DX3rd.Error.SpellChatNoPermission"));
    return;
  }
  const item = actor.items.get(itemId);
  if (!item || item.type !== "spell") {
    ui.notifications?.warn?.(game.i18n.localize("DX3rd.Error.SpellChatActorOrItemMissing"));
    return;
  }

  // 술식이 마술 공격이거나 대상 적용(타겟 적용)이라면, 사용 시 반드시 타겟이 필요
  try {
    const sys = item.system ?? {};
    const needsTarget = sys.attackSpell === true || sys.targetApplied?.check === true;
    if (needsTarget) {
      const targets = game.user?.targets;
      if (!targets || targets.size === 0) {
        ui.notifications?.info?.(game.i18n.localize("Notes.NotificationSelectTarget"));
        return;
      }
    }
  } catch (_e) {
    /* ignore */
  }

  const fn = window.DX3rdActorUtils?.dx3rdSpellCastRollForChat;
  if (typeof fn !== "function") {
    ui.notifications?.error?.(game.i18n.localize("DX3rd.Error.SpellChatRollUnavailable"));
    return;
  }
  await fn(actor, item, castKind ? { castKind } : {});
}

/**
 * 이펙트 `rollType` 빈 값: 비용(선택) + `used` + 즉시/대상/확장. 콤보 멤버 처리 시 `applyCost`는 false.
 * 콤보 본체(`type: combo`)도 동일 옵션·대상 스키마이면 이 함수로 즉시 적용 가능(`used` 증가는 파워·사이오닉만).
 * @param {foundry.documents.Actor} actor
 * @param {foundry.documents.Item} item
 * @param {{ applyCost: boolean, postSystemMessage: boolean, postInfoChat?: boolean, useId?: string, targetActorIds?: string[], targetBatchToken?: string, selfRollBatchToken?: string }} opts
 * @returns {Promise<{ selfActivatedNew: boolean, createdTargetApplied: boolean, targetActorsForMessage: foundry.documents.Actor[], itemNameForBook: string, hpAborted: boolean }>}
 */
async function dx3rdRunPowerItemNoRollFromChat(actor, item, opts) {
  const applyCost = opts.applyCost === true;
  const postSystemMessage = opts.postSystemMessage === true;
  const postInfoChat = opts.postInfoChat !== false;
  const out = {
    selfActivatedNew: false,
    createdTargetApplied: false,
    targetActorsForMessage: /** @type {foundry.documents.Actor[]} */ ([]),
    itemNameForBook: "",
    hpAborted: false
  };
  if (!item || (item.type !== "power" && item.type !== "combo" && item.type !== "psionic")) return out;
  const cut = String(item.name ?? "").split("|")[0]?.trim() || String(item.name ?? "").trim() || "";
  out.itemNameForBook = foundry.utils.escapeHTML(cut);

  const patch = {};
  if (item.type === "power" || item.type === "psionic") {
    const tracks =
      typeof window.DX3rdItemUtils?.itemUsedResetTracksUses === "function"
        ? window.DX3rdItemUtils.itemUsedResetTracksUses(item.system?.used?.reset)
        : (() => {
            const r = String(item.system?.used?.reset ?? "").trim();
            return r !== "" && r !== "-";
          })();
    if (tracks) {
      const prev = Math.trunc(Number(item.system?.used?.state ?? 0) || 0);
      patch["system.used.state"] = prev + 1;
    }
  }
  const rt =
    typeof window.DX3rdItemUtils?.itemEffectRunTimingForRules === "function"
      ? window.DX3rdItemUtils.itemEffectRunTimingForRules(item)
      : String(item.system?.runTiming ?? "").trim();
  const targetRt =
    typeof window.DX3rdItemUtils?.targetAppliedRunTimingForRules === "function"
      ? window.DX3rdItemUtils.targetAppliedRunTimingForRules(item)
      : String(item.system?.targetApplied?.runTiming ?? "").trim();
  const disable = String(item.system?.disable ?? "").trim();
  const broken = item.system?.broken === true;
  const ta = item.system?.targetApplied ?? {};
  const taDisable = String(ta.disable ?? "").trim();
  const taCheck = ta.check === true;
  const optDisable = disable !== "";
  const taHasDisable = taDisable !== "";
  const explicitTargetIds = Array.isArray(opts.targetActorIds)
    ? opts.targetActorIds.map((id) => String(id ?? "").trim()).filter(Boolean)
    : [];
  const targets = explicitTargetIds.length
    ? explicitTargetIds.map((id) => game.actors?.get?.(id)).filter(Boolean)
    : [...(game.user?.targets ?? [])].map((t) => t?.actor).filter(Boolean);
  const hasAppliedFn = window.DX3rdTargetApplied?.hasAppliedFromSourceOnActor;
  const hasOnAnyTarget =
    targets.length > 0 && typeof hasAppliedFn === "function" && targets.some((t) => hasAppliedFn(t, item));
  const pairRules = optDisable && taHasDisable && rt === "immediate" && targetRt === "immediate" && !broken;

  let setSelfActive = false;
  let runTargetDelivery = false;
  /** @type {{ forceTarget?: boolean }} */
  const targetDeliveryOpts = {};

  if (!broken) {
    if (pairRules) {
      if (taCheck) {
        setSelfActive = false;
        runTargetDelivery = targets.length > 0;
      } else if (!hasOnAnyTarget) {
        setSelfActive = optDisable;
        runTargetDelivery = false;
      } else {
        setSelfActive = optDisable;
        runTargetDelivery = targets.length > 0;
        targetDeliveryOpts.forceTarget = true;
      }
    } else {
      setSelfActive = rt === "immediate" && optDisable;
      runTargetDelivery = targetRt === "immediate" && taCheck && targets.length > 0;
    }
  }

  const wasSelfActive = item.system?.active?.state === true;

  if (applyCost && typeof window.DX3rdActorUtils?.dx3rdApplyItemCost === "function") {
    try {
      const res = await window.DX3rdActorUtils.dx3rdApplyItemCost(actor, item, {
        postInfoChat
      });
      if (res && res.ok === false) {
        out.hpAborted = true;
        return out;
      }
    } catch (e) {
      console.warn("dx3rd-fvtt | power(no roll) use action costs failed", e);
      out.hpAborted = true;
      return out;
    }
  }
  if (setSelfActive) patch["system.active.state"] = true;
  if (Object.keys(patch).length > 0) {
    await item.update(patch);
  }
  if (setSelfActive && typeof window.DX3rdActorUtils?.refreshSelfRollSnapshotApplied === "function") {
    await window.DX3rdActorUtils.refreshSelfRollSnapshotApplied(item, {
      comboBatchToken: String(opts.selfRollBatchToken ?? "").trim()
    });
  }

  let createdTargetApplied = false;
  /** @type {foundry.documents.Actor[]} */
  let targetActorsForMessage = [];
  if (runTargetDelivery) {
    try {
      const fn = window.DX3rdTargetApplied?.requestCreateAppliedItemsForTargets;
      if (typeof fn === "function") {
        const delivered = await fn(item, targets, {
          ...targetDeliveryOpts,
          batchToken: String(opts.targetBatchToken ?? "").trim(),
          runTiming: "immediate"
        });
        if (delivered === true) {
          createdTargetApplied = true;
          targetActorsForMessage = targets;
        }
      }
    } catch (e) {
      console.warn("dx3rd-fvtt | power(no roll) targetApplied request failed", e);
    }
  }

  out.createdTargetApplied = createdTargetApplied;
  out.targetActorsForMessage = targetActorsForMessage;
  out.selfActivatedNew = Boolean(setSelfActive && !wasSelfActive);

  if (postSystemMessage && createdTargetApplied) {
    const systemChat = window.DX3rdSystemChat;
    if (systemChat?.post && typeof systemChat.post === "function") {
      const fmt = systemChat.formatItemEffectRecipientNamesHtml;
      const itemName = out.itemNameForBook;
      const kindKey =
        item.type === "combo"
          ? "DX3rd.Items.Combo"
          : item.type === "psionic"
            ? "DX3rd.Items.Psionic"
            : "DX3rd.Items.Power";
      const kind = foundry.utils.escapeHTML(game.i18n.localize(kindKey));
      const fmtKey = "Chat.ItemEffectAppliedSystemBook";
      if (targetActorsForMessage.length) {
        const targetHtml =
          typeof fmt === "function"
            ? fmt(actor, false, targetActorsForMessage)
            : targetActorsForMessage.map((t) => foundry.utils.escapeHTML(String(t?.name ?? ""))).join(", ");
        // 포트레잇: 타겟(첫 번째) 액터
        const portraitActor = targetActorsForMessage[0] ?? actor;
        await systemChat.post(game.i18n.format(fmtKey, { actor: targetHtml, kind, item: itemName }), { actor: portraitActor });
      }
    }
  }

  await window.DX3rdComboUtils?.runExecutionExtensionsForTiming?.(actor, item, "immediate", {
    targetActors: targets,
    useId: String(opts.useId ?? "").trim()
  });

  try {
    if (window.DX3rdItemMacros?.runForItem) {
      await window.DX3rdItemMacros.runForItem(actor, item, "immediate");
    }
  } catch (e) {
    console.warn("dx3rd-fvtt | item macro (immediate, power no-roll) failed", e);
  }

  return out;
}

/**
 * 콤보/이펙트/사이오닉 채팅 — 기능(스킬) 판정 다이얼로그 호출.
 * @param {JQuery.TriggeredEvent} ev
 * @param {"combo"|"power"|"psionic"} expectedType
 */
async function onDx3rdChatSkillItemUseClick(ev, expectedType) {
  const btn = ev.currentTarget;
  if (!(btn instanceof HTMLElement)) return;
  const actorId = btn.getAttribute("data-actor-id")?.trim();
  const itemId = btn.getAttribute("data-item-id")?.trim();
  if (!actorId || !itemId) return;
  ev.preventDefault();
  ev.stopPropagation();

  const actor = game.actors.get(actorId);
  if (!actor) {
    ui.notifications?.warn?.(game.i18n.localize("DX3rd.Error.ItemChatActorOrItemMissing"));
    return;
  }
  if (!actor.isOwner && !game.user.isGM) {
    ui.notifications?.warn?.(game.i18n.localize("DX3rd.Error.ItemChatNoPermission"));
    return;
  }
  const item = actor.items.get(itemId);
  if (!item || item.type !== expectedType) {
    ui.notifications?.warn?.(game.i18n.localize("DX3rd.Error.ItemChatActorOrItemMissing"));
    return;
  }

  /**
   * 제한(`system.limit`) 해석
   * - `80%` → 침식률 80 이상일 때만 사용 가능
   * - `100%↓` → 침식률 100 미만일 때만 사용 가능
   * @param {string} raw
   * @returns {{ mode: "min"|"maxExclusive", n: number }|null}
   */
  const parseEncroachLimit = (raw) => {
    const s = String(raw ?? "").trim();
    if (!s || s === "-" ) return null;
    const compact = s.replace(/\s+/g, "");
    const m = compact.match(/^(\d+)%([↓])?$/u);
    if (!m) return null;
    const n = Math.trunc(Number(m[1]));
    if (!Number.isFinite(n)) return null;
    const down = Boolean(m[2]);
    return down ? { mode: "maxExclusive", n } : { mode: "min", n };
  };

  const limitRaw = String(item.system?.limit ?? "").trim();
  const rule = parseEncroachLimit(limitRaw);
  if (rule) {
    const encRaw = Number(actor.system?.attributes?.encroachment?.value);
    const enc = Number.isFinite(encRaw) ? Math.trunc(encRaw) : 0;
    const ok = rule.mode === "min" ? enc >= rule.n : enc < rule.n;
    if (!ok) {
      const kindKey =
        item.type === "combo"
          ? "DX3rd.Items.Combo"
          : item.type === "power"
            ? "DX3rd.Items.Power"
            : item.type === "psionic"
              ? "DX3rd.Items.Psionic"
              : "DX3rd.Items.Item";
      const kind = game.i18n.localize(kindKey);
      const nameEsc = foundry.utils.escapeHTML(splitDx3rdItemNameRuby(String(item.name ?? "")).base || "");
      const infoChat = window.DX3rdInfoChat;
      const bracket = expectedType === "combo" || expectedType === "power" || expectedType === "psionic" ? "book" : "angle";
      const key = bracket === "book" ? "Chat.ItemUseFailLimitBook" : "Chat.ItemUseFailLimitAngle";
      const line = game.i18n.format(key, { kind, name: nameEsc, limit: foundry.utils.escapeHTML(limitRaw || "-") });
      if (infoChat?.post && typeof infoChat.post === "function") await infoChat.post(actor, line, { variant: "error" });
      else ui.notifications?.warn?.(line);
      return;
    }
  }

  if (expectedType === "combo" && typeof window.DX3rdComboUtils?.validateComboForUse === "function") {
    const v = window.DX3rdComboUtils.validateComboForUse(actor, item);
    if (!v || v.ok !== true) {
      const key = v?.notifyKey ?? "DX3rd.Combo.ErrorInvalid";
      ui.notifications?.info?.(game.i18n.localize(key));
      return;
    }
  }

  // 이펙트(파워): rollType이 '-'(저장값은 빈 문자열)면 판정 없이 비용 처리 + 즉시 적용/전달 + 확장 실행
  if (expectedType === "power" && String(item.system?.rollType ?? "").trim() === "") {
    const r = await dx3rdRunPowerItemNoRollFromChat(actor, item, {
      applyCost: true,
      postSystemMessage: true,
      postInfoChat: true
    });
    if (r.hpAborted) return;
    return;
  }

  // 사이오닉: 파워와 동일 스키마 — 무판정이면 채팅에서도 즉시 적용·대상·확장(기존엔 분기 없이 다이얼로그만 감)
  if (expectedType === "psionic" && String(item.system?.rollType ?? "").trim() === "") {
    const r = await dx3rdRunPowerItemNoRollFromChat(actor, item, {
      applyCost: true,
      postSystemMessage: true,
      postInfoChat: true
    });
    if (r.hpAborted) return;
    return;
  }

  // 콤보: rollType 없음 — 콤보 비용 1회 + 멤버 파워별(used·즉시/대상/확장) 후 시스템 메시지《》 규칙
  if (expectedType === "combo" && String(item.system?.rollType ?? "").trim() === "") {
    const C = window.DX3rdComboUtils;
    if (typeof C?.getComboMemberPowerIds !== "function") return;
    if (typeof window.DX3rdActorUtils?.dx3rdApplyItemCost === "function") {
      try {
        const res = await window.DX3rdActorUtils.dx3rdApplyItemCost(actor, item, { postInfoChat: true });
        if (res?.ok === false) return;
      } catch (e) {
        console.warn("dx3rd-fvtt | combo(no roll) apply item cost failed", e);
        return;
      }
    }
    const ids = C.getComboMemberPowerIds(item);
    const useId = foundry.utils.randomID();
    const targetActorIds = [...new Set(
      [...(game.user?.targets ?? [])].map((t) => String(t?.actor?.id ?? "").trim()).filter(Boolean)
    )];
    const comboTargetBatchToken =
      window.DX3rdTargetApplied?.beginComboTargetAppliedBatch?.(item, "immediate") ?? "";
    const comboSelfRollBatchToken =
      window.DX3rdActorUtils?.beginComboSelfRollSnapshotBatch?.(item, "immediate") ?? "";
    /** @type {string[]} 새로 활성화(self)된 파워 이름(escapeHTML 완료) 목록 */
    const activatedPowerNamesForSelf = [];
    let anyTarget = false;
    /** @type {foundry.documents.Actor[]} */
    const unionTargets = [];
    let targetBookNameEsc = "";
    let comboNoRollSucceeded = false;
    try {
      for (const pid of ids) {
        const p = actor.items.get(pid);
        if (!p || p.type !== "power") continue;
        const r = await dx3rdRunPowerItemNoRollFromChat(actor, p, {
          applyCost: false,
          postSystemMessage: false,
          postInfoChat: false,
          useId,
          targetActorIds,
          targetBatchToken: comboTargetBatchToken,
          selfRollBatchToken: comboSelfRollBatchToken
        });
        if (r.selfActivatedNew) activatedPowerNamesForSelf.push(r.itemNameForBook);
        if (r.createdTargetApplied && r.targetActorsForMessage.length) {
          anyTarget = true;
          targetBookNameEsc = r.itemNameForBook;
          for (const a of r.targetActorsForMessage) if (a && !unionTargets.includes(a)) unionTargets.push(a);
        }
      }
      const comboSelf = await dx3rdRunPowerItemNoRollFromChat(actor, item, {
        applyCost: false,
        postSystemMessage: false,
        postInfoChat: false,
        useId,
        targetActorIds,
        targetBatchToken: comboTargetBatchToken,
        selfRollBatchToken: comboSelfRollBatchToken
      });
      if (comboSelf.createdTargetApplied && comboSelf.targetActorsForMessage.length) {
        anyTarget = true;
        targetBookNameEsc = foundry.utils.escapeHTML(
          String(item.name ?? "").split("|")[0]?.trim() || String(item.name ?? "").trim() || ""
        );
        for (const a of comboSelf.targetActorsForMessage) if (a && !unionTargets.includes(a)) unionTargets.push(a);
      }
      if (comboTargetBatchToken) {
        await window.DX3rdTargetApplied?.flushComboTargetAppliedBatch?.(comboTargetBatchToken);
      }
      if (comboSelfRollBatchToken) {
        await window.DX3rdActorUtils?.flushComboSelfRollSnapshotBatch?.(comboSelfRollBatchToken);
      }
      comboNoRollSucceeded = true;
    } catch (e) {
      console.warn("dx3rd-fvtt | combo(no roll) immediate execution failed", e);
    } finally {
      if (!comboNoRollSucceeded) {
        window.DX3rdTargetApplied?.cancelComboTargetAppliedBatch?.(comboTargetBatchToken);
        window.DX3rdActorUtils?.cancelComboSelfRollSnapshotBatch?.(comboSelfRollBatchToken);
      }
    }
    const systemChat = window.DX3rdSystemChat;
    if (
      anyTarget &&
      unionTargets.length &&
      systemChat?.post &&
      typeof systemChat.post === "function"
    ) {
      const cut =
        String(item.name ?? "").split("|")[0]?.trim() || String(item.name ?? "").trim() || "";
      const comboNameEsc = foundry.utils.escapeHTML(cut);
      const kindCombo = foundry.utils.escapeHTML(game.i18n.localize("DX3rd.Items.Combo"));
      const kindPower = foundry.utils.escapeHTML(game.i18n.localize("DX3rd.Items.Power"));
      const fmt = systemChat.formatItemEffectRecipientNamesHtml;
      const fmtKey = "Chat.ItemEffectAppliedSystemBook";
      // 대상: 콤보 멤버가 2개 이상이면 콤보명, 1개면 파워명
      const bookKind = ids.length >= 2 ? kindCombo : kindPower;
      const bookItem = ids.length >= 2 ? comboNameEsc : targetBookNameEsc;
      const targetHtml =
        typeof fmt === "function"
          ? fmt(actor, false, unionTargets)
          : unionTargets.map((t) => foundry.utils.escapeHTML(String(t?.name ?? ""))).join(", ");
      // 포트레잇: 타겟(첫 번째) 액터
      const portraitActor = unionTargets[0] ?? actor;
      await systemChat.post(
        game.i18n.format(fmtKey, { actor: targetHtml, kind: bookKind, item: bookItem }),
        { actor: portraitActor }
      );
    }
    return;
  }

  let effectiveSkillKey = String(item.system?.skill ?? "").trim();
  if (!effectiveSkillKey) {
    ui.notifications?.warn?.(game.i18n.localize("DX3rd.Error.ItemChatNoSkill"));
    return;
  }

  let skillBaseAbilityId = "";
  let pendingAbilityReferPick = "";

  // 판정이 있는 이펙트/사이오닉의 기능이 신드롬·효과참조인 경우,
  // 실제 판정에 사용할 능력치 또는 기능을 먼저 선택한다.
  // 선택한 기능은 선택한 능력치를 베이스로 판정할 수 있도록 콤보 효과참조와 동일하게 처리한다.
  if (item.type === "power" || item.type === "psionic") {
    const needsRollBasisPick = effectiveSkillKey === "syndrome" || effectiveSkillKey === "refer";
    if (needsRollBasisPick) {
      const pickDlg = window.DX3rdEffectReferPickDialog;
      const pick =
        typeof pickDlg?.pickRollBasis === "function"
          ? pickDlg.pickRollBasis
          : pickDlg?.pickComboEffectRefer;
      if (typeof pick !== "function") {
        ui.notifications?.error?.(game.i18n.localize("DX3rd.Error.EffectReferPickDialogUnavailable"));
        return;
      }
      try {
        const r = await pick(actor, { needSkill: true, needAbility: true });
        if (!r) return;
        const abilityId = String(r.abilityId ?? "").trim();
        const skillKey = String(r.skillKey ?? "").trim();
        if (!abilityId) return;

        if (skillKey) {
          effectiveSkillKey = skillKey;
          skillBaseAbilityId = abilityId;
        } else {
          effectiveSkillKey = abilityId;
        }
      } catch (e) {
        console.warn("dx3rd-fvtt | power/psionic roll-basis pick failed", e);
        return;
      }
    }
  }

  if (item.type === "combo") {
    const abilityRaw = String(item.system?.ability ?? "").trim();
    const pickDlg = window.DX3rdEffectReferPickDialog;
    const skRef = effectiveSkillKey === "refer";
    const abRef = abilityRaw === "refer";
    const abCore = ["body", "sense", "mind", "social"].includes(abilityRaw);
    const needsPick = (skRef && abRef) || (skRef && abCore) || (!skRef && abRef);
    if (needsPick) {
      if (typeof pickDlg?.pickComboEffectRefer !== "function") {
        ui.notifications?.error?.(game.i18n.localize("DX3rd.Error.EffectReferPickDialogUnavailable"));
        return;
      }
      try {
        const r = await pickDlg.pickComboEffectRefer(actor, {
          needSkill: skRef,
          needAbility: abRef
        });
        if (!r) return;
        if (skRef && abRef) {
          const ab = String(r.abilityId ?? "").trim();
          if (!ab) return;
          const sk = String(r.skillKey ?? "").trim();
          if (sk) {
            effectiveSkillKey = sk;
            skillBaseAbilityId = ab;
          } else {
            effectiveSkillKey = ab;
          }
        } else if (skRef) {
          const sk = String(r.skillKey ?? "").trim();
          if (!sk) return;
          effectiveSkillKey = sk;
        } else if (abRef) {
          const ab = String(r.abilityId ?? "").trim();
          if (!ab) return;
          pendingAbilityReferPick = ab;
        }
      } catch (e) {
        console.warn("dx3rd-fvtt | combo effect-refer pick failed", e);
        return;
      }
    }
    if (abCore) skillBaseAbilityId = abilityRaw;
  }

  // 이펙트/콤보/사이오닉의 "기능"은 스킬뿐 아니라 능력치(육체/감각/정신/사회)도 지정될 수 있다.
  // RollTypeSelectDialog는 kind(ability/skill)로 row lookup을 분기하므로, 여기서 능력치면 kind를 바꿔서 연다.
  let resolvedKind = "skill";
  let resolvedId = effectiveSkillKey;
  try {
    const au = window.DX3rdActorUtils;
    const abilityLabelKeys = au?.DX3RD_ABILITY_LABEL_KEYS;
    if (abilityLabelKeys && typeof abilityLabelKeys === "object") {
      for (const [abilityId, labelKey] of Object.entries(abilityLabelKeys)) {
        if (!abilityId) continue;
        if (effectiveSkillKey === abilityId) {
          resolvedKind = "ability";
          resolvedId = abilityId;
          break;
        }
        const lab = labelKey ? game.i18n.localize(String(labelKey)) : "";
        if (lab && effectiveSkillKey === lab) {
          resolvedKind = "ability";
          resolvedId = abilityId;
          break;
        }
      }
    }
  } catch (_e) {
    /* ignore */
  }

  if (item.type === "combo" && pendingAbilityReferPick) {
    if (resolvedKind === "skill") {
      skillBaseAbilityId = pendingAbilityReferPick;
    } else if (resolvedKind === "ability") {
      resolvedId = pendingAbilityReferPick;
    }
  }

  const akRaw = String(item.system?.attackType ?? "").trim();
  const attackKind = akRaw === "melee" || akRaw === "ranged" ? akRaw : undefined;
  const rtRaw = String(item.system?.rollType ?? "").trim();
  const fixedRollType =
    (item.type === "combo" || item.type === "power" || item.type === "psionic") &&
    (rtRaw === "major" || rtRaw === "reaction" || rtRaw === "dodge")
      ? rtRaw
      : undefined;

  // weaponSlot: 공격 판정 시 지정된 무기/비클을 자동으로 resolve (복수 허용)
  /** @type {string[]} */
  let resolvedWeaponItemIds = [];
  if (attackKind && item.system?.weaponSlot?.enabled) {
    const slotIds = Array.isArray(item.system.weaponSlot.weaponItemIds)
      ? item.system.weaponSlot.weaponItemIds
      : [];

    /** @param {foundry.documents.Item} w */
    const isSlotExhausted = (w) => {
      if (!w) return true;
      if (w.system?.broken) return true;
      const u = w.system?.used;
      if (!u || typeof u !== "object") return false;
      const useTracked =
        typeof window.DX3rdItemUtils?.itemUsedResetTracksUses === "function"
          ? window.DX3rdItemUtils.itemUsedResetTracksUses(u.reset)
          : (() => {
              const r = String(u.reset ?? "").trim();
              return r !== "" && r !== "-";
            })();
      const state = Math.trunc(Number(u.state) || 0);
      const dm = u.displayMax;
      const maxN = Number.isFinite(Number(dm)) ? Number(dm) : Number(u.max) || 0;
      const useExhausted = useTracked && maxN > 0 && state >= maxN;
      const attackTracked =
        typeof window.DX3rdItemUtils?.itemUsedResetTracksUses === "function"
          ? window.DX3rdItemUtils.itemUsedResetTracksUses(u.attackReset)
          : (() => {
              const ar = String(u.attackReset ?? "").trim();
              return ar !== "" && ar !== "-";
            })();
      const attackState = Math.trunc(Number(u.attackState) || 0);
      const adm = u.attackDisplayMax;
      const attackMaxN = Number.isFinite(Number(adm)) ? Number(adm) : Number(u.attackMax) || 0;
      const attackExhausted = attackTracked && attackMaxN > 0 && attackState >= attackMaxN;
      // 무기·비클: 공격 횟수를 추적하면 attackState를 SSOT로, 아니면 일반 사용 횟수 소진을 사용한다.
      return attackTracked ? attackExhausted : useExhausted;
    };

    // 슬롯의 소진·파괴되지 않은 무기/비클을 모두 수집
    const validWeapons = [];
    for (const wId of slotIds) {
      const wItem = actor.items?.get?.(wId);
      if (!wItem || (wItem.type !== "weapon" && wItem.type !== "vehicle")) continue;
      if (!isSlotExhausted(wItem)) validWeapons.push(wItem);
    }

    if (validWeapons.length > 0) {
      resolvedWeaponItemIds = validWeapons.map((w) => w.id);
    } else {
      // 소진·파괴 또는 추가된 무기 없음 → 다이얼로그로 선택(복수)
      const selectedItems = await new Promise((resolve) => {
        window.DX3rdEquipmentUpdateDialog?.openForWeaponOrVehicle(actor, (items) => {
          resolve(Array.isArray(items) ? items.filter(Boolean) : []);
        });
      });
      if (!selectedItems.length) return; // 취소(빈 배열)
      resolvedWeaponItemIds = selectedItems.map((i) => i.id);
    }
  }

  const useId = foundry.utils.randomID();
  const targetActorIds = [...new Set(
    [...(game.user?.targets ?? [])].map((t) => String(t?.actor?.id ?? "").trim()).filter(Boolean)
  )];
  const comboImmediateSelfBatchToken =
    item.type === "combo"
      ? window.DX3rdActorUtils?.beginComboSelfRollSnapshotBatch?.(item, "immediate") ?? ""
      : "";
  /** @type {string[]} 이번 판정 준비 중 새로 활성화한 item id. 취소/비용 실패 시 원복한다. */
  const preActivatedItemIds = [];
  const rollbackPreparedRollUse = async () => {
    for (const iid of preActivatedItemIds) {
      const it = actor.items?.get?.(iid);
      if (!it || it.system?.active?.state !== true) continue;
      try {
        await it.update({ "system.active.state": false });
        await window.DX3rdActorUtils?.refreshSelfRollSnapshotApplied?.(it);
      } catch (e) {
        console.warn("dx3rd-fvtt | prepared roll use rollback failed", e);
      }
    }
    if (comboImmediateSelfBatchToken) {
      window.DX3rdActorUtils?.cancelComboSelfRollSnapshotBatch?.(comboImmediateSelfBatchToken);
    }
  };

  // 즉시(immediate) 실행 타이밍 + 해제 타이밍 있는 이펙트/콤보/사이오닉:
  // rollType이 설정된 경우 no-roll 분기를 통과하지 않아 active.state가 켜지지 않음.
  // 판정 다이얼로그를 열기 전에 active.state=true로 설정해야 액터 파생 데이터에 보정치가 반영됨.
  // 해제는 판정 후 runSheetRollDisableHookForActor → DX3rdDisableHooks.runForActor 가 담당.
  const _setActiveIfImmediate = async (target) => {
    if (
      !target.system?.broken &&
      String(target.system?.disable ?? "").trim() !== "" &&
      target.system?.active?.state !== true
    ) {
      const rt =
        typeof window.DX3rdItemUtils?.itemEffectRunTimingForRules === "function"
          ? window.DX3rdItemUtils.itemEffectRunTimingForRules(target)
          : String(target.system?.runTiming ?? "").trim();
      if (rt === "immediate") {
        try {
          await target.update({ "system.active.state": true });
          if (typeof window.DX3rdActorUtils?.refreshSelfRollSnapshotApplied === "function") {
            await window.DX3rdActorUtils.refreshSelfRollSnapshotApplied(target, {
              comboBatchToken: comboImmediateSelfBatchToken
            });
          }
          return true;
        } catch (e) {
          console.warn("dx3rd-fvtt | pre-roll active.state set failed", e);
        }
      }
    }
    return false;
  };

  if (await _setActiveIfImmediate(item)) preActivatedItemIds.push(item.id);

  // 콤보: 멤버 파워도 동일하게 처리(판정 전 즉시 효과 반영)
  if (item.type === "combo") {
    const C = window.DX3rdComboUtils;
    if (C?.getComboMemberPowerIds) {
      for (const pid of C.getComboMemberPowerIds(item)) {
        const p = actor.items?.get?.(pid);
        if (p?.type === "power" && await _setActiveIfImmediate(p)) preActivatedItemIds.push(p.id);
      }
    }
  }

  // 콤보 + 고정 명중: 판정 타입 다이얼로그 없이 메이저 판정과 동일하게 즉시 처리 (명중 달성치는 롤 분기에서 고정값 사용)
  if (item.type === "combo" && attackKind) {
    window.DX3rdItemUtils?.ensureComboSystemDefaults?.(item.system, item);
    const cs = item.system ?? {};
    if (cs.fixedHit === true) {
      const ach = Math.trunc(Number(cs.fixedHitAchievement ?? 0));
      const at = String(cs.attackType ?? "").trim();
      if (at === attackKind && Number.isFinite(ach) && ach >= 1) {
        if (typeof window.DX3rdClientCanvas?.selectTokenForActorOnScene === "function") {
          window.DX3rdClientCanvas.selectTokenForActorOnScene(actor);
        }
        Hooks.callAll("dx3rdRollTypeSelected", actor, {
          kind: resolvedKind,
          id: resolvedId,
          rollType: "major",
          adjustDice: 0,
          adjustCritical: 0,
          adjustModify: 0,
          difficulty: String(item.system?.difficulty ?? "").trim(),
          attackKind,
          weaponItemIds: resolvedWeaponItemIds,
          ...(resolvedWeaponItemIds.length > 0 ? { weaponItemId: resolvedWeaponItemIds[0] } : {}),
          sourceItemId: item.id,
          useId,
          targetActorIds,
          preActivatedItemIds,
          comboSelfRollBatchToken: comboImmediateSelfBatchToken,
          ...(skillBaseAbilityId && resolvedKind === "skill" ? { skillBaseAbilityId } : {})
        });
        return;
      }
    }
  }

  const openDlg = window.DX3rdRollTypeSelectDialog?.open;
  if (typeof openDlg !== "function") {
    ui.notifications?.error?.(game.i18n.localize("DX3rd.Error.RollTypeDialogUnavailable"));
    await rollbackPreparedRollUse();
    return;
  }

  const picked = await openDlg(actor, {
    kind: resolvedKind,
    id: resolvedId,
    ...(fixedRollType ? { fixedRollType } : {}),
    ...(attackKind ? { attackKind } : {}),
    weaponItemIds: resolvedWeaponItemIds,
    ...(resolvedWeaponItemIds.length > 0 ? { weaponItemId: resolvedWeaponItemIds[0] } : {}),
    sourceItemId: item.id,
    useId,
    targetActorIds,
    preActivatedItemIds,
    comboSelfRollBatchToken: comboImmediateSelfBatchToken,
    defaultDifficulty: String(item.system?.difficulty ?? "").trim(),
    ...(skillBaseAbilityId && resolvedKind === "skill" ? { skillBaseAbilityId } : {})
  });
  if (!picked) {
    await rollbackPreparedRollUse();
  }
}

/**
 * 비클 채팅 — 백병 공격(항상) 판정 다이얼로그.
 * @param {JQuery.TriggeredEvent} ev
 */
async function onDx3rdChatVehicleAttackClick(ev) {
  const btn = ev.currentTarget;
  if (!(btn instanceof HTMLElement)) return;
  const actorId = btn.getAttribute("data-actor-id")?.trim();
  const itemId = btn.getAttribute("data-item-id")?.trim();
  if (!actorId || !itemId) return;
  ev.preventDefault();
  ev.stopPropagation();

  const actor = game.actors.get(actorId);
  if (!actor) {
    ui.notifications?.warn?.(game.i18n.localize("DX3rd.Error.ItemChatActorOrItemMissing"));
    return;
  }
  if (!actor.isOwner && !game.user.isGM) {
    ui.notifications?.warn?.(game.i18n.localize("DX3rd.Error.ItemChatNoPermission"));
    return;
  }
  const item = actor.items.get(itemId);
  if (!item || item.type !== "vehicle") {
    ui.notifications?.warn?.(game.i18n.localize("DX3rd.Error.ItemChatActorOrItemMissing"));
    return;
  }

  const skillKey = String(item.system?.skill ?? "").trim();
  if (!skillKey) {
    ui.notifications?.warn?.(game.i18n.localize("DX3rd.Error.ItemChatNoSkill"));
    return;
  }

  const openDlg = window.DX3rdRollTypeSelectDialog?.open;
  if (typeof openDlg !== "function") {
    ui.notifications?.error?.(game.i18n.localize("DX3rd.Error.RollTypeDialogUnavailable"));
    return;
  }

  await openDlg(actor, {
    kind: "skill",
    id: skillKey,
    majorOnly: true,
    defaultDifficulty: game.i18n.localize("DX3rd.CommonData.Difficultycompetition"),
    attackKind: "melee",
    weaponItemId: item.id
  });
}

/**
 * 마도서 수록 술식 선택 후 임시 술식 취득(판정 없음).
 * @param {Actor} actor
 * @param {Item} item grimoire
 */
async function dx3rdGrimoireOpenAcquireSpellSelect(actor, item) {
  const uuids = item.system?.spellUuids;
  const list = Array.isArray(uuids) ? uuids.map((u) => String(u ?? "").trim()).filter(Boolean) : [];
  if (!list.length) {
    ui.notifications?.warn?.(game.i18n.localize("DX3rd.Items.GrimoireSpellLinkedEmpty"));
    return;
  }

  const rows = list
    .map((uuid) => {
      let doc;
      try {
        doc = foundry.utils.fromUuidSync(uuid);
      } catch {
        doc = null;
      }
      if (!doc || doc.type !== "spell") return null;
      const name = String(doc.name ?? "").trim();
      if (!name) return null;
      const system = foundry.utils.duplicate(doc.system ?? {});
      window.DX3rdItemUtils?.ensureSpellSystemDefaults?.(system, doc);
      return {
        uuid,
        name,
        img: String(doc.img ?? "").trim(),
        system
      };
    })
    .filter(Boolean);

  if (!rows.length) {
    ui.notifications?.warn?.(game.i18n.localize("DX3rd.Items.GrimoireSpellLinkedEmpty"));
    return;
  }

  const pickDlg = window.DX3rdGrimoireSpellSelectDialog;
  if (!pickDlg || typeof pickDlg.wait !== "function") {
    ui.notifications?.error?.(game.i18n.localize("DX3rd.Error.GrimoireSpellSelectDialogUnavailable"));
    return;
  }

  const learnedNames = actor.items
    .filter((it) => it?.type === "spell")
    .map((it) => String(it?.name ?? "").trim())
    .filter(Boolean);

  const picked = await pickDlg.wait(rows, { learnedNames });
  if (!picked) return;

  let spellDoc;
  try {
    spellDoc = foundry.utils.fromUuidSync(picked);
  } catch {
    spellDoc = null;
  }
  if (!spellDoc || spellDoc.type !== "spell") return;

  const obj = spellDoc.toObject();
  delete obj._id;
  obj.system = obj.system ?? {};
  obj.system.temporary = true;
  await actor.createEmbeddedDocuments("Item", [obj]);

  const infoChat = window.DX3rdInfoChat;
  if (infoChat?.post && typeof infoChat.post === "function") {
    const line = game.i18n.format("Dialogs.GrimoireUse.ChatSpellLearned", {
      spell: String(spellDoc?.name ?? "").trim() || ""
    });
    await infoChat.post(actor, line);
  }
}

/**
 * 마도서 채팅 — 해독(판정 없이 수록 술식 취득 선택).
 * @param {JQuery.TriggeredEvent} ev
 */
async function onDx3rdChatGrimoireUseClick(ev) {
  const btn = ev.currentTarget;
  if (!(btn instanceof HTMLElement)) return;
  const actorId = btn.getAttribute("data-actor-id")?.trim();
  const itemId = btn.getAttribute("data-item-id")?.trim();
  if (!actorId || !itemId) return;
  ev.preventDefault();
  ev.stopPropagation();

  const actor = game.actors.get(actorId);
  if (!actor) {
    ui.notifications?.warn?.(game.i18n.localize("DX3rd.Error.ItemChatActorOrItemMissing"));
    return;
  }
  if (!actor.isOwner && !game.user.isGM) {
    ui.notifications?.warn?.(game.i18n.localize("DX3rd.Error.ItemChatNoPermission"));
    return;
  }
  const item = actor.items.get(itemId);
  if (!item || item.type !== "grimoire") {
    ui.notifications?.warn?.(game.i18n.localize("DX3rd.Error.ItemChatActorOrItemMissing"));
    return;
  }

  try {
    await dx3rdGrimoireOpenAcquireSpellSelect(actor, item);
  } catch (e) {
    console.error(e);
  }
}

/**
 * 커넥션/일회용/무기/방어구/비클/기타 채팅 — 아이템 사용(사용 횟수 +1).
 * @param {JQuery.TriggeredEvent} ev
 */
async function onDx3rdChatItemUseClick(ev) {
  const btn = ev.currentTarget;
  if (!(btn instanceof HTMLElement)) return;
  const actorId = btn.getAttribute("data-actor-id")?.trim();
  const itemId = btn.getAttribute("data-item-id")?.trim();
  if (!actorId || !itemId) return;
  ev.preventDefault();
  ev.stopPropagation();

  const actor = game.actors.get(actorId);
  if (!actor) {
    ui.notifications?.warn?.(game.i18n.localize("DX3rd.Error.ItemChatActorOrItemMissing"));
    return;
  }
  if (!actor.isOwner && !game.user.isGM) {
    ui.notifications?.warn?.(game.i18n.localize("DX3rd.Error.ItemChatNoPermission"));
    return;
  }
  const item = actor.items.get(itemId);
  if (!item) {
    ui.notifications?.warn?.(game.i18n.localize("DX3rd.Error.ItemChatActorOrItemMissing"));
    return;
  }
  const type = String(item.type ?? "").trim();
  const always = type === "connection" || type === "expendable" || type === "etc";
  const weaponLike = type === "weapon" || type === "vehicle" || type === "protect";
  const hasImmediateHpExt =
    weaponLike &&
    typeof window.DX3rdSharedItem?.itemHasExtensionHpDamageRowWithTiming === "function" &&
    window.DX3rdSharedItem.itemHasExtensionHpDamageRowWithTiming(item, "immediate");
  const hasManualWeaponMacro =
    (type === "weapon" || type === "vehicle") && String(item.system?.macro ?? "").trim() !== "";
  const allowed =
    always || (weaponLike && (item.system?.option?.state === true || hasImmediateHpExt || hasManualWeaponMacro));
  if (!allowed) return;

  const patch = {};
  const u = item.system?.used;
  const useTracked =
    typeof window.DX3rdItemUtils?.itemUsedResetTracksUses === "function"
      ? window.DX3rdItemUtils.itemUsedResetTracksUses(u?.reset)
      : (() => {
          const r = String(u?.reset ?? "").trim();
          return r !== "" && r !== "-";
        })();
  if (useTracked) {
    const prev = Math.trunc(Number(u?.state ?? 0) || 0);
    patch["system.used.state"] = prev + 1;
  }
  /** 실행 타이밍: `item.js`의 `itemEffectRunTimingForRules`와 동일(커넥션·일회용·기타는 항상 즉시, 무장·방어·비클은 효과 사용+빈 값이면 즉시). */
  const rt =
    typeof window.DX3rdItemUtils?.itemEffectRunTimingForRules === "function"
      ? window.DX3rdItemUtils.itemEffectRunTimingForRules(item)
      : String(item.system?.runTiming ?? "").trim();
  const targetRt =
    typeof window.DX3rdItemUtils?.targetAppliedRunTimingForRules === "function"
      ? window.DX3rdItemUtils.targetAppliedRunTimingForRules(item)
      : String(item.system?.targetApplied?.runTiming ?? "").trim();
  const disable = String(item.system?.disable ?? "").trim();
  const broken = item.system?.broken === true;
  const ta = item.system?.targetApplied ?? {};
  const taDisable = String(ta.disable ?? "").trim();
  const taCheck = ta.check === true;
  const optDisable = disable !== "";
  const taHasDisable = taDisable !== "";
  const targets = [...(game.user?.targets ?? [])].map((t) => t?.actor).filter(Boolean);
  const useId = foundry.utils.randomID();
  const hasAppliedFn = window.DX3rdTargetApplied?.hasAppliedFromSourceOnActor;
  const hasOnAnyTarget =
    targets.length > 0 && typeof hasAppliedFn === "function" && targets.some((t) => hasAppliedFn(t, item));

  /** 옵션·대상 해제 타이밍이 둘 다 '-'가 아닐 때: 대상 우선·자기 active는 분기에 따름 */
  const pairRules = optDisable && taHasDisable && rt === "immediate" && targetRt === "immediate" && !broken;

  let setSelfActive = false;
  let runTargetDelivery = false;
  /** @type {{ forceTarget?: boolean }} */
  const targetDeliveryOpts = {};

  if (!broken) {
    if (pairRules) {
      if (taCheck) {
        setSelfActive = false;
        runTargetDelivery = targets.length > 0;
      } else if (!hasOnAnyTarget) {
        setSelfActive = optDisable;
        runTargetDelivery = false;
      } else {
        setSelfActive = optDisable;
        runTargetDelivery = targets.length > 0;
        targetDeliveryOpts.forceTarget = true;
      }
    } else {
      setSelfActive = rt === "immediate" && optDisable;
      runTargetDelivery = targetRt === "immediate" && taCheck && targets.length > 0;
    }
  }

  /** 업데이트 전 이미 옵션 적용 중이면 본인 효과 적용 메시지는 생략(덮어쓰기만 알리면 됨) */
  const wasSelfActive = item.system?.active?.state === true;

  if (
    ["weapon", "vehicle", "protect", "etc", "expendable"].includes(type) &&
    typeof window.DX3rdActorUtils?.dx3rdApplyItemCost === "function"
  ) {
    let costRes = null;
    try {
      costRes = await window.DX3rdActorUtils.dx3rdApplyItemCost(actor, item, { mode: "use" });
      if (costRes?.ok === false) {
        return;
      }
      if (costRes?.ok && typeof window.DX3rdActorUtils.dx3rdPostItemUseExtensionInfoChats === "function") {
        await window.DX3rdActorUtils.dx3rdPostItemUseExtensionInfoChats(actor, item, costRes);
      }
    } catch (e) {
      console.warn("dx3rd-fvtt | extension use action costs failed", e);
      return;
    }

    // 비용이 없어도 "사용" 인포는 남김(사용 횟수 +1이 수행되므로)
    try {
      const ok = costRes?.ok !== false;
      const anyCost =
        Boolean(costRes) &&
        (Math.trunc(Number(costRes.hp) || 0) !== 0 ||
          Math.trunc(Number(costRes.encroach) || 0) !== 0 ||
          (Array.isArray(costRes.rollsHp) && costRes.rollsHp.length) ||
          (Array.isArray(costRes.rollsEnc) && costRes.rollsEnc.length));
      if (ok && !anyCost) {
        const infoChat = window.DX3rdInfoChat;
        if (infoChat?.post && typeof infoChat.post === "function") {
          const kindKey =
            item.type === "weapon"
              ? "DX3rd.Items.Weapon"
              : item.type === "vehicle"
                ? "DX3rd.Items.Vehicle"
                : item.type === "protect"
                  ? "DX3rd.Items.Protect"
                  : item.type === "connection"
                    ? "DX3rd.Items.Connection"
                    : item.type === "expendable"
                      ? "DX3rd.Items.Expendable"
                      : item.type === "etc"
                        ? "DX3rd.Items.Etc"
                        : "DX3rd.Items.Item";
          const kind = game.i18n.localize(kindKey);
          const name = splitDx3rdItemNameRuby(String(item.name ?? "")).base || "";
          const line = game.i18n.format("Chat.ItemUseInfoAngle", {
            kind,
            name: foundry.utils.escapeHTML(name)
          });
          await infoChat.post(actor, line);
        }
      }
    } catch (_e) {
      /* ignore */
    }
  }

  if (setSelfActive) patch["system.active.state"] = true;
  if (Object.keys(patch).length > 0) {
    await item.update(patch);
  }
  if (setSelfActive && typeof window.DX3rdActorUtils?.refreshSelfRollSnapshotApplied === "function") {
    await window.DX3rdActorUtils.refreshSelfRollSnapshotApplied(item);
  }

  let createdTargetApplied = false;
  /** @type {foundry.documents.Actor[]} */
  let targetActorsForMessage = [];
  if (runTargetDelivery) {
    try {
      const fn = window.DX3rdTargetApplied?.requestCreateAppliedItemsForTargets;
      if (typeof fn === "function") {
        const delivered = await fn(item, targets, { ...targetDeliveryOpts, runTiming: "immediate" });
        if (delivered === true) {
          createdTargetApplied = true;
          targetActorsForMessage = targets;
        }
      }
    } catch (e) {
      console.warn("dx3rd-fvtt | targetApplied(applied item) request failed", e);
    }
  }

  if (createdTargetApplied) {
    const systemChat = window.DX3rdSystemChat;
    if (systemChat?.post && typeof systemChat.post === "function") {
      const fmt = systemChat.formatItemEffectRecipientNamesHtml;
      const cut = String(item.name ?? "").split("|")[0]?.trim() || String(item.name ?? "").trim() || "";
      const itemName = foundry.utils.escapeHTML(cut);
      const kindKey =
        item.type === "combo"
          ? "DX3rd.Items.Combo"
          : item.type === "power"
            ? "DX3rd.Items.Power"
            : item.type === "spell"
              ? "DX3rd.Items.Spell"
              : item.type === "psionic"
                ? "DX3rd.Items.Psionic"
                : "DX3rd.Items.Item";
      const kind = foundry.utils.escapeHTML(game.i18n.localize(kindKey));
      const fmtKey =
        item.type === "combo" || item.type === "power" || item.type === "spell" || item.type === "psionic"
          ? "Chat.ItemEffectAppliedSystemBook"
          : "Chat.ItemEffectAppliedSystem";
      if (createdTargetApplied && targetActorsForMessage.length) {
        const targetHtml =
          typeof fmt === "function"
            ? fmt(actor, false, targetActorsForMessage)
            : targetActorsForMessage.map((t) => foundry.utils.escapeHTML(String(t?.name ?? ""))).join(", ");
        // 포트레잇: 타겟(첫 번째) 액터
        const portraitActor = targetActorsForMessage[0] ?? actor;
        await systemChat.post(
          game.i18n.format(fmtKey, { actor: targetHtml, kind, item: itemName }),
          { actor: portraitActor }
        );
      }
    }
  }

  await window.DX3rdComboUtils?.runExecutionExtensionsForTiming?.(actor, item, "immediate", {
    targetActors: targets,
    useId
  });

  try {
    if ((type === "weapon" || type === "vehicle") && hasManualWeaponMacro) {
      if (window.DX3rdItemMacros?.runManualForItem) {
        await window.DX3rdItemMacros.runManualForItem(actor, item, { useId });
      }
    } else if (window.DX3rdItemMacros?.runForItem) {
      await window.DX3rdItemMacros.runForItem(actor, item, "immediate", { useId });
    }
  } catch (e) {
    console.warn("dx3rd-fvtt | item macro (manual chat item use) failed", e);
  }
}

/**
 * 로이스 채팅 — 타이터스 적용 + 인포 채팅 한 줄.
 * @param {JQuery.TriggeredEvent} ev
 */
async function onDx3rdChatLoisTitusClick(ev) {
  const btn = ev.currentTarget;
  if (!(btn instanceof HTMLElement)) return;
  const actorId = btn.getAttribute("data-actor-id")?.trim();
  const itemId = btn.getAttribute("data-item-id")?.trim();
  if (!actorId || !itemId) return;
  ev.preventDefault();
  ev.stopPropagation();

  const actor = game.actors.get(actorId);
  if (!actor) {
    ui.notifications?.warn?.(game.i18n.localize("DX3rd.Error.LoisChatActorOrItemMissing"));
    return;
  }
  if (!actor.isOwner && !game.user.isGM) {
    ui.notifications?.warn?.(game.i18n.localize("DX3rd.Error.LoisChatNoPermission"));
    return;
  }
  const item = actor.items.get(itemId);
  if (!item || item.type !== "lois") {
    ui.notifications?.warn?.(game.i18n.localize("DX3rd.Error.LoisChatActorOrItemMissing"));
    return;
  }
  if (item.system?.titus === true) return;

  await item.update({ "system.titus": true });

  const nameEsc = foundry.utils.escapeHTML(item.name);
  const line = game.i18n.format("DX3rd.Lois.ChatTitusApplied", { name: nameEsc });
  const post = window.DX3rdInfoChat?.post;
  if (typeof post === "function") await post(actor, line);
}

/**
 * 로이스 채팅 — 승화 적용(시트와 동일: 승화 시 타이터스 유지).
 * @param {JQuery.TriggeredEvent} ev
 */
async function onDx3rdChatLoisSublimationClick(ev) {
  const btn = ev.currentTarget;
  if (!(btn instanceof HTMLElement)) return;
  const actorId = btn.getAttribute("data-actor-id")?.trim();
  const itemId = btn.getAttribute("data-item-id")?.trim();
  if (!actorId || !itemId) return;
  ev.preventDefault();
  ev.stopPropagation();

  const actor = game.actors.get(actorId);
  if (!actor) {
    ui.notifications?.warn?.(game.i18n.localize("DX3rd.Error.LoisChatActorOrItemMissing"));
    return;
  }
  if (!actor.isOwner && !game.user.isGM) {
    ui.notifications?.warn?.(game.i18n.localize("DX3rd.Error.LoisChatNoPermission"));
    return;
  }
  const item = actor.items.get(itemId);
  if (!item || item.type !== "lois") {
    ui.notifications?.warn?.(game.i18n.localize("DX3rd.Error.LoisChatActorOrItemMissing"));
    return;
  }
  if (item.system?.sublimation === true) return;

  const openSub = window.DX3rdLoisSublimationDialog?.open;
  if (typeof openSub !== "function") {
    ui.notifications?.error?.(game.i18n.localize("DX3rd.Error.LoisSublimationDialogUnavailable"));
    return;
  }
  await openSub(actor, item);
}

async function onDx3rdChatWeaponRollClick(ev) {
  const btn = ev.currentTarget;
  if (!(btn instanceof HTMLElement)) return;
  const actorId = btn.getAttribute("data-actor-id")?.trim();
  const itemId = btn.getAttribute("data-item-id")?.trim();
  if (!actorId || !itemId) return;
  ev.preventDefault();
  ev.stopPropagation();

  const actor = game.actors.get(actorId);
  if (!actor) {
    ui.notifications?.warn?.(game.i18n.localize("DX3rd.Error.WeaponChatActorOrItemMissing"));
    return;
  }
  if (!actor.isOwner && !game.user.isGM) {
    ui.notifications?.warn?.(game.i18n.localize("DX3rd.Error.ItemChatNoPermission"));
    return;
  }
  const item = actor.items.get(itemId);
  if (!item || item.type !== "weapon") {
    ui.notifications?.warn?.(game.i18n.localize("DX3rd.Error.WeaponChatActorOrItemMissing"));
    return;
  }

  const skillKey = String(item.system?.skill ?? "").trim();
  if (!skillKey) {
    ui.notifications?.warn?.(game.i18n.localize("DX3rd.Error.WeaponChatNoSkill"));
    return;
  }

  const openDlg = window.DX3rdRollTypeSelectDialog?.open;
  if (typeof openDlg !== "function") {
    ui.notifications?.error?.(game.i18n.localize("DX3rd.Error.RollTypeDialogUnavailable"));
    return;
  }
  const wt = String(item.system?.weaponType ?? "").trim();
  const attackKind = wt === "ranged" ? "ranged" : "melee";
  await openDlg(actor, {
    kind: "skill",
    id: skillKey,
    majorOnly: true,
    defaultDifficulty: game.i18n.localize("DX3rd.CommonData.Difficultycompetition"),
    attackKind,
    weaponItemId: item.id
  });
}

async function persistDx3rdChatBtnClicked(message, itemId, clicked) {
  if (!message?.id) return;
  try {
    const cur = foundry.utils.duplicate(message.getFlag(DX3RD_CHAT_FLAG_SCOPE, DX3RD_CHAT_BTN_CLICKED_KEY) ?? {});
    if (clicked) cur[itemId] = true;
    else delete cur[itemId];
    if (Object.keys(cur).length === 0) {
      if (typeof message.unsetFlag === "function") {
        await message.unsetFlag(DX3RD_CHAT_FLAG_SCOPE, DX3RD_CHAT_BTN_CLICKED_KEY);
      } else {
        await message.setFlag(DX3RD_CHAT_FLAG_SCOPE, DX3RD_CHAT_BTN_CLICKED_KEY, {});
      }
    } else {
      await message.setFlag(DX3RD_CHAT_FLAG_SCOPE, DX3RD_CHAT_BTN_CLICKED_KEY, cur);
    }
  } catch (e) {
    console.warn("dx3rd-fvtt | btn clicked flag save failed", e);
  }
}

async function persistDx3rdChatBoxExpanded(message, boxId, expanded) {
  if (!message?.id) return;
  try {
    const cur = foundry.utils.duplicate(message.getFlag(DX3RD_CHAT_FLAG_SCOPE, DX3RD_CHAT_BOX_EXPANDED_KEY) ?? {});
    if (expanded) cur[boxId] = true;
    else delete cur[boxId];

    if (Object.keys(cur).length === 0) {
      if (typeof message.unsetFlag === "function") {
        await message.unsetFlag(DX3RD_CHAT_FLAG_SCOPE, DX3RD_CHAT_BOX_EXPANDED_KEY);
      } else {
        await message.setFlag(DX3RD_CHAT_FLAG_SCOPE, DX3RD_CHAT_BOX_EXPANDED_KEY, {});
      }
    } else {
      await message.setFlag(DX3RD_CHAT_FLAG_SCOPE, DX3RD_CHAT_BOX_EXPANDED_KEY, cur);
    }
  } catch (e) {
    console.warn("dx3rd-fvtt | chat box expansion flag save failed", e);
  }
}

function registerDx3rdChatBoxHooks() {
  /** @see https://foundryvtt.com/api/v14/functions/hookEvents.renderChatMessageHTML.html */
  Hooks.on("renderChatMessageHTML", (message, html) => {
    if (!message) return;
    const el =
      html instanceof HTMLElement ? html : html && typeof html.get === "function" ? html.get(0) : html?.[0];
    if (!el) return;
    const $el = $(el);

    applyDx3rdChatItemIconVisibility(el);

    const expandedMap = message.getFlag?.(DX3RD_CHAT_FLAG_SCOPE, DX3RD_CHAT_BOX_EXPANDED_KEY) ?? {};
    $el.find(".dx3rd-box[data-dx3rd-box-id]").each((_, boxEl) => {
      const box = $(boxEl);
      const id = box.attr("data-dx3rd-box-id");
      if (!id) return;
      const expanded = expandedMap[id] === true;
      box.toggleClass("dx3rd-box--expanded", expanded);
      box.find(".item-name").first().attr("aria-expanded", expanded ? "true" : "false");
    });

    const btnClickedState = message.getFlag?.(DX3RD_CHAT_FLAG_SCOPE, DX3RD_CHAT_BTN_CLICKED_KEY) ?? {};
    $el.find(".dx3rd-box__btn[data-item-id]").each((_, btnEl) => {
      const iId = btnEl.dataset.itemId;
      const key = btnEl.dataset.dx3rdBtnKey || iId;
      if (key && btnClickedState[key]) btnEl.classList.add("dx3rd-btn--applied");
    });

    $el.off("click.dx3rdChatBoxToggle keydown.dx3rdChatBoxKeyboard");
    $el.on("click.dx3rdChatBoxToggle", ".dx3rd-box .item-name:not(.item-name--static)", async function (ev) {
      ev.preventDefault();
      ev.stopPropagation();
      const nameEl = $(this);
      const box = nameEl.closest(".dx3rd-box");
      const id = box.attr("data-dx3rd-box-id");
      if (!id) return;
      const next = !box.hasClass("dx3rd-box--expanded");
      box.toggleClass("dx3rd-box--expanded", next);
      nameEl.attr("aria-expanded", next ? "true" : "false");
      await persistDx3rdChatBoxExpanded(message, id, next);
    });
    $el.on("keydown.dx3rdChatBoxKeyboard", ".dx3rd-box .item-name:not(.item-name--static)", async function (ev) {
      if (ev.key !== "Enter" && ev.key !== " ") return;
      ev.preventDefault();
      ev.stopPropagation();
      $(this).trigger("click");
    });

    function _selectChatBoxActorToken(ev) {
      const S = window.DX3rdClientCanvas?.selectTokenForActorOnScene;
      if (typeof S !== "function") return;
      const id = String(ev?.currentTarget?.dataset?.actorId ?? "").trim();
      S(id);
    }

    function _canRunWithTargets(opts) {
      const need = opts?.needTargets === true;
      if (!need) return true;
      const targets = game.user?.targets;
      return Boolean(targets && targets.size > 0);
    }

    function _needTargetsForChatBtn(btnEl) {
      if (!(btnEl instanceof HTMLElement)) return false;
      const actorId = btnEl.getAttribute("data-actor-id")?.trim();
      const itemId = btnEl.getAttribute("data-item-id")?.trim();
      if (!actorId || !itemId) return false;
      const actor = game.actors?.get?.(actorId);
      const item = actor?.items?.get?.(itemId);
      if (!item) return false;

      // 술식: 마술 공격 or 대상 적용이면 타겟 필요
      if (btnEl.classList.contains("dx3rd-box__btn--spell")) {
        const sys = item.system ?? {};
        return sys.attackSpell === true || sys.targetApplied?.check === true;
      }

      // 아이템 사용: 대상 적용(타겟 적용)이라면 타겟 필요
      if (btnEl.classList.contains("dx3rd-box__btn--item-use")) {
        const sys = item.system ?? {};
        return sys.targetApplied?.check === true;
      }

      return false;
    }

    /** 버튼 토글 헬퍼: 이미 클릭된 상태면 해제만, 아니면 클래스 추가 후 true 반환 */
    function _toggleBtnClicked(b) {
      const key = b?.dataset?.dx3rdBtnKey || b?.dataset?.itemId;
      if (b.classList.contains("dx3rd-btn--applied")) {
        b.classList.remove("dx3rd-btn--applied");
        if (key) persistDx3rdChatBtnClicked(message, key, false).catch(() => {});
        return false;
      }
      b.classList.add("dx3rd-btn--applied");
      if (key) persistDx3rdChatBtnClicked(message, key, true).catch(() => {});
      return true;
    }

    $el.off("click.dx3rdChatWeaponRoll");
    $el.on(
      "click.dx3rdChatWeaponRoll",
      ".dx3rd-box .dx3rd-box__btn[data-actor-id][data-item-id]:not(.dx3rd-box__btn--spell):not(.dx3rd-box__btn--lois-titus):not(.dx3rd-box__btn--lois-sublimation):not(.dx3rd-box__btn--combo):not(.dx3rd-box__btn--power):not(.dx3rd-box__btn--psionic):not(.dx3rd-box__btn--vehicle-attack):not(.dx3rd-box__btn--grimoire):not(.dx3rd-box__btn--item-use)",
      function (ev) {
        _selectChatBoxActorToken(ev);
        // 무기(백병/사격) 판정은 타겟이 없으면 실제 실행이 불가하므로, 색상도 토글하지 않는다.
        if (!_canRunWithTargets({ needTargets: true })) {
          ui.notifications?.info?.(game.i18n.localize("Notes.NotificationSelectTarget"));
          return;
        }
        if (!_toggleBtnClicked(ev.currentTarget)) return;
        void onDx3rdChatWeaponRollClick(ev);
      }
    );

    $el.off("click.dx3rdChatVehicleAttack");
    $el.on(
      "click.dx3rdChatVehicleAttack",
      ".dx3rd-box .dx3rd-box__btn--vehicle-attack[data-actor-id][data-item-id]",
      function (ev) {
        _selectChatBoxActorToken(ev);
        // 비클 공격 판정도 타겟이 없으면 실행 불가 → 색상 토글 금지
        if (!_canRunWithTargets({ needTargets: true })) {
          ui.notifications?.info?.(game.i18n.localize("Notes.NotificationSelectTarget"));
          return;
        }
        if (!_toggleBtnClicked(ev.currentTarget)) return;
        void onDx3rdChatVehicleAttackClick(ev);
      }
    );

    $el.off("click.dx3rdChatGrimoireUse");
    $el.on("click.dx3rdChatGrimoireUse", ".dx3rd-box .dx3rd-box__btn--grimoire[data-actor-id][data-item-id]", function (ev) {
      _selectChatBoxActorToken(ev);
      if (!_canRunWithTargets({ needTargets: false })) return;
      if (!_toggleBtnClicked(ev.currentTarget)) return;
      void onDx3rdChatGrimoireUseClick(ev);
    });

    $el.off("click.dx3rdChatComboUse");
    $el.on("click.dx3rdChatComboUse", ".dx3rd-box .dx3rd-box__btn--combo[data-actor-id][data-item-id]", function (ev) {
      _selectChatBoxActorToken(ev);
      if (!_canRunWithTargets({ needTargets: false })) return;
      if (!_toggleBtnClicked(ev.currentTarget)) return;
      void onDx3rdChatSkillItemUseClick(ev, "combo");
    });

    $el.off("click.dx3rdChatPowerUse");
    $el.on("click.dx3rdChatPowerUse", ".dx3rd-box .dx3rd-box__btn--power[data-actor-id][data-item-id]", function (ev) {
      _selectChatBoxActorToken(ev);
      if (!_canRunWithTargets({ needTargets: false })) return;
      if (!_toggleBtnClicked(ev.currentTarget)) return;
      void onDx3rdChatSkillItemUseClick(ev, "power");
    });

    $el.off("click.dx3rdChatPsionicUse");
    $el.on(
      "click.dx3rdChatPsionicUse",
      ".dx3rd-box .dx3rd-box__btn--psionic[data-actor-id][data-item-id]",
      function (ev) {
        _selectChatBoxActorToken(ev);
        if (!_canRunWithTargets({ needTargets: false })) return;
        if (!_toggleBtnClicked(ev.currentTarget)) return;
        void onDx3rdChatSkillItemUseClick(ev, "psionic");
      }
    );

    $el.off("click.dx3rdChatLoisTitus");
    $el.on(
      "click.dx3rdChatLoisTitus",
      ".dx3rd-box .dx3rd-box__btn--lois-titus[data-actor-id][data-item-id]",
      function (ev) {
        _selectChatBoxActorToken(ev);
        if (!_canRunWithTargets({ needTargets: false })) return;
        if (!_toggleBtnClicked(ev.currentTarget)) return;
        void onDx3rdChatLoisTitusClick(ev);
      }
    );

    $el.off("click.dx3rdChatLoisSublimation");
    $el.on(
      "click.dx3rdChatLoisSublimation",
      ".dx3rd-box .dx3rd-box__btn--lois-sublimation[data-actor-id][data-item-id]",
      function (ev) {
        _selectChatBoxActorToken(ev);
        if (!_toggleBtnClicked(ev.currentTarget)) return;
        void onDx3rdChatLoisSublimationClick(ev);
      }
    );

    $el.off("click.dx3rdChatSpellUse");
    $el.on("click.dx3rdChatSpellUse", ".dx3rd-box .dx3rd-box__btn--spell[data-actor-id][data-item-id]", function (ev) {
      _selectChatBoxActorToken(ev);
      if (_needTargetsForChatBtn(ev.currentTarget) && !_canRunWithTargets({ needTargets: true })) return;
      if (!_toggleBtnClicked(ev.currentTarget)) return;
      void onDx3rdChatSpellUseClick(ev);
    });

    $el.off("click.dx3rdChatItemUse");
    $el.on("click.dx3rdChatItemUse", ".dx3rd-box .dx3rd-box__btn--item-use[data-actor-id][data-item-id]", function (ev) {
      _selectChatBoxActorToken(ev);
      if (_needTargetsForChatBtn(ev.currentTarget) && !_canRunWithTargets({ needTargets: true })) return;
      if (!_toggleBtnClicked(ev.currentTarget)) return;
      void onDx3rdChatItemUseClick(ev);
    });
  });
}

Hooks.once("init", () => {
  registerDx3rdChatBoxHooks();
  Hooks.on("updateSetting", (setting) => {
    if (
      setting?.namespace === DX3RD_CHAT_ITEM_BOX_SETTING_NS &&
      setting?.key === DX3RD_CHAT_ITEM_BOX_SETTING_KEY_ITEM_ICON
    ) {
      applyDx3rdChatItemIconVisibility(document.querySelector("#chat-log") ?? document.body);
    }
  });
});

window.DX3rdChatItemBox = {
  buildHtml: buildChatItemBoxHtml,
  applyItemIconVisibility: applyDx3rdChatItemIconVisibility,
  FLAG_SCOPE: DX3RD_CHAT_FLAG_SCOPE,
  FLAG_KEY_EXPANDED: DX3RD_CHAT_BOX_EXPANDED_KEY,
  COLGROUP_FOUR_EQUAL: DX3RD_COLGROUP_FOUR_EQUAL,
  splitItemNameRuby: splitDx3rdItemNameRuby,
  formatItemNameRubyHtml: formatDx3rdItemNameRubyHtml
};

/**
 * 확장 탭 `HP 데미지` — 채팅·데미지 적용(`dx3rdApplyDamageFromChat`).
 */
(function dx3rdRegisterExtensionHpDamageChat() {
  if (typeof window.DX3rdExtensionHpDamage?.postRowsForItem === "function") return;

  const FLAG_SCOPE = "dx3rd-fvtt";
  /** 이니셔티브(메인 프로세스 종료) 직전에 출력할 HP 데미지 확장 대기 */
  const PENDING_EXT_HP_AFTER_MAIN = "pendingExtensionHpDamageAfterMain";

  function itemNameBeforeFirstPipe(name) {
    const s = String(name ?? "").trim();
    if (!s) return "";
    const i = s.indexOf("|");
    return (i >= 0 ? s.slice(0, i) : s).trim();
  }

  function formatD10ModifierPart(addN) {
    const t = Math.trunc(Number(addN) || 0);
    if (t === 0) return "";
    return t > 0 ? `+${t}` : `${t}`;
  }

  /**
   * 채팅 요약 줄: 주사위 0이면 `0D10+n` 대신 고정치만 표시.
   * @param {number} nDice
   * @param {number} modSafe
   * @returns {string}
   */
  function formatHpExtensionSummaryDiceExpr(nDice, modSafe) {
    const nd = Math.max(0, Math.trunc(Number(nDice) || 0));
    const m = Math.trunc(Number(modSafe) || 0);
    if (nd <= 0) return String(Math.max(0, m));
    return `${nd}D10${formatD10ModifierPart(m)}`;
  }

  function resolveHpDamageDiceCount(actor, item, raw) {
    const s = String(raw ?? "").trim();
    if (!s) return 0;
    const compact = s.replace(/\s/g, "");
    if (/^\d+$/.test(compact)) return Math.max(0, Math.trunc(Number(compact)));
    const direct = Number(s);
    if (Number.isFinite(direct) && String(Math.trunc(direct)) === s.trim()) return Math.max(0, Math.trunc(direct));
    const ev = evalHpExtensionFormula(actor, item, s);
    return Math.max(0, Math.trunc(Number.isFinite(ev) ? Number(ev) : 0));
  }

  function evalHpExtensionFormula(actor, item, formula) {
    const fn = window.DX3rdActorUtils?.evalItemAddFormula;
    if (typeof fn === "function") {
      try {
        return fn(actor, item, String(formula ?? ""));
      } catch (_e) {
        return 0;
      }
    }
    return evalItemAddFormulaLocal(actor, item, formula);
  }

  function evalItemAddFormulaLocal(actor, item, formula) {
    let f = String(formula ?? "").trim();
    if (!f) return 0;
    const u = window.DX3rdActorUtils;
    const sub = u?.substituteItemFormulaBracketTokens;
    const evaluate = u?.evaluateSubstitutedItemFormula;
    if (typeof sub === "function" && typeof evaluate === "function") {
      f = sub(f, { actor, item, formulaSnap: null }).trim();
      return evaluate(actor, item, f);
    }
    const n = Number(f);
    if (Number.isFinite(n)) return n;
    try {
      const rollData =
        typeof actor?.getRollData === "function"
          ? actor.getRollData()
          : { actor: actor?.system ?? {}, system: actor?.system ?? {}, item: item?.system ?? {} };
      rollData.actor ??= actor?.system ?? {};
      rollData.system ??= actor?.system ?? {};
      rollData.item ??= item?.system ?? {};
      const r = Roll.create(f, rollData);
      const evaluated = typeof r.evaluateSync === "function" ? r.evaluateSync() : r.evaluate();
      const total = Number(evaluated?.total);
      return Number.isFinite(total) ? total : 0;
    } catch (_e) {
      return 0;
    }
  }

  function getExtensionFeatures(item) {
    const feats = item?.system?.extension?.features;
    return Array.isArray(feats) ? feats : [];
  }

  function collectHpDamageRows(item, timing) {
    const t = String(timing ?? "").trim();
    return getExtensionFeatures(item).filter(
      (r) => r && String(r.kind ?? "") === "hpDamage" && String(r.timing ?? "").trim() === t
    );
  }

  function collectHpHealRows(item, timing) {
    const t = String(timing ?? "").trim();
    return getExtensionFeatures(item).filter(
      (r) => r && String(r.kind ?? "") === "hpHeal" && String(r.timing ?? "").trim() === t
    );
  }

  function collectConditionRows(item, timing) {
    const t = String(timing ?? "").trim();
    return getExtensionFeatures(item).filter(
      (r) => r && String(r.kind ?? "") === "condition" && String(r.timing ?? "").trim() === t
    );
  }

  function evalConditionFormula(actor, item, formula) {
    const fn = window.DX3rdActorUtils?.evalItemAddFormula;
    if (typeof fn === "function") {
      try {
        return fn(actor, item, String(formula ?? ""));
      } catch (_e) {
        return NaN;
      }
    }
    return NaN;
  }

  function collectOtherTokenActorOptions(subjectActor) {
    if (!subjectActor?.id) return [];
    if (typeof canvas === "undefined" || !canvas?.ready || !canvas.scene) return [];
    const selfId = subjectActor.id;
    const byId = new Map();
    for (const t of canvas.tokens.placeables) {
      const a = t.actor;
      if (!a?.id || a.id === selfId) continue;
      if (!byId.has(a.id)) byId.set(a.id, { id: a.id, name: String(a.name ?? "").trim() || a.id });
    }
    const lang = String(game.i18n?.lang ?? "ko");
    return Array.from(byId.values()).sort((x, y) => x.name.localeCompare(y.name, lang));
  }

  async function promptPoisonedValueForSocket(subjectActor) {
    const { DialogV2 } = foundry.applications.api;
    if (!DialogV2?.wait) return null;
    const title = game.i18n.localize("DX3rd.Conditions.Poisoned");
    const label = game.i18n.localize("DX3rd.Conditions.PoisonedRank");
    const actorName = String(subjectActor?.name ?? "").trim();
    const windowTitle = actorName ? `${title}: ${foundry.utils.escapeHTML(actorName)}` : title;
    const content = `
      <div class="form-group dx3rd-ext-poisoned-socket-dialog" style="flex-direction: column; align-items: stretch; gap: 0.35em;">
        <div class="form-fields" style="display: flex; align-items: center; gap: 0.5em;">
          <label>${label}</label>
          <input type="text" name="rank" value="" autocomplete="off" />
        </div>
      </div>
    `;
    while (true) {
      const val = await DialogV2.wait({
        classes: ["dx3rd-fvtt", "dx3rd-system-dialog"],
        window: { title: windowTitle },
        position: { width: 420, height: "auto" },
        content,
        modal: true,
        rejectClose: false,
        buttons: [
          {
            action: "apply",
            label: game.i18n.localize("Basic.Confirm"),
            callback: (_event, button) => {
              const v = String(button?.form?.elements?.rank?.value ?? "").trim();
              return v;
            }
          },
          {
            action: "cancel",
            label: game.i18n.localize("Basic.Cancel"),
            default: true,
            callback: () => null
          }
        ]
      });
      if (val === null) return null;
      const s = String(val ?? "").trim();
      if (s) return s;
      ui.notifications?.warn?.(game.i18n.localize("Dialogs.ConditionTarget.SelectRequired"));
    }
  }

  async function promptConditionTargetNameForSocket(subjectActor, conditionKey) {
    const { DialogV2 } = foundry.applications.api;
    if (!DialogV2?.wait) return null;

    const key = String(conditionKey ?? "").trim() === "fear" ? "fear" : "hatred";
    const titleKey = key === "fear" ? "DX3rd.Conditions.Fear" : "DX3rd.Conditions.Hatred";
    const labelKey = key === "fear" ? "DX3rd.CommonData.Target" : "DX3rd.CommonData.Target";
    const noTargetKey = key === "fear" ? "Dialogs.Fear.NoTarget" : "Dialogs.Hatred.NoTarget";

    const opts = collectOtherTokenActorOptions(subjectActor);
    if (!opts.length) {
      ui.notifications?.warn?.(game.i18n.localize(noTargetKey));
      return null;
    }

    const title = game.i18n.localize(titleKey);
    const label = game.i18n.localize(labelKey);
    const actorName = String(subjectActor?.name ?? "").trim();
    const windowTitle = actorName ? `${title}: ${foundry.utils.escapeHTML(actorName)}` : title;
    const placeholder = game.i18n.localize("Dialogs.ConditionTarget.Placeholder");
    const content = `
      <div class="form-group dx3rd-ext-condtarget-socket-dialog" style="flex-direction: column; align-items: stretch; gap: 0.35em;">
        <div class="form-fields" style="display: flex; align-items: center; gap: 0.5em;">
          <label>${label}</label>
          <select name="targetActorId">
            <option value="">${placeholder}</option>
            ${opts.map((o) => `<option value="${foundry.utils.escapeHTML(o.id)}">${foundry.utils.escapeHTML(o.name)}</option>`).join("")}
          </select>
        </div>
      </div>
    `;

    const picked = await DialogV2.wait({
      classes: ["dx3rd-fvtt", "dx3rd-system-dialog"],
      window: { title: windowTitle },
      position: { width: 420, height: "auto" },
      content,
      modal: true,
      rejectClose: false,
      buttons: [
        {
          action: "apply",
          label: game.i18n.localize("Basic.Confirm"),
          callback: (_event, button) => {
            const id = String(button?.form?.elements?.targetActorId?.value ?? "").trim();
            return id;
          }
        },
        {
          action: "cancel",
          label: game.i18n.localize("Basic.Cancel"),
          default: true,
          callback: () => null
        }
      ]
    });
    if (picked === null) return null;
    const actorId = String(picked ?? "").trim();
    if (!actorId) {
      ui.notifications?.warn?.(game.i18n.localize("Dialogs.ConditionTarget.SelectRequired"));
      return null;
    }
    const targetActor = game.actors?.get?.(actorId) ?? null;
    const targetName = String(targetActor?.name ?? "").trim();
    return targetName || null;
  }

  function resolvePoisonedValueAuto(actor, item, raw) {
    const s = String(raw ?? "").trim();
    if (!s || s === "-") return null;
    // 숫자 단독 입력은 그대로 랭크로 취급(다이얼로그 없이 확정 적용)
    if (/^-?\d+$/.test(s)) return String(Math.trunc(Number(s)));
    const n = evalConditionFormula(actor, item, s);
    return Number.isFinite(n) ? String(Math.trunc(n)) : null;
  }

  async function applyConditionRowToActor(subjectActor, item, row, applierActor) {
    const key = String(row?.conditionKey ?? "").trim();
    const statusId =
      key === "poisoned" ||
      key === "hatred" ||
      key === "fear" ||
      key === "berserk" ||
      key === "rigor" ||
      key === "pressure" ||
      key === "dazed" ||
      key === "stealth" ||
      key === "fly"
        ? key
        : null;
    if (!statusId) return;
    if (!subjectActor?.canUserModify(game.user, "update")) return;

    // 사독: 값 자동 적용(공식) 가능
    if (statusId === "poisoned") {
      const autoVal = resolvePoisonedValueAuto(applierActor ?? subjectActor, item, row?.poisonedValue);
      if (autoVal !== null) {
        // 높은 값 우선: 이미 사독이 활성화되어 있고 현재 값이 새 값 이상이면 무시한다.
        const curPoisoned = subjectActor.system?.conditions?.poisoned;
        const currentActive = curPoisoned?.active === true;
        const currentVal = Math.trunc(Number(curPoisoned?.value) || 0);
        const newVal = Math.trunc(Number(autoVal) || 0);
        if (currentActive && currentVal >= newVal) return;

        // 토큰(상태이상) 부착이 1차. 값은 다이얼로그 없이 확정 적용.
        await subjectActor.update({
          "system.conditions.poisoned.active": true,
          "system.conditions.poisoned.value": autoVal
        });
      }
      try {
        await subjectActor.toggleStatusEffect("poisoned", { active: true });
      } catch (e) {
        console.error("dx3rd-fvtt: extension condition(poisoned) toggleStatusEffect", e);
      }
      // 사독은 system-chat 훅에서 "적용"을 스킵하므로, 자동 적용 시에는 여기서 직접 출력한다.
      if (autoVal !== null && typeof window.DX3rdSystemChat?.post === "function") {
        try {
          const name = foundry.utils.escapeHTML(String(subjectActor.name ?? ""));
          const valueEsc = foundry.utils.escapeHTML(String(autoVal));
          const line = game.i18n.format("DX3rd.Conditions.ChatPoisonedApplied", { name, value: valueEsc });
          await window.DX3rdSystemChat.post(line, { variant: "status-apply", actor: subjectActor });
        } catch (_e) {
          /* ignore */
        }
      }
      // 값 미지정이면 기존 훅(사독 value 비어있을 때)이 다이얼로그를 띄운다.
      return;
    }

    // 변이 폭주: 타입 지정(urgeOption ON일 때만 유효)
    if (statusId === "berserk") {
      const urgeEnabled = game.settings?.get?.(SYSTEM_ID, "urgeOption") === true;
      const tRaw = String(row?.berserkType ?? "-").trim() || "-";
      if (urgeEnabled && tRaw !== "-") {
        // type을 명시한 경우: active/type을 함께 저장(채팅 훅이 적용 메시지를 내보냄).
        await subjectActor.update({ "system.conditions.berserk.active": true, "system.conditions.berserk.type": tRaw });
      }
      try {
        await subjectActor.toggleStatusEffect("berserk", { active: true });
      } catch (e) {
        console.error("dx3rd-fvtt: extension condition(berserk) toggleStatusEffect", e);
      }
      return;
    }

    // 나머지: 체크만 켜기(증오/공포는 기존 대상 다이얼로그 흐름)
    try {
      await subjectActor.toggleStatusEffect(statusId, { active: true });
    } catch (e) {
      console.error(`dx3rd-fvtt: extension condition(${statusId}) toggleStatusEffect`, e);
    }
  }

  function dx3rdActorMutationExecutorId(actor) {
    const fn = window.DX3rdAuthority?.getActorMutationExecutorId;
    if (typeof fn === "function") return String(fn(actor, { initiatorUserId: game.userId }) ?? "");
    if (actor?.canUserModify?.(game.user, "update") === true) return String(game.userId ?? "");
    return String(window.DX3rdAuthority?.getPrimaryActiveGmUserId?.() ?? "");
  }

  function dx3rdEmitConditionToExecutor(executorId, payload) {
    const id = String(executorId ?? "").trim();
    if (!id) return false;
    game.socket.emit(`system.${SYSTEM_ID}`, {
      action: "applyConditionEffects",
      recipientIds: [id],
      payload
    });
    return true;
  }

  /**
   * 확장 상태이상 행을 적용한다.
   * `options.targetActors`가 주어지면 실행 시점의 `game.user.targets`를 다시 읽지 않고
   * 호출자가 확정한 대상 스냅샷을 사용한다. 명중/데미지 후 비동기 처리에서 타겟 변경으로
   * 다른 액터에게 상태가 들어가는 것을 방지하기 위한 경로다.
   * @param {foundry.documents.Actor} actor
   * @param {foundry.documents.Item} item
   * @param {string} timing
   * @param {{ targetActors?: foundry.documents.Actor[], suppressNoTargetsWarning?: boolean }} [options]
   */
  async function applyConditionRowsForItem(actor, item, timing, options = {}) {
    if (!actor || !item) return;
    if (!actor.isOwner && !game.user.isGM) return;
    if (item.system && item.type) {
      window.DX3rdSharedItem?.normalizeExtensionFeaturesInSystem?.(item.system, item.type);
    }
    const rows = collectConditionRows(item, timing);
    if (!rows.length) return;

    const hasExplicitTargets = Array.isArray(options?.targetActors);
    const explicitTargets = hasExplicitTargets
      ? [...new Map(options.targetActors.filter((a) => a?.id).map((a) => [a.id, a])).values()]
      : null;

    for (const row of rows) {
      try {
        const applyTo = String(row?.applyTo ?? "target").trim() === "self" ? "self" : "target";
        const statusId = String(row?.conditionKey ?? "").trim();
        const poisonedValueAuto =
          statusId === "poisoned" ? resolvePoisonedValueAuto(actor, item, row?.poisonedValue) : null;
        const berserkType = statusId === "berserk" ? String(row?.berserkType ?? "-").trim() || "-" : "-";

        if (applyTo === "self") {
          const executorId = dx3rdActorMutationExecutorId(actor);
          if (!executorId) continue;
          if (executorId === String(game.userId) && actor.canUserModify(game.user, "update")) {
            await applyConditionRowToActor(actor, item, row, actor);
          } else {
            dx3rdEmitConditionToExecutor(executorId, {
              sceneId: canvas?.scene?.id ?? "",
              tokenIds: [],
              targetActorIds: [],
              selfActorId: actor.id,
              applyTo: "self",
              statusId,
              poisonedValue: poisonedValueAuto,
              berserkType
            });
          }
          continue;
        }

        // target: 명시 대상이 있으면 그 스냅샷을 사용하고, 없을 때만 현재 User target을 읽는다.
        const targetActors = hasExplicitTargets
          ? explicitTargets
          : [...new Map(
              [...(game.user?.targets ?? [])]
                .map((t) => t?.actor)
                .filter((a) => a?.id)
                .map((a) => [a.id, a])
            ).values()];
        if (!targetActors.length) {
          if (options?.suppressNoTargetsWarning !== true) {
            ui.notifications?.warn?.(game.i18n.localize("DX3rd.Error.ItemChatNoTargets"));
          }
          continue;
        }

        // 대상별 User.character 할당 유저를 우선하고, 없으면 단일 GM으로 위임한다.
        // 원격 전달은 token id가 아니라 actor id를 SSOT로 사용한다. (구 소켓 payload와의 호환은 수신부에서 유지)
        /** @type {Map<string, foundry.documents.Actor[]>} */
        const remoteByExecutor = new Map();
        for (const subjectActor of targetActors) {
          if (!subjectActor?.id) continue;
          const executorId = dx3rdActorMutationExecutorId(subjectActor);
          if (!executorId) continue;
          if (executorId === String(game.userId) && subjectActor.canUserModify(game.user, "update")) {
            await applyConditionRowToActor(subjectActor, item, row, actor);
            continue;
          }
          const list = remoteByExecutor.get(executorId) ?? [];
          list.push(subjectActor);
          remoteByExecutor.set(executorId, list);
        }
        if (!remoteByExecutor.size) continue;

        // 원격 mutation에서도 입력 다이얼로그는 기존처럼 적용을 시도한 사용자에게 띄운다.
        if (statusId === "poisoned" && poisonedValueAuto === null) {
          const firstRemote = [...remoteByExecutor.values()].flat()[0] ?? null;
          const rank = await promptPoisonedValueForSocket(firstRemote);
          if (rank === null) continue;
          for (const [executorId, actors] of remoteByExecutor) {
            dx3rdEmitConditionToExecutor(executorId, {
              sceneId: canvas?.scene?.id ?? "",
              tokenIds: [],
              targetActorIds: actors.map((a) => a.id).filter(Boolean),
              selfActorId: actor.id,
              applyTo: "target",
              statusId,
              poisonedValue: rank,
              berserkType
            });
          }
          continue;
        }

        if (statusId === "hatred" || statusId === "fear") {
          for (const [executorId, actors] of remoteByExecutor) {
            for (const subjectActor of actors) {
              if (!subjectActor?.id) continue;
              const targetName = await promptConditionTargetNameForSocket(subjectActor, statusId);
              if (!targetName) continue;
              dx3rdEmitConditionToExecutor(executorId, {
                sceneId: canvas?.scene?.id ?? "",
                tokenIds: [],
                targetActorIds: [subjectActor.id],
                selfActorId: actor.id,
                applyTo: "target",
                statusId,
                conditionTargetName: targetName,
                poisonedValue: null,
                berserkType
              });
            }
          }
          continue;
        }

        for (const [executorId, actors] of remoteByExecutor) {
          dx3rdEmitConditionToExecutor(executorId, {
            sceneId: canvas?.scene?.id ?? "",
            tokenIds: [],
            targetActorIds: actors.map((a) => a.id).filter(Boolean),
            selfActorId: actor.id,
            applyTo: "target",
            statusId,
            poisonedValue: poisonedValueAuto,
            berserkType
          });
        }
      } catch (e) {
        console.warn("dx3rd-fvtt | extension condition row apply failed", e);
      }
    }
  }

  async function postHpDamageRow(actor, item, row) {
    const rr = row.restriction ?? {};
    const ignoreArmor = rr.ignoreArmor === true;
    const ignoreGuard = rr.ignoreGuard === true;
    const ignoreReduce = rr.ignoreReduce === true;

    const nDice = resolveHpDamageDiceCount(actor, item, row.damageDice);
    const modN = evalHpExtensionFormula(actor, item, row.damageModify);
    const modSafe = Number.isFinite(modN) ? Math.trunc(modN) : 0;

    const itemName = itemNameBeforeFirstPipe(String(item?.name ?? "")) || String(item?.name ?? "");
    const hpLabel = game.i18n.localize("DX3rd.Extension.AddFeatureHpDamage");

    const guardLabel = game.i18n.localize("DX3rd.Attributes.IgnoreGuard");
    const armorLabel = game.i18n.localize("DX3rd.Attributes.Penetrate");
    const reduceLabel = game.i18n.localize("DX3rd.Attributes.IgnoreReduce");
    const ox = (b) => (b ? "O" : "X");

    const formulaStr = formatHpExtensionSummaryDiceExpr(nDice, modSafe);
    const line1 = `${itemName} | ${hpLabel}`;
    const armorDisp = ignoreArmor ? "∞" : "X";
    const line2 = `${formulaStr} | ${armorLabel} ${armorDisp} | ${guardLabel} ${ox(ignoreGuard)} | ${reduceLabel} ${ox(ignoreReduce)}`;
    const summaryText = `${line1}\n${line2}`;

    const baseFlags = {
      sheetDamageRoll: true,
      sheetExtensionHpDamage: true,
      sheetDamageRollSummary: summaryText,
      sheetDamagePenetrate: 0,
      sheetDamageIgnoreGuard: ignoreGuard,
      sheetDamageIgnoreArmor: ignoreArmor,
      sheetDamageIgnoreReduce: ignoreReduce,
      sheetDamageAttackerActorId: actor.id,
      sheetDamageAttackerName: String(actor.name ?? "")
    };

    if (nDice <= 0) {
      const total = Math.max(0, modSafe);
      // 고정 HP 데미지가 0이어도 결과 카드를 생성해 적용/기록 흐름을 유지한다.
      await ChatMessage.create({
        user: game.user.id,
        speaker: { ...ChatMessage.getSpeaker({ actor }), token: null },
        content: "",
        flags: {
          [FLAG_SCOPE]: {
            ...baseFlags,
            sheetExtensionHpDamageNoDice: true,
            sheetExtensionHpDamageFixedTotal: total
          }
        }
      });
      return;
    }

    const formula = `${nDice}d10${formatD10ModifierPart(modSafe)}`;
    const roll = await Roll.create(formula).evaluate();
    await roll.toMessage({
      speaker: { ...ChatMessage.getSpeaker({ actor }), token: null },
      flavor: "",
      flags: {
        [FLAG_SCOPE]: baseFlags
      }
    });
  }

  async function postHpHealRow(actor, item, row) {
    const reviveDefeated = row.reviveDefeated === true;
    const resurrect = row.resurrect === true && item?.type === "power";
    const targetModeRaw = String(row.target ?? "target").trim();
    const targetMode = resurrect
      ? "self"
      : targetModeRaw === "self"
        ? "self"
        : targetModeRaw === "all"
          ? "all"
          : "target";

    const nDice = resolveHpDamageDiceCount(actor, item, row.healDice);
    const modN = evalHpExtensionFormula(actor, item, row.healModify);
    const modSafe = Number.isFinite(modN) ? Math.trunc(modN) : 0;

    const itemName = itemNameBeforeFirstPipe(String(item?.name ?? "")) || String(item?.name ?? "");
    const hpLabel = game.i18n.localize("DX3rd.CommonData.HpHeal");
    const reviveLabel = game.i18n.localize("DX3rd.Extension.HealReviveDefeated");
    const resurrectLabel = game.i18n.localize("DX3rd.Extension.HealResurrect");
    const ox = (b) => (b ? "O" : "X");

    /**
     * 리저렉트 침식률 증가는 "실제 회복량(actualHealed)"을 따라가야 한다.
     * 채팅 요약에서는 대상이 단일로 확정되기 전이므로,
     * - 타겟이 1명 선택되어 있으면 그 액터의 HP 여유로 예측
     * - 아니면 시전자(actor)의 HP 여유로 예측
     * @param {number} rawHeal
     * @returns {number}
     */
    const predictActualHealedForResurrect = (rawHeal) => {
      const heal = Math.max(0, Math.trunc(Number(rawHeal) || 0));
      if (heal <= 0) return 0;
      let a = null;
      try {
        const targets = game.user?.targets;
        if (targets && targets.size === 1) {
          const t = [...targets][0];
          a = t?.actor ?? null;
        }
      } catch (_e) {
        /* ignore */
      }
      if (!a) a = actor;
      const hp = a?.system?.attributes?.hp;
      const cur = Math.trunc(Number(hp?.value) || 0);
      const max = Number(hp?.max);
      const maxN = Number.isFinite(max) ? Math.trunc(max) : null;
      const gap = maxN !== null ? Math.max(0, maxN - cur) : heal;
      return Math.min(heal, gap);
    };

    const formulaStr = formatHpExtensionSummaryDiceExpr(nDice, modSafe);
    const line1 = `${itemName} | ${hpLabel}`;
    /** 리저렉트 미사용(O 아님)이면 라벨 자체를 숨김 — 술식 등에서 「리저렉트 x」 노출 방지 */
    const line2Parts = [`${formulaStr}`, `${reviveLabel} ${ox(reviveDefeated)}`];
    if (resurrect) line2Parts.push(`${resurrectLabel} ${ox(resurrect)}`);
    const line2 = line2Parts.join(" | ");
    const summaryText = `${line1}\n${line2}`;

    const baseFlags = {
      sheetHealRoll: true,
      sheetExtensionHpHeal: true,
      sheetHealRollSummary: summaryText,
      sheetHealAttackerActorId: actor.id,
      sheetHealAttackerName: String(actor.name ?? ""),
      sheetHealReviveDefeated: reviveDefeated,
      sheetHealResurrect: resurrect,
      sheetHealTargetMode: targetMode
    };

    if (nDice <= 0) {
      const total = Math.max(0, modSafe);
      if (total < 1) {
        return;
      }
      const encLine =
        resurrect
          ? game.i18n.format("Dialogs.ApplyHeal.EncroachDelta", {
              n: String(predictActualHealedForResurrect(total))
            })
          : "";
      const sum2 = resurrect ? `${line1}\n${line2}\n${encLine}` : summaryText;
      await ChatMessage.create({
        user: game.user.id,
        speaker: { ...ChatMessage.getSpeaker({ actor }), token: null },
        content: "",
        flags: {
          [FLAG_SCOPE]: {
            ...baseFlags,
            sheetHealRollSummary: sum2,
            sheetExtensionHpHealNoDice: true,
            sheetExtensionHpHealFixedTotal: total
          }
        }
      });
      return;
    }

    const formula = `${nDice}d10${formatD10ModifierPart(modSafe)}`;
    const roll = await Roll.create(formula).evaluate();
    const rollTotal = Math.trunc(Number(roll?.total) || 0);
    const encLine =
      resurrect
        ? game.i18n.format("Dialogs.ApplyHeal.EncroachDelta", {
            n: String(predictActualHealedForResurrect(rollTotal))
          })
        : "";
    const sum2 = resurrect ? `${line1}\n${line2}\n${encLine}` : summaryText;
    await roll.toMessage({
      speaker: { ...ChatMessage.getSpeaker({ actor }), token: null },
      flavor: "",
      flags: {
        [FLAG_SCOPE]: { ...baseFlags, sheetHealRollSummary: sum2 }
      }
    });
  }

  async function postRowsForItem(actor, item, timing) {
    if (!actor || !item) return;
    if (!actor.isOwner && !game.user.isGM) return;
    if (item.system && item.type) {
      window.DX3rdSharedItem?.normalizeExtensionFeaturesInSystem?.(item.system, item.type);
    }
    const rows = collectHpDamageRows(item, timing);
    if (!rows.length) return;
    for (const row of rows) {
      try {
        await postHpDamageRow(actor, item, row);
      } catch (e) {
        console.warn("dx3rd-fvtt | extension HP damage row post failed", e);
      }
    }
  }

  async function postHealRowsForItem(actor, item, timing) {
    if (!actor || !item) return;
    if (!actor.isOwner && !game.user.isGM) return;
    if (item.system && item.type) {
      window.DX3rdSharedItem?.normalizeExtensionFeaturesInSystem?.(item.system, item.type);
    }
    const rows = collectHpHealRows(item, timing);
    if (!rows.length) return;
    for (const row of rows) {
      try {
        await postHpHealRow(actor, item, row);
      } catch (e) {
        console.warn("dx3rd-fvtt | extension HP heal row post failed", e);
      }
    }
  }

  /**
   * Compatibility helper: afterDamage extensions must be given an explicit execution-item list.
   * Actor inventory is never scanned here; an omitted list intentionally performs no work.
   * @param {foundry.documents.Actor} attacker
   * @param {foundry.documents.Item[]} [items]
   */
  async function postAllAfterDamageForAttacker(attacker, items = []) {
    if (!attacker || !Array.isArray(items) || items.length === 0) return;
    if (!attacker.isOwner && !game.user.isGM) return;
    for (const it of items) {
      if (!it) continue;
      await postRowsForItem(attacker, it, "afterDamage");
    }
  }

  /** @see postAllAfterDamageForAttacker */
  async function postAllAfterDamageHealForAttacker(attacker, items = []) {
    if (!attacker || !Array.isArray(items) || items.length === 0) return;
    if (!attacker.isOwner && !game.user.isGM) return;
    for (const it of items) {
      if (!it) continue;
      await postHealRowsForItem(attacker, it, "afterDamage");
    }
  }

  /**
   * afterMainProcess 대기 큐도 actor mutation authority 한 명만 flush한다.
   * OWNER 공유 여부가 아니라 User.character 할당을 기준으로 한다.
   * @param {foundry.documents.Actor} actor
   * @returns {boolean}
   */
  function shouldFlushPendingExtensionHpForActor(actor) {
    if (!actor?.id) return false;
    const fn = window.DX3rdAuthority?.isCurrentActorMutationExecutor;
    if (typeof fn === "function") return fn(actor, { initiatorUserId: game.userId });
    return actor.canUserModify?.(game.user, "update") === true;
  }

  /**
   * `afterMainProcess` HP 데미지 행을 **현재 사용 인스턴스의 다음 이니셔티브 진입**에만 출력하도록 등록한다.
   * 전투 밖에서는 큐를 만들지 않는다. 과거 큐가 미래 전투/턴으로 넘어가는 것을 구조적으로 막기 위함이다.
   * @param {foundry.documents.Actor} actor
   * @param {foundry.documents.Item} item
   * @param {{ useId?: string }} [options]
   * @returns {Promise<void>}
   */
  async function enqueueAfterMainProcessForItem(actor, item, options = {}) {
    if (!actor?.id || !item?.id) return;
    if (!actor.isOwner && !game.user.isGM) return;
    const combat = game.combat;
    if (!combat?.started || !combat.id) return;
    const rows = collectHpDamageRows(item, "afterMainProcess");
    if (!rows.length) return;
    if (item.system && item.type) {
      window.DX3rdSharedItem?.normalizeExtensionFeaturesInSystem?.(item.system, item.type);
    }
    const pendingRaw = actor.getFlag?.(FLAG_SCOPE, PENDING_EXT_HP_AFTER_MAIN);
    const cur = Array.isArray(pendingRaw) ? [...pendingRaw] : [];
    const useId = String(options.useId ?? "").trim() || foundry.utils.randomID();
    const combatId = String(combat.id);
    const epochNow = Math.max(0, Math.trunc(Number(combat.getFlag?.(FLAG_SCOPE, "initiativeEpoch") ?? 0) || 0));
    const expectedInitiativeEpoch = epochNow + 1;
    const seen = new Set(
      cur.map((e) => `${String(e?.useId ?? "")}::${String(e?.itemId ?? "")}::${String(e?.rowId ?? "")}`)
    );
    let added = 0;
    for (const r of rows) {
      const rid = String(r?.id ?? "").trim();
      if (!rid) continue;
      const k = `${useId}::${item.id}::${rid}`;
      if (seen.has(k)) continue;
      seen.add(k);
      cur.push({
        useId,
        itemId: item.id,
        rowId: rid,
        combatId,
        expectedInitiativeEpoch
      });
      added += 1;
    }
    if (added === 0) return;
    await actor.setFlag(FLAG_SCOPE, PENDING_EXT_HP_AFTER_MAIN, cur);
  }

  /**
   * `afterMainProcess` 대기 큐를 채팅으로 출력한다.
   * 호출 타이밍: `enterInitiativeProcess`에서 이니셔티브 안내 메시지 생성 **이후**(GM 로컬 + 소켓).
   * @param {Combat} combat
   * @returns {Promise<void>}
   */
  async function flushPendingAfterMainProcessHpDamage(combat) {
    if (!combat?.started) return;
    const phaseNow = combat.getFlag?.(FLAG_SCOPE, "phase");
    if (phaseNow !== "initiative") return;
    const combatIdStr = String(combat.id ?? "");
    const actorList = game.actors;

    for (const actor of actorList ?? []) {
      if (!actor?.id) continue;
      const canFlush = shouldFlushPendingExtensionHpForActor(actor);
      const pendingRaw = actor.getFlag?.(FLAG_SCOPE, PENDING_EXT_HP_AFTER_MAIN);
      const pendingLen = Array.isArray(pendingRaw) ? pendingRaw.length : 0;
      if (!pendingLen) continue;

      const epochNow = Math.max(0, Math.trunc(Number(combat.getFlag?.(FLAG_SCOPE, "initiativeEpoch") ?? 0) || 0));
      const isCurrentUse = (e) => {
        const ec = String(e?.combatId ?? "").trim();
        const expected = Math.trunc(Number(e?.expectedInitiativeEpoch));
        return ec === combatIdStr && Number.isFinite(expected) && expected === epochNow;
      };
      const shouldKeep = (e) => {
        const ec = String(e?.combatId ?? "").trim();
        const expected = Math.trunc(Number(e?.expectedInitiativeEpoch));
        if (ec !== combatIdStr) return Boolean(ec);
        return Number.isFinite(expected) && expected > epochNow;
      };
      const toProcess = Array.isArray(pendingRaw) ? pendingRaw.filter(isCurrentUse) : [];
      const newPending = Array.isArray(pendingRaw) ? pendingRaw.filter(shouldKeep) : [];

      if (!canFlush) continue;
      // 현재 epoch 대상이 없어도 legacy/만료 큐는 이 actor의 mutation executor가 정리한다.
      if (!toProcess.length && newPending.length === pendingLen) continue;

      try {
        if (newPending.length) await actor.setFlag(FLAG_SCOPE, PENDING_EXT_HP_AFTER_MAIN, newPending);
        else await actor.unsetFlag(FLAG_SCOPE, PENDING_EXT_HP_AFTER_MAIN);
      } catch (e) {
        console.warn("dx3rd-fvtt | pending extension HP damage flag update failed", e);
      }

      for (const entry of toProcess) {
        const itemId = String(entry?.itemId ?? "").trim();
        const rowId = String(entry?.rowId ?? "").trim();
        if (!itemId || !rowId) continue;
        const it = actor.items.get(itemId);
        if (!it) continue;
        if (it.system && it.type) {
          window.DX3rdSharedItem?.normalizeExtensionFeaturesInSystem?.(it.system, it.type);
        }
        const feats = it.system?.extension?.features;
        const row = Array.isArray(feats) ? feats.find((r) => String(r?.id ?? "") === rowId) : null;
        if (!row || String(row.kind ?? "") !== "hpDamage") continue;
        if (String(row.timing ?? "").trim() !== "afterMainProcess") continue;
        try {
          await postHpDamageRow(actor, it, row);
        } catch (e) {
          console.warn("dx3rd-fvtt | deferred extension HP damage post failed", e);
        }
      }
    }
  }

  /** 특정 Combat에 귀속된 afterMainProcess Actor-flag queue만 제거한다. */
  async function clearPendingAfterMainProcessHpDamageForCombat(combatOrId) {
    const combatId = String(combatOrId?.id ?? combatOrId ?? "").trim();
    if (!combatId) return;
    const actors = new Map();
    for (const actor of game.actors ?? []) {
      if (actor?.id) actors.set(String(actor.uuid ?? actor.id), actor);
    }
    for (const c of combatOrId?.combatants ?? []) {
      const actor = c?.actor;
      if (actor?.id) actors.set(String(actor.uuid ?? actor.id), actor);
    }
    for (const actor of actors.values()) {
      const pendingRaw = actor.getFlag?.(FLAG_SCOPE, PENDING_EXT_HP_AFTER_MAIN);
      if (!Array.isArray(pendingRaw) || !pendingRaw.length) continue;
      const next = pendingRaw.filter((e) => String(e?.combatId ?? "").trim() !== combatId);
      if (next.length === pendingRaw.length) continue;
      try {
        if (next.length) await actor.setFlag(FLAG_SCOPE, PENDING_EXT_HP_AFTER_MAIN, next);
        else await actor.unsetFlag(FLAG_SCOPE, PENDING_EXT_HP_AFTER_MAIN);
      } catch (_e) {
        /* ignore */
      }
    }
  }

  Hooks.on("init", () => {
    Hooks.on("deleteCombat", (combat, _options, userId) => {
      // Combat lifecycle 모듈이 로드된 정상 경로에서는 해당 finalizer가 cleanup을 직렬화한다.
      if (typeof window.DX3rdCombatLifecycle?.ensureCombatEndFinalized === "function") return;
      const initiatorId = userId ?? "";
      if (window.DX3rdAuthority?.isCurrentGmTaskExecutor?.(initiatorId) !== true) return;
      void clearPendingAfterMainProcessHpDamageForCombat(combat);
    });
  });

  window.DX3rdExtensionHpDamage = {
    collectHpDamageRows,
    postRowsForItem,
    postAllAfterDamageForAttacker,
    collectHpHealRows,
    postHealRowsForItem,
    postAllAfterDamageHealForAttacker,
    enqueueAfterMainProcessForItem,
    flushPendingAfterMainProcessHpDamage,
    clearPendingAfterMainProcessHpDamageForCombat
  };

  window.DX3rdExtensionCondition = {
    collectConditionRows,
    applyConditionRowsForItem
  };
})();

/**
 * 확장 탭 `무기 작성` — 아이템 사용(즉시) 시 무기 임베디드 생성.
 * - `system.created = true` (작성 체크)
 * - 이름: 트리거 아이템 이름 그대로
 * - 설명: "{트리거 아이템 종류}《{트리거 아이템 이름}》의 효과로 작성된 무기"
 */
(function dx3rdRegisterExtensionCreateWeapon() {
  if (typeof window.DX3rdExtensionCreateWeapon?.applyRowsForItem === "function") return;

  const SYSTEM_ID = "dx3rd-fvtt";

  async function postCreatedEmbeddedItemsInfoMessage(actor, nameToCount) {
    try {
      const infoChat = window.DX3rdInfoChat;
      if (!infoChat?.post || typeof infoChat.post !== "function") return;
      const lines = [];
      for (const [nm, c] of nameToCount.entries()) {
        const safeItem = foundry.utils.escapeHTML(String(nm ?? "").trim());
        if (!safeItem) continue;
        const n = Math.trunc(Number(c) || 0);
        if (n > 1) {
          lines.push(game.i18n.format("DX3rd.Extension.CreatedEmbeddedItemLineMany", { item: safeItem, count: n }));
        } else {
          lines.push(game.i18n.format("DX3rd.Extension.CreatedEmbeddedItemLineOne", { item: safeItem }));
        }
      }
      if (!lines.length) return;
      await infoChat.post(actor, lines.join("<br>"));
    } catch (e) {
      console.warn("dx3rd-fvtt | post created embedded items(info) message failed", e);
    }
  }

  function getExtensionFeatures(item) {
    const feats = item?.system?.extension?.features;
    return Array.isArray(feats) ? feats : [];
  }

  function collectCreateWeaponRows(item) {
    return getExtensionFeatures(item).filter((r) => r && String(r.kind ?? "") === "createWeapon");
  }

  function evalItemAddFormula(actor, item, formula) {
    const fn = window.DX3rdActorUtils?.evalItemAddFormula;
    if (typeof fn === "function") {
      try {
        return fn(actor, item, String(formula ?? ""));
      } catch (_e) {
        return NaN;
      }
    }
    return NaN;
  }

  function resolveMaybeNumberToString(actor, item, raw, fallback = "") {
    const s = String(raw ?? "").trim();
    if (!s || s === "-") return fallback;
    const compact = s.replace(/\s/g, "");
    if (/^-?\d+(\.\d+)?$/.test(compact)) {
      const n = Number(compact);
      if (Number.isFinite(n)) return String(Math.trunc(n));
    }
    // 순수 텍스트(예: "지근")는 공식 평가를 타지 않게 해서 0으로 떨어지는 것을 방지한다.
    // 공식/수치로 보이는 경우에만 evalItemAddFormula를 사용한다. (대괄호 토큰/숫자/연산자 등)
    const looksLikeFormula = /[\[\]\d+\-*/()%]/.test(s);
    if (looksLikeFormula) {
      const n = evalItemAddFormula(actor, item, s);
      if (Number.isFinite(n)) return String(Math.trunc(n));
    }
    return s;
  }

  function resolveCount(actor, item, raw) {
    const s = resolveMaybeNumberToString(actor, item, raw, "1");
    const n = Math.max(1, Math.trunc(Number(s) || 0));
    return n;
  }

  function triggerItemKindLabel(item) {
    const t = String(item?.type ?? "").trim();
    const key =
      t === "power"
        ? "DX3rd.Items.Power"
        : t === "combo"
          ? "DX3rd.Items.Combo"
          : t === "psionic"
            ? "DX3rd.Items.Psionic"
            : t === "spell"
              ? "DX3rd.Items.Spell"
              : t === "weapon"
                ? "DX3rd.Items.Weapon"
                : t === "vehicle"
                  ? "DX3rd.Items.Vehicle"
                  : t === "protect"
                    ? "DX3rd.Items.Protect"
                    : "DX3rd.Items.Item";
    return game.i18n.localize(key);
  }

  function buildWeaponItemData(ownerActor, triggerItem, row) {
    const weaponTypeRaw = String(row?.weaponType ?? "").trim();
    const weaponType = weaponTypeRaw === "closed" || weaponTypeRaw === "ranged" ? weaponTypeRaw : "";
    const skill = String(row?.skill ?? "").trim();

    const count = resolveCount(ownerActor, triggerItem, row?.count);
    const modify = resolveMaybeNumberToString(ownerActor, triggerItem, row?.modify, "0");
    const attack = resolveMaybeNumberToString(ownerActor, triggerItem, row?.attack, "0");
    const guard = resolveMaybeNumberToString(ownerActor, triggerItem, row?.guard, "0");
    const range = resolveMaybeNumberToString(ownerActor, triggerItem, row?.range, "");

    const kind = triggerItemKindLabel(triggerItem);
    const triggerName = String(triggerItem?.name ?? "").trim();
    const name = String(row?.name ?? "").trim() || triggerName;
    const desc = game.i18n.format("DX3rd.Extension.CreatedWeaponDescription", {
      kind: foundry.utils.escapeHTML(kind),
      name: foundry.utils.escapeHTML(triggerName)
    });

    const triggerImg = String(triggerItem?.img ?? "").trim();
    const base = {
      name,
      type: "weapon",
      ...(triggerImg ? { img: triggerImg } : {}),
      system: {
        description: desc,
        weaponType,
        skill,
        modify,
        attack,
        guard,
        range,
        created: true
      }
    };
    return { count, base };
  }

  async function createWeaponsOnActor(actor, itemsData) {
    if (!actor || !itemsData.length) return;
    const executorId = dx3rdActorMutationExecutorId(actor);
    if (!executorId) return;
    if (executorId === String(game.userId) && actor.canUserModify(game.user, "update")) {
      await actor.createEmbeddedDocuments("Item", itemsData);
      return;
    }
    game.socket.emit(`system.${SYSTEM_ID}`, {
      action: "createEmbeddedItems",
      recipientIds: [executorId],
      payload: { targetActorId: actor.id, itemsData }
    });
  }

  async function applyRowsForItem(actor, item) {
    if (!actor || !item) return;
    if (!actor.isOwner && !game.user.isGM) return;
    if (item.system && item.type) {
      window.DX3rdSharedItem?.normalizeExtensionFeaturesInSystem?.(item.system, item.type);
    }
    const rows = collectCreateWeaponRows(item);
    if (!rows.length) return;

    /** 무기 리스트는 `sort` 오름차순이므로, 작성 무기는 항상 최하단으로 보낸다. */
    let nextSort = 0;
    try {
      let maxSort = -Infinity;
      for (const it of actor.items ?? []) {
        if (it.type !== "weapon") continue;
        const s = Number(it.sort);
        if (Number.isFinite(s) && s > maxSort) maxSort = s;
      }
      nextSort = Number.isFinite(maxSort) ? maxSort + 1 : 0;
    } catch (_e) {
      nextSort = 0;
    }

    /** @type {object[]} */
    const itemsData = [];
    /** @type {Map<string, number>} */
    const nameToCount = new Map();
    for (const row of rows) {
      const { count, base } = buildWeaponItemData(actor, item, row);
      const nm = String(base?.name ?? "").trim();
      for (let i = 0; i < count; i += 1) {
        const data = foundry.utils.duplicate(base);
        data.sort = nextSort;
        nextSort += 1;
        itemsData.push(data);
      }
      if (nm) nameToCount.set(nm, (nameToCount.get(nm) ?? 0) + count);
    }
    if (!itemsData.length) return;
    await createWeaponsOnActor(actor, itemsData);
    await postCreatedEmbeddedItemsInfoMessage(actor, nameToCount);

    try {
      if (typeof window.DX3rdEquipmentChangeDialog?.openForWeapon === "function") {
        window.DX3rdEquipmentChangeDialog.openForWeapon(actor);
      }
    } catch (e) {
      console.warn("dx3rd-fvtt | equipment change dialog(open weapon) failed", e);
    }
  }

  window.DX3rdExtensionCreateWeapon = {
    collectCreateWeaponRows,
    applyRowsForItem
  };
})();

/**
 * 확장 탭 `방어구 작성` — 아이템 사용(즉시) 시 방어구 임베디드 생성.
 * - `system.created = true` (작성 체크)
 * - 설명: "{트리거 아이템 종류}《{트리거 아이템 이름}》의 효과로 작성된 방어구"
 */
(function dx3rdRegisterExtensionCreateProtect() {
  if (typeof window.DX3rdExtensionCreateProtect?.applyRowsForItem === "function") return;

  const SYSTEM_ID = "dx3rd-fvtt";

  async function postCreatedEmbeddedItemsInfoMessage(actor, nameToCount) {
    try {
      const infoChat = window.DX3rdInfoChat;
      if (!infoChat?.post || typeof infoChat.post !== "function") return;
      const lines = [];
      for (const [nm, c] of nameToCount.entries()) {
        const safeItem = foundry.utils.escapeHTML(String(nm ?? "").trim());
        if (!safeItem) continue;
        const n = Math.trunc(Number(c) || 0);
        if (n > 1) {
          lines.push(game.i18n.format("DX3rd.Extension.CreatedEmbeddedItemLineMany", { item: safeItem, count: n }));
        } else {
          lines.push(game.i18n.format("DX3rd.Extension.CreatedEmbeddedItemLineOne", { item: safeItem }));
        }
      }
      if (!lines.length) return;
      await infoChat.post(actor, lines.join("<br>"));
    } catch (e) {
      console.warn("dx3rd-fvtt | post created embedded items(info) message failed", e);
    }
  }

  function getExtensionFeatures(item) {
    const feats = item?.system?.extension?.features;
    return Array.isArray(feats) ? feats : [];
  }

  function collectCreateProtectRows(item) {
    return getExtensionFeatures(item).filter((r) => r && String(r.kind ?? "") === "createProtect");
  }

  function evalItemAddFormula(actor, item, formula) {
    const fn = window.DX3rdActorUtils?.evalItemAddFormula;
    if (typeof fn === "function") {
      try {
        return fn(actor, item, String(formula ?? ""));
      } catch (_e) {
        return NaN;
      }
    }
    return NaN;
  }

  function resolveMaybeNumberToString(actor, item, raw, fallback = "") {
    const s = String(raw ?? "").trim();
    if (!s || s === "-") return fallback;
    const compact = s.replace(/\s/g, "");
    if (/^-?\d+(\.\d+)?$/.test(compact)) {
      const n = Number(compact);
      if (Number.isFinite(n)) return String(Math.trunc(n));
    }
    const looksLikeFormula = /[\[\]\d+\-*/()%]/.test(s);
    if (looksLikeFormula) {
      const n = evalItemAddFormula(actor, item, s);
      if (Number.isFinite(n)) return String(Math.trunc(n));
    }
    return s;
  }

  function triggerItemKindLabel(item) {
    const t = String(item?.type ?? "").trim();
    const key =
      t === "power"
        ? "DX3rd.Items.Power"
        : t === "combo"
          ? "DX3rd.Items.Combo"
          : t === "psionic"
            ? "DX3rd.Items.Psionic"
            : t === "spell"
              ? "DX3rd.Items.Spell"
              : t === "weapon"
                ? "DX3rd.Items.Weapon"
                : t === "vehicle"
                  ? "DX3rd.Items.Vehicle"
                  : t === "protect"
                    ? "DX3rd.Items.Protect"
                    : "DX3rd.Items.Item";
    return game.i18n.localize(key);
  }

  function buildProtectItemData(ownerActor, triggerItem, row) {
    const dodge = resolveMaybeNumberToString(ownerActor, triggerItem, row?.dodge, "0");
    const init = resolveMaybeNumberToString(ownerActor, triggerItem, row?.init, "0");
    const armor = resolveMaybeNumberToString(ownerActor, triggerItem, row?.armor, "0");

    const kind = triggerItemKindLabel(triggerItem);
    const triggerName = String(triggerItem?.name ?? "").trim();
    const name = String(row?.name ?? "").trim() || triggerName;
    const desc = game.i18n.format("DX3rd.Extension.CreatedProtectDescription", {
      kind: foundry.utils.escapeHTML(kind),
      name: foundry.utils.escapeHTML(triggerName)
    });

    const triggerImg = String(triggerItem?.img ?? "").trim();
    return {
      name,
      type: "protect",
      ...(triggerImg ? { img: triggerImg } : {}),
      system: {
        description: desc,
        protectType: "normal",
        dodge,
        init,
        armor,
        created: true
      }
    };
  }

  async function createProtectsOnActor(actor, itemsData) {
    if (!actor || !itemsData.length) return;
    const executorId = dx3rdActorMutationExecutorId(actor);
    if (!executorId) return;
    if (executorId === String(game.userId) && actor.canUserModify(game.user, "update")) {
      await actor.createEmbeddedDocuments("Item", itemsData);
      return;
    }
    game.socket.emit(`system.${SYSTEM_ID}`, {
      action: "createEmbeddedItems",
      recipientIds: [executorId],
      payload: { targetActorId: actor.id, itemsData }
    });
  }

  async function applyRowsForItem(actor, item) {
    if (!actor || !item) return;
    if (!actor.isOwner && !game.user.isGM) return;
    if (item.system && item.type) {
      window.DX3rdSharedItem?.normalizeExtensionFeaturesInSystem?.(item.system, item.type);
    }
    const rows = collectCreateProtectRows(item);
    if (!rows.length) return;

    let nextSort = 0;
    try {
      let maxSort = -Infinity;
      for (const it of actor.items ?? []) {
        if (it.type !== "protect") continue;
        const s = Number(it.sort);
        if (Number.isFinite(s) && s > maxSort) maxSort = s;
      }
      nextSort = Number.isFinite(maxSort) ? maxSort + 1 : 0;
    } catch (_e) {
      nextSort = 0;
    }

    /** @type {object[]} */
    const itemsData = [];
    /** @type {Map<string, number>} */
    const nameToCount = new Map();
    for (const row of rows) {
      const data = foundry.utils.duplicate(buildProtectItemData(actor, item, row));
      data.sort = nextSort;
      nextSort += 1;
      itemsData.push(data);
      const nm = String(data?.name ?? "").trim();
      if (nm) nameToCount.set(nm, (nameToCount.get(nm) ?? 0) + 1);
    }
    if (!itemsData.length) return;
    await createProtectsOnActor(actor, itemsData);
    await postCreatedEmbeddedItemsInfoMessage(actor, nameToCount);

    try {
      if (typeof window.DX3rdEquipmentChangeDialog?.openForProtect === "function") {
        window.DX3rdEquipmentChangeDialog.openForProtect(actor);
      }
    } catch (e) {
      console.warn("dx3rd-fvtt | equipment change dialog(open protect) failed", e);
    }
  }

  window.DX3rdExtensionCreateProtect = {
    collectCreateProtectRows,
    applyRowsForItem
  };
})();

/**
 * 확장 탭 `비클 작성` — 아이템 사용(즉시) 시 비클 임베디드 생성.
 * - `system.created = true` (작성 체크)
 * - 설명: "{트리거 아이템 종류}《{트리거 아이템 이름}》의 효과로 작성된 비클"
 */
(function dx3rdRegisterExtensionCreateVehicle() {
  if (typeof window.DX3rdExtensionCreateVehicle?.applyRowsForItem === "function") return;

  const SYSTEM_ID = "dx3rd-fvtt";

  async function postCreatedEmbeddedItemsInfoMessage(actor, nameToCount) {
    try {
      const infoChat = window.DX3rdInfoChat;
      if (!infoChat?.post || typeof infoChat.post !== "function") return;
      const lines = [];
      for (const [nm, c] of nameToCount.entries()) {
        const safeItem = foundry.utils.escapeHTML(String(nm ?? "").trim());
        if (!safeItem) continue;
        const n = Math.trunc(Number(c) || 0);
        if (n > 1) {
          lines.push(game.i18n.format("DX3rd.Extension.CreatedEmbeddedItemLineMany", { item: safeItem, count: n }));
        } else {
          lines.push(game.i18n.format("DX3rd.Extension.CreatedEmbeddedItemLineOne", { item: safeItem }));
        }
      }
      if (!lines.length) return;
      await infoChat.post(actor, lines.join("<br>"));
    } catch (e) {
      console.warn("dx3rd-fvtt | post created embedded items(info) message failed", e);
    }
  }

  function getExtensionFeatures(item) {
    const feats = item?.system?.extension?.features;
    return Array.isArray(feats) ? feats : [];
  }

  function collectCreateVehicleRows(item) {
    return getExtensionFeatures(item).filter((r) => r && String(r.kind ?? "") === "createVehicle");
  }

  function evalItemAddFormula(actor, item, formula) {
    const fn = window.DX3rdActorUtils?.evalItemAddFormula;
    if (typeof fn === "function") {
      try {
        return fn(actor, item, String(formula ?? ""));
      } catch (_e) {
        return NaN;
      }
    }
    return NaN;
  }

  function resolveMaybeNumberToString(actor, item, raw, fallback = "") {
    const s = String(raw ?? "").trim();
    if (!s || s === "-") return fallback;
    const compact = s.replace(/\s/g, "");
    if (/^-?\d+(\.\d+)?$/.test(compact)) {
      const n = Number(compact);
      if (Number.isFinite(n)) return String(Math.trunc(n));
    }
    const looksLikeFormula = /[\[\]\d+\-*/()%]/.test(s);
    if (looksLikeFormula) {
      const n = evalItemAddFormula(actor, item, s);
      if (Number.isFinite(n)) return String(Math.trunc(n));
    }
    return s;
  }

  function triggerItemKindLabel(item) {
    const t = String(item?.type ?? "").trim();
    const key =
      t === "power"
        ? "DX3rd.Items.Power"
        : t === "combo"
          ? "DX3rd.Items.Combo"
          : t === "psionic"
            ? "DX3rd.Items.Psionic"
            : t === "spell"
              ? "DX3rd.Items.Spell"
              : t === "weapon"
                ? "DX3rd.Items.Weapon"
                : t === "vehicle"
                  ? "DX3rd.Items.Vehicle"
                  : t === "protect"
                    ? "DX3rd.Items.Protect"
                    : "DX3rd.Items.Item";
    return game.i18n.localize(key);
  }

  function buildVehicleItemData(ownerActor, triggerItem, row) {
    const skill = String(row?.skill ?? "").trim();
    const attack = resolveMaybeNumberToString(ownerActor, triggerItem, row?.attack, "0");
    const initiative = resolveMaybeNumberToString(ownerActor, triggerItem, row?.initiative, "0");
    const armor = resolveMaybeNumberToString(ownerActor, triggerItem, row?.armor, "0");
    const move = resolveMaybeNumberToString(ownerActor, triggerItem, row?.move, "0");

    const kind = triggerItemKindLabel(triggerItem);
    const triggerName = String(triggerItem?.name ?? "").trim();
    const name = String(row?.name ?? "").trim() || triggerName;
    const desc = game.i18n.format("DX3rd.Extension.CreatedVehicleDescription", {
      kind: foundry.utils.escapeHTML(kind),
      name: foundry.utils.escapeHTML(triggerName)
    });

    const triggerImg = String(triggerItem?.img ?? "").trim();
    return {
      name,
      type: "vehicle",
      ...(triggerImg ? { img: triggerImg } : {}),
      system: {
        description: desc,
        skill,
        attack,
        initiative,
        armor,
        move,
        created: true
      }
    };
  }

  async function createVehiclesOnActor(actor, itemsData) {
    if (!actor || !itemsData.length) return;
    const executorId = dx3rdActorMutationExecutorId(actor);
    if (!executorId) return;
    if (executorId === String(game.userId) && actor.canUserModify(game.user, "update")) {
      await actor.createEmbeddedDocuments("Item", itemsData);
      return;
    }
    game.socket.emit(`system.${SYSTEM_ID}`, {
      action: "createEmbeddedItems",
      recipientIds: [executorId],
      payload: { targetActorId: actor.id, itemsData }
    });
  }

  async function applyRowsForItem(actor, item) {
    if (!actor || !item) return;
    if (!actor.isOwner && !game.user.isGM) return;
    if (item.system && item.type) {
      window.DX3rdSharedItem?.normalizeExtensionFeaturesInSystem?.(item.system, item.type);
    }
    const rows = collectCreateVehicleRows(item);
    if (!rows.length) return;

    let nextSort = 0;
    try {
      let maxSort = -Infinity;
      for (const it of actor.items ?? []) {
        if (it.type !== "vehicle") continue;
        const s = Number(it.sort);
        if (Number.isFinite(s) && s > maxSort) maxSort = s;
      }
      nextSort = Number.isFinite(maxSort) ? maxSort + 1 : 0;
    } catch (_e) {
      nextSort = 0;
    }

    /** @type {object[]} */
    const itemsData = [];
    /** @type {Map<string, number>} */
    const nameToCount = new Map();
    for (const row of rows) {
      const data = foundry.utils.duplicate(buildVehicleItemData(actor, item, row));
      data.sort = nextSort;
      nextSort += 1;
      itemsData.push(data);
      const nm = String(data?.name ?? "").trim();
      if (nm) nameToCount.set(nm, (nameToCount.get(nm) ?? 0) + 1);
    }
    if (!itemsData.length) return;
    await createVehiclesOnActor(actor, itemsData);
    await postCreatedEmbeddedItemsInfoMessage(actor, nameToCount);

    try {
      if (typeof window.DX3rdEquipmentChangeDialog?.openForVehicle === "function") {
        window.DX3rdEquipmentChangeDialog.openForVehicle(actor);
      }
    } catch (e) {
      console.warn("dx3rd-fvtt | equipment change dialog(open vehicle) failed", e);
    }
  }

  window.DX3rdExtensionCreateVehicle = {
    collectCreateVehicleRows,
    applyRowsForItem
  };
})();

/**
 * 확장 탭 `무기 수정` — 아이템 사용(즉시) 시 액터의 무기 1개에 수치 수정 적용.
 * - 수정치는 기본적으로 "더하기"이며, 공격력만 "=..." 형태면 덮어쓴다.
 */
(function dx3rdRegisterExtensionUpdateWeapon() {
  if (typeof window.DX3rdExtensionUpdateWeapon?.applyRowsForItem === "function") return;

  function getExtensionFeatures(item) {
    const feats = item?.system?.extension?.features;
    return Array.isArray(feats) ? feats : [];
  }

  function collectUpdateWeaponRows(item) {
    return getExtensionFeatures(item).filter((r) => r && String(r.kind ?? "") === "updateWeapon");
  }

  function evalItemAddFormula(actor, item, formula) {
    const fn = window.DX3rdActorUtils?.evalItemAddFormula;
    if (typeof fn === "function") {
      try {
        return fn(actor, item, String(formula ?? ""));
      } catch (_e) {
        return NaN;
      }
    }
    return NaN;
  }

  function resolveToNumber(actor, item, raw) {
    const s = String(raw ?? "").trim();
    if (!s || s === "-") return NaN;
    const compact = s.replace(/\s/g, "");
    if (/^-?\d+(\.\d+)?$/.test(compact)) {
      const n = Number(compact);
      return Number.isFinite(n) ? Math.trunc(n) : NaN;
    }
    const looksLikeFormula = /[\[\]\d+\-*/()%]/.test(s);
    if (!looksLikeFormula) return NaN;
    const n = evalItemAddFormula(actor, item, s);
    return Number.isFinite(n) ? Math.trunc(n) : NaN;
  }

  function currentNumberFromItem(actor, targetItem, fieldPath) {
    try {
      const curRaw = foundry.utils.getProperty(targetItem, fieldPath);
      const n = resolveToNumber(actor, targetItem, curRaw);
      if (Number.isFinite(n)) return n;
      const n2 = Math.trunc(Number(String(curRaw ?? "").trim()) || 0);
      return Number.isFinite(n2) ? n2 : 0;
    } catch (_e) {
      return 0;
    }
  }

  function _fmtDelta(n) {
    const v = Math.trunc(Number(n) || 0);
    return v >= 0 ? `+${v}` : `${v}`;
  }

  async function postEquipmentUpdatedInfo(actor, target, changes) {
    try {
      const infoChat = window.DX3rdInfoChat;
      if (!infoChat?.post || typeof infoChat.post !== "function") return;
      const nameEsc = foundry.utils.escapeHTML(String(target?.name ?? "").trim());
      if (!nameEsc) return;
      const lines = [game.i18n.format("Chat.EquipmentUpdatedTitle", { name: nameEsc })];
      for (const c of changes) {
        const label = foundry.utils.escapeHTML(String(c.label ?? "").trim());
        const from = foundry.utils.escapeHTML(String(c.from ?? "").trim());
        const to = foundry.utils.escapeHTML(String(c.to ?? "").trim());
        if (!label || !from || !to) continue;
        if (c.delta != null && Number.isFinite(Number(c.delta))) {
          const delta = foundry.utils.escapeHTML(_fmtDelta(c.delta));
          lines.push(game.i18n.format("Chat.EquipmentUpdatedLineDelta", { label, from, to, delta }));
        } else {
          lines.push(game.i18n.format("Chat.EquipmentUpdatedLine", { label, from, to }));
        }
      }
      if (lines.length <= 1) return;
      await infoChat.post(actor, lines.join("<br>"));
    } catch (e) {
      console.warn("dx3rd-fvtt | post equipment updated info failed", e);
    }
  }

  function _applyDeltaField(acc, fieldPath, delta) {
    if (!Number.isFinite(delta) || delta === 0) return;
    const cur = Math.trunc(Number(acc[fieldPath]) || 0);
    acc[fieldPath] = cur + delta;
  }

  async function applyRowsForItem(actor, item) {
    if (!actor || !item) return;
    if (!actor.isOwner && !game.user.isGM) return;
    if (!actor.canUserModify(game.user, "update")) return;

    if (item.system && item.type) {
      window.DX3rdSharedItem?.normalizeExtensionFeaturesInSystem?.(item.system, item.type);
    }
    const rows = collectUpdateWeaponRows(item);
    if (!rows.length) return;

    const open = window.DX3rdEquipmentUpdateDialog?.openForWeapon;
    if (typeof open !== "function") return;

    await open(actor, async (target) => {
      if (!target || target.type !== "weapon") return;
      if (target.system?.broken === true) return;
      const before = {
        modify: currentNumberFromItem(actor, target, "system.modify"),
        attack: currentNumberFromItem(actor, target, "system.attack"),
        guard: currentNumberFromItem(actor, target, "system.guard"),
        range: String(foundry.utils.getProperty(target, "system.range") ?? "").trim()
      };

      const acc = { ...before };
      for (const row of rows) {
        _applyDeltaField(acc, "modify", resolveToNumber(actor, item, row?.modify));

        const attackRaw = String(row?.attack ?? "").trim();
        if (attackRaw) {
          if (attackRaw.startsWith("=")) {
            const v = resolveToNumber(actor, item, attackRaw.slice(1).trim());
            if (Number.isFinite(v)) acc.attack = v;
          } else {
            _applyDeltaField(acc, "attack", resolveToNumber(actor, item, attackRaw));
          }
        }

        _applyDeltaField(acc, "guard", resolveToNumber(actor, item, row?.guard));

        const rangeRaw = String(row?.range ?? "").trim();
        if (rangeRaw && rangeRaw !== "-") acc.range = rangeRaw;
      }

      const patch = { _id: target.id };
      if (acc.modify !== before.modify) patch["system.modify"] = String(acc.modify);
      if (acc.attack !== before.attack) patch["system.attack"] = String(acc.attack);
      if (acc.guard !== before.guard) patch["system.guard"] = String(acc.guard);
      if (acc.range !== before.range && acc.range !== "") patch["system.range"] = String(acc.range);

      if (Object.keys(patch).length <= 1) return;
      await actor.updateEmbeddedDocuments("Item", [patch]);

      const changes = [];
      const L = (k) => game.i18n.localize(k);
      if (acc.attack !== before.attack) {
        changes.push({ label: L("DX3rd.Attributes.Attack"), from: String(before.attack), to: String(acc.attack), delta: acc.attack - before.attack });
      }
      if (acc.guard !== before.guard) {
        changes.push({ label: L("DX3rd.Attributes.Guard"), from: String(before.guard), to: String(acc.guard), delta: acc.guard - before.guard });
      }
      if (acc.modify !== before.modify) {
        changes.push({ label: L("DX3rd.Attributes.Modify"), from: String(before.modify), to: String(acc.modify), delta: acc.modify - before.modify });
      }
      if (acc.range !== before.range && acc.range !== "") {
        changes.push({ label: L("DX3rd.CommonData.Range"), from: before.range || "-", to: acc.range });
      }
      await postEquipmentUpdatedInfo(actor, target, changes);
    });
  }

  window.DX3rdExtensionUpdateWeapon = {
    collectUpdateWeaponRows,
    applyRowsForItem
  };
})();

/**
 * 확장 탭 `방어구 수정` — 아이템 사용(즉시) 시 액터의 방어구 1개에 수치 수정 적용(더하기).
 */
(function dx3rdRegisterExtensionUpdateProtect() {
  if (typeof window.DX3rdExtensionUpdateProtect?.applyRowsForItem === "function") return;

  function getExtensionFeatures(item) {
    const feats = item?.system?.extension?.features;
    return Array.isArray(feats) ? feats : [];
  }

  function collectUpdateProtectRows(item) {
    return getExtensionFeatures(item).filter((r) => r && String(r.kind ?? "") === "updateProtect");
  }

  function evalItemAddFormula(actor, item, formula) {
    const fn = window.DX3rdActorUtils?.evalItemAddFormula;
    if (typeof fn === "function") {
      try {
        return fn(actor, item, String(formula ?? ""));
      } catch (_e) {
        return NaN;
      }
    }
    return NaN;
  }

  function resolveToNumber(actor, item, raw) {
    const s = String(raw ?? "").trim();
    if (!s || s === "-") return NaN;
    const compact = s.replace(/\s/g, "");
    if (/^-?\d+(\.\d+)?$/.test(compact)) {
      const n = Number(compact);
      return Number.isFinite(n) ? Math.trunc(n) : NaN;
    }
    const looksLikeFormula = /[\[\]\d+\-*/()%]/.test(s);
    if (!looksLikeFormula) return NaN;
    const n = evalItemAddFormula(actor, item, s);
    return Number.isFinite(n) ? Math.trunc(n) : NaN;
  }

  function currentNumberFromItem(actor, targetItem, fieldPath) {
    try {
      const curRaw = foundry.utils.getProperty(targetItem, fieldPath);
      const n = resolveToNumber(actor, targetItem, curRaw);
      if (Number.isFinite(n)) return n;
      const n2 = Math.trunc(Number(String(curRaw ?? "").trim()) || 0);
      return Number.isFinite(n2) ? n2 : 0;
    } catch (_e) {
      return 0;
    }
  }

  function _fmtDelta(n) {
    const v = Math.trunc(Number(n) || 0);
    return v >= 0 ? `+${v}` : `${v}`;
  }

  async function postEquipmentUpdatedInfo(actor, target, changes) {
    try {
      const infoChat = window.DX3rdInfoChat;
      if (!infoChat?.post || typeof infoChat.post !== "function") return;
      const nameEsc = foundry.utils.escapeHTML(String(target?.name ?? "").trim());
      if (!nameEsc) return;
      const lines = [game.i18n.format("Chat.EquipmentUpdatedTitle", { name: nameEsc })];
      for (const c of changes) {
        const label = foundry.utils.escapeHTML(String(c.label ?? "").trim());
        const from = foundry.utils.escapeHTML(String(c.from ?? "").trim());
        const to = foundry.utils.escapeHTML(String(c.to ?? "").trim());
        if (!label || !from || !to) continue;
        if (c.delta != null && Number.isFinite(Number(c.delta))) {
          const delta = foundry.utils.escapeHTML(_fmtDelta(c.delta));
          lines.push(game.i18n.format("Chat.EquipmentUpdatedLineDelta", { label, from, to, delta }));
        } else {
          lines.push(game.i18n.format("Chat.EquipmentUpdatedLine", { label, from, to }));
        }
      }
      if (lines.length <= 1) return;
      await infoChat.post(actor, lines.join("<br>"));
    } catch (e) {
      console.warn("dx3rd-fvtt | post equipment updated info failed", e);
    }
  }

  function _applyDeltaField(acc, fieldKey, delta) {
    if (!Number.isFinite(delta) || delta === 0) return;
    const cur = Math.trunc(Number(acc[fieldKey]) || 0);
    acc[fieldKey] = cur + delta;
  }

  async function applyRowsForItem(actor, item) {
    if (!actor || !item) return;
    if (!actor.isOwner && !game.user.isGM) return;
    if (!actor.canUserModify(game.user, "update")) return;

    if (item.system && item.type) {
      window.DX3rdSharedItem?.normalizeExtensionFeaturesInSystem?.(item.system, item.type);
    }
    const rows = collectUpdateProtectRows(item);
    if (!rows.length) return;

    const open = window.DX3rdEquipmentUpdateDialog?.openForProtect;
    if (typeof open !== "function") return;

    await open(actor, async (target) => {
      if (!target || target.type !== "protect") return;
      if (target.system?.broken === true) return;
      const before = {
        dodge: currentNumberFromItem(actor, target, "system.dodge"),
        init: currentNumberFromItem(actor, target, "system.init"),
        armor: currentNumberFromItem(actor, target, "system.armor")
      };
      const acc = { ...before };
      for (const row of rows) {
        _applyDeltaField(acc, "dodge", resolveToNumber(actor, item, row?.dodge));
        _applyDeltaField(acc, "init", resolveToNumber(actor, item, row?.init));
        _applyDeltaField(acc, "armor", resolveToNumber(actor, item, row?.armor));
      }
      const patch = { _id: target.id };
      if (acc.dodge !== before.dodge) patch["system.dodge"] = String(acc.dodge);
      if (acc.init !== before.init) patch["system.init"] = String(acc.init);
      if (acc.armor !== before.armor) patch["system.armor"] = String(acc.armor);
      if (Object.keys(patch).length <= 1) return;
      await actor.updateEmbeddedDocuments("Item", [patch]);

      const L = (k) => game.i18n.localize(k);
      const changes = [];
      if (acc.dodge !== before.dodge) {
        changes.push({ label: L("DX3rd.Dodge"), from: String(before.dodge), to: String(acc.dodge), delta: acc.dodge - before.dodge });
      }
      if (acc.init !== before.init) {
        changes.push({ label: L("DX3rd.Attributes.Initiative"), from: String(before.init), to: String(acc.init), delta: acc.init - before.init });
      }
      if (acc.armor !== before.armor) {
        changes.push({ label: L("DX3rd.Attributes.Armor"), from: String(before.armor), to: String(acc.armor), delta: acc.armor - before.armor });
      }
      await postEquipmentUpdatedInfo(actor, target, changes);
    });
  }

  window.DX3rdExtensionUpdateProtect = {
    collectUpdateProtectRows,
    applyRowsForItem
  };
})();

/**
 * 확장 탭 `비클 수정` — 아이템 사용(즉시) 시 액터의 비클 1개에 수치 수정 적용(더하기).
 */
(function dx3rdRegisterExtensionUpdateVehicle() {
  if (typeof window.DX3rdExtensionUpdateVehicle?.applyRowsForItem === "function") return;

  function getExtensionFeatures(item) {
    const feats = item?.system?.extension?.features;
    return Array.isArray(feats) ? feats : [];
  }

  function collectUpdateVehicleRows(item) {
    return getExtensionFeatures(item).filter((r) => r && String(r.kind ?? "") === "updateVehicle");
  }

  function evalItemAddFormula(actor, item, formula) {
    const fn = window.DX3rdActorUtils?.evalItemAddFormula;
    if (typeof fn === "function") {
      try {
        return fn(actor, item, String(formula ?? ""));
      } catch (_e) {
        return NaN;
      }
    }
    return NaN;
  }

  function resolveToNumber(actor, item, raw) {
    const s = String(raw ?? "").trim();
    if (!s || s === "-") return NaN;
    const compact = s.replace(/\s/g, "");
    if (/^-?\d+(\.\d+)?$/.test(compact)) {
      const n = Number(compact);
      return Number.isFinite(n) ? Math.trunc(n) : NaN;
    }
    const looksLikeFormula = /[\[\]\d+\-*/()%]/.test(s);
    if (!looksLikeFormula) return NaN;
    const n = evalItemAddFormula(actor, item, s);
    return Number.isFinite(n) ? Math.trunc(n) : NaN;
  }

  function currentNumberFromItem(actor, targetItem, fieldPath) {
    try {
      const curRaw = foundry.utils.getProperty(targetItem, fieldPath);
      const n = resolveToNumber(actor, targetItem, curRaw);
      if (Number.isFinite(n)) return n;
      const n2 = Math.trunc(Number(String(curRaw ?? "").trim()) || 0);
      return Number.isFinite(n2) ? n2 : 0;
    } catch (_e) {
      return 0;
    }
  }

  function _fmtDelta(n) {
    const v = Math.trunc(Number(n) || 0);
    return v >= 0 ? `+${v}` : `${v}`;
  }

  async function postEquipmentUpdatedInfo(actor, target, changes) {
    try {
      const infoChat = window.DX3rdInfoChat;
      if (!infoChat?.post || typeof infoChat.post !== "function") return;
      const nameEsc = foundry.utils.escapeHTML(String(target?.name ?? "").trim());
      if (!nameEsc) return;
      const lines = [game.i18n.format("Chat.EquipmentUpdatedTitle", { name: nameEsc })];
      for (const c of changes) {
        const label = foundry.utils.escapeHTML(String(c.label ?? "").trim());
        const from = foundry.utils.escapeHTML(String(c.from ?? "").trim());
        const to = foundry.utils.escapeHTML(String(c.to ?? "").trim());
        if (!label || !from || !to) continue;
        if (c.delta != null && Number.isFinite(Number(c.delta))) {
          const delta = foundry.utils.escapeHTML(_fmtDelta(c.delta));
          lines.push(game.i18n.format("Chat.EquipmentUpdatedLineDelta", { label, from, to, delta }));
        } else {
          lines.push(game.i18n.format("Chat.EquipmentUpdatedLine", { label, from, to }));
        }
      }
      if (lines.length <= 1) return;
      await infoChat.post(actor, lines.join("<br>"));
    } catch (e) {
      console.warn("dx3rd-fvtt | post equipment updated info failed", e);
    }
  }

  function _applyDeltaField(acc, fieldKey, delta) {
    if (!Number.isFinite(delta) || delta === 0) return;
    const cur = Math.trunc(Number(acc[fieldKey]) || 0);
    acc[fieldKey] = cur + delta;
  }

  async function applyRowsForItem(actor, item) {
    if (!actor || !item) return;
    if (!actor.isOwner && !game.user.isGM) return;
    if (!actor.canUserModify(game.user, "update")) return;

    if (item.system && item.type) {
      window.DX3rdSharedItem?.normalizeExtensionFeaturesInSystem?.(item.system, item.type);
    }
    const rows = collectUpdateVehicleRows(item);
    if (!rows.length) return;

    const open = window.DX3rdEquipmentUpdateDialog?.openForVehicle;
    if (typeof open !== "function") return;

    await open(actor, async (target) => {
      if (!target || target.type !== "vehicle") return;
      if (target.system?.broken === true) return;
      const before = {
        attack: currentNumberFromItem(actor, target, "system.attack"),
        initiative: currentNumberFromItem(actor, target, "system.initiative"),
        armor: currentNumberFromItem(actor, target, "system.armor"),
        move: currentNumberFromItem(actor, target, "system.move")
      };
      const acc = { ...before };
      for (const row of rows) {
        _applyDeltaField(acc, "attack", resolveToNumber(actor, item, row?.attack));
        _applyDeltaField(acc, "initiative", resolveToNumber(actor, item, row?.initiative));
        _applyDeltaField(acc, "armor", resolveToNumber(actor, item, row?.armor));
        _applyDeltaField(acc, "move", resolveToNumber(actor, item, row?.move));
      }

      const patch = { _id: target.id };
      if (acc.attack !== before.attack) patch["system.attack"] = String(acc.attack);
      if (acc.initiative !== before.initiative) patch["system.initiative"] = String(acc.initiative);
      if (acc.armor !== before.armor) patch["system.armor"] = String(acc.armor);
      if (acc.move !== before.move) patch["system.move"] = String(acc.move);
      if (Object.keys(patch).length <= 1) return;
      await actor.updateEmbeddedDocuments("Item", [patch]);

      const L = (k) => game.i18n.localize(k);
      const changes = [];
      if (acc.attack !== before.attack) {
        changes.push({ label: L("DX3rd.Attributes.Attack"), from: String(before.attack), to: String(acc.attack), delta: acc.attack - before.attack });
      }
      if (acc.initiative !== before.initiative) {
        changes.push({ label: L("DX3rd.Attributes.Initiative"), from: String(before.initiative), to: String(acc.initiative), delta: acc.initiative - before.initiative });
      }
      if (acc.armor !== before.armor) {
        changes.push({ label: L("DX3rd.Attributes.Armor"), from: String(before.armor), to: String(acc.armor), delta: acc.armor - before.armor });
      }
      if (acc.move !== before.move) {
        changes.push({ label: L("DX3rd.Move"), from: String(before.move), to: String(acc.move), delta: acc.move - before.move });
      }
      await postEquipmentUpdatedInfo(actor, target, changes);
    });
  }

  window.DX3rdExtensionUpdateVehicle = {
    collectUpdateVehicleRows,
    applyRowsForItem
  };
})();
