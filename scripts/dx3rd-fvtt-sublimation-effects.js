/* global foundry, game, Hooks, ui */

/**
 * 로이스 승화 효과(규칙 반영 전용 모듈).
 *
 * - 선택지 정의·목록 순서·효과 문구: **`docs/To-Do-Sublimation.md`** (SSOT).
 * - 다이얼로그 UI·검증은 `scripts/dialogs/lois-sublimation-dialog.js` 에 두고,
 *   확정된 선택 후 처리·타이밍별 보정 등은 여기에서 구현·호출된다.
 * - S1·N4 전투불능 회복 / Purple(HP 완전 회복): `scripts/hp/dx3rd-apply-heal.js` 의 `DX3rdApplyHealDialog.apply`.
 * - SubOptionS3: 이펙트(power) `system.used.state` 감소(승화 다이얼로그에 위임 후 호출).
 *
 * 로드 순서: `system.json`에서 `hp/dx3rd-apply-heal.js` 다음, `lois-sublimation-dialog.js`보다 위에 등록함.
 */
(function () {
  /**
   * 전투불능 승화(S1·N4) 노출 조건: 현재 HP가 0 이하.
   * @param {foundry.documents.Actor | null | undefined} actor
   * @returns {boolean}
   */
  function actorHpAllowsDefeatedRecover(actor) {
    const raw = actor?.system?.attributes?.hp?.value;
    const v = Number(raw);
    if (!Number.isFinite(v)) return false;
    return Math.trunc(v) <= 0;
  }

  /**
   * 컬러 Purple 승화 노출: HP가 1 이상이면서 최대 미만일 때만 (0 이하·max 이상 제외).
   * @param {foundry.documents.Actor | null | undefined} actor
   * @returns {boolean}
   */
  function actorHpAllowsPurpleSublimation(actor) {
    const hp = actor?.system?.attributes?.hp;
    const rawCur = hp?.value;
    const rawMax = hp?.max;
    const curHp = Math.trunc(Number(rawCur) || 0);
    const hpMax = Math.max(0, Math.trunc(Number(rawMax) || 0));
    if (hpMax <= 0) return false;
    if (curHp <= 0) return false;
    return curHp < hpMax;
  }

  /**
   * `SubOptionS1` / `SubOptionN4`: 전투불능 회복 — `DX3rdApplyHealDialog.apply` 경유(전투불능 소거 + HP + 회복 시스템 채팅).
   * - S1: HP 최대까지 회복(`healTotal` = max − 현재).
   * - N4: [육체]+10만큼 회복, HP 맥스까지(그보다 적으면 맥스).
   *
   * 호출 전에 승화 인포(`ChatSublimationApplied`)는 다이얼로그 쪽에서 먼저 출력하는 것을 전제로 한다.
   *
   * @param {foundry.documents.Actor} actor
   * @param {string} choiceId
   * @returns {Promise<boolean>} 성공 true, 해당 선택이 아니면 true, 실패·중단 false
   */
  async function applyRecoverDefeatedIfNeeded(actor, choiceId) {
    if (choiceId !== "SubOptionS1" && choiceId !== "SubOptionN4") return true;
    if (!actor?.canUserModify?.(game.user, "update")) {
      ui.notifications?.warn?.(game.i18n.localize("DX3rd.Warn.NoPermission"));
      return false;
    }
    if (!actorHpAllowsDefeatedRecover(actor)) {
      ui.notifications?.warn?.(game.i18n.localize("Dialogs.LoisSublimation.WarnRecoverNotDefeated"));
      return false;
    }

    const hpMax = Math.max(0, Math.trunc(Number(actor.system?.attributes?.hp?.max) || 0));
    const curHp = Math.trunc(Number(actor.system?.attributes?.hp?.value) || 0);

    /** 회복량(apply 가 `cur + healTotal` 로 산출) */
    let healTotal;
    if (choiceId === "SubOptionS1") {
      healTotal = hpMax - curHp;
    } else {
      const body = Math.trunc(Number(actor.system?.attributes?.body?.value) || 0);
      const targetHp = Math.min(hpMax, curHp + body + 10);
      healTotal = targetHp - curHp;
    }

    if (healTotal <= 0) {
      ui.notifications?.warn?.(game.i18n.localize("Dialogs.ApplyHeal.Block"));
      return false;
    }

    const applyHeal = window.DX3rdApplyHealDialog?.apply;
    if (typeof applyHeal !== "function") {
      console.error("dx3rd-fvtt | DX3rdApplyHealDialog.apply unavailable");
      ui.notifications?.warn?.(game.i18n.localize("Dialogs.ApplyHeal.Block"));
      return false;
    }

    /** @type {{ attackerName: string; targetId: string; targetName: string; healTotal: number; reviveDefeated: boolean; resurrect: boolean }} */
    const payload = {
      attackerName: "",
      targetId: String(actor.id ?? ""),
      targetName: String(actor.name ?? ""),
      healTotal,
      reviveDefeated: true,
      resurrect: false
    };

    try {
      const ok = await applyHeal(payload);
      return ok === true;
    } catch (e) {
      console.error("dx3rd-fvtt | sublimation apply heal", e);
      return false;
    }
  }

  /**
   * `SubOptionPurple`: 전투불능이 아닐 때만 HP를 최대까지 회복(`reviveDefeated: false`).
   * `DX3rdApplyHealDialog.apply` 경유 → 시스템 회복 채팅.
   *
   * 호출 전 승화 인포는 다이얼로그에서 먼저 출력하는 것을 전제로 한다.
   *
   * @param {foundry.documents.Actor} actor
   * @param {string} choiceId
   * @returns {Promise<boolean>}
   */
  async function applyPurpleFullHealIfNeeded(actor, choiceId) {
    if (choiceId !== "SubOptionPurple") return true;
    if (!actor?.canUserModify?.(game.user, "update")) {
      ui.notifications?.warn?.(game.i18n.localize("DX3rd.Warn.NoPermission"));
      return false;
    }
    if (!actorHpAllowsPurpleSublimation(actor)) {
      ui.notifications?.warn?.(game.i18n.localize("Dialogs.LoisSublimation.WarnPurpleUnavailable"));
      return false;
    }

    const hpMax = Math.max(0, Math.trunc(Number(actor.system?.attributes?.hp?.max) || 0));
    const curHp = Math.trunc(Number(actor.system?.attributes?.hp?.value) || 0);
    const healTotal = hpMax - curHp;

    if (healTotal <= 0) {
      ui.notifications?.warn?.(game.i18n.localize("Dialogs.ApplyHeal.Block"));
      return false;
    }

    const applyHeal = window.DX3rdApplyHealDialog?.apply;
    if (typeof applyHeal !== "function") {
      console.error("dx3rd-fvtt | DX3rdApplyHealDialog.apply unavailable");
      ui.notifications?.warn?.(game.i18n.localize("Dialogs.ApplyHeal.Block"));
      return false;
    }

    /** @type {{ attackerName: string; targetId: string; targetName: string; healTotal: number; reviveDefeated: boolean; resurrect: boolean }} */
    const payload = {
      attackerName: "",
      targetId: String(actor.id ?? ""),
      targetName: String(actor.name ?? ""),
      healTotal,
      reviveDefeated: false,
      resurrect: false
    };

    try {
      const ok = await applyHeal(payload);
      return ok === true;
    } catch (e) {
      console.error("dx3rd-fvtt | sublimation purple apply heal", e);
      return false;
    }
  }

  /**
   * 표시 이름: 첫 번째 `|` 이전만(SSOT 요청).
   * @param {unknown} raw
   */
  function formatItemNameBeforePipe(raw) {
    const s = String(raw ?? "").trim();
    const i = s.indexOf("|");
    return i === -1 ? s : s.slice(0, i).trim();
  }

  /**
   * 승화 SubOptionS3 — 대상 파워 조건:
   * - 타입 `power`(이펙트)
   * - `system.used.reset` 비어 있지 않음(UI에서 「사용 초기화」가 `-` 아님)
   * - `system.used.state` 가 1 이상(소비된 사용 횟수가 있음 → 1 줄여 회복 의미)
   *
   * @param {foundry.documents.Item | null | undefined} item
   * @returns {boolean}
   */
  function powerItemEligibleForSubOptionS3(item) {
    if (!item || item.type !== "power") return false;
    const u = item.system?.used;
    if (!u || typeof u !== "object") return false;
    const reset = String(u.reset ?? "").trim();
    if (!reset || reset === "-") return false;
    const state = Math.trunc(Number(u.state) || 0);
    return state >= 1;
  }

  /**
   * 승화 S3 다이얼로그용 선택 행 목록.
   * @param {foundry.documents.Actor | null | undefined} actor
   * @returns {Array<{ id: string; name: string; img: string }>}
   */
  function enumerateSubOptionS3PowerChoices(actor) {
    if (!actor?.items) return [];
    const lang = String(game.i18n?.lang ?? "ko");
    /** @type {Array<{ id: string; name: string; img: string }>} */
    const rows = [];
    for (const it of actor.items) {
      if (!powerItemEligibleForSubOptionS3(it)) continue;
      rows.push({
        id: String(it.id ?? ""),
        name: formatItemNameBeforePipe(it.name),
        img: String(it.img ?? "").trim() || "icons/svg/explosion.svg"
      });
    }
    rows.sort((a, b) => a.name.localeCompare(b.name, lang));
    return rows.filter((r) => r.id);
  }

  /**
   * SubOptionS3 적용 — 선택 파워의 `system.used.state`를 1 감소.
   * @param {foundry.documents.Actor} actor
   * @param {string} powerItemId
   * @returns {Promise<boolean>}
   */
  async function applySubOptionS3(actor, powerItemId) {
    const id = String(powerItemId ?? "").trim();
    if (!id || !actor?.canUserModify?.(game.user, "update")) {
      ui.notifications?.warn?.(game.i18n.localize("DX3rd.Warn.NoPermission"));
      return false;
    }
    const pow = actor.items.get(id);
    if (!powerItemEligibleForSubOptionS3(pow)) {
      ui.notifications?.warn?.(game.i18n.localize("Dialogs.LoisSublimation.WarnS3ApplyFailed"));
      return false;
    }
    if (!pow?.canUserModify?.(game.user, "update")) {
      ui.notifications?.warn?.(game.i18n.localize("DX3rd.Warn.NoPermission"));
      return false;
    }
    const state = Math.trunc(Number(pow.system?.used?.state) || 0);
    const next = Math.max(0, state - 1);
    try {
      await pow.update({ "system.used.state": next });
      return true;
    } catch (e) {
      console.error("dx3rd-fvtt | SubOptionS3 apply", e);
      ui.notifications?.warn?.(game.i18n.localize("Dialogs.LoisSublimation.WarnS3ApplyFailed"));
      return false;
    }
  }

  /** 컬러 승화 시 적용 아이템 표시명에 붙는 컬러 라벨 (`DX3rd.Lois.{Color}`). */
  const LOIS_SUBLIMATION_APPLIED_COLOR_SUFFIX_KEY = {
    SubOptionBlack: "DX3rd.Lois.Black",
    SubOptionGreen: "DX3rd.Lois.Green",
    SubOptionOrange: "DX3rd.Lois.Orange",
    SubOptionRed: "DX3rd.Lois.Red"
  };

  /** 승화 직후 액터에 `applied` 아이템을 붙이는 선택지 (`DX3rd.Lois.{id}` 설명). */
  const LOIS_SUBLIMATION_APPLIED_CHOICES = new Set([
    "SubOptionS2",
    "SubOptionOrange",
    "SubOptionGreen",
    "SubOptionRed",
    "SubOptionN1",
    "SubOptionN3",
    "SubOptionCRC1"
  ]);

  /**
   * 오렌지 승화(+5/+10) 특례:
   * 현재 사용자의 타겟 중, (1) 타겟 토큰의 Actor 이미지가 로이스 아이콘과 같고 (2) Actor 이름이 로이스 이름과 같으면 +10.
   * (매치는 applied 생성 시점에서만 수행; 이후 롤 시점 매칭 로직은 두지 않는다.)
   *
   * @param {foundry.documents.Item} loisItem
   * @returns {boolean}
   */
  function orangeTargetMatchesLois(loisItem) {
    const targets = game.user?.targets;
    if (!targets || targets.size < 1) return false;
    const loisImg = String(loisItem?.img ?? "").trim();
    const loisName = formatItemNameBeforePipe(loisItem?.name);
    if (!loisImg || !loisName) return false;
    for (const token of targets) {
      const a = token?.actor;
      if (!a) continue;
      const aImg = String(a.img ?? "").trim();
      const aName = formatItemNameBeforePipe(a.name);
      if (aImg && aImg === loisImg && aName && aName === loisName) return true;
    }
    return false;
  }

  /**
   * SubOptionBlack: 타겟 1명일 때만, 그 타겟 액터에게 applied 생성(소켓).
   * - modify(달성치) -20 / 타이밍·조건부는 `-`(저장값 공백) / 해제 afterRoll
   * @param {foundry.documents.Actor} sourceActor
   * @param {foundry.documents.Item} loisItem
   * @returns {Promise<boolean>} 적용 성공 true, 조건 미충족/권한 문제 false
   */
  async function applyBlackToSingleTarget(sourceActor, loisItem) {
    const targets = game.user?.targets;
    if (!targets || targets.size !== 1) return false;
    const token = [...targets][0];
    const targetActor = token?.actor;
    if (!targetActor) return false;

    const norm =
      typeof window.DX3rdSharedItem?.normalizeAttributeRows === "function"
        ? window.DX3rdSharedItem.normalizeAttributeRows.bind(window.DX3rdSharedItem)
        : (rows) => (Array.isArray(rows) ? rows : []);

    const baseName = formatItemNameBeforePipe(loisItem?.name);
    const img = String(loisItem?.img ?? "").trim() || "icons/svg/aura.svg";
    const colorLabel = game.i18n.localize(LOIS_SUBLIMATION_APPLIED_COLOR_SUFFIX_KEY.SubOptionBlack);
    const nameWithColor = `${baseName || game.i18n.localize("TYPES.Item.applied")} (${String(colorLabel ?? "").trim() || "Black"})`;

    const data = {
      type: "applied",
      name: nameWithColor,
      img,
      system: {
        description: game.i18n.localize("DX3rd.Lois.SubOptionBlack"),
        active: { state: true },
        targetApplied: { disable: "afterRoll" },
        attributes: norm([{ attribute: "modify", timing: "", conditional: "", formula: "-20" }]),
        sourceItemId: String(loisItem?.id ?? ""),
        sourceActorId: String(sourceActor?.id ?? "")
      }
    };

    const fn = window.DX3rdTargetApplied?.requestApplyAppliedItemToTargetActor;
    if (typeof fn !== "function") return false;
    const ok = await fn(targetActor, data);
    return ok === true;
  }

  /**
   * 로이스 아이템 id·이름·이미지를 소스로 한 `applied` 생성 데이터.
   * @param {foundry.documents.Actor} actor
   * @param {foundry.documents.Item} loisItem `type === "lois"`
   * @param {string} choiceId `SubOptionS2` 등
   * @returns {object | null}
   */
  function buildLoisSublimationAppliedItemData(actor, loisItem, choiceId) {
    const id = String(choiceId ?? "").trim();
    if (!LOIS_SUBLIMATION_APPLIED_CHOICES.has(id)) return null;
    if (!actor || !loisItem || loisItem.type !== "lois") return null;

    const norm =
      typeof window.DX3rdSharedItem?.normalizeAttributeRows === "function"
        ? window.DX3rdSharedItem.normalizeAttributeRows.bind(window.DX3rdSharedItem)
        : (rows) => (Array.isArray(rows) ? rows : []);

    /** @type {string} */
    let disable = "";
    /** @type {object[]} */
    let rawRows = [];
    let orangeMatched = false;

    if (id === "SubOptionS2" || id === "SubOptionOrange") {
      disable = "afterDamageRoll";
      const base = 5;
      if (id === "SubOptionOrange") {
        orangeMatched = orangeTargetMatchesLois(loisItem);
      }
      const n = id === "SubOptionOrange" && orangeMatched ? base * 2 : base;
      rawRows = [{ attribute: "damageRoll", timing: "", conditional: "", formula: String(n) }];
    } else if (id === "SubOptionGreen") {
      disable = "afterRoll";
      rawRows = [{ attribute: "modify", timing: "", conditional: "", formula: "15" }];
    } else if (id === "SubOptionRed") {
      disable = "afterRound";
      rawRows = [
        { attribute: "attack", timing: "", conditional: "", formula: "10" },
        { attribute: "reduce", timing: "", conditional: "", formula: "10" }
      ];
    } else if (id === "SubOptionN1") {
      disable = "afterRoll";
      rawRows = [{ attribute: "dice", timing: "", conditional: "", formula: "10" }];
    } else if (id === "SubOptionN3") {
      disable = "afterRoll";
      rawRows = [
        { attribute: "critical", timing: "", conditional: "", formula: "-1" },
        { attribute: "criticalMin", timing: "", conditional: "", formula: "2" }
      ];
    } else if (id === "SubOptionCRC1") {
      disable = "afterSpell";
      rawRows = [{ attribute: "spellDice", timing: "", conditional: "", formula: "2" }];
    } else {
      return null;
    }

    const descPlain = game.i18n.localize(`DX3rd.Lois.${id}`);
    const attrs = norm(rawRows);
    const baseName = formatItemNameBeforePipe(loisItem.name);
    const img = String(loisItem.img ?? "").trim() || "icons/svg/aura.svg";

    let displayName = baseName || game.i18n.localize("TYPES.Item.applied");
    const colorSuffixKey = LOIS_SUBLIMATION_APPLIED_COLOR_SUFFIX_KEY[id];
    if (colorSuffixKey) {
      const colorLabel = game.i18n.localize(colorSuffixKey);
      if (String(colorLabel ?? "").trim()) displayName = `${displayName} (${colorLabel.trim()})`;
    }
    if (id === "SubOptionOrange" && orangeMatched) {
      displayName = `${displayName} ※`;
    }

    return {
      type: "applied",
      name: displayName,
      img,
      system: {
        description: descPlain,
        active: { state: true },
        targetApplied: { disable },
        attributes: attrs,
        sourceItemId: String(loisItem.id ?? ""),
        sourceActorId: String(actor.id ?? "")
      }
    };
  }

  /**
   * S2·Orange(S2와 동일)·Green·Red·N1·N3·CRC1 승화 — 액터에 적용 아이템 1건(소스 로이스 id).
   * @returns {Promise<boolean>} 해당 선택이 아니면 true, 생성 실패 false
   */
  async function applyLoisSublimationAppliedItem(actor, loisItem, choiceId) {
    const id = String(choiceId ?? "").trim();
    if (id === "SubOptionBlack") {
      const ok = await applyBlackToSingleTarget(actor, loisItem);
      return ok === true;
    }
    if (!LOIS_SUBLIMATION_APPLIED_CHOICES.has(id)) return true;
    if (!actor?.canUserModify?.(game.user, "update")) {
      ui.notifications?.warn?.(game.i18n.localize("DX3rd.Warn.NoPermission"));
      return false;
    }
    const data = buildLoisSublimationAppliedItemData(actor, loisItem, id);
    if (!data) return false;
    const fn = window.DX3rdTargetApplied?.applyEmbeddedAppliedItemOnActor;
    if (typeof fn !== "function") {
      console.error("dx3rd-fvtt | DX3rdTargetApplied.applyEmbeddedAppliedItemOnActor missing");
      return false;
    }
    try {
      const ok = await fn(actor, data);
      return ok === true;
    } catch (e) {
      console.error("dx3rd-fvtt | applyLoisSublimationAppliedItem", e);
      return false;
    }
  }

  /** @type {typeof window.DX3rdSublimationEffects} */
  const DX3rdSublimationEffects = {
    actorHpAllowsDefeatedRecover,
    actorHpAllowsPurpleSublimation,
    applyRecoverDefeatedIfNeeded,
    applyPurpleFullHealIfNeeded,
    formatItemNameBeforePipe,
    powerItemEligibleForSubOptionS3,
    enumerateSubOptionS3PowerChoices,
    applySubOptionS3,
    LOIS_SUBLIMATION_APPLIED_CHOICES,
    buildLoisSublimationAppliedItemData,
    applyLoisSublimationAppliedItem,

    /**
     * 승화 다이얼로그에서 선택 확정 후 추가 효과(후속 확장).
     * @param {foundry.documents.Actor} actor
     * @param {foundry.documents.Item} item
     * @param {string} choiceId
     */
    async applyChoiceFromDialog(actor, item, choiceId) {
      void item;
      let ok = await applyRecoverDefeatedIfNeeded(actor, choiceId);
      if (!ok) return false;
      ok = await applyPurpleFullHealIfNeeded(actor, choiceId);
      return ok;
    }
  };

  Hooks.once("init", () => {
    window.DX3rdSublimationEffects = DX3rdSublimationEffects;
  });
})();
