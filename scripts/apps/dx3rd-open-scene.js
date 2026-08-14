/* global Hooks, foundry, game, ui, ChatMessage */

(function () {
  const SYSTEM_ID = "dx3rd-fvtt";
  const OVERLAY_ID = "dx3rd-open-scene-overlay";
  const TOOL_NAME = "dx3rd-open-scene";
  const SETTING_HISTORY = "openSceneHistory";
  const PREFIX_SCENE_OPEN = "SCENE-OPEN";
  const PREFIX_SCENE_CLOSE = "SCENE-CLOSE";
  const PREFIX_SESSION_PRE = "PRE-PLAY";
  const PREFIX_SESSION_AFTER = "AFTER-PLAY";

  /** @type {{ history: Array<{ number: number, name: string, appearingNames: string[] }> }} */
  const _state = { history: [] };
  /** @type {{ prevSceneId: string|null, nextSceneId: string|null }} */
  const _sceneSwitch = { prevSceneId: null, nextSceneId: null };

  function loadHistoryFromSettings() {
    try {
      const v = game.settings.get(SYSTEM_ID, SETTING_HISTORY);
      if (Array.isArray(v)) {
        _state.history = v
          .filter((e) => e && typeof e === "object")
          .map((e) => ({
            number: Math.max(1, Math.trunc(Number(e.number) || 1)),
            name: String(e.name ?? "").trim(),
            appearingNames: Array.isArray(e.appearingNames) ? e.appearingNames.map((s) => String(s ?? "").trim()).filter(Boolean) : []
          }))
          .filter((e) => e.name || e.number)
          .slice(-50);
      }
    } catch (_e) {
      // ignore
    }
  }

  async function saveHistoryToSettings() {
    if (!game.user?.isGM) return;
    try {
      const v = _state.history.slice(-50);
      await game.settings.set(SYSTEM_ID, SETTING_HISTORY, v);
    } catch (_e) {
      // ignore
    }
  }

  /** @returns {foundry.documents.User|null} */
  function getActiveGmUser() {
    return game.users?.find((u) => u.active && u.isGM) ?? game.users?.find((u) => u.isGM) ?? null;
  }

  function speakerForGmUser(gmUser) {
    const base = ChatMessage.getSpeaker({ user: gmUser ?? undefined });
    return { ...base, scene: null, actor: null, token: null, alias: gmUser?.name ?? "GM" };
  }

  async function executeMacrosByPrefix(prefix) {
    if (!game.user?.isGM) return;
    const p = String(prefix ?? "").trim();
    if (!p) return;
    const macros = (game.macros ?? []).filter((m) => String(m?.name ?? "").startsWith(p));
    for (const macro of macros) {
      try {
        await macro.execute();
      } catch (e) {
        console.error(`dx3rd-fvtt | scene macro failed: ${macro?.name ?? ""}`, e);
      }
    }
  }

  async function postOpenSceneChatMessage(lines) {
    const gm = getActiveGmUser();
    if (!gm) return;
    const safeLines = (Array.isArray(lines) ? lines : [])
      .map((s) => foundry.utils.escapeHTML(String(s ?? "").trim()))
      .filter(Boolean);
    if (!safeLines.length) return;
    await ChatMessage.create({
      user: gm.id,
      speaker: speakerForGmUser(gm),
      content: `<div class="dx3rd-open-scene-msg">${safeLines.join("<br>")}</div>`
    });
  }

  async function postOpenSceneStartedMessage({ number, name, appearingNames }) {
    const gm = getActiveGmUser();
    if (!gm) return;
    const n = Math.max(1, Math.trunc(Number(number) || 1));
    const nm = String(name ?? "").trim();
    const titleText = nm ? game.i18n.format("DX3rd.OpenScene.ChatSceneTitleFormat", { number: n, name: nm }) : `#${n}`;
    const title = foundry.utils.escapeHTML(titleText);
    const appearTitle = foundry.utils.escapeHTML(game.i18n.localize("DX3rd.OpenScene.ChatAppearingTitle"));

    const names = Array.isArray(appearingNames) ? appearingNames.map((s) => String(s ?? "").trim()).filter(Boolean) : [];
    const appearHtml = names.length
      ? `<div class="dx3rd-open-scene-msg__appear">${appearTitle}<br>${names
          .map((s) => `・${foundry.utils.escapeHTML(s)}`)
          .join("<br>")}</div>`
      : "";

    const html = `
<div class="dx3rd-open-scene-msg">
  <div class="dx3rd-open-scene-msg__title">${title}</div>
</div>
${appearHtml}`;

    await ChatMessage.create({
      user: gm.id,
      speaker: speakerForGmUser(gm),
      content: html
    });
  }

  async function postOpenSceneTitleOnly(titleText) {
    const gm = getActiveGmUser();
    if (!gm) return;
    const title = foundry.utils.escapeHTML(String(titleText ?? "").trim());
    if (!title) return;
    const html = `
<div class="dx3rd-open-scene-msg">
  <div class="dx3rd-open-scene-msg__title">${title}</div>
</div>`;
    await ChatMessage.create({
      user: gm.id,
      speaker: speakerForGmUser(gm),
      content: html
    });
  }

  function activePlayerUsers() {
    return (game.users ?? []).filter((u) => u.active && !u.isGM);
  }

  function buildHistoryHtml() {
    const esc = window.DX3rdOverlayDialog?.esc ?? ((s) => foundry.utils.escapeHTML(String(s ?? "")));
    const items = _state.history.slice(-30).map((h) => {
      const n = Math.max(1, Math.trunc(Number(h.number) || 1));
      const name = String(h.name ?? "").trim();
      return `<div class="dx3rd-open-scene__history-item">${esc(name ? `#${n} ${name}` : `#${n}`)}</div>`;
    });
    if (!items.length) {
      return `<div class="dx3rd-open-scene__history-empty">${esc(
        game.i18n.localize("DX3rd.OpenScene.HistoryEmpty")
      )}</div>`;
    }
    return `<div class="dx3rd-open-scene__history-list">${items.join("")}</div>`;
  }

  function buildContentHtml({ defaultNumber, defaultName }) {
    const esc = window.DX3rdOverlayDialog?.esc ?? ((s) => foundry.utils.escapeHTML(String(s ?? "")));
    const players = activePlayerUsers();

    const playerRows = players.length
      ? players
          .map((u) => {
            const ch = u.character?.name ? String(u.character.name) : game.i18n.localize("DX3rd.OpenScene.UnassignedCharacter");
            const uname = String(u.name ?? "").trim() || "—";
            return `
<div class="dx3rd-open-scene__player" data-user-id="${esc(u.id)}">
  <div class="dx3rd-open-scene__player-left">
    <span class="dx3rd-open-scene__player-character">${esc(ch)}</span>
    <span class="dx3rd-open-scene__player-user">${esc(uname)}</span>
  </div>
  <input class="dx3rd-open-scene__player-check" type="checkbox" data-user-id="${esc(u.id)}" />
</div>`;
          })
          .join("")
      : `<div class="dx3rd-open-scene__players-empty">${esc(game.i18n.localize("DX3rd.OpenScene.NoConnectedPlayers"))}</div>`;

    return `
<div class="dx3rd-open-scene">
  <div class="dx3rd-open-scene__main">
    <div class="dx3rd-open-scene__fields">
    <label class="dx3rd-open-scene__field">
      <span class="dx3rd-open-scene__label">${esc(game.i18n.localize("DX3rd.OpenScene.SceneNumber"))}</span>
      <input id="dx3rd-open-scene__number" class="dx3rd-open-scene__input" type="number" min="1" step="1" value="${esc(
        defaultNumber
      )}" />
    </label>
    <label class="dx3rd-open-scene__field">
      <span class="dx3rd-open-scene__label">${esc(game.i18n.localize("DX3rd.OpenScene.SceneName"))}</span>
      <input id="dx3rd-open-scene__name" class="dx3rd-open-scene__input" type="text" value="${esc(defaultName)}" />
    </label>
    </div>

    <div class="dx3rd-open-scene__section dx3rd-open-scene__section--players">
      <div class="dx3rd-open-scene__section-title">${esc(game.i18n.localize("DX3rd.OpenScene.PlayersTitle"))}</div>
      <div class="dx3rd-open-scene__players">${playerRows}</div>
    </div>

    <div class="dx3rd-open-scene__buttons"></div>
  </div>

  <div class="dx3rd-open-scene__side">
    <div class="dx3rd-open-scene__section dx3rd-open-scene__section--history">
      <div class="dx3rd-open-scene__section-title">${esc(game.i18n.localize("DX3rd.OpenScene.HistoryTitle"))}</div>
      <div class="dx3rd-open-scene__history">${buildHistoryHtml()}</div>
    </div>
  </div>
</div>`;
  }

  function readDialogValues() {
    const root = document.getElementById(OVERLAY_ID);
    if (!root) return null;
    const numberEl = root.querySelector("#dx3rd-open-scene__number");
    const nameEl = root.querySelector("#dx3rd-open-scene__name");
    const number = Math.max(1, Math.trunc(Number(numberEl?.value ?? 1) || 1));
    const name = String(nameEl?.value ?? "").trim();
    const checkedIds = [...root.querySelectorAll('.dx3rd-open-scene__player-check[data-user-id]:checked')]
      .map((el) => String(el.getAttribute("data-user-id") ?? "").trim())
      .filter(Boolean);
    const appearingNames = checkedIds
      .map((id) => {
        const u = game.users?.get?.(id) ?? null;
        const ch = u?.character?.name ? String(u.character.name) : "";
        return ch || (u?.name ? String(u.name) : "");
      })
      .filter(Boolean);
    return { number, name, checkedIds, appearingNames };
  }

  async function runDisableHooksForTiming(timing) {
    const t = String(timing ?? "").trim();
    if (!t) return;
    const dh = window.DX3rdDisableHooks;
    if (typeof dh?.runForAll !== "function") return;
    await dh.runForAll(t);
  }

  /**
   * 장면 정리 시퀀스
   * - 장면 열기: afterScenario 제외
   * - 세션 종료: afterScenario 포함
   * @param {{ includeScenario?: boolean, log?: boolean, logLabel?: string }} [options]
   */
  async function runDisableHooksForSceneFlow(options) {
    const o = options ?? {};
    const includeScenario = o.includeScenario === true;
    const log = o.log === true;
    const label = String(o.logLabel ?? "").trim() || "open scene";

    const timings = ["afterRoll", "afterDamageRoll", "afterReaction", "afterSpell", "afterMajor", "afterMain", "afterRound", "afterScene"];
    if (includeScenario) timings.push("afterScenario");

    if (log) console.log(`dx3rd-fvtt | ${label} | disable hooks start`, { timings });
    for (const t of timings) {
      await runDisableHooksForTiming(t);
      if (log) console.log(`dx3rd-fvtt | ${label} | disable hook executed: ${t}`);
    }
  }

  async function open() {
    if (!game.user?.isGM) {
      ui.notifications?.warn(game.i18n.localize("DX3rd.OpenScene.WarnGMOnly"));
      return null;
    }

    const last = _state.history[_state.history.length - 1] ?? null;
    const defaultNumber = last?.number ? Math.max(1, Number(last.number) + 1) : 1;
    const defaultName = "";

    const dlg = window.DX3rdOverlayDialog;
    if (!dlg?.wait) return null;

    const title = game.i18n.localize("DX3rd.OpenScene.ToolTitle");
    return await dlg.wait({
      id: OVERLAY_ID,
      title,
      width: 640,
      closeOnEsc: true,
      content: buildContentHtml({ defaultNumber, defaultName }),
      buttonsInBodySelector: ".dx3rd-open-scene__buttons",
      onRender: () => {
        const root = document.getElementById(OVERLAY_ID);
        if (!root) return null;
        const main = root.querySelector(".dx3rd-open-scene__main");
        const side = root.querySelector(".dx3rd-open-scene__side");
        if (!(main instanceof HTMLElement) || !(side instanceof HTMLElement)) return null;

        const sync = () => {
          const h = Math.max(0, Math.trunc(main.getBoundingClientRect().height));
          if (h > 0) side.style.maxHeight = `${h}px`;
          side.style.overflow = "auto";
        };

        sync();
        let ro = null;
        try {
          if (globalThis.ResizeObserver) {
            ro = new ResizeObserver(() => sync());
            ro.observe(main);
          }
        } catch (_e) {
          ro = null;
        }
        window.addEventListener("resize", sync, { passive: true });
        return () => {
          try {
            ro?.disconnect?.();
          } catch (_e) {
            // ignore
          }
          window.removeEventListener("resize", sync);
        };
      },
      buttons: [
        {
          label: game.i18n.localize("Basic.Confirm"),
          callback: async () => {
            const v = readDialogValues();
            if (!v) return null;

            await runDisableHooksForSceneFlow({ includeScenario: false, log: true, logLabel: "open scene" });

            await postOpenSceneStartedMessage({
              number: v.number,
              name: v.name,
              appearingNames: v.appearingNames
            });

            _state.history.push({ number: v.number, name: v.name, appearingNames: v.appearingNames });
            await saveHistoryToSettings();
            return v;
          }
        },
        { divider: true },
        {
          label: game.i18n.localize("DX3rd.OpenScene.SessionStart"),
          callback: async () => {
            await executeMacrosByPrefix(PREFIX_SESSION_PRE);
            await postOpenSceneTitleOnly(game.i18n.localize("DX3rd.OpenScene.SessionStart"));
            return { sessionStart: true };
          }
        },
        {
          label: game.i18n.localize("DX3rd.OpenScene.SessionEnd"),
          callback: async () => {
            await runDisableHooksForSceneFlow({ includeScenario: true, log: true, logLabel: "close session" });
            await executeMacrosByPrefix(PREFIX_SESSION_AFTER);
            await postOpenSceneTitleOnly(game.i18n.localize("DX3rd.OpenScene.SessionEnd"));

            _state.history = [];
            await saveHistoryToSettings();
            console.log("dx3rd-fvtt | close session | scene history cleared");
            return { sessionEnd: true };
          }
        }
      ]
    });
  }

  Hooks.once("init", () => {
    window.DX3rdOpenScene = { open, _state };
  });

  Hooks.once("ready", () => {
    loadHistoryFromSettings();
    try {
      _sceneSwitch.prevSceneId = game.scenes?.active?.id ? String(game.scenes.active.id) : null;
    } catch (_e) {
      _sceneSwitch.prevSceneId = null;
    }
  });

  /**
   * 장면 전환 매크로:
   * - 새 장면으로 넘어가기 직전: SCENE-CLOSE*
   * - 새 장면이 오픈된 직후(canvasReady): SCENE-OPEN*
   */
  Hooks.on("preUpdateScene", (scene, changes, _options, userId) => {
    try {
      if (!game.user?.isGM) return;
      if (userId && userId !== game.userId) return;
      if (!changes || changes.active !== true) return;
      const nextId = String(scene?.id ?? "").trim();
      if (!nextId) return;
      const prevId = String(game.scenes?.active?.id ?? _sceneSwitch.prevSceneId ?? "").trim();
      _sceneSwitch.prevSceneId = prevId || null;
      _sceneSwitch.nextSceneId = nextId;
      if (prevId && prevId !== nextId) {
        void executeMacrosByPrefix(PREFIX_SCENE_CLOSE);
      }
    } catch (_e) {
      // ignore
    }
  });

  Hooks.on("canvasReady", () => {
    try {
      if (!game.user?.isGM) return;
      const activeId = String(game.scenes?.active?.id ?? "").trim();
      if (!activeId) return;
      const pending = String(_sceneSwitch.nextSceneId ?? "").trim();
      // 초기 로드 등: pending이 없으면 그냥 현재를 prev로만 기록
      if (!pending) {
        _sceneSwitch.prevSceneId = activeId;
        return;
      }
      if (pending !== activeId) return;
      _sceneSwitch.prevSceneId = activeId;
      _sceneSwitch.nextSceneId = null;
      void executeMacrosByPrefix(PREFIX_SCENE_OPEN);
    } catch (_e) {
      // ignore
    }
  });

  /**
   * FVTT14: Scene Controls Tool 주입
   * @param {any} controls
   */
  function injectSceneControlTool(controls) {
    if (!game.user?.isGM) return;
    if (!controls?.tokens?.tools) return;
    controls.tokens.tools[TOOL_NAME] = {
      name: TOOL_NAME,
      order: 9,
      title: "DX3rd.OpenScene.ToolTitle",
      icon: "fa-solid fa-clapperboard",
      toggle: false,
      button: true,
      onChange: (_event, _active) => {
        void open();
      },
      visible: true
    };
  }

  Hooks.on("getSceneControlButtons", (controls) => injectSceneControlTool(controls));
})();

