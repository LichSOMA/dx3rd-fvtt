/* global CONFIG, Hooks, foundry, game, Item, canvas */

/**
 * 로이스(`type: "lois"`) — 타입별 `system` 준비·월드 보정·승화 컷인·채팅 「로이스 추가」까지 **로이스 도메인 전부**.
 *
 * ---------------------------------------------------------------------------
 * 파일 내 순서 (위에서 아래로)
 * ---------------------------------------------------------------------------
 * 1. 데이터 — `ensureLoisSystemDefaults`, 컬러 규칙, `preCreate` / `preUpdate`, 기본 아이콘
 * 2. 승화 컷인 — DOM 오버레이·소켓 `broadcast` · `window.DX3rdSublimationCutIn` (`lois-sublimation-dialog` 등에서 호출)
 * 3. 채팅 컨텍스트 — 메시지 우클릭 「로이스 추가」→ `DX3rdLoisAddDialog`(별도 로드)
 * ---------------------------------------------------------------------------
 */

// =============================================================================
// 1. 로이스 아이템 데이터 (`prepareBaseData` 연동 · 월드 보정)
// =============================================================================

const _LOIS_TYPE_DEFAULT = "-";
const _LOIS_TYPE_KEYS = ["-", "D", "S", "M", "E"];
const _LOIS_COLOR_DEFAULT = "-";
const _LOIS_COLOR_KEYS = ["-", "Black", "Blue", "Green", "Orange", "Purple", "Red", "White", "Yellow"];

function _colorLoisRuleEnabled() {
  try {
    return Boolean(game.settings.get("dx3rd-fvtt", "ColorLoisOption"));
  } catch {
    return false;
  }
}

/**
 * 월드 설정「로이스 컬러 규칙」이 꺼져 있을 때, 모든 로이스(메모리 제외)의 `system.color`를 `-`로 맞춤.
 * 복수 클라이언트에서는 primary GM 한 명만 실행.
 */
async function resetLoisColorsWhenColorRuleDisabled() {
  // ready/onChange는 복수 클라이언트에서 동시에 호출될 수 있어 primary GM 한 명만 정리한다.
  if (window.DX3rdAuthority?.isCurrentGmTaskExecutor?.("") !== true) return;
  if (_colorLoisRuleEnabled()) return;

  const worldUpdates = [];
  for (const item of game.items) {
    if (item.type !== "lois") continue;
    if (item.system?.type === "M") continue;
    if (String(item.system?.color ?? "-").trim() === "-") continue;
    worldUpdates.push({ _id: item.id, "system.color": _LOIS_COLOR_DEFAULT });
  }
  if (worldUpdates.length) await Item.updateDocuments(worldUpdates);

  for (const actor of game.actors) {
    const embedded = [];
    for (const item of actor.items) {
      if (item.type !== "lois") continue;
      if (item.system?.type === "M") continue;
      if (String(item.system?.color ?? "-").trim() === "-") continue;
      embedded.push({ _id: item.id, "system.color": _LOIS_COLOR_DEFAULT });
    }
    if (embedded.length) await actor.updateEmbeddedDocuments("Item", embedded);
  }
}

/**
 * @param {object} system
 * @returns {object}
 */
function ensureLoisSystemDefaults(system) {
  const s = system ?? {};
  if (typeof s.description !== "string") s.description = "";
  if (typeof s.type !== "string") s.type = _LOIS_TYPE_DEFAULT;
  else s.type = String(s.type ?? "").trim() || _LOIS_TYPE_DEFAULT;
  if (!_LOIS_TYPE_KEYS.includes(s.type)) s.type = _LOIS_TYPE_DEFAULT;

  s.positive ??= {};
  if (typeof s.positive.feeling !== "string") s.positive.feeling = "";
  if (typeof s.positive.state !== "boolean") s.positive.state = false;

  s.negative ??= {};
  if (typeof s.negative.feeling !== "string") s.negative.feeling = "";
  if (typeof s.negative.state !== "boolean") s.negative.state = false;

  // D/E 로이스: 감정 선택 불가 — 상태 해제 + 감정 값은 "-"로 고정
  if (s.type === "D" || s.type === "E") {
    s.positive.state = false;
    s.negative.state = false;
    s.positive.feeling = "-";
    s.negative.feeling = "-";
  } else {
    // 상호배타: 둘 다 켜질 수 없음(긍정 우선)
    if (s.positive.state) s.negative.state = false;
    else if (s.negative.state) s.positive.state = false;

    // 메모리: 미체크 감정 값은 "-"
    if (s.type === "M") {
      if (!s.positive.state) s.positive.feeling = "-";
      if (!s.negative.state) s.negative.feeling = "-";
    }
  }

  /** M 로이스(메모리): 고정/타이터스/승화가 없다. */
  if (s.type === "M") {
    s.fixedCheck = false;
    s.titus = false;
    s.sublimation = false;
    s.color = _LOIS_COLOR_DEFAULT;
  } else {
    if (typeof s.fixedCheck !== "boolean") s.fixedCheck = false;
    if (typeof s.titus !== "boolean") s.titus = false;
    if (typeof s.sublimation !== "boolean") s.sublimation = false;
    // 고정 해제 시 컬러는 항상 `-`(불일치·잔존 값 방지)
    if (!s.fixedCheck) {
      s.color = _LOIS_COLOR_DEFAULT;
    } else {
      if (typeof s.color !== "string") s.color = _LOIS_COLOR_DEFAULT;
      else s.color = String(s.color ?? "").trim() || _LOIS_COLOR_DEFAULT;
      if (!_LOIS_COLOR_KEYS.includes(s.color)) s.color = _LOIS_COLOR_DEFAULT;
    }

    // 제약: 타이터스가 꺼져 있으면 승화는 불가, 승화가 켜져 있으면 타이터스는 반드시 켜짐
    if (!s.titus) s.sublimation = false;
    if (s.sublimation) s.titus = true;
  }
  return s;
}

Hooks.once("init", () => {
  CONFIG.DX3rd = CONFIG.DX3rd || {};
  CONFIG.DX3rd.defaultArtwork = CONFIG.DX3rd.defaultArtwork || {};
  CONFIG.DX3rd.defaultArtwork.Item = foundry.utils.mergeObject(CONFIG.DX3rd.defaultArtwork.Item || {}, {
    lois: "icons/svg/mystery-man.svg"
  });
});

window.DX3rdItemTypePrepare = window.DX3rdItemTypePrepare || {};
window.DX3rdItemTypePrepare.lois = ensureLoisSystemDefaults;

window.DX3rdItemUtils = Object.assign(window.DX3rdItemUtils || {}, {
  ensureLoisSystemDefaults,
  resetLoisColorsWhenColorRuleDisabled
});

Hooks.once("ready", async () => {
  await resetLoisColorsWhenColorRuleDisabled();
});

Hooks.on("preCreateItem", (document, data, options) => {
  if ((data?.type ?? document.type) !== "lois") return;
  if (options?.keepId || options?.fromCompendium) return;
  const system = foundry.utils.duplicate(data?.system ?? {});
  const next = ensureLoisSystemDefaults(system);
  document.updateSource({ system: next });
});

Hooks.on("preUpdateItem", (item, changes, _options, _userId) => {
  if (item.type !== "lois") return;
  const sys = changes.system;
  if (!sys || typeof sys !== "object") return;
  const merged = foundry.utils.mergeObject(item.system ?? {}, foundry.utils.duplicate(sys), { inplace: false, insertKeys: true, insertValues: true });
  const next = ensureLoisSystemDefaults(merged);
  changes.system = next;
});

// =============================================================================
// 2. 로이스 승화 컷인 — 오버레이·소켓 브로드캐스트 (`dx3rd-fvtt-socket.js` 수신)
//    HUD 플래그: `dx3rd-fvtt.hudImage` / `hudOffsetX` / `hudOffsetY` / `hudScale`
// =============================================================================

(function () {
  const SYSTEM_ID = "dx3rd-fvtt";

  /** @type {string} */
  const DOM_ID = "dx3rd-sublimation-cut-in";

  function getSetting(key, fallback) {
    try {
      return game.settings.get(SYSTEM_ID, key);
    } catch (_e) {
      return fallback;
    }
  }

  function isEnabled() {
    return getSetting("sublimationCutInEnabled", true) === true;
  }

  function getUserColorForActor(actor, overrideColor) {
    if (overrideColor && String(overrideColor).trim()) return String(overrideColor).trim();
    try {
      const c = game.user?.color;
      if (c) return String(c);
    } catch (_e) {
      /* ignore */
    }
    try {
      const owner = (game.users ?? []).find((u) => actor?.testUserPermission?.(u, "OWNER"));
      const c = owner?.color;
      if (c) return String(c);
    } catch (_e) {
      /* ignore */
    }
    return "#8a2be2";
  }

  function parseHexToRgbVars(hexColor) {
    try {
      const s = String(hexColor ?? "").trim();
      const hex = s.startsWith("#") ? s.slice(1) : s;
      if (hex.length !== 6) return null;
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      if (![r, g, b].every((n) => Number.isFinite(n))) return null;
      return { r, g, b };
    } catch (_e) {
      return null;
    }
  }

  function playSound() {
    try {
      const src = String(getSetting("sublimationCutInSound", "") ?? "").trim();
      const volumeRaw = Number(getSetting("sublimationCutInSoundVolume", 0.8));
      const volume = Number.isFinite(volumeRaw) ? Math.max(0, Math.min(1, volumeRaw)) : 0.8;
      if (!src) return;
      foundry.audio.AudioHelper.play({ src, volume, autoplay: true, loop: false }, true);
    } catch (_e) {
      /* ignore */
    }
  }

  /**
   * @param {foundry.documents.Actor} actor
   * @param {{ loisItemId?: string, choiceId?: string, userColor?: string }} [opts]
   */
  async function show(actor, opts = {}) {
    if (!isEnabled()) return;
    if (!actor) return;

    const prev = document.getElementById(DOM_ID);
    if (prev) prev.remove();

    const el = document.createElement("div");
    el.id = DOM_ID;
    el.className = "dx3rd-sublimation-cut-in";

    const hudImage = actor.getFlag?.(SYSTEM_ID, "hudImage");
    const actorImage = String(hudImage ?? "").trim() || String(actor.img ?? "").trim();
    const hudOffsetX = actor.getFlag?.(SYSTEM_ID, "hudOffsetX");
    const hudOffsetY = actor.getFlag?.(SYSTEM_ID, "hudOffsetY");
    const hudScale = actor.getFlag?.(SYSTEM_ID, "hudScale");

    const finalOffsetX = hudOffsetX !== null && hudOffsetX !== undefined ? Number(hudOffsetX) : 50;
    const finalOffsetY = hudOffsetY !== null && hudOffsetY !== undefined ? Number(hudOffsetY) : 50;
    const finalScale = hudScale !== null && hudScale !== undefined ? Number(hudScale) : 100;

    const cutInOffsetX = 50;
    const cutInOffsetY = 50 + (finalOffsetY - 50) * 0.5;

    const safeName = foundry.utils.escapeHTML(String(actor.name ?? ""));
    const safeImg = foundry.utils.escapeHTML(actorImage);

    el.innerHTML = `
      <div class="dx3rd-sublimation-cut-in__bg"></div>
      <div class="dx3rd-sublimation-cut-in__content">
        <div class="dx3rd-sublimation-cut-in__strip">
          <div class="dx3rd-sublimation-cut-in__strip-mask">
            <img
              src="${safeImg}"
              alt="${safeName}"
              class="dx3rd-sublimation-cut-in__actor-image"
              style="left:${cutInOffsetX}%; top:${cutInOffsetY}%; transform: translate(-50%, calc(-50% + 15px)) scale(${finalScale / 100});"
            />
          </div>
        </div>
        <div class="dx3rd-sublimation-cut-in__name-container">
          <div class="dx3rd-sublimation-cut-in__actor-name">${safeName}</div>
        </div>
      </div>
    `;

    const userColor = getUserColorForActor(actor, opts.userColor);
    el.style.setProperty("--dx3rd-cut-in-user-color", userColor);
    el.style.setProperty("--user-color", userColor);
    const rgb = parseHexToRgbVars(userColor);
    if (rgb) {
      el.style.setProperty("--dx3rd-cut-in-user-color-r", String(rgb.r));
      el.style.setProperty("--dx3rd-cut-in-user-color-g", String(rgb.g));
      el.style.setProperty("--dx3rd-cut-in-user-color-b", String(rgb.b));
      el.style.setProperty("--user-color-r", String(rgb.r));
      el.style.setProperty("--user-color-g", String(rgb.g));
      el.style.setProperty("--user-color-b", String(rgb.b));
    }

    document.body.appendChild(el);
    playSound();

    requestAnimationFrame(() => el.classList.add("is-active"));
    setTimeout(() => el.classList.add("is-fade"), 1500);
    setTimeout(() => el.remove(), 2000);
  }

  /**
   * 승화 컷인 브로드캐스트(현재 접속 중인 사용자에게).
   * @param {foundry.documents.Actor} actor
   * @param {foundry.documents.Item} loisItem
   * @param {string} choiceId
   */
  async function broadcast(actor, loisItem, choiceId) {
    if (!isEnabled()) return;
    if (!actor) return;
    const userColor = getUserColorForActor(actor, null);
    const recipientIds = (game.users ?? []).filter((u) => u.active).map((u) => u.id);
    const payload = {
      actorId: String(actor.id ?? ""),
      loisItemId: String(loisItem?.id ?? ""),
      choiceId: String(choiceId ?? ""),
      userColor
    };
    game.socket.emit(`system.${SYSTEM_ID}`, {
      action: "dx3rdShowSublimationCutIn",
      recipientIds,
      payload
    });
    if (recipientIds.includes(game.user.id)) {
      await show(actor, { userColor });
    }
  }

  Hooks.once("init", () => {
    window.DX3rdSublimationCutIn = { show, broadcast };
  });
})();

// =============================================================================
// 3. 채팅 「로이스 추가」 컨텍스트 메뉴 (`dialogs/lois-add-dialog.js` 의 `DX3rdLoisAddDialog`)
// =============================================================================

(function () {
  const MENU_KEY = "DX3rd.Lois.Add";

  function trimNameBeforePipe(raw) {
    const s = String(raw ?? "").trim();
    const i = s.indexOf("|");
    return (i >= 0 ? s.slice(0, i) : s).trim();
  }

  function selectedActorSingle() {
    const list = canvas?.tokens?.controlled ?? [];
    if (!Array.isArray(list) || list.length !== 1) return null;
    return list[0]?.actor ?? null;
  }

  function speakerActorFromMessage(msg) {
    const sp = msg?.speaker ?? null;
    const actorId = String(sp?.actor ?? "").trim();
    const tokenId = String(sp?.token ?? "").trim();
    if (!actorId || tokenId) return null;
    return game.actors.get(actorId) ?? null;
  }

  function hasLoisNamed(actor, name) {
    if (!actor?.items) return false;
    const want = trimNameBeforePipe(name);
    if (!want) return false;
    for (const it of actor.items) {
      if (String(it.type ?? "") !== "lois") continue;
      if (trimNameBeforePipe(it.name) === want) return true;
    }
    return false;
  }

  function canShowForMessage(msg) {
    const target = selectedActorSingle();
    if (!target) return false;
    const src = speakerActorFromMessage(msg);
    if (!src) return false;
    if (String(src.id) === String(target.id)) return false;
    if (hasLoisNamed(target, src.name)) return false;
    return true;
  }

  function resolveMessageFromTarget(target) {
    const li = target?.closest?.(".chat-message");
    const id = li?.dataset?.messageId;
    if (!id) return null;
    return game.messages.get(id) ?? null;
  }

  function register() {
    Hooks.on("getChatMessageContextOptions", (...args) => {
      const menuItems = args.find((x) => Array.isArray(x));
      if (!menuItems) return;

      menuItems.unshift({
        label: game.i18n.localize(MENU_KEY),
        icon: '<i class="fa-solid fa-link"></i>',
        visible: (_li) => {
          try {
            const el = _li?.[0] ?? _li;
            const liEl = el instanceof HTMLElement ? el : null;
            const id = liEl?.dataset?.messageId;
            if (!id) return false;
            const msg = game.messages.get(id);
            if (!msg) return false;
            return canShowForMessage(msg);
          } catch {
            return false;
          }
        },
        onClick: async (_event, target) => {
          const msg = resolveMessageFromTarget(target);
          if (!msg) return;
          if (!canShowForMessage(msg)) return;
          const src = speakerActorFromMessage(msg);
          const tgt = selectedActorSingle();
          if (!src || !tgt) return;
          if (typeof window.DX3rdLoisAddDialog?.open !== "function") return;
          await window.DX3rdLoisAddDialog.open(src, tgt);
        }
      });
    });
  }

  Hooks.once("init", () => {
    register();
  });
})();
