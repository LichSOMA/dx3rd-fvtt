/* global Hooks, foundry, game, ui, CONST */

(function () {
  const SYSTEM_ID = "dx3rd-fvtt";
  const FLAG_SCOPE = SYSTEM_ID;

  const SETTINGS = {
    autoOpenOnReady: "actionHudAutoOpenOnReady",
    autoOpenOnCombatStart: "actionHudAutoOpenOnCombatStart",
    autoCloseOnCombatEnd: "actionHudAutoCloseOnCombatEnd"
  };

  const HUD_KIND_KEY = "hud.kind";
  const HUD_IMG_KEY = "hud.image";
  const HUD_OFF_X_KEY = "hud.offsetX";
  const HUD_OFF_Y_KEY = "hud.offsetY";
  const HUD_SCALE_KEY = "hud.scale";

  const PLAYER_HUD_ID = "dx3rd-player-hud";
  const ENEMY_HUD_ID = "dx3rd-enemy-hud";

  /**
   * HUD 부모 — `document.body`가 아닌 FVTT `#interface`에 두어 taskbar·하단 UI 모듈과 같은 UI 트리·스택에서 동작하도록 한다.
   * (body 직속 fixed는 태스크바 위에 떠 겹침/클릭 층이 꼬일 수 있음)
   * @returns {HTMLElement}
   */
  function getHudContainerParent() {
    return document.getElementById("interface") || document.getElementById("ui") || document.body;
  }

  /** 에셋 — `blood-mark-a.png`, `blood-mark-b.png`, `blood-mark-c.png` */
  const BLOOD_MARK_KEYS = ["a", "b", "c"];

  /** layerIndex 1→a, 2→b, 3→c */
  function bloodMarkAssetUrl(layerIndex) {
    const i = Math.clamp(Math.trunc(Number(layerIndex) || 1), 1, BLOOD_MARK_KEYS.length);
    const suffix = BLOOD_MARK_KEYS[i - 1];
    const path = `systems/${SYSTEM_ID}/assets/blood-mark-${suffix}.png`;
    return typeof foundry.utils?.getRoute === "function" ? foundry.utils.getRoute(path) : path;
  }

  /**
   * lichsoma-dx3rd-hud와 동일: 남은 HP%에 따라 투명→진하게 (opacity = 1 - hpPct/100).
   * a: hpPct < 75, b: hpPct < 50, c: hpPct ≤ 25 일 때만 공식 적용, 아니면 0.
   * hpPct = (현재 HP / max) × 100
   */
  function bloodMarkOpacityForLayer(hpPct, layerIndex) {
    const base = Math.max(0, 1 - hpPct / 100);
    if (layerIndex === 1) return hpPct < 75 ? base : 0;
    if (layerIndex === 2) return hpPct < 50 ? base : 0;
    if (layerIndex === 3) return hpPct <= 25 ? base : 0;
    return 0;
  }

  /** @param {HTMLElement} row */
  function clearEncHudTimers(row) {
    const arr = row.dx3rdHudEncTimers;
    if (Array.isArray(arr)) {
      for (const id of arr) window.clearTimeout(id);
      arr.length = 0;
    }
  }

  const HUD_HP_ANIM_MS = 300;

  /**
   * HP 바: CSS transition 대신 Web Animations API (코어·스타일이 transform transition을 무력화하는 경우 대비).
   * @param {HTMLElement} row
   * @param {HTMLElement} hpFill
   * @param {number} sx 0..1
   * @param {string} hpColor rgb(...)
   */
  function applyHpFillAnimated(row, hpFill, sx, hpColor) {
    hpFill.style.width = "100%";
    const key = "dx3rdHudHpSx";
    const oldStr = row.dataset[key];
    const prevSx =
      oldStr === undefined || oldStr === ""
        ? sx
        : Number.parseFloat(oldStr);
    row.dataset[key] = String(sx);

    if (oldStr === undefined || oldStr === "" || !Number.isFinite(prevSx) || Math.abs(prevSx - sx) < 1e-6) {
      hpFill.style.transform = `scaleX(${sx})`;
      hpFill.style.backgroundColor = hpColor;
      return;
    }

    for (const a of hpFill.getAnimations()) a.cancel();

    const cs = getComputedStyle(hpFill);
    const fromColor = cs.backgroundColor || hpColor;

    hpFill
      .animate(
        [
          { transform: `scaleX(${prevSx})`, backgroundColor: fromColor },
          { transform: `scaleX(${sx})`, backgroundColor: hpColor }
        ],
        { duration: HUD_HP_ANIM_MS, easing: "ease-in-out", fill: "forwards" }
      )
      .finished?.finally(() => {
        if (!hpFill.isConnected) return;
        hpFill.style.transform = `scaleX(${sx})`;
        hpFill.style.backgroundColor = hpColor;
      })
      ?.catch(() => {});
  }

  /**
   * lichsoma-dx3rd-hud `updatePCHUDRow` / `updateEnemyHUDRow` 와 동일:
   * 침식률 변경 시 seg 증가는 1→2→3 순, 감소는 3→2→1 순으로 지연 적용(각 300ms) + CSS width 트랜지션.
   * @param {HTMLElement} row
   * @param {boolean} isPc
   * @param {number} encValue 0..300
   */
  function updateEncBarAnimated(row, isPc, encValue) {
    const prefix = isPc ? "pc" : "enemy";
    const fill1 = row.querySelector(`.${prefix}-bar-enc .${prefix}-enc-fill-1`);
    const fill2 = row.querySelector(`.${prefix}-bar-enc .${prefix}-enc-fill-2`);
    const fill3 = row.querySelector(`.${prefix}-bar-enc .${prefix}-enc-fill-3`);

    const seg1 = Math.min(encValue, 100);
    const seg2 = encValue > 100 ? Math.min(encValue - 100, 100) : 0;
    const seg3 = encValue > 200 ? Math.min(encValue - 200, 100) : 0;

    /* dataset 없음 = 첫 동기화만 즉시 적용(encMissing 직후 등 DOM 역산 금지 — fill1 100%가 prevEnc 100으로 잡혀 0~100 구간이 망가짐) */
    if (!row.dataset.dx3rdHudEnc) {
      row.dataset.dx3rdHudEnc = String(encValue);
      if (fill1) fill1.style.width = `${seg1}%`;
      if (fill2) fill2.style.width = `${seg2}%`;
      if (fill3) fill3.style.width = `${seg3}%`;
      return;
    }

    const prevEnc = parseInt(row.dataset.dx3rdHudEnc ?? "", 10);

    /* 목표값이 이미 dataset과 같으면 스킵. 이 검사는 clearEncHudTimers보다 먼저 해야 한다.
     * 감소 애니메이션은 fill3→(300ms)→fill2→(300ms)→fill1 순 setTimeout으로 진행되는데,
     * 디바운스 재렌더가 목표값만 반영한 두 번째 updateEncBarAnimated를 부르면
     * 먼저 clearEncHudTimers가 타이머를 지우고 조기 return하면 막대가 전혀 줄지 않은 것처럼 보인다(HUD만 두드러짐). */
    if (!Number.isNaN(prevEnc) && prevEnc === encValue) {
      return;
    }

    clearEncHudTimers(row);
    if (!Array.isArray(row.dx3rdHudEncTimers)) row.dx3rdHudEncTimers = [];

    const pushT = (fn, ms) => {
      row.dx3rdHudEncTimers.push(window.setTimeout(fn, ms));
    };

    const prev = Number.isNaN(prevEnc) ? encValue : prevEnc;

    /**
     * 구간(0~100 / 101~200 / 201~300) **내** 변화는 증가/감소 모두 동일하게 “즉시 width 트랜지션(0.3s)”만 적용한다.
     * (경계를 넘을 때만 300ms/600ms 단계 지연을 사용)
     */
    const prevBucket = Math.clamp(Math.floor(prev / 100), 0, 2);
    const nextBucket = Math.clamp(Math.floor(encValue / 100), 0, 2);
    if (prevBucket === nextBucket) {
      row.dataset.dx3rdHudEnc = String(encValue);
      if (prevBucket === 0) {
        if (fill2) fill2.style.width = "0%";
        if (fill3) fill3.style.width = "0%";
        void fill1?.offsetWidth;
        window.requestAnimationFrame(() => {
          if (fill1?.isConnected) fill1.style.width = `${seg1}%`;
        });
        return;
      }
      if (prevBucket === 1) {
        if (fill1) fill1.style.width = "100%";
        if (fill3) fill3.style.width = "0%";
        void fill2?.offsetWidth;
        window.requestAnimationFrame(() => {
          if (fill2?.isConnected) fill2.style.width = `${seg2}%`;
        });
        return;
      }
      // prevBucket === 2
      if (fill1) fill1.style.width = "100%";
      if (fill2) fill2.style.width = "100%";
      void fill3?.offsetWidth;
      window.requestAnimationFrame(() => {
        if (fill3?.isConnected) fill3.style.width = `${seg3}%`;
      });
      return;
    }

    if (encValue > prev) {
      /* 0~100 구간(seg1<100): 목표 폭은 rAF에서 적용한다. dataset을 미리 목표값으로 올리면
       * 같은 프레임에 두 번째 updateEncBarAnimated가 들어와 prevEnc===encValue로 빠져
       * fill 폭이 한 번도 안 바뀌는 버그가 난다(HUD 인라인 수정 직후 등). */
      if (seg1 < 100) {
        if (fill2) fill2.style.width = "0%";
        if (fill3) fill3.style.width = "0%";
        void fill1?.offsetWidth;
        window.requestAnimationFrame(() => {
          if (fill1?.isConnected) fill1.style.width = `${seg1}%`;
          row.dataset.dx3rdHudEnc = String(encValue);
        });
      } else {
        const applySeg1PlusIncrease = () => {
          void fill1?.offsetWidth;
          if (fill1) fill1.style.width = `${seg1}%`;
          if (seg1 >= 100) {
            pushT(() => {
              if (fill2) fill2.style.width = `${seg2}%`;
            }, 300);
          } else {
            if (fill2) fill2.style.width = "0%";
            if (fill3) fill3.style.width = "0%";
          }
          if (seg1 >= 100 && seg2 >= 100) {
            pushT(() => {
              if (fill3) fill3.style.width = `${seg3}%`;
            }, 600);
          } else if (seg2 < 100) {
            if (fill3) fill3.style.width = "0%";
          }
        };

        /*
         * 0→300처럼 prev<100 에서 seg1 이 100%가 되는 경우: fill1 폭을 다음 프레임에서 주면
         * CSS width 트랜지션(0~100 블록)이 살아나고, 이후 300ms·600ms 단계와 시간축이 맞는다.
         * dataset 도 rAF 안에서 올려 같은 프레임 조기 동등 검사로 막대가 스킵되는 일을 피한다.
         */
        if (prev < 100 && seg1 >= 100) {
          if (fill2) fill2.style.width = "0%";
          if (fill3) fill3.style.width = "0%";
          window.requestAnimationFrame(() => {
            row.dataset.dx3rdHudEnc = String(encValue);
            applySeg1PlusIncrease();
          });
        } else {
          row.dataset.dx3rdHudEnc = String(encValue);
          applySeg1PlusIncrease();
        }
      }
    } else if (encValue < prev) {
      row.dataset.dx3rdHudEnc = String(encValue);
      if (fill3) fill3.style.width = `${seg3}%`;
      pushT(() => {
        if (fill2) fill2.style.width = `${seg2}%`;
      }, 300);
      pushT(() => {
        if (fill1) fill1.style.width = `${seg1}%`;
      }, 600);
    } else {
      row.dataset.dx3rdHudEnc = String(encValue);
      if (fill1) fill1.style.width = `${seg1}%`;
      if (fill2) fill2.style.width = `${seg2}%`;
      if (fill3) fill3.style.width = `${seg3}%`;
    }
  }

  function hudKind(actor) {
    // 포커스(FS용)는 HUD 대상이 아님 — 플래그와 무관하게 항상 npc(목록 미표시)와 동일 취급
    if (actor?.type === "focus") return "npc";
    const k = actor?.getFlag?.(FLAG_SCOPE, HUD_KIND_KEY);
    const s = String(k ?? "").trim();
    return s || "npc";
  }

  function isHudActorKind(actor, kinds) {
    const k = hudKind(actor);
    return kinds.includes(k);
  }

  function canEditActorHud(actor) {
    try {
      return !!actor?.canUserModify?.(game.user, "update");
    } catch {
      return false;
    }
  }

  function hasEncroachment(actor) {
    const v = actor?.system?.attributes?.encroachment?.value;
    return v !== undefined && v !== null;
  }

  function hudImgSettings(actor) {
    const hudImage = String(actor?.getFlag?.(FLAG_SCOPE, HUD_IMG_KEY) ?? "").trim();
    const hudOffsetX = Number(actor?.getFlag?.(FLAG_SCOPE, HUD_OFF_X_KEY));
    const hudOffsetY = Number(actor?.getFlag?.(FLAG_SCOPE, HUD_OFF_Y_KEY));
    const hudScale = Number(actor?.getFlag?.(FLAG_SCOPE, HUD_SCALE_KEY));
    return {
      hudImage: hudImage || "",
      hudOffsetX: Number.isFinite(hudOffsetX) ? Math.trunc(hudOffsetX) : 50,
      hudOffsetY: Number.isFinite(hudOffsetY) ? Math.trunc(hudOffsetY) : 50,
      hudScale: Number.isFinite(hudScale) ? Math.trunc(hudScale) : 100
    };
  }

  function clampInt(n, min, max) {
    const v = Math.trunc(Number(n) || 0);
    return Math.max(min, Math.min(max, v));
  }

  function esc(s) {
    return foundry.utils.escapeHTML(String(s ?? ""));
  }

  function fmtSigned(n) {
    const v = Math.trunc(Number(n) || 0);
    return v > 0 ? `+${v}` : String(v);
  }

  function isNpcActor(actor) {
    const t = actor?.type;
    return t === "npc" || t === "focus";
  }

  /**
   * HUD 인라인 입력 플레이스홀더 — 바에 표시되던 현재값과 동일 형식.
   * @param {foundry.documents.Actor | null | undefined} actor
   * @param {"hp"|"enc"} kind
   */
  function hudInlinePlaceholderFor(actor, kind) {
    if (kind === "hp") {
      const hp = actor?.system?.attributes?.hp?.value ?? 0;
      const hpMax = actor?.system?.attributes?.hp?.max ?? 1;
      return `${Math.trunc(Number(hp) || 0)}/${Math.trunc(Number(hpMax) || 0)}`;
    }
    const raw = Math.max(0, Math.trunc(Number(actor?.system?.attributes?.encroachment?.value) || 0));
    return `${raw}%`;
  }

  async function postEncDeltaSystemChat(actor, delta, before, after) {
    const sc = window.DX3rdSystemChat;
    if (!sc || typeof sc.post !== "function") return;
    const name = esc(actor?.name ?? "");
    const d = Math.trunc(Number(delta) || 0);
    const line = game.i18n.format("DX3rd.ActionHUD.EncroachmentDeltaChatFormat", {
      name,
      delta: esc(fmtSigned(d)),
      before: esc(before),
      after: esc(after)
    });
    await sc.post(line, { variant: d > 0 ? "enc-up" : d < 0 ? "enc-down" : "", actor: actor ?? null });
  }

  /**
   * HUD 바 인라인 입력과 동일 규칙.
   * - `n` (부호·`=` 없음): 목표값 `n`과 같아지도록 증감(절대 설정)
   * - `+n`: 현재값에 `n` 더함(회복·증가)
   * - `-n`: 현재값에서 `n` 뺌
   * - `=n`: 목표값 `n`(위와 동일)
   * @param {string|null} spec
   * @param {number} before
   * @returns {number|null} delta, or null for no-op/invalid
   */
  function parseDeltaSpec(spec, before) {
    const s = String(spec ?? "").trim();
    if (!s) return null;
    if (s.startsWith("=")) {
      const tgt = Math.trunc(Number(s.slice(1).trim()));
      if (!Number.isFinite(tgt)) return null;
      return tgt - Math.trunc(Number(before) || 0);
    }
    if (s.startsWith("+")) {
      const d = Math.trunc(Number(s.slice(1).trim()));
      if (!Number.isFinite(d)) return null;
      return d;
    }
    if (s.startsWith("-")) {
      const d = Math.trunc(Number(s));
      if (!Number.isFinite(d)) return null;
      return d;
    }
    const tgt = Math.trunc(Number(s));
    if (!Number.isFinite(tgt)) return null;
    return tgt - Math.trunc(Number(before) || 0);
  }

  function compareTokenOrderPlayer(a, b) {
    const aActor = a?.actor;
    const bActor = b?.actor;
    const lang = String(game.i18n?.lang ?? "ko");

    // kind: player 우선, ally 다음
    const aKind = hudKind(aActor);
    const bKind = hudKind(bActor);
    const rank = (k) => (k === "player" ? 0 : k === "ally" ? 1 : 9);
    const kr = rank(aKind) - rank(bKind);
    if (kr !== 0) return kr;

    // 동일 kind 내: 소유 우선
    const aOwned = !!aActor?.isOwner;
    const bOwned = !!bActor?.isOwner;
    if (aOwned !== bOwned) return aOwned ? -1 : 1;

    // 동일 그룹 내: 이름 오름차순
    return String(aActor?.name ?? "").localeCompare(String(bActor?.name ?? ""), lang);
  }

  function compareCombatantOrderEnemy(a, b) {
    const aActor = a?.actor;
    const bActor = b?.actor;
    const aKind = hudKind(aActor);
    const bKind = hudKind(bActor);
    const lang = String(game.i18n?.lang ?? "ko");

    // kind: enemy 우선, troop 다음
    const rank = (k) => (k === "enemy" ? 0 : k === "troop" ? 1 : 9);
    const kr = rank(aKind) - rank(bKind);
    if (kr !== 0) return kr;

    // 동일 그룹 내: 이름 오름차순
    return String(aActor?.name ?? "").localeCompare(String(bActor?.name ?? ""), lang);
  }

  class DX3rdActionHudManager {
    constructor() {
      this._visible = false;
      this._playerEl = null;
      this._enemyEl = null;
      this._debounce = null;
      this._combatStarted = false;
      /** @type {ResizeObserver | null} */
      this._enemySidebarRO = null;
      /** @type {Element | null} */
      this._enemySidebarROElement = null;
      this._enemySidebarLayoutBound = false;
      /** 인라인 HP/침식 편집 중 `_updateRowCommon`이 해당 텍스트를 덮어쓰지 않도록 */
      /** @type {{ actorId: string; kind: "hp" | "enc"; row: HTMLElement } | null} */
      this._inlineDeltaEdit = null;
    }

    mount() {
      this._ensureContainers();
      this._bindEnemyHudSidebarLayout();
      this._subscribeHooks();
      this._syncAutoToggleFromCombat();
      this.render();
    }

    _ensureContainers() {
      const parent = getHudContainerParent();
      /*
       * ui-left·ui-bottom 등 **다른** 컬럼 안에만 넣을 때: 형제 섹션보다 먼저 DOM 순서로 깔려 #ui-bottom이 클릭을 가로챌 수 있음.
       * #interface **직접** 자식으로 appendChild(끝) 하면 #ui-bottom보다 뒤에 올라와 같은 보정 + taskbar(보통 interface 안)와 동일 층.
       * 스타일은 `position: fixed` + `z-index` (뷰포트 기준, 부모는 스택/구조만)
       */
      let player = document.getElementById(PLAYER_HUD_ID);
      if (!player) {
        player = document.createElement("div");
        player.id = PLAYER_HUD_ID;
        player.className = "dx3rd-player-hud hidden";
        player.innerHTML = `<div class="dx3rd-hud-players-list" id="dx3rd-hud-players-list"></div>`;
        parent.appendChild(player);
      } else if (player.parentNode !== parent) {
        parent.appendChild(player);
      }

      let enemy = document.getElementById(ENEMY_HUD_ID);
      if (!enemy) {
        enemy = document.createElement("div");
        enemy.id = ENEMY_HUD_ID;
        enemy.className = "dx3rd-enemy-hud hidden";
        enemy.innerHTML = `<div class="dx3rd-hud-enemies-list" id="dx3rd-hud-enemies-list"></div>`;
        parent.appendChild(enemy);
      } else if (enemy.parentNode !== parent) {
        parent.appendChild(enemy);
      }

      this._playerEl = player;
      this._enemyEl = enemy;
    }

    /**
     * 우측 `aside#sidebar` 왼쪽(여백 20px)에 맞춰 Enemy HUD `right` 갱신.
     * @see FVTT Sidebar#DEFAULT_OPTIONS `id: "sidebar"`, `tag: "aside"`
     */
    _updateEnemyHudRightOffset() {
      const el = this._enemyEl;
      if (!el) return;
      const MARGIN = 20;
      const side = document.getElementById("sidebar");
      let rightPx = MARGIN;
      if (side) {
        const r = side.getBoundingClientRect();
        if (r.width > 0) {
          // fixed 의 right: 뷰포트 오른쪽 ~ HUD 오른쪽 가장자리. 사이드바 왼쪽에 MARGIN
          rightPx = Math.max(MARGIN, Math.round(window.innerWidth - r.left + MARGIN));
        }
      }
      el.style.right = `${rightPx}px`;
    }

    _bindEnemyHudSidebarLayout() {
      if (this._enemySidebarLayoutBound) return;
      this._enemySidebarLayoutBound = true;

      const update = () => {
        this._updateEnemyHudRightOffset();
      };
      const attachRO = () => {
        const side = document.getElementById("sidebar");
        if (side && this._enemySidebarROElement === side) {
          update();
          return;
        }
        this._enemySidebarRO?.disconnect?.();
        this._enemySidebarRO = null;
        this._enemySidebarROElement = null;
        if (!side) {
          update();
          return;
        }
        this._enemySidebarRO = new ResizeObserver(update);
        this._enemySidebarRO.observe(side);
        this._enemySidebarROElement = side;
        update();
      };

      attachRO();
      requestAnimationFrame(() => {
        attachRO();
        update();
      });
      setTimeout(() => {
        attachRO();
        update();
      }, 250);

      Hooks.on("collapseSidebar", update);
      Hooks.on("changeSidebarTab", update);
      window.addEventListener("resize", update);
    }

    _subscribeHooks() {
      if (this._hooksSubscribed) return;
      this._hooksSubscribed = true;

      const schedule = () => this.scheduleRender();

      Hooks.on("canvasReady", () => {
        this._syncAutoToggleFromCombat();
        schedule();
      });

      Hooks.on("createToken", schedule);
      Hooks.on("deleteToken", schedule);
      Hooks.on("updateToken", schedule);
      Hooks.on("updateActor", schedule);
      Hooks.on("createCombat", () => {
        this._syncAutoToggleFromCombat();
        schedule();
      });
      Hooks.on("deleteCombat", () => {
        this._syncAutoToggleFromCombat();
        schedule();
      });
      Hooks.on("updateCombat", () => {
        this._syncAutoToggleFromCombat();
        schedule();
      });

      Hooks.on("renderSceneControls", () => {
        window.setTimeout(() => this._updateSceneControlActiveState(), 50);
      });

      Hooks.on("renderActorSheet", (app, html) => this._injectActorHeaderHudKindButton(app, html));
      Hooks.on("renderActorSheetV2", (app, html) => this._injectActorHeaderHudKindButton(app, html, true));
    }

    /**
     * FVTT14: Scene Controls Tool 주입
     * `getSceneControlButtons`는 초기 UI 구성 시점에 한 번만 호출되는 경우가 있어,
     * ready 이후에 훅을 등록하면 버튼이 누락될 수 있다.
     * @param {any} controls
     */
    injectSceneControlTool(controls) {
      if (!controls?.tokens?.tools) return;
      controls.tokens.tools["dx3rd-action-hud"] = {
        name: "dx3rd-action-hud",
        order: 20,
        title: "DX3rd.ActionHUD.Toggle",
        icon: "fa-solid fa-heart-pulse",
        toggle: true,
        active: this._visible,
        onChange: (_event, active) => {
          if (active === undefined) return;
          this._visible = !!active;
          this.render();
        }
      };
    }

    _updateSceneControlActiveState() {
      const btn = document.querySelector('.scene-control[data-tool="dx3rd-action-hud"]');
      if (!btn) return;
      if (this._visible) {
        btn.classList.add("active");
        btn.setAttribute("aria-pressed", "true");
      } else {
        btn.classList.remove("active");
        btn.setAttribute("aria-pressed", "false");
      }
    }

    /**
     * 컨트롤 토글 버튼과 상태를 1원화한다.
     * 자동 토글도 버튼 클릭으로 수행해 aria-pressed/active 상태가 항상 일치하도록 한다.
     * @param {boolean} active
     */
    _setVisibleViaSceneControl(active) {
      /** @type {HTMLElement | null} */
      const btn =
        document.querySelector('.scene-control[data-tool="dx3rd-action-hud"]') ||
        document.querySelector('button.control.ui-control.tool.toggle[data-tool="dx3rd-action-hud"]');

      // 버튼이 아직 없으면(초기 UI 구성 전) 내부 상태만 맞춰 두고, render 시점에 동기화.
      if (!btn) {
        this._visible = !!active;
        this._updateSceneControlActiveState();
        return;
      }

      const pressed = String(btn.getAttribute("aria-pressed") ?? "").toLowerCase() === "true" || btn.classList.contains("active");
      if (pressed === !!active) {
        // 버튼 상태가 이미 맞으면 내부 상태만 보정
        this._visible = !!active;
        this.render();
        this._updateSceneControlActiveState();
        return;
      }

      // 실제 클릭으로 onChange를 태우기
      btn.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    }

    _syncAutoToggleFromCombat() {
      const combat = game.combat ?? null;
      const started = !!(combat && combat.started);

      // Detect combat started transition for this client
      if (started && !this._combatStarted) {
        const autoOpen = !!game.settings.get(SYSTEM_ID, SETTINGS.autoOpenOnCombatStart);
        if (autoOpen) this._setVisibleViaSceneControl(true);
      }
      if (!started && this._combatStarted) {
        const autoClose = !!game.settings.get(SYSTEM_ID, SETTINGS.autoCloseOnCombatEnd);
        if (autoClose) this._setVisibleViaSceneControl(false);
      }
      this._combatStarted = started;
    }

    toggle() {
      this._visible = !this._visible;
      this.render();
      this._updateSceneControlActiveState();
    }

    scheduleRender() {
      if (this._debounce) window.clearTimeout(this._debounce);
      this._debounce = window.setTimeout(() => {
        this._debounce = null;
        this.render();
      }, 80);
    }

    render() {
      this._ensureContainers();
      this._updateEnemyHudRightOffset();

      if (!this._visible) {
        this._playerEl?.classList?.add("hidden");
        this._enemyEl?.classList?.add("hidden");
        this._updateSceneControlActiveState();
        return;
      }

      this._playerEl.classList.remove("hidden");
      this._renderPlayers();

      const combat = game.combat ?? null;
      const showEnemies = !!(combat && combat.started);
      if (showEnemies) {
        this._enemyEl.classList.remove("hidden");
        this._renderEnemies();
      } else {
        this._enemyEl.classList.add("hidden");
        const list = document.getElementById("dx3rd-hud-enemies-list");
        if (list) list.replaceChildren();
      }
      this._updateSceneControlActiveState();
    }

    _renderPlayers() {
      const list = document.getElementById("dx3rd-hud-players-list");
      if (!list || !canvas?.tokens?.placeables) return;

      const tokens = canvas.tokens.placeables
        .filter((t) => t?.actor && isHudActorKind(t.actor, ["player", "ally"]))
        .sort(compareTokenOrderPlayer);

      /** @type {Map<string, HTMLElement>} */
      const leftover = new Map();
      for (const row of list.querySelectorAll(":scope > .pc-ui-row")) {
        const tid = row.dataset.tokenId;
        if (tid) leftover.set(tid, /** @type {HTMLElement} */ (row));
      }

      for (const token of tokens) {
        const tid = token.id;
        let row = leftover.get(tid);
        if (row) {
          leftover.delete(tid);
          row.dataset.actorId = token.actor.id;
          row.dataset.hudKind = hudKind(token.actor);
          this._updateRowCommon(row, token.actor, true);
        } else {
          row = this._buildPcRow(token);
        }
        list.appendChild(row);
      }

      for (const stale of leftover.values()) stale.remove();

      let zi = 1;
      for (const row of list.querySelectorAll(":scope > .pc-ui-row")) {
        row.style.zIndex = String(zi++);
      }
    }

    _renderEnemies() {
      const list = document.getElementById("dx3rd-hud-enemies-list");
      if (!list) return;
      const combat = game.combat;
      if (!combat) return;
      const combatants = (combat.combatants ?? [])
        .filter((c) => {
          const a = c?.actor;
          if (!a) return false;
          if (!isHudActorKind(a, ["enemy", "troop"])) return false;
          if (c?.token?.hidden && !game.user.isGM) return false;
          // process combatant 제외(플래그는 combat.js와 동일)
          if (c?.getFlag?.(FLAG_SCOPE, "isProcessCombatant") === true) return false;
          return true;
        })
        .sort(compareCombatantOrderEnemy);

      /** @type {Map<string, HTMLElement>} */
      const leftover = new Map();
      for (const row of list.querySelectorAll(":scope > .enemy-ui-row")) {
        const tid = row.dataset.tokenId;
        if (tid) leftover.set(tid, /** @type {HTMLElement} */ (row));
      }

      for (const c of combatants) {
        const token = canvas.tokens.placeables.find((t) => t?.id && (t.id === c.token?.id || t.id === c.tokenId)) ?? null;
        if (!token?.actor) continue;
        const tid = token.id;
        let row = leftover.get(tid);
        if (row) {
          leftover.delete(tid);
          row.dataset.actorId = token.actor.id;
          row.dataset.hudKind = hudKind(token.actor);
          this._updateRowCommon(row, token.actor, false);
        } else {
          row = this._buildEnemyRow(token);
        }
        list.appendChild(row);
      }

      for (const stale of leftover.values()) stale.remove();
    }

    _buildPcRow(token) {
      const actor = token.actor;
      const el = document.createElement("div");
      el.className = "pc-ui-row";
      el.dataset.tokenId = token.id;
      el.dataset.actorId = actor.id;
      el.dataset.hudKind = hudKind(actor);

      el.innerHTML = `
        <div class="pc-ui-icon-wrapper">
          <div class="pc-ui-icon-frame">
            <img class="pc-ui-icon actor-image" src="" alt="" />
          </div>
          <div class="dx3rd-hud-blood-marks" aria-hidden="true">
            ${[1, 2, 3].map((t) => `<img class="dx3rd-hud-blood-mark" data-tier="${t}" src="" alt="" />`).join("")}
          </div>
          <div class="pc-ui-actor-name"></div>
        </div>
        <div class="pc-bars">
          <div class="pc-bar-hp">
            <div class="pc-hp-fill-container"><div class="pc-hp-fill"></div></div>
            <div class="pc-bar-hp-text"></div>
          </div>
          <div class="pc-bar-enc">
            <div class="pc-enc-fill-container">
              <div class="pc-enc-fill-1"></div><div class="pc-enc-fill-2"></div><div class="pc-enc-fill-3"></div>
            </div>
            <div class="pc-bar-enc-text"></div>
          </div>
          <div class="pc-condition-container"></div>
        </div>
      `;

      // dblclick open sheet
      const iconWrap = el.querySelector(".pc-ui-icon-wrapper");
      if (iconWrap) iconWrap.addEventListener("dblclick", () => actor.sheet?.render?.(true));

      // click name pan+control — GM·편집 가능 사용자(canEditActorHud)
      const nameEl = el.querySelector(".pc-ui-actor-name");
      if (nameEl && canEditActorHud(actor)) {
        nameEl.classList.add("has-permission");
        nameEl.addEventListener("click", async () => {
          if (!canvas?.ready) return;
          await canvas.animatePan({ x: token.x, y: token.y, duration: 250 });
          token.control({ releaseOthers: true });
        });
      }

      // HP/침식 수치 텍스트 클릭으로 ±n (바 영역 제외) — GM 포함 canEditActorHud
      if (canEditActorHud(actor)) {
        el.querySelector(".pc-bar-hp-text")?.classList?.add("has-permission");
        if (!isNpcActor(actor)) el.querySelector(".pc-bar-enc-text")?.classList?.add("has-permission");

        el.querySelector(".pc-bar-hp-text")?.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          const t = e.currentTarget;
          if (t instanceof HTMLElement) void this._beginInlineHudDelta(actor, t, "hp");
        });
        if (!isNpcActor(actor)) {
          el.querySelector(".pc-bar-enc-text")?.addEventListener("click", (e) => {
            e.preventDefault();
            e.stopPropagation();
            const t = e.currentTarget;
            if (t instanceof HTMLElement) void this._beginInlineHudDelta(actor, t, "enc");
          });
        }
      }

      this._updateRowCommon(el, actor, true);
      return el;
    }

    _buildEnemyRow(token) {
      const actor = token.actor;
      const el = document.createElement("div");
      el.className = "enemy-ui-row";
      el.dataset.tokenId = token.id;
      el.dataset.actorId = actor.id;
      el.dataset.hudKind = hudKind(actor);

      el.innerHTML = `
        <div class="enemy-bars">
          <div class="enemy-bar-hp">
            <div class="enemy-hp-fill-container"><div class="enemy-hp-fill"></div></div>
            <div class="enemy-bar-hp-text"></div>
          </div>
          <div class="enemy-bar-enc">
            <div class="enemy-enc-fill-container">
              <div class="enemy-enc-fill-1"></div><div class="enemy-enc-fill-2"></div><div class="enemy-enc-fill-3"></div>
            </div>
            <div class="enemy-bar-enc-text"></div>
          </div>
          <div class="enemy-condition-container"></div>
        </div>
        <div class="enemy-ui-icon-wrapper">
          <div class="enemy-ui-icon-frame">
            <img class="enemy-ui-icon actor-image" src="" alt="" />
          </div>
          <div class="dx3rd-hud-blood-marks" aria-hidden="true">
            ${[1, 2, 3].map((t) => `<img class="dx3rd-hud-blood-mark" data-tier="${t}" src="" alt="" />`).join("")}
          </div>
          <div class="enemy-ui-actor-name"></div>
        </div>
      `;

      const iconWrap = el.querySelector(".enemy-ui-icon-wrapper");
      if (iconWrap) iconWrap.addEventListener("dblclick", () => actor.sheet?.render?.(true));

      const nameEl = el.querySelector(".enemy-ui-actor-name");
      if (nameEl && canEditActorHud(actor)) {
        nameEl.classList.add("has-permission");
        nameEl.addEventListener("click", async () => {
          if (!canvas?.ready) return;
          await canvas.animatePan({ x: token.x, y: token.y, duration: 250 });
          token.control({ releaseOthers: true });
        });
      }

      // 에너미 HUD: HP/침식 수치 편집은 GM만(플레이어는 수치 미표시·비상호작용)
      if (canEditActorHud(actor) && game.user?.isGM === true) {
        el.querySelector(".enemy-bar-hp-text")?.classList?.add("has-permission");
        if (!isNpcActor(actor)) el.querySelector(".enemy-bar-enc-text")?.classList?.add("has-permission");

        el.querySelector(".enemy-bar-hp-text")?.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          const t = e.currentTarget;
          if (t instanceof HTMLElement) void this._beginInlineHudDelta(actor, t, "hp");
        });
        if (!isNpcActor(actor)) {
          el.querySelector(".enemy-bar-enc-text")?.addEventListener("click", (e) => {
            e.preventDefault();
            e.stopPropagation();
            const t = e.currentTarget;
            if (t instanceof HTMLElement) void this._beginInlineHudDelta(actor, t, "enc");
          });
        }
      }

      this._updateRowCommon(el, actor, false);
      return el;
    }

    _updateRowCommon(row, actor, isPc) {
      row.classList.toggle("dx3rd-hud-is-npc", isNpcActor(actor));
      // 플레이어 HUD: "내가 소유하지 않은 PC"는 ally와 동일하게 축소 표시
      if (isPc) row.classList.toggle("dx3rd-hud-not-owned", game.user?.isGM === true || !(actor?.isOwner === true));
      else row.classList.remove("dx3rd-hud-not-owned");
      const boundEnc = row.dataset.dx3rdHudEncBoundActor;
      if (boundEnc && boundEnc !== actor.id) {
        clearEncHudTimers(row);
        delete row.dataset.dx3rdHudEnc;
        delete row.dataset.dx3rdHudHpSx;
      }
      row.dataset.dx3rdHudEncBoundActor = actor.id;

      /** 에너미 HUD: 플레이어에게는 HP/침식률 숫자 미표시(바는 유지) */
      const hideEnemyHudNumbers = !isPc && game.user?.isGM !== true;
      row.classList.toggle("dx3rd-enemy-hud-player-view", hideEnemyHudNumbers);

      const hp = actor?.system?.attributes?.hp?.value ?? 0;
      const hpMax = actor?.system?.attributes?.hp?.max ?? 1;
      const hpPct = hpMax > 0 ? Math.clamp(Number(hp) / Number(hpMax), 0, 1) * 100 : 0;
      const encMissing = !hasEncroachment(actor);
      const enc = encMissing ? null : Math.trunc(Number(actor.system.attributes.encroachment.value) || 0);

      // icon + name
      const img = row.querySelector(isPc ? ".pc-ui-icon" : ".enemy-ui-icon");
      if (img) {
        const s = hudImgSettings(actor);
        // hudImage가 비어 있거나 actor.img와 동일하면 actor.img를 따른다.
        const src = s.hudImage && s.hudImage !== String(actor.img ?? "") ? s.hudImage : String(actor.img ?? "");
        img.src = src;
        img.style.left = `${s.hudOffsetX}%`;
        img.style.top = `${s.hudOffsetY}%`;
        const scale = Math.max(50, Math.min(200, Math.trunc(Number(s.hudScale) || 100)));
        // 원본과 동일: skewX(20deg) + translate(-50%,-50%) + scale
        img.style.transform = `skewX(20deg) translate(-50%, -50%) scale(${scale / 100})`;
      }

      const bloodWrap = row.querySelector(isPc ? ".pc-ui-icon-wrapper .dx3rd-hud-blood-marks" : ".enemy-ui-icon-wrapper .dx3rd-hud-blood-marks");
      if (bloodWrap) {
        const syncBloodOpacity = () => {
          for (const mark of bloodWrap.querySelectorAll(".dx3rd-hud-blood-mark")) {
            const layer = Math.trunc(Number(mark.dataset.tier) || 0);
            if (!mark.dataset.dx3rdBloodSrc) {
              mark.src = bloodMarkAssetUrl(layer);
              mark.dataset.dx3rdBloodSrc = "1";
            }
            mark.style.opacity = String(bloodMarkOpacityForLayer(hpPct, layer));
          }
        };
        requestAnimationFrame(syncBloodOpacity);
      }
      const nameEl = row.querySelector(isPc ? ".pc-ui-actor-name" : ".enemy-ui-actor-name");
      if (nameEl) nameEl.textContent = String(actor.name ?? "");

      // hp fill gradient (match module)
      const start = { r: 0x00, g: 0x82, b: 0x26 };
      const end = { r: 0xd3, g: 0x2d, b: 0x14 };
      const t = hpPct / 100;
      const r = Math.round(start.r * t + end.r * (1 - t));
      const g = Math.round(start.g * t + end.g * (1 - t));
      const b = Math.round(start.b * t + end.b * (1 - t));
      const hpColor = `rgb(${r},${g},${b})`;

      const hpFill = row.querySelector(isPc ? ".pc-hp-fill" : ".enemy-hp-fill");
      if (hpFill) {
        const sx = Math.max(0, Math.min(1, hpPct / 100));
        applyHpFillAnimated(row, hpFill, sx, hpColor);
      }

      const hpText = row.querySelector(isPc ? ".pc-bar-hp-text" : ".enemy-bar-hp-text");
      const skipHpText =
        this._inlineDeltaEdit?.actorId === actor.id &&
        this._inlineDeltaEdit?.kind === "hp" &&
        this._inlineDeltaEdit?.row === row;
      if (hpText && !skipHpText) {
        if (hideEnemyHudNumbers) hpText.innerHTML = "";
        else hpText.innerHTML = `${esc(hp)}/${esc(hpMax)}`;
      }

      const encText = row.querySelector(isPc ? ".pc-bar-enc-text" : ".enemy-bar-enc-text");
      const skipEncText =
        this._inlineDeltaEdit?.actorId === actor.id &&
        this._inlineDeltaEdit?.kind === "enc" &&
        this._inlineDeltaEdit?.row === row;

      if (encMissing) {
        clearEncHudTimers(row);
        delete row.dataset.dx3rdHudEnc;
        const fill1 = row.querySelector(isPc ? ".pc-enc-fill-1" : ".enemy-enc-fill-1");
        const fill2 = row.querySelector(isPc ? ".pc-enc-fill-2" : ".enemy-enc-fill-2");
        const fill3 = row.querySelector(isPc ? ".pc-enc-fill-3" : ".enemy-enc-fill-3");
        if (fill1) {
          fill1.style.width = "100%";
          fill1.style.background = "#000000";
        }
        if (fill2) fill2.style.width = "0%";
        if (fill3) fill3.style.width = "0%";
        if (encText && !skipEncText) encText.textContent = "";
      } else {
        // NPC: 침식률은 0으로 고정하되 HUD에서는 기본적으로 "200~300(거의 검정)" 톤이 보이게 한다(텍스트는 숨김).
        if (isNpcActor(actor)) {
          clearEncHudTimers(row);
          delete row.dataset.dx3rdHudEnc;
          const fill1 = row.querySelector(isPc ? ".pc-enc-fill-1" : ".enemy-enc-fill-1");
          const fill2 = row.querySelector(isPc ? ".pc-enc-fill-2" : ".enemy-enc-fill-2");
          const fill3 = row.querySelector(isPc ? ".pc-enc-fill-3" : ".enemy-enc-fill-3");
          // seg3 컬러(#220006)를 그대로 사용: fill1에 칠해 "기본 오버레이"처럼 보이게
          if (fill1) {
            fill1.style.width = "100%";
            fill1.style.background = "#220006";
          }
          if (fill2) fill2.style.width = "0%";
          if (fill3) fill3.style.width = "0%";
          if (encText && !skipEncText) encText.textContent = "";
        } else {
          const raw = Math.max(0, Math.trunc(Number(enc) || 0));
          const capped = Math.min(raw, 300);
          const f1 = row.querySelector(isPc ? ".pc-enc-fill-1" : ".enemy-enc-fill-1");
          f1?.style?.removeProperty("background");
          updateEncBarAnimated(row, isPc, capped);
          if (encText && !skipEncText) encText.textContent = hideEnemyHudNumbers ? "" : `${raw}%`;
        }
      }

      // effects icons
      const cond = row.querySelector(isPc ? ".pc-condition-container" : ".enemy-condition-container");
      if (cond) {
        cond.replaceChildren();
        for (const e of (actor.effects ?? []).filter((x) => x && x.disabled !== true)) {
          const box = document.createElement("div");
          box.className = isPc ? "pc-condition-icon-box" : "enemy-condition-icon-box";
          box.title = String(e.name ?? "");
          const icon = document.createElement("img");
          icon.src = String(e.img ?? "");
          icon.alt = String(e.name ?? "");
          box.appendChild(icon);
          cond.appendChild(box);
        }
      }
    }

    /**
     * @param {foundry.documents.Actor} actor
     * @param {HTMLElement} row
     */
    _restoreHudBarRow(actor, row) {
      const a = game.actors.get(actor?.id ?? "");
      if (!a || !row?.isConnected) return;
      const isPc = row.classList.contains("pc-ui-row");
      this._updateRowCommon(row, a, isPc);
    }

    /**
     * HP/침식 바 숫자 영역 클릭 시 바 위에서 직접 입력(`parseDeltaSpec` 규칙).
     * @param {foundry.documents.Actor} actor
     * @param {HTMLElement} textEl `.pc-bar-hp-text` / `.enemy-bar-hp-text` / enc 동류
     * @param {"hp"|"enc"} kind
     */
    _beginInlineHudDelta(actor, textEl, kind) {
      if (!actor || !textEl || !canEditActorHud(actor)) return;
      const row = textEl.closest(".pc-ui-row, .enemy-ui-row");
      if (!(row instanceof HTMLElement)) return;

      if (kind === "enc") {
        if (!hasEncroachment(actor) || isNpcActor(actor)) return;
      }

      const existing = textEl.querySelector("input.dx3rd-hud-inline-delta-input");
      if (existing instanceof HTMLInputElement) {
        existing.focus();
        existing.select();
        return;
      }

      if (this._inlineDeltaEdit?.row?.isConnected && this._inlineDeltaEdit.row !== row) {
        const prev = this._inlineDeltaEdit;
        const prevActor = game.actors.get(prev.actorId);
        if (prevActor) this._restoreHudBarRow(prevActor, prev.row);
        this._inlineDeltaEdit = null;
      }

      this._inlineDeltaEdit = { actorId: actor.id, kind, row };

      const input = document.createElement("input");
      input.type = "text";
      input.className = "dx3rd-hud-inline-delta-input";
      input.setAttribute("spellcheck", "false");
      input.setAttribute("autocomplete", "off");
      input.placeholder = hudInlinePlaceholderFor(actor, kind);
      input.setAttribute(
        "aria-label",
        game.i18n.localize(kind === "hp" ? "DX3rd.ActionHUD.EditHpTitle" : "DX3rd.ActionHUD.EditEncTitle")
      );

      textEl.replaceChildren(input);

      let finished = false;

      const cancel = () => {
        if (finished) return;
        finished = true;
        this._inlineDeltaEdit = null;
        this._restoreHudBarRow(actor, row);
      };

      const commit = async () => {
        if (finished) return;
        finished = true;
        this._inlineDeltaEdit = null;
        const raw = String(input.value ?? "").trim();
        if (!raw) {
          this._restoreHudBarRow(actor, row);
          return;
        }
        try {
          if (kind === "hp") await this._applyHpDeltaSpec(actor, raw);
          else await this._applyEncDeltaSpec(actor, raw);
        } catch (err) {
          console.error("dx3rd-action-hud | inline delta", err);
        }
        // 액터 시트 수정과 동일하게 updateActor 훅 → scheduleRender 경로로만 HUD를 갱신한다.
        // (여기서 즉시 _updateRowCommon을 한 번 더 태우면 침식률 애니메이션이 “HUD 수정만” 다르게 느껴질 수 있다.)
        this.scheduleRender();
      };

      input.addEventListener(
        "keydown",
        (ev) => {
          ev.stopPropagation();
          if (ev.key === "Enter") {
            ev.preventDefault();
            void commit();
          } else if (ev.key === "Escape") {
            ev.preventDefault();
            cancel();
          }
        },
        { passive: false }
      );

      input.addEventListener(
        "blur",
        () => {
          window.setTimeout(() => {
            if (finished) return;
            if (document.activeElement === input) return;
            cancel();
          }, 0);
        },
        { passive: true }
      );

      input.focus();
      input.select?.();
    }

    /**
     * @param {foundry.documents.Actor} actor
     * @param {string} spec `parseDeltaSpec`
     * @returns {Promise<boolean>}
     */
    async _applyHpDeltaSpec(actor, spec) {
      if (!actor || !canEditActorHud(actor)) return false;
      const hpPath = "system.attributes.hp.value";
      const maxPath = "system.attributes.hp.max";
      const before = Math.trunc(Number(foundry.utils.getProperty(actor, hpPath)) || 0);
      const max = Math.trunc(Number(foundry.utils.getProperty(actor, maxPath)) || 0);
      const delta = parseDeltaSpec(spec, before);
      if (delta === null) return false;
      const after = clampInt(before + delta, 0, Math.max(0, max || 0));
      if (after === before) return false;
      if (after > before) {
        try {
          const hasVampire =
            typeof window.DX3rdConditions?.hasUrgeBloodsucking === "function"
              ? window.DX3rdConditions.hasUrgeBloodsucking(actor)
              : actor?.system?.conditions?.berserk?.active === true &&
                String(actor?.system?.conditions?.berserk?.type ?? "-").trim().toLowerCase() === "bloodsucking";
          if (hasVampire) {
            const line = foundry.utils.escapeHTML(game.i18n.localize("DX3rd.Conditions.UrgeBloodsuckingNoHeal"));
            if (typeof window.DX3rdInfoChat?.post === "function") await window.DX3rdInfoChat.post(actor, line);
            return false;
          }
        } catch (_e) {
          /* ignore */
        }
      }
      await actor.update({ [hpPath]: after });
      return true;
    }

    /**
     * @param {foundry.documents.Actor} actor
     * @param {string} spec `parseDeltaSpec`
     * @returns {Promise<boolean>}
     */
    async _applyEncDeltaSpec(actor, spec) {
      if (!actor || !canEditActorHud(actor)) return false;
      if (!hasEncroachment(actor)) return false;
      if (isNpcActor(actor)) return false;
      const encPath = "system.attributes.encroachment.value";
      const before = Math.trunc(Number(foundry.utils.getProperty(actor, encPath)) || 0);
      const delta = parseDeltaSpec(spec, before);
      if (delta === null) return false;
      const after = Math.max(0, before + delta);
      if (after === before) return false;
      await actor.update({ [encPath]: after });
      await postEncDeltaSystemChat(actor, after - before, before, after);
      return true;
    }

    _injectActorHeaderHudKindButton(app, html, fromActorSheetV2Hook = false) {
      const actor = app?.actor || app?.object || app?.document;
      if (!actor) return;
      if (actor.type === "focus") return;
      if (!canEditActorHud(actor)) return;

      const $root = html?.jquery ? html : $(html);
      const $header = $root.find(".window-header");
      if (!$header.length) return;
      $header.find(".dx3rd-action-hud-kind-btn").remove();

      const title = game.i18n.localize("DX3rd.ActionHUD.ActorHudKindButtonTitle");
      const btn = $(`
        <button type="button" class="header-control dx3rd-action-hud-kind-btn" title="${esc(title)}" aria-label="${esc(title)}">
          <i class="fa-solid fa-heart-pulse"></i> <span class="label">${esc(game.i18n.localize("DX3rd.ActionHUD.HudLabel"))}</span>
        </button>
      `);

      // Match the emotion/standing controls: V2 uses native header-control
      // styling; legacy sheets need a compact, transparent header button.
      const sheetRoot = $header.closest(".application, .window-app");
      if (!fromActorSheetV2Hook && sheetRoot.length
          && !$header.closest(".application-v2").length) {
        btn.addClass("dx3rd-action-hud-kind-btn--legacy-sheet");
      }

      const stop = (ev) => ev.stopPropagation();
      btn.on("pointerdown", stop);
      btn.on("mousedown", stop);

      btn.on("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        void openHudSettingsDialogV2(actor, this);
      });

      const toggleBtn = $header.find('button[data-action="toggleControls"]');
      if (toggleBtn.length) toggleBtn.first().before(btn);
      else {
        const titleEl = $header.find(".window-title").first();
        if (titleEl.length) titleEl.after(btn);
        else {
          const closeBtn = $header.find('[data-action="close"], .close');
          if (closeBtn.length) closeBtn.first().before(btn);
          else $header.prepend(btn);
        }
      }
    }

  }

  /**
   * HUD 설정 다이얼로그(v2)
   * - 분류 + HUD 이미지(프리뷰에서 휠/드래그로 조절)
   * - 초기화 버튼은 제공하지 않음(요청)
   * @param {foundry.documents.Actor} actor
   * @param {DX3rdActionHudManager} manager
   */
  async function openHudSettingsDialogV2(actor, manager) {
    const { DialogV2 } = foundry.applications.api;
    if (!DialogV2) return;
    if (!actor || actor.type === "focus" || !canEditActorHud(actor)) return;

    const kind = hudKind(actor);
    const img = hudImgSettings(actor);
    const kindOptions = [
      { id: "npc", label: game.i18n.localize("DX3rd.ActionHUD.KindNpc") },
      { id: "player", label: game.i18n.localize("DX3rd.ActionHUD.KindPlayer") },
      { id: "ally", label: game.i18n.localize("DX3rd.ActionHUD.KindAlly") },
      { id: "enemy", label: game.i18n.localize("DX3rd.ActionHUD.KindEnemy") },
      { id: "troop", label: game.i18n.localize("DX3rd.ActionHUD.KindTroop") }
    ];
    const title = game.i18n.format("DX3rd.ActionHUD.SettingsTitle", { name: actor?.name ?? "" });

    const fpId = `dx3rd-hud-fp-${foundry.utils.randomID()}`;
    // DialogV2가 이미 루트 <form class="dialog-form">으로 감싸므로 여기는 중첩 <form> 금지(무효 HTML → file-picker/프리뷰 동작 이상)
    const content = `
      <div class="dx3rd-action-hud__settings-form dx3rd-action-hud-settings">
        <fieldset class="dx3rd-action-hud__settings-group">
          <legend>${esc(game.i18n.localize("DX3rd.ActionHUD.ActorHudKindButtonTitle"))}</legend>
          <div class="form-group">
            <label>${esc(game.i18n.localize("DX3rd.ActionHUD.ActorHudKindLabel"))}</label>
            <select name="kind">
              ${kindOptions.map((o) => `<option value="${esc(o.id)}" ${o.id === kind ? "selected" : ""}>${esc(o.label)}</option>`).join("")}
            </select>
          </div>
        </fieldset>

        <fieldset class="dx3rd-action-hud__settings-group">
          <legend>${esc(game.i18n.localize("DX3rd.ActionHUD.ImageSettingsButtonTitle"))}</legend>
          <div class="form-group">
            <label for="${esc(fpId)}">${esc(game.i18n.localize("DX3rd.ActionHUD.ImageSettingsImagePath"))}</label>
            <div class="form-fields">
              <file-picker name="hudImage" type="imagevideo" value="${esc(img.hudImage)}" class="image" id="${esc(fpId)}"></file-picker>
            </div>
          </div>
          <div class="dx3rd-action-hud__preview">
            <div class="dx3rd-action-hud__preview-frame">
              <img class="dx3rd-action-hud__preview-img" src="${esc(img.hudImage || String(actor.img ?? ""))}" alt="" />
            </div>
            <input type="hidden" name="hudOffsetX" value="${esc(img.hudOffsetX)}" />
            <input type="hidden" name="hudOffsetY" value="${esc(img.hudOffsetY)}" />
            <input type="hidden" name="hudScale" value="${esc(img.hudScale)}" />
          </div>
        </fieldset>
      </div>
    `;

    // DialogV2/섀도: document 쿼리 + 중첩 <form> 금지 — render 콜백 + 경로 폴링
    let pathPoll = 0;
    /** @type {{ form: HTMLElement | null, host: Node | null }} */
    const hudDlg = { form: null, host: null };
    const resolveSettingsForm = () => {
      if (hudDlg.form?.isConnected) return hudDlg.form;
      if (hudDlg.host?.isConnected) {
        const f = hudDlg.host.querySelector(".dx3rd-action-hud__settings-form");
        if (f) return f;
      }
      return document.querySelector(".dx3rd-action-hud__settings-form");
    };
    const readHudPathFromFp = (/** @type {Element | null} */ fp) => {
      const inner = fp?.querySelector("input");
      return String((inner?.value ?? /* @type {any} */ (fp).value) ?? "").trim();
    };
    function initHudSettingsContent(/** @type {HTMLElement} */ container) {
      if (container.dataset.dx3rdV2UiWired) return;
      container.dataset.dx3rdV2UiWired = "1";
      const dialogForm = container.closest("form");
      if (!dialogForm) {
        return;
      }
      const scope = container.closest("dialog, .application, .window-app, .dialog") ?? container.parentElement ?? document;
      const previewImg = container.querySelector("img.dx3rd-action-hud__preview-img");
      const frame = container.querySelector(".dx3rd-action-hud__preview-frame");
      if (!previewImg || !frame) return;

      const syncPreview = () => {
        const x = Number(dialogForm.elements.hudOffsetX?.value ?? 50);
        const y = Number(dialogForm.elements.hudOffsetY?.value ?? 50);
        const scale = Number(dialogForm.elements.hudScale?.value ?? 100);
        previewImg.style.left = `${x}%`;
        previewImg.style.top = `${y}%`;
        previewImg.style.transform = `skewX(20deg) translate(-50%, -50%) scale(${Math.max(50, Math.min(200, scale)) / 100})`;
      };
      syncPreview();

      const filePicker = container.querySelector('file-picker[name="hudImage"]');
      if (filePicker) {
        const pushPath = () => {
          const p = readHudPathFromFp(filePicker);
          const next = p || String(actor.img ?? "");
          previewImg.src = next;
        };
        for (const ev of ["input", "change"]) {
          filePicker.addEventListener(ev, pushPath);
        }
        const innerIn = filePicker.querySelector("input");
        if (innerIn) {
          for (const ev of ["input", "change", "paste", "cut"]) {
            innerIn.addEventListener(ev, pushPath);
          }
        }
        dialogForm.addEventListener(
          "input",
          (e) => {
            if (e?.target && filePicker.contains(/** @type {Node} */ (e.target))) {
              pushPath();
            }
          },
          true
        );
      }

      if (frame.dataset.dx3rdFrameBound) return;
      frame.dataset.dx3rdFrameBound = "1";
      frame.addEventListener("wheel", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const cur = Math.trunc(Number(dialogForm.elements.hudScale?.value ?? 100) || 100);
        const delta = ev.deltaY > 0 ? -5 : 5;
        const next = Math.max(50, Math.min(200, cur + delta));
        dialogForm.elements.hudScale.value = String(next);
        syncPreview();
      });
      const drag = { active: false, startX: 0, startY: 0, baseX: 50, baseY: 50 };
      frame.addEventListener("mousedown", (ev) => {
        ev.preventDefault();
        drag.active = true;
        drag.startX = ev.clientX;
        drag.startY = ev.clientY;
        drag.baseX = Math.trunc(Number(dialogForm.elements.hudOffsetX?.value ?? 50) || 50);
        drag.baseY = Math.trunc(Number(dialogForm.elements.hudOffsetY?.value ?? 50) || 50);
        previewImg.style.cursor = "grabbing";
      });
      const onMove = (ev) => {
        if (!drag.active) return;
        const rect = frame.getBoundingClientRect();
        const dx = ((ev.clientX - drag.startX) / rect.width) * 100;
        const dy = ((ev.clientY - drag.startY) / rect.height) * 100;
        const nx = Math.max(0, Math.min(200, Math.round(drag.baseX + dx)));
        const ny = Math.max(0, Math.min(200, Math.round(drag.baseY + dy)));
        dialogForm.elements.hudOffsetX.value = String(nx);
        dialogForm.elements.hudOffsetY.value = String(ny);
        syncPreview();
      };
      const onUp = () => {
        if (!drag.active) return;
        drag.active = false;
        previewImg.style.cursor = "grab";
      };
      document.addEventListener("mousemove", onMove);
      document.addEventListener("mouseup", onUp);
      try {
        (scope.closest("dialog") ?? scope).addEventListener?.(
          "close",
          () => {
            document.removeEventListener("mousemove", onMove);
            document.removeEventListener("mouseup", onUp);
          },
          { once: true }
        );
      } catch {
        // ignore
      }
    }

    const onRenderFilePicker = (app) => {
      if (!resolveSettingsForm()) return;
      try {
        if (app && typeof app.bringToTop === "function") app.bringToTop();
        else if (app?.element) {
          const el = /* @type {any} */ (app).element;
          const node = el?.[0] ?? el;
          if (node?.style) node.style.zIndex = "400000";
        }
      } catch (e) {
        console.error("DX3rd | action-hud: FilePicker bringToTop", e);
      }
    };
    Hooks.on("renderFilePicker", onRenderFilePicker);

    /** FVTT: Application#close → `close{ClassName}` 훅 (파일 창이 닫힐 때 확정·취소 모두 이후) */
    /** @param {unknown} app */
    const onCloseFilePicker = (app) => {
      const FpClass = foundry.applications?.apps?.FilePicker ?? globalThis.FilePicker;
      if (!app) return;
      if (FpClass && !(app instanceof FpClass)) return;

      // HUD 설정이 열려 있을 때만 이 세션에 묶인 폼으로 동기화(다른 FilePicker close는 무시)
      const form = resolveSettingsForm();
      if (!form) {
        return;
      }

      const fp = form.querySelector('file-picker[name="hudImage"]');
      const img = form.querySelector("img.dx3rd-action-hud__preview-img");
      if (!fp || !img) {
        return;
      }
      const inner = fp.querySelector("input");
      const p = String((inner?.value ?? /* @type {any} */ (fp).value) ?? "").trim();
      const next = p || String(actor.img ?? "");
      img.src = next;
    };
    Hooks.on("closeFilePicker", onCloseFilePicker);

    const openPromise = DialogV2.wait({
      classes: ["dx3rd-fvtt", "dx3rd-system-dialog"],
      window: { title },
      position: { width: 560, height: "auto" },
      content,
      modal: false,
      rejectClose: false,
      render: (/** @type {any} */ _appEvent, /** @type {any} */ dialog) => {
        const el = dialog?.element;
        const root = el?.[0] ?? el;
        if (!root?.querySelector) return;
        const container = root.querySelector(".dx3rd-action-hud__settings-form");
        if (!container) {
          return;
        }
        hudDlg.form = container;
        hudDlg.host = root;
        if (pathPoll) {
          window.clearInterval(pathPoll);
          pathPoll = 0;
        }
        pathPoll = window.setInterval(() => {
          if (!container.isConnected) {
            if (pathPoll) {
              window.clearInterval(pathPoll);
              pathPoll = 0;
            }
            return;
          }
          const fp = container.querySelector('file-picker[name="hudImage"]');
          const im = container.querySelector("img.dx3rd-action-hud__preview-img");
          if (!fp || !im) return;
          const p = readHudPathFromFp(fp);
          const next = p || String(actor.img ?? "");
          if (im.dataset.dx3rdLastPath === next) return;
          im.dataset.dx3rdLastPath = next;
          im.src = next;
        }, 100);
        try {
          dialog.addEventListener?.(
            "close",
            () => {
              if (pathPoll) {
                window.clearInterval(pathPoll);
                pathPoll = 0;
              }
            },
            { once: true }
          );
        } catch {
          // ignore
        }
        initHudSettingsContent(container);
      },
      buttons: [
        {
          action: "save",
          label: game.i18n.localize("Basic.Save"),
          callback: async (_event, button) => {
            const f = button?.form?.elements;
            const form = button?.form;
            const nextKind = String(f?.kind?.value ?? "npc").trim() || "npc";
            await actor.setFlag(FLAG_SCOPE, HUD_KIND_KEY, nextKind);

            const actorImg = String(actor.img ?? "");
            const hudField = form?.querySelector?.('file-picker[name="hudImage"]') ?? f?.namedItem?.("hudImage");
            const hudImage = String(hudField?.value ?? "").trim();
            const x = Math.max(0, Math.min(200, Math.trunc(Number(f?.hudOffsetX?.value ?? 50) || 50)));
            const y = Math.max(0, Math.min(200, Math.trunc(Number(f?.hudOffsetY?.value ?? 50) || 50)));
            const s = Math.max(50, Math.min(200, Math.trunc(Number(f?.hudScale?.value ?? 100) || 100)));

            if (!hudImage || hudImage === actorImg) await actor.unsetFlag(FLAG_SCOPE, HUD_IMG_KEY);
            else await actor.setFlag(FLAG_SCOPE, HUD_IMG_KEY, hudImage);
            await actor.setFlag(FLAG_SCOPE, HUD_OFF_X_KEY, x);
            await actor.setFlag(FLAG_SCOPE, HUD_OFF_Y_KEY, y);
            await actor.setFlag(FLAG_SCOPE, HUD_SCALE_KEY, s);

            ui.notifications?.info?.(game.i18n.format("DX3rd.ActionHUD.ImageSettingsSaveSuccess", { name: actor?.name ?? "" }));
            manager?.scheduleRender?.();
            return "saved";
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

    try {
      await openPromise;
    } finally {
      if (pathPoll) {
        window.clearInterval(pathPoll);
        pathPoll = 0;
      }
      hudDlg.form = null;
      hudDlg.host = null;
      Hooks.off("renderFilePicker", onRenderFilePicker);
      Hooks.off("closeFilePicker", onCloseFilePicker);
    }
  }

  const manager = new DX3rdActionHudManager();

  // Scene Controls는 초기 구성 시점에 훅이 호출되므로, 즉시 등록한다.
  Hooks.on("getSceneControlButtons", (controls) => manager.injectSceneControlTool(controls));

  Hooks.once("ready", () => {
    if (!game.user) return;
    manager.mount();
    // 실행 시 자동 열기(클라이언트 설정)
    try {
      const autoOpen = !!game.settings?.get?.(SYSTEM_ID, SETTINGS.autoOpenOnReady);
      if (autoOpen) {
        // UI/컨트롤이 구성된 직후이므로, Scene Control 토글 경로를 통해 1원화한다.
        manager._setVisibleViaSceneControl(true);
      }
    } catch (_e) {
      /* ignore */
    }
  });

  window.DX3rdActionHUD = {
    toggle: () => manager.toggle(),
    scheduleRender: () => manager.scheduleRender(),
    render: () => manager.render()
  };
})();

