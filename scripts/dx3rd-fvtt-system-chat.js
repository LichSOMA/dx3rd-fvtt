/* global Hooks, Actor, ChatMessage, CONST, game, foundry */

/**
 * 시스템 채팅 — 상태 이상·특수 상태·전투 불능 적용/해제 알림.
 * 본문은 `<div class="dx3rd-system">` 로 감싸고, `renderChatMessageHTML` 에서 메시지에 `dx3rd-system-message` 클래스를 붙여 스타일 구분(`.dx3rd-box` 계열 테두리 등).
 *
 * **해제 알림**: 시트에서만 체크를 끄면 나가지 않음. 토큰/액터의 ActiveEffect가 삭제되거나 비활성화되어
 * 실제로 그 상태가 빠질 때 `postEffectRemovals`(`dx3rd-fvtt-conditions.js` 훅)에서만 내보냄.
 */

const DX3RD_SYSTEM_FLAG = "dx3rd-fvtt";

/** @type {WeakMap<Actor, object>} */
const _dx3rdPrevConditions = new WeakMap();

/** HP 변경 전 값을 보관해 모든 수정 경로의 시스템 채팅을 한 곳에서 처리한다. */
const _dx3rdPrevHp = new WeakMap();

/** HP 0 경계 이동으로 자동 동기화되는 전투 불능 알림의 중복 출력을 막는다. */
const _dx3rdPendingHpDefeatedTransition = new Map();

/** 상태 이상(시트·HUD 공통) — defeated·특수 상태 제외 */
const DX3RD_BAD_STATUS_ORDER = [
  "poisoned",
  "hatred",
  "fear",
  "berserk",
  "rigor",
  "pressure",
  "dazed"
];

const DX3RD_SIMPLE_BAD_LABEL = Object.freeze({
  rigor: "DX3rd.Conditions.Rigor",
  pressure: "DX3rd.Conditions.Pressure",
  dazed: "DX3rd.Conditions.Dazed"
});

const DX3RD_SP_ORDER = ["boarding", "stealth", "fly"];

const DX3RD_SP_LABEL = Object.freeze({
  boarding: "DX3rd.Conditions.Ride",
  stealth: "DX3rd.Conditions.Stealth",
  fly: "DX3rd.Conditions.Fly"
});

/** `conditions.berserk.type` 변이 충동 값 → 로컬라이즈 키 (`-` / normal 제외) */
const DX3RD_URGE_TYPE_TO_LABEL_KEY = Object.freeze({
  release: "DX3rd.Conditions.UrgeRelease",
  hunger: "DX3rd.Conditions.UrgeHunger",
  bloodsucking: "DX3rd.Conditions.UrgeBloodsucking",
  slaughter: "DX3rd.Conditions.UrgeSlaughter",
  destruction: "DX3rd.Conditions.UrgeDestruction",
  tourture: "DX3rd.Conditions.UrgeTourture",
  distaste: "DX3rd.Conditions.UrgeDistaste",
  battlelust: "DX3rd.Conditions.UrgeBattlelust",
  delusion: "DX3rd.Conditions.UrgeDelusion",
  selfmutilation: "DX3rd.Conditions.UrgeSelfmutilation",
  fear: "DX3rd.Conditions.UrgeFear",
  hatred: "DX3rd.Conditions.UrgeHatred"
});

/**
 * @param {unknown} v
 * @returns {boolean}
 */
function dx3rdCondActive(v) {
  return v && typeof v === "object" && v.active === true;
}

/**
 * @param {string} s
 * @returns {string}
 */
function esc(s) {
  return foundry.utils.escapeHTML(String(s ?? ""));
}

/**
 * 시스템 채팅 왼쪽 포트레잇 — `Actor` 문서의 `img`(없으면 빈 문자열).
 * @param {foundry.documents.Actor | null | undefined} actor
 * @returns {string}
 */
function dx3rdSystemChatPortraitImgHtml(actor) {
  if (!actor || typeof actor !== "object") return "";
  const src = String(actor.img ?? "").trim();
  if (!src) return "";
  const srcEsc = esc(src);
  const title = esc(String(actor.name ?? ""));
  return `<img class="dx3rd-system__portrait" src="${srcEsc}" alt="" title="${title}" width="40" height="40" loading="lazy" />`;
}

/**
 * @param {string} key
 * @returns {string}
 */
function loc(key) {
  return game.i18n.localize(key);
}

/**
 * 플레이어(User.character)에게 대표 캐릭터로 할당된 액터인지 확인한다.
 * GM에게만 할당된 액터와 단순 OWNER 권한 액터는 공개 전후값 대상에 포함하지 않는다.
 * @param {Actor} actor
 * @returns {boolean}
 */
function dx3rdIsPlayerAssignedActor(actor) {
  if (actor?.type !== "character") return false;
  const actorId = String(actor?.id ?? "").trim();
  if (!actorId) return false;
  for (const user of game.users ?? []) {
    if (!user || user.isGM) continue;
    const character = user.character;
    const assignedId = String(character?.id ?? character ?? user?._source?.character ?? "").trim();
    if (assignedId && assignedId === actorId) return true;
  }
  return false;
}

/** @param {number} value */
function dx3rdSignedInt(value) {
  const n = Math.trunc(Number(value) || 0);
  return n > 0 ? `+${n}` : String(n);
}

/**
 * HP 0 경계 이동 후 이어지는 상태이상 훅에서 독립 전투 불능 메시지를 생략하기 위한 표식.
 * @param {Actor} actor
 * @param {boolean} active
 */
function dx3rdMarkHpDefeatedTransition(actor, active) {
  const actorId = String(actor?.id ?? "").trim();
  if (!actorId) return;
  _dx3rdPendingHpDefeatedTransition.set(actorId, {
    active: active === true,
    expiresAt: Date.now() + 5000
  });
}

/**
 * @param {Actor} actor
 * @param {boolean} active
 * @returns {boolean}
 */
function dx3rdConsumeHpDefeatedTransition(actor, active) {
  const actorId = String(actor?.id ?? "").trim();
  if (!actorId) return false;
  const pending = _dx3rdPendingHpDefeatedTransition.get(actorId);
  if (!pending) return false;
  if (Number(pending.expiresAt) < Date.now()) {
    _dx3rdPendingHpDefeatedTransition.delete(actorId);
    return false;
  }
  if (pending.active !== (active === true)) return false;
  _dx3rdPendingHpDefeatedTransition.delete(actorId);
  return true;
}

/**
 * HP 변경 메시지와 0 경계의 전투 불능 적용/해제를 한 시스템 카드로 출력하고 상태를 동기화한다.
 * @param {Actor} actor
 * @param {number} before
 * @param {number} after
 * @param {{ silentChat?: boolean, forceChat?: boolean, sourceLabel?: string }} [options]
 */
async function dx3rdHandleHpChange(actor, before, after, options = {}) {
  const prev = Math.trunc(Number(before) || 0);
  const next = Math.trunc(Number(after) || 0);
  const delta = next - prev;
  if (!delta && options.forceChat !== true) return;

  const defeatedApplied = prev > 0 && next <= 0;
  const defeatedRemoved = prev <= 0 && next > 0;
  const defeatedChanged = defeatedApplied || defeatedRemoved;
  if (defeatedChanged) dx3rdMarkHpDefeatedTransition(actor, defeatedApplied);

  if (options.silentChat !== true) {
    const name = esc(actor?.name ?? "");
    const transition = dx3rdIsPlayerAssignedActor(actor) ? ` (${esc(prev)}→${esc(next)})` : "";
    const sourceLabel = String(options?.sourceLabel ?? "").trim();
    const sourceSuffix = sourceLabel ? ` (${esc(sourceLabel)})` : "";
    // 0 피해도 "HP 0"(현재 HP처럼 보임)이 아니라 감소 결과임을 명확히 하도록 -0으로 표시한다.
    const hpDeltaText = delta === 0 && options.forceChat === true ? "-0" : dx3rdSignedInt(delta);
    let hpLine = `・HP ${esc(hpDeltaText)}${sourceSuffix}${transition}`;
    if (defeatedApplied) hpLine += ` | ${esc(loc("DX3rd.Conditions.DefeatedAppliedInline"))}`;
    else if (defeatedRemoved) hpLine += ` | ${esc(loc("DX3rd.Conditions.DefeatedRemovedInline"))}`;
    const lines = [name, hpLine];
    try {
      await dx3rdPostSystemChat(lines.join("\n"), {
        variant: delta <= 0 ? "hp-damage" : "hp-heal",
        actor
      });
    } catch (error) {
      console.warn("dx3rd-fvtt | HP change system chat failed", error);
    }
  }

  if (!defeatedChanged || typeof actor?.toggleStatusEffect !== "function") return;
  try {
    await actor.toggleStatusEffect("defeated", { active: defeatedApplied });
  } catch (error) {
    console.warn("dx3rd-fvtt | HP threshold defeated sync failed", error);
  }
}

/**
 * @param {object | undefined} block
 * @param {boolean} forApply
 * @returns {string} escaped display fragment for {condition}
 */
function dx3rdFormatPoisonedCondition(block, forApply) {
  const base = loc("DX3rd.Conditions.Poisoned");
  if (!forApply) return esc(base);
  const raw = block?.value;
  const num = parseInt(String(raw ?? "").trim(), 10);
  if (!Number.isFinite(num)) return esc(base);
  const rankPart = game.i18n.format("DX3rd.Conditions.PoisonedValue", { value: num });
  return `${esc(base)}(${esc(rankPart)})`;
}

/**
 * @param {object | undefined} block
 * @param {boolean} forApply 해제 시에는 타겟을 붙이지 않음
 * @returns {string}
 */
function dx3rdFormatHatredCondition(block, forApply) {
  const base = loc("DX3rd.Conditions.Hatred");
  if (!forApply) return esc(base);
  const target = String(block?.target ?? "").trim();
  if (!target) return esc(base);
  return `${esc(base)}(${esc(target)})`;
}

/**
 * @param {object | undefined} block
 * @param {boolean} forApply 해제 시에는 타겟을 붙이지 않음
 * @returns {string}
 */
function dx3rdFormatFearCondition(block, forApply) {
  const base = loc("DX3rd.Conditions.Fear");
  if (!forApply) return esc(base);
  const target = String(block?.target ?? "").trim();
  if (!target) return esc(base);
  return `${esc(base)}(${esc(target)})`;
}

/**
 * @param {string | undefined} typeRaw
 * @returns {string | null} urge label key or null if 일반 폭주
 */
function dx3rdUrgeLabelKeyFromBerserkType(typeRaw) {
  const t = String(typeRaw ?? "-");
  if (t === "-" || t === "normal") return null;
  return DX3RD_URGE_TYPE_TO_LABEL_KEY[t] ?? null;
}

/**
 * @param {Actor} actor
 * @param {object} prev
 * @param {object} next
 * @param {boolean} applied
 * @returns {string | null} full line HTML (escaped inner text in div)
 */
function dx3rdLineBerserk(actor, prev, next, applied) {
  const name = esc(actor.name);
  const block = applied ? next?.berserk : prev?.berserk;
  const typeRaw = block?.type;
  const urgeKey = dx3rdUrgeLabelKeyFromBerserkType(typeRaw);

  if (urgeKey) {
    const urge = esc(loc(urgeKey));
    const fmtKey = applied ? "DX3rd.Conditions.MutationBerserkApplied" : "DX3rd.Conditions.MutationBerserkRemoved";
    return game.i18n.format(fmtKey, { name, urge });
  }

  const condition = esc(loc("DX3rd.Conditions.Berserk"));
  const fmtKey = applied ? "DX3rd.Conditions.BadStatusApplied" : "DX3rd.Conditions.BadStatusRemoved";
  return game.i18n.format(fmtKey, { name, condition });
}

/**
 * @param {Actor} actor
 * @param {object} prev
 * @param {object} next
 * @param {string} key
 * @param {boolean} applied
 * @returns {string | null}
 */
function dx3rdLineBadStatus(actor, prev, next, key, applied) {
  const name = esc(actor.name);
  const blockPrev = prev?.[key];
  const blockNext = next?.[key];

  if (key === "poisoned") {
    const fmtKey = applied ? "DX3rd.Conditions.BadStatusApplied" : "DX3rd.Conditions.BadStatusRemoved";
    const condition = dx3rdFormatPoisonedCondition(applied ? blockNext : blockPrev, applied);
    return game.i18n.format(fmtKey, { name, condition });
  }
  if (key === "hatred") {
    const fmtKey = applied ? "DX3rd.Conditions.BadStatusApplied" : "DX3rd.Conditions.BadStatusRemoved";
    const condition = dx3rdFormatHatredCondition(applied ? blockNext : blockPrev, applied);
    return game.i18n.format(fmtKey, { name, condition });
  }
  if (key === "fear") {
    const fmtKey = applied ? "DX3rd.Conditions.BadStatusApplied" : "DX3rd.Conditions.BadStatusRemoved";
    const condition = dx3rdFormatFearCondition(applied ? blockNext : blockPrev, applied);
    return game.i18n.format(fmtKey, { name, condition });
  }
  if (key === "berserk") {
    return dx3rdLineBerserk(actor, prev, next, applied);
  }

  const labelKey = DX3RD_SIMPLE_BAD_LABEL[key];
  if (!labelKey) return null;
  const condition = esc(loc(labelKey));
  const fmtKey = applied ? "DX3rd.Conditions.BadStatusApplied" : "DX3rd.Conditions.BadStatusRemoved";
  return game.i18n.format(fmtKey, { name, condition });
}

/**
 * @param {Actor} actor
 * @param {boolean} applied
 * @returns {string}
 */
function dx3rdLineDefeated(actor, applied) {
  const name = esc(actor.name);
  const fmtKey = applied ? "DX3rd.Conditions.DefeatedApplied" : "DX3rd.Conditions.DefeatedRemoved";
  return game.i18n.format(fmtKey, { name });
}

/**
 * @param {Actor} actor
 * @param {string} key boarding | stealth | fly
 * @param {boolean} applied
 * @returns {string}
 */
function dx3rdLineSp(actor, key, applied) {
  const name = esc(actor.name);
  const labelKey = DX3RD_SP_LABEL[key];
  const condition = esc(loc(labelKey));
  const fmtKey = applied ? "DX3rd.Conditions.BadStatusApplied" : "DX3rd.Conditions.BadStatusRemoved";
  return game.i18n.format(fmtKey, { name, condition });
}

/**
 * @param {string} text escaped/plain line (format already applied with esc parts)
 * @param {{
 *   variant?: "" | "hp-damage" | "hp-heal" | "enc-up" | "enc-down" | "status-apply" | "status-remove" | "focus-player" | "focus-gm" | "focus-neutral";
 *   actor?: foundry.documents.Actor | null;
 *   gmOnly?: boolean;
 * }} [options]
 * `actor`: 왼쪽 포트레잇(`actor.img`). HP 데미지/회복은 피해·회복 **대상** 액터, 상태 메시지는 해당 액터, 아이템 효과 알림은 보통 **시전/소스** 액터.
 */
async function dx3rdPostSystemChat(text, options = {}) {
  const safe = String(text ?? "");
  const variant = String(options?.variant ?? "").trim();
  const portraitActor = options?.actor;
  const gmOnly = options?.gmOnly === true;
  const portraitHtml =
    portraitActor && typeof portraitActor === "object" ? dx3rdSystemChatPortraitImgHtml(portraitActor) : "";
  const variantClass =
    variant === "hp-damage"
      ? " dx3rd-system--hp-damage"
      : variant === "hp-heal"
        ? " dx3rd-system--hp-heal"
      : variant === "enc-up"
        ? " dx3rd-system--enc-up"
      : variant === "enc-down"
        ? " dx3rd-system--enc-down"
      : variant === "status-apply"
        ? " dx3rd-system--status-apply"
        : variant === "status-remove"
          ? " dx3rd-system--status-remove"
          : variant === "focus-player"
            ? " dx3rd-system--focus-player"
            : variant === "focus-gm"
              ? " dx3rd-system--focus-gm"
              : variant === "focus-neutral"
                ? " dx3rd-system--focus-neutral"
          : "";
  const data = {
    content: `<div class="dx3rd-system${variantClass}"><div class="dx3rd-system__body">${portraitHtml}<span class="dx3rd-system__text">${safe}</span></div></div>`,
    speaker: { alias: " " },
    style: CONST.CHAT_MESSAGE_STYLES.OOC,
    flags: {
      [DX3RD_SYSTEM_FLAG]: {
        systemChat: true
      }
    }
  };
  if (gmOnly) {
    const gmIds = (game.users ?? [])
      .filter((u) => u && u.isGM)
      .map((u) => u.id)
      .filter(Boolean);
    if (gmIds.length) data.whisper = gmIds;
  }
  await ChatMessage.create(data);
}

/**
 * @param {Actor} actor
 * @param {string} text escaped/plain line (format already applied with esc parts)
 * @param {object} [options]
 * @param {Roll[]} [options.rolls] 채팅 본문에 굴림 HTML을 함께 포함(정보 채팅은 core 템플릿이 `rolls`를 항상 렌더하지 않음)
 * @param {string} [options.appendHtml] 본문 뒤에 추가할 HTML(이미 이스케이프/렌더된 문자열)
 * @param {boolean} [options.gm] `true`면 활성 GM 유저로 메시지를 생성(토큰/액터 스피커 없이 GM 표시)
 * @param {string} [options.userId] 명시적으로 메시지를 생성할 유저 ID(`gm`보다 우선)
 * @param {""|"error"|"success"} [options.variant]
 * - `"error"` — 시스템 HP 손상과 유사한 빨간 톤(`chat-info.css` `.dx3rd-info--error`)
 * - `"success"` — 성공 톤(`chat-info.css` `.dx3rd-info--success`)
 */
async function dx3rdPostInfoChat(actor, text, options = {}) {
  const safe = String(text ?? "");
  const rolls = Array.isArray(options.rolls) ? options.rolls.filter(Boolean) : [];
  const appendHtml = String(options.appendHtml ?? "");
  const variant = String(options.variant ?? "").trim();
  const variantClass =
    variant === "error" ? " dx3rd-info--error" : variant === "success" ? " dx3rd-info--success" : "";
  let rollsHtml = "";
  if (rolls.length) {
    try {
      rollsHtml = (await Promise.all(rolls.map((r) => r.render()))).join("");
    } catch (e) {
      console.warn("dx3rd-fvtt | info chat roll render failed", e);
      rollsHtml = "";
    }
  }
  // `white-space: pre-line`은 HTML 내부의 개행을 실제 줄바꿈으로 렌더링한다.
  // Roll.render() HTML에는 들여쓰기/개행이 많아 불필요한 빈 줄(여백)이 생길 수 있어,
  // 텍스트와 굴림 HTML을 분리해 텍스트에만 pre-line이 적용되게 한다.
  /** @type {foundry.documents.User|null} */
  let chatUser = game.user;
  if (options?.gm === true) {
    const gm = game.users?.find((u) => u.active && u.isGM) ?? game.users?.find((u) => u.isGM) ?? null;
    if (gm) chatUser = gm;
  }
  if (options?.userId) {
    const u = game.users?.get?.(options.userId) ?? null;
    if (u) chatUser = u;
  }

  /** @type {object} */
  let speaker = { ...ChatMessage.getSpeaker({ actor }), token: null };
  if (options?.speaker && typeof options.speaker === "object") {
    speaker = { ...options.speaker };
  } else if (!actor && options?.gm === true && chatUser) {
    const base = ChatMessage.getSpeaker({ user: chatUser });
    speaker = { ...base, scene: null, actor: null, token: null, alias: chatUser.name ?? "GM" };
  }

  const data = {
    author: chatUser?.id ?? game.userId,
    content: `<div class="dx3rd-info${variantClass}"><span class="dx3rd-info__text">${safe}${appendHtml}</span>${rollsHtml}</div>`,
    speaker,
    style: CONST.CHAT_MESSAGE_STYLES.IC,
    flags: {
      [DX3RD_SYSTEM_FLAG]: {
        infoChat: true
      }
    }
  };
  if (rolls.length) data.rolls = rolls;
  await ChatMessage.create(data);
}

/**
 * ActiveEffect에서 빠진 상태만 — 해제 한 줄씩 (시트 동기화 `updateActor`와 무관).
 * @param {Actor} actor
 * @param {string[]} condKeys `system.conditions` 키 (poisoned, rigor, boarding, …)
 */
async function dx3rdPostEffectRemovalChatForKeys(actor, condKeys) {
  const uniq = [...new Set(condKeys)].filter(Boolean);
  if (!uniq.length) return;

  const prev = foundry.utils.duplicate(actor.system?.conditions ?? {});
  const next = foundry.utils.duplicate(prev);
  for (const key of uniq) {
    const b = next[key];
    if (b && typeof b === "object") next[key] = { ...b, active: false };
  }

  /** @type {string[]} */
  const ordered = [];
  // "실제로 켜져 있던 상태"만 해제 로그 출력 (오탐 방지)
  for (const key of DX3RD_BAD_STATUS_ORDER) {
    if (!uniq.includes(key)) continue;
    if (!dx3rdCondActive(prev?.[key])) continue;
    ordered.push(key);
  }
  if (uniq.includes("defeated") && dx3rdCondActive(prev?.defeated)) ordered.push("defeated");
  for (const key of DX3RD_SP_ORDER) {
    if (!uniq.includes(key)) continue;
    if (!dx3rdCondActive(prev?.[key])) continue;
    ordered.push(key);
  }

  for (const key of ordered) {
    if (DX3RD_BAD_STATUS_ORDER.includes(key)) {
      const line = dx3rdLineBadStatus(actor, prev, next, key, false);
      if (line) await dx3rdPostSystemChat(line, { variant: "status-remove", actor });
    } else if (key === "defeated") {
      if (dx3rdConsumeHpDefeatedTransition(actor, false)) continue;
      await dx3rdPostSystemChat(dx3rdLineDefeated(actor, false), { variant: "status-remove", actor });
    } else if (DX3RD_SP_ORDER.includes(key)) {
      // 탑승/은밀/비행은 색상 구분 제외(기본 chat-system 스타일)
      await dx3rdPostSystemChat(dx3rdLineSp(actor, key, false), { actor });
    }
  }
}

/**
 * @param {Actor} doc
 * @param {object} prev
 * @param {object} next
 */
async function dx3rdEmitConditionSystemChat(doc, prev, next) {
  /** @type {{ line: string, variant?: "" | "status-apply" }[]} */
  const lines = [];

  for (const key of DX3RD_BAD_STATUS_ORDER) {
    const was = dx3rdCondActive(prev?.[key]);
    const now = dx3rdCondActive(next?.[key]);
    if (was === now) continue;
    if (was && !now) continue;
    // 사독·증오·공포 「적용」은 다이얼로그 저장 시에만 채팅 출력 (`poisoned-value-dialog` / `condition-target-token-dialog`)
    if ((key === "poisoned" || key === "hatred" || key === "fear") && now) continue;
    const line = dx3rdLineBadStatus(doc, prev, next, key, now);
    if (line) lines.push({ line, variant: "status-apply" });
  }

  {
    const key = "defeated";
    const was = dx3rdCondActive(prev?.[key]);
    const now = dx3rdCondActive(next?.[key]);
    if (!was && now && !dx3rdConsumeHpDefeatedTransition(doc, true)) {
      lines.push({ line: dx3rdLineDefeated(doc, now), variant: "status-apply" });
    }
  }

  for (const key of DX3RD_SP_ORDER) {
    const was = dx3rdCondActive(prev?.[key]);
    const now = dx3rdCondActive(next?.[key]);
    // 탑승/은밀/비행은 색상 구분 제외(기본 chat-system 스타일)
    if (!was && now) lines.push({ line: dx3rdLineSp(doc, key, now) });
  }

  for (const entry of lines) {
    await dx3rdPostSystemChat(entry.line, { variant: entry.variant ?? "", actor: doc });
  }
}

function registerDx3rdSystemChatHooks() {
  Hooks.on("preUpdateActor", (doc, changes) => {
    if (!(doc instanceof Actor)) return;
    if (doc.type !== "character" && doc.type !== "npc") return;
    if (!changes || typeof changes !== "object") return;

    if (foundry.utils.hasProperty(changes, "system.attributes.hp.value")) {
      const raw = Number(doc.system?.attributes?.hp?.value);
      const before = Number.isFinite(raw) ? Math.trunc(raw) : 0;
      _dx3rdPrevHp.set(doc, before);

      // HP 0 경계 이동과 시트의 전투 불능 상태값을 같은 Actor 업데이트에 포함한다.
      const targetRaw = Number(foundry.utils.getProperty(changes, "system.attributes.hp.value"));
      if (Number.isFinite(targetRaw)) {
        const target = Math.trunc(targetRaw);
        if (before > 0 && target <= 0) {
          foundry.utils.setProperty(changes, "system.conditions.defeated.active", true);
        } else if (before <= 0 && target > 0) {
          foundry.utils.setProperty(changes, "system.conditions.defeated.active", false);
        }
      }
    }

    if (foundry.utils.hasProperty(changes, "system.conditions")) {
      try {
        _dx3rdPrevConditions.set(doc, foundry.utils.duplicate(doc.system?.conditions ?? {}));
      } catch (_e) {
        _dx3rdPrevConditions.set(doc, {});
      }
    }
  });

  Hooks.on("updateActor", (doc, changes, options, userId) => {
    if (!(doc instanceof Actor)) return;
    if (doc.type !== "character" && doc.type !== "npc") return;
    if (userId !== game.userId) return;
    if (!changes || typeof changes !== "object") return;

    if (foundry.utils.hasProperty(changes, "system.attributes.hp.value")) {
      const before = _dx3rdPrevHp.get(doc);
      _dx3rdPrevHp.delete(doc);
      const rawAfter = Number(doc.system?.attributes?.hp?.value);
      const after = Number.isFinite(rawAfter) ? Math.trunc(rawAfter) : 0;
      if (Number.isFinite(before) && before !== after) {
        void dx3rdHandleHpChange(doc, before, after, {
          silentChat: options?.dx3rdSilentHpChat === true || options?.dx3rdSheetDirectResourceEdit === true,
          sourceLabel: String(options?.dx3rdHpChangeSourceLabel ?? "").trim()
        });
      }
    }

    if (!foundry.utils.hasProperty(changes, "system.conditions")) return;
    if (options?.dx3rdSilentConditionDialog === true) return; // 적용 알림도 억제(일괄 동기화·다이얼로그 등)

    const prev = _dx3rdPrevConditions.get(doc) ?? {};
    _dx3rdPrevConditions.delete(doc);
    const next = doc.system?.conditions ?? {};

    void dx3rdEmitConditionSystemChat(doc, prev, next);
  });

  Hooks.on("renderChatMessageHTML", (message, html) => {
    if (!message?.flags?.[DX3RD_SYSTEM_FLAG]?.systemChat) return;
    const el =
      html instanceof HTMLElement ? html : html && typeof html.get === "function" ? html.get(0) : html?.[0];
    if (!el?.classList) return;
    el.classList.add("dx3rd-system-message");
  });

  Hooks.on("renderChatMessageHTML", (message, html) => {
    if (!message?.flags?.[DX3RD_SYSTEM_FLAG]?.infoChat) return;
    const el =
      html instanceof HTMLElement ? html : html && typeof html.get === "function" ? html.get(0) : html?.[0];
    if (!el?.classList) return;
    el.classList.add("dx3rd-info-message");
  });
}

/**
 * 아이템 효과 적용 알림 첫 줄 — 본인(`appliedSelf`)과 대상 액터들을 한 줄에 나열(동일 액터는 한 번만, HTML 이스케이프).
 * @param {foundry.documents.Actor | null} sourceActor 본인 적용 시 포함되는 소스 액터
 * @param {boolean} appliedSelf 소스 아이템에 효과가 켜진 경우(`active` 등)
 * @param {Iterable<foundry.documents.Actor | null | undefined>} targetActors 대상에게 `applied`가 생성된 경우
 * @returns {string}
 */
function dx3rdFormatItemEffectRecipientNamesHtml(sourceActor, appliedSelf, targetActors) {
  const map = new Map();
  if (appliedSelf && sourceActor?.id) map.set(sourceActor.id, String(sourceActor.name ?? ""));
  for (const t of targetActors ?? []) {
    if (t?.id && !map.has(t.id)) map.set(t.id, String(t.name ?? ""));
  }
  return [...map.values()].map((n) => foundry.utils.escapeHTML(n)).join(", ");
}

Hooks.once("init", () => {
  registerDx3rdSystemChatHooks();
  window.DX3rdSystemChat = {
    post: dx3rdPostSystemChat,
    postHpChange: dx3rdHandleHpChange,
    postEffectRemovals: dx3rdPostEffectRemovalChatForKeys,
    formatItemEffectRecipientNamesHtml: dx3rdFormatItemEffectRecipientNamesHtml
  };
  window.DX3rdInfoChat = {
    post: dx3rdPostInfoChat
  };
});
