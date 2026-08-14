/* global Hooks, game, ui, Roll, canvas, foundry */

/**
 * 내러티브 롤(등장 체크/충동/공포) — 좌측 컨트롤 버튼 + 오버레이 선택 다이얼로그.
 * - 토글이 아닌 툴: 클릭 시 오버레이 다이얼로그를 연다.
 * - 버튼 위치: Action HUD(Scene Controls tool)보다 위(order 더 작게).
 * - 공포 판정 버튼: CC 활성화(`crcMode`)일 때만 노출.
 */
(function () {
  const SYSTEM_ID = "dx3rd-fvtt";
  const TOOL_NAME = "dx3rd-narrative-roll";

  function L(key) {
    return game.i18n.localize(key);
  }

  /**
   * 대상 액터:
   * - 토큰을 선택하고 있으면(1개) 그 토큰 액터
   * - 아니면 할당된 캐릭터(`game.user.character`)
   * @returns {foundry.documents.Actor|null}
   */
  function resolveSubjectActor() {
    const controlled = canvas?.tokens?.controlled ?? [];
    if (Array.isArray(controlled) && controlled.length > 0) {
      if (controlled.length !== 1) return null;
      return controlled[0]?.actor ?? null;
    }
    return game.user?.character ?? null;
  }

  function warnNoActor() {
    ui.notifications?.warn?.(L("DX3rd.NarrativeRoll.WarnSelectOneTokenOrAssigned"));
  }

  /** @returns {boolean} */
  function isCrawlingChaosEnabled() {
    try {
      return Boolean(game.settings.get(SYSTEM_ID, "crcMode"));
    } catch {
      return false;
    }
  }

  function isCrcEnterEncroachOneEnabled() {
    try {
      return Boolean(game.settings.get(SYSTEM_ID, "crcEncroachOption"));
    } catch {
      return false;
    }
  }

  async function applyEnterCheck(actor) {
    if (!actor?.canUserModify?.(game.user, "update")) {
      ui.notifications?.warn?.(game.i18n.localize("DX3rd.Warn.NoPermission"));
      return;
    }
    let n = 1;
    /** @type {Roll[]|undefined} */
    let rolls;
    if (!isCrcEnterEncroachOneEnabled()) {
      const r = await Roll.create("1d10").evaluate();
      n = Math.max(0, Math.trunc(Number(r.total) || 0));
      rolls = [r];
    }
    const prev = Math.trunc(Number(actor.system?.attributes?.encroachment?.value ?? 0) || 0);
    await actor.update({ "system.attributes.encroachment.value": prev + n });
    if (typeof window.DX3rdInfoChat?.post === "function") {
      const line = game.i18n.format("DX3rd.NarrativeRoll.EnterCheckInfo", { n });
      await window.DX3rdInfoChat.post(actor, foundry.utils.escapeHTML(line), rolls?.length ? { rolls } : {});
    }
  }

  function findLastJudgmentOutcome(actorId, skillId) {
    const msgs = game.messages?.contents ?? [];
    for (let i = msgs.length - 1; i >= 0 && i >= msgs.length - 20; i -= 1) {
      const m = msgs[i];
      const fl = m?.flags?.["dx3rd-fvtt"] ?? {};
      if (String(m?.speaker?.actor ?? "") !== String(actorId)) continue;
      if (String(fl?.sheetRollKind ?? "") !== "skill") continue;
      if (String(fl?.sheetRollTargetId ?? "") !== String(skillId)) continue;
      const out = String(fl?.sheetJudgmentOutcome ?? "").trim();
      if (out === "success" || out === "failure") return out;
    }
    return "";
  }

  const HORROR_APPLIED_SOURCE_IDS = Object.freeze({
    runaway: "dx3rd-fvtt.horror.runaway",
    hallucination: "dx3rd-fvtt.horror.hallucination",
    dependence: "dx3rd-fvtt.horror.dependence",
    madness: "dx3rd-fvtt.madness"
  });

  /**
   * @param {foundry.documents.Actor} actor
   * @param {string} sourceItemId
   * @param {string} name
   * @param {string} descriptionKey
   * @param {string} disable
   * @param {Array<{ attribute: string, timing?: string, conditional?: string, formula: string }>} rawRows
   */
  async function upsertHorrorApplied(actor, sourceItemId, name, descriptionKey, disable, rawRows) {
    if (!actor?.canUserModify?.(game.user, "update")) {
      ui.notifications?.warn?.(game.i18n.localize("DX3rd.Warn.NoPermission"));
      return false;
    }
    const norm = window.DX3rdSharedItem?.normalizeAttributeRows;
    if (typeof norm !== "function") {
      console.error("dx3rd-fvtt | normalizeAttributeRows missing");
      return false;
    }
    const fn = window.DX3rdTargetApplied?.applyEmbeddedAppliedItemOnActor;
    if (typeof fn !== "function") {
      console.error("dx3rd-fvtt | DX3rdTargetApplied.applyEmbeddedAppliedItemOnActor missing");
      return false;
    }
    const descPlain = game.i18n.localize(descriptionKey);
    const data = {
      type: "applied",
      name,
      img: "icons/svg/aura.svg",
      system: {
        description: descPlain,
        active: { state: true },
        targetApplied: { disable },
        attributes: norm(rawRows),
        sourceItemId,
        sourceActorId: String(actor.id ?? "")
      }
    };
    try {
      const ok = await fn(actor, data);
      return ok === true;
    } catch (e) {
      console.error("dx3rd-fvtt | upsertHorrorApplied failed", e);
      return false;
    }
  }

  /**
   * 공포(1~10) 선택/굴림 후 효과 적용.
   * @param {foundry.documents.Actor} actor
   */
  async function applyHorrorOnFearFailure(actor) {
    const dlg = window.DX3rdOverlayDialog?.wait;
    if (typeof dlg !== "function") return;

    const esc = window.DX3rdOverlayDialog?.esc ?? ((s) => foundry.utils.escapeHTML(String(s ?? "")));
    const options = [`<option value="-" selected>-</option>`]
      .concat(
        Array.from({ length: 10 }, (_, i) => {
          const n = i + 1;
          return `<option value="${n}">${esc(L(`DX3rd.Conditions.HorrorOption${n}`))}</option>`;
        })
      )
      .join("");
    const picked = await dlg({
      id: "dx3rd-fear-horror-select",
      title: L("DX3rd.NarrativeRoll.HorrorDialogTitle"),
      width: 360,
      closeOnEsc: true,
      content: `<div><select id="dx3rd-fear-horror-result" style="width:100%;">${options}</select></div>`,
      buttons: [
        {
          label: L("Basic.Execute"),
          callback: () => {
            const el = document.getElementById("dx3rd-fear-horror-result");
            return String(el?.value ?? "-").trim() || "-";
          }
        },
        { label: L("Basic.Cancel"), callback: () => null }
      ]
    });
    if (!picked) return;

    /** @type {number} */
    let n = 0;
    /** @type {Roll|undefined} */
    let rolled;
    if (picked === "-") {
      rolled = await Roll.create("1d10").evaluate();
      n = Math.max(1, Math.min(10, Math.trunc(Number(rolled.total) || 0)));
    } else {
      n = Math.max(1, Math.min(10, Math.trunc(Number(picked) || 0)));
    }

    // 어떤 일시적 공포가 적용되는지 채팅을 먼저 출력한다(효과 적용 전).
    if (typeof window.DX3rdInfoChat?.post === "function") {
      const opt = L(`DX3rd.Conditions.HorrorOption${n}`);
      const desc = L(`DX3rd.Conditions.HorrorOptionText${n}`);
      const line = game.i18n.format("DX3rd.NarrativeRoll.HorrorRolledInfo", { option: opt, description: desc });
      const rolls = rolled ? [rolled] : [];
      await window.DX3rdInfoChat.post(actor, foundry.utils.escapeHTML(line), rolls.length ? { rolls } : {});
    }

    // 1) 기절: 즉시 [경직] + [중압]
    if (n === 1) {
      await actor.toggleStatusEffect?.("rigor", { active: true });
      await actor.toggleStatusEffect?.("pressure", { active: true });
      return;
    }

    // 2) 도주: applied(주사위 -2) afterScene
    if (n === 2) {
      const name = game.i18n.format("DX3rd.NarrativeRoll.HorrorAppliedNameFormat", {
        name: L("DX3rd.Conditions.HorrorOption2")
      });
      await upsertHorrorApplied(
        actor,
        HORROR_APPLIED_SOURCE_IDS.runaway,
        name,
        "DX3rd.Conditions.HorrorOptionText2",
        "afterScene",
        [{ attribute: "dice", timing: "", conditional: "", formula: "-2" }]
      );
      return;
    }

    // 3) 경직: [경직]
    if (n === 3) {
      await actor.toggleStatusEffect?.("rigor", { active: true });
      return;
    }

    // 4) 중압: [중압]
    if (n === 4) {
      await actor.toggleStatusEffect?.("pressure", { active: true });
      return;
    }

    // 5) 절망: [폭주] + [공포]
    if (n === 5) {
      await actor.toggleStatusEffect?.("berserk", { active: true });
      if (String(actor.system?.conditions?.berserk?.type ?? "").trim() === "") {
        await actor.update({ "system.conditions.berserk.type": "-" });
      }
      await actor.toggleStatusEffect?.("fear", { active: true });
      return;
    }

    // 6) 제어불능: [사독(rank 2)]
    if (n === 6) {
      // 값 다이얼로그가 뜨지 않도록 value를 먼저 채운 뒤, 상태이상을 건다.
      if (actor.canUserModify?.(game.user, "update")) {
        await actor.update({ "system.conditions.poisoned.value": "2" }, { dx3rdSilentPoisonDialog: true });
      }
      await actor.toggleStatusEffect?.("poisoned", { active: true });
      return;
    }

    // 7) 환각: applied(주사위 -2) afterScene
    if (n === 7) {
      const name = game.i18n.format("DX3rd.NarrativeRoll.HorrorAppliedNameFormat", {
        name: L("DX3rd.Conditions.HorrorOption7")
      });
      await upsertHorrorApplied(
        actor,
        HORROR_APPLIED_SOURCE_IDS.hallucination,
        name,
        "DX3rd.Conditions.HorrorOptionText7",
        "afterScene",
        [{ attribute: "dice", timing: "", conditional: "", formula: "-2" }]
      );
      return;
    }

    // 8) 의존: applied(속성 없음) afterScene + 판정 시 동적 주사위 -4는 시트 롤 로직에서 처리
    if (n === 8) {
      const name = game.i18n.format("DX3rd.NarrativeRoll.HorrorAppliedNameFormat", {
        name: L("DX3rd.Conditions.HorrorOption8")
      });
      await upsertHorrorApplied(
        actor,
        HORROR_APPLIED_SOURCE_IDS.dependence,
        name,
        "DX3rd.Conditions.HorrorOptionText8",
        "afterScene",
        []
      );
      return;
    }

    // 9) 공황: [공포]
    if (n === 9) {
      await actor.toggleStatusEffect?.("fear", { active: true });
      return;
    }

    // 10) 공격충동: [폭주]
    if (n === 10) {
      await actor.toggleStatusEffect?.("berserk", { active: true });
      if (String(actor.system?.conditions?.berserk?.type ?? "").trim() === "") {
        await actor.update({ "system.conditions.berserk.type": "-" });
      }
    }
  }

  /**
   * 영구적 광기: 우선 applied 아이템(영구) 1건으로 마킹(세부 옵션은 추후 확장).
   * @param {foundry.documents.Actor} actor
   */
  async function applyMadnessOnFearFailure(actor) {
    const norm = window.DX3rdSharedItem?.normalizeAttributeRows;
    if (typeof norm !== "function") {
      console.error("dx3rd-fvtt | normalizeAttributeRows missing");
      return;
    }
    const fn = window.DX3rdTargetApplied?.applyEmbeddedAppliedItemOnActor;
    if (typeof fn !== "function") {
      console.error("dx3rd-fvtt | DX3rdTargetApplied.applyEmbeddedAppliedItemOnActor missing");
      return;
    }
    if (!actor?.canUserModify?.(game.user, "update")) {
      ui.notifications?.warn?.(game.i18n.localize("DX3rd.Warn.NoPermission"));
      return;
    }

    const dlg = window.DX3rdOverlayDialog?.wait;
    if (typeof dlg !== "function") return;

    /**
     * @param {number} n
     * @returns {number} 1..17
     */
    const idxFrom = (n) => {
      if (n <= 7) return 1;
      if (n <= 14) return 2;
      if (n <= 22) return 3;
      if (n <= 30) return 4;
      if (n <= 37) return 5;
      if (n <= 43) return 6;
      if (n <= 50) return 7;
      if (n <= 55) return 8;
      if (n <= 60) return 9;
      if (n <= 65) return 10;
      if (n <= 70) return 11;
      if (n <= 75) return 12;
      if (n <= 80) return 13;
      if (n <= 85) return 14;
      if (n <= 90) return 15;
      if (n <= 95) return 16;
      return 17;
    };

    const esc = window.DX3rdOverlayDialog?.esc ?? ((s) => foundry.utils.escapeHTML(String(s ?? "")));
    const options = [`<option value="-" selected>-</option>`]
      .concat(
        Array.from({ length: 17 }, (_, i) => {
          const n = i + 1;
          return `<option value="${n}">${esc(L(`DX3rd.Conditions.MadnessOption${n}`))}</option>`;
        })
      )
      .join("");
    const picked = await dlg({
      id: "dx3rd-fear-madness-select",
      title: L("DX3rd.NarrativeRoll.MadnessDialogTitle"),
      width: 360,
      closeOnEsc: true,
      content: `<div><select id="dx3rd-fear-madness-result" style="width:100%;">${options}</select></div>`,
      buttons: [
        {
          label: L("Basic.Execute"),
          callback: () => {
            const el = document.getElementById("dx3rd-fear-madness-result");
            return String(el?.value ?? "-").trim() || "-";
          }
        },
        { label: L("Basic.Cancel"), callback: () => null }
      ]
    });
    if (!picked) return;

    /** @type {Roll|undefined} */
    let roll100;
    /** @type {number} */
    let idx;
    if (picked === "-") {
      roll100 = await Roll.create("1d100").evaluate();
      const d = Math.max(1, Math.min(100, Math.trunc(Number(roll100.total) || 0)));
      idx = idxFrom(d);
    } else {
      const n = Math.trunc(Number(picked) || 0);
      if (n < 1 || n > 17) return;
      idx = n;
    }

    const opt = L(`DX3rd.Conditions.MadnessOption${idx}`);
    const desc = L(`DX3rd.Conditions.MadnessOptionText${idx}`);

    /** @type {string} */
    const prefix = "dx3rd-fvtt.madness.";
    let sourceItemId = `${prefix}${idx}`;
    /** @type {Array<{ attribute: string, timing?: string, conditional?: string, formula: string }>} */
    let rawRows = [];
    /** @type {Roll|undefined} */
    let extraRoll;

    // 2 편집증
    if (idx === 2) {
      sourceItemId = `${prefix}paranoia`;
      rawRows = [{ attribute: "dice", timing: "", conditional: "evade", formula: "2" }];
    }
    // 3 살인충동
    else if (idx === 3) {
      sourceItemId = `${prefix}murder`;
      rawRows = [];
    }
    // 5 황홀경
    else if (idx === 5) {
      sourceItemId = `${prefix}ecstasy`;
      rawRows = [
        { attribute: "initiative", timing: "", conditional: "", formula: "-5" },
        { attribute: "dice", timing: "", conditional: "info", formula: "1" }
      ];
    }
    // 6 과대망상
    else if (idx === 6) {
      sourceItemId = `${prefix}grandiose`;
      rawRows = [{ attribute: "dice", timing: "dodge", conditional: "", formula: "-2" }];
    }
    // 7 트리거 해피
    else if (idx === 7) {
      sourceItemId = `${prefix}triggerhappy`;
      rawRows = [{ attribute: "attack", timing: "", conditional: "shot", formula: "5" }];
    }
    // 8 망상증
    else if (idx === 8) {
      sourceItemId = `${prefix}delusion`;
      rawRows = [
        { attribute: "dice", timing: "", conditional: "negotiation", formula: "-1" },
        { attribute: "dice", timing: "", conditional: "will", formula: "1" }
      ];
    }
    // 9 의존증
    else if (idx === 9) {
      sourceItemId = `${prefix}dependence`;
      rawRows = [
        { attribute: "saving", timing: "", conditional: "", formula: "-4" },
        { attribute: "add", timing: "", conditional: "will", formula: "2" }
      ];
    }
    // 10 군중공포증
    else if (idx === 10) {
      sourceItemId = `${prefix}crowd`;
      rawRows = [{ attribute: "dice", timing: "", conditional: "", formula: "-2" }];
    }
    // 11 광란
    else if (idx === 11) {
      sourceItemId = `${prefix}frenzy`;
      rawRows = [{ attribute: "damageRoll", timing: "", conditional: "", formula: "1" }];
    }
    // 12 천체공포증
    else if (idx === 12) {
      sourceItemId = `${prefix}astral`;
      rawRows = [{ attribute: "dice", timing: "", conditional: "", formula: "-2" }];
    }
    // 13 폐소공포증
    else if (idx === 13) {
      sourceItemId = `${prefix}claustro`;
      rawRows = [
        { attribute: "dice", timing: "", conditional: "", formula: "-2" },
        { attribute: "dice", timing: "", conditional: "perception", formula: "5" }
      ];
    }
    // 14 섭식장애(프리플레이/세션 중 취득 시 최대 HP 감소) — 여기서는 즉시 최대 HP 감소를 적용한다.
    else if (idx === 14) {
      sourceItemId = `${prefix}eating`;
      extraRoll = await Roll.create("1d10").evaluate();
      const n = Math.max(0, Math.trunc(Number(extraRoll.total) || 0));
      rawRows = [{ attribute: "hpMax", timing: "", conditional: "", formula: String(-n) }];
    }
    // 15 페티시즘: 상비화 -1, 능력치/기능 추가(의지) +1
    else if (idx === 15) {
      sourceItemId = `${prefix}fetish`;
      rawRows = [
        { attribute: "stock", timing: "", conditional: "", formula: "-1" },
        { attribute: "add", timing: "", conditional: "will", formula: "1" }
      ];
    }
    // 16 강박관념
    else if (idx === 16) {
      sourceItemId = `${prefix}obsession`;
      rawRows = [{ attribute: "dice", timing: "", conditional: "", formula: "-2" }];
    }
    // 17 신체화장애
    else if (idx === 17) {
      sourceItemId = `${prefix}somatic`;
      rawRows = [{ attribute: "hpMax", timing: "", conditional: "", formula: "-5" }];
    }

    const displayName = game.i18n.format("DX3rd.NarrativeRoll.MadnessAppliedNameFormat", { option: opt });
    const data = {
      type: "applied",
      name: displayName,
      img: "icons/svg/aura.svg",
      system: {
        description: desc,
        active: { state: true },
        targetApplied: { disable: "-" },
        attributes: norm(rawRows),
        sourceItemId,
        sourceActorId: String(actor.id ?? "")
      }
    };

    // 어떤 광기가 적용되었는지 채팅을 먼저 출력한다(효과 적용 전).
    if (typeof window.DX3rdInfoChat?.post === "function") {
      const line = game.i18n.format("DX3rd.NarrativeRoll.MadnessRolledInfo", { option: opt, description: desc });
      const rolls = [...(roll100 ? [roll100] : []), ...(extraRoll ? [extraRoll] : [])];
      await window.DX3rdInfoChat.post(actor, foundry.utils.escapeHTML(line), rolls.length ? { rolls } : {});
    }

    // prefix-unique: dx3rd-fvtt.madness.* applied는 1개만 유지
    const toDelete = (actor.items ?? [])
      .filter((it) => it?.type === "applied")
      .filter((it) => String(it.system?.sourceItemId ?? "").trim().startsWith(prefix))
      .map((it) => String(it.id ?? "").trim())
      .filter(Boolean);
    if (toDelete.length) {
      await actor.deleteEmbeddedDocuments("Item", toDelete);
    }

    await fn(actor, data);

    // 페티시즘/신체화장애: 최대 HP 감소와 별개로 현재 HP도 동일량 감소(HP 데미지 처리).
    const applyHpDamage = async (amount) => {
      const n = Math.max(0, Math.trunc(Number(amount) || 0));
      if (n <= 0) return;
      const a = game.actors?.get?.(actor.id) ?? actor;
      const hpBefore = Math.max(0, Math.trunc(Number(a.system?.attributes?.hp?.value) || 0));
      const hpAfter = Math.max(0, hpBefore - n);
      try {
        await a.update({ "system.attributes.hp.value": hpAfter });
      } catch (e) {
        console.error("dx3rd-fvtt | madness hp damage update failed", e);
        return;
      }
    };

    if (idx === 15) {
      // 페티시즘은 HP 데미지를 주지 않는다.
      void 0;
    } else if (idx === 14) {
      const n = extraRoll ? Math.max(0, Math.trunc(Number(extraRoll.total) || 0)) : 0;
      await applyHpDamage(n);
    } else if (idx === 17) {
      await applyHpDamage(5);
    }
  }

  async function applyImpulseCheck(actor) {
    const open = window.DX3rdRollTypeSelectDialog?.open;
    if (typeof open !== "function") return;
    const picked = await open(actor, { kind: "skill", id: "will", fixedRollType: "urge" });
    if (!picked) return;

    // NPC: 충동 판정은 굴리되 침식률 상승은 하지 않는다.
    if (actor.type === "npc") return;

    // 침식 +2d10 (성공/실패 무관)
    const encRoll = await Roll.create("2d10").evaluate();
    const inc = Math.max(0, Math.trunc(Number(encRoll.total) || 0));
    const prev = Math.trunc(Number(actor.system?.attributes?.encroachment?.value ?? 0) || 0);
    await actor.update({ "system.attributes.encroachment.value": prev + inc });
    if (typeof window.DX3rdInfoChat?.post === "function") {
      const line = game.i18n.format("DX3rd.NarrativeRoll.ImpulseEncroachInfo", { n: inc });
      await window.DX3rdInfoChat.post(actor, foundry.utils.escapeHTML(line), { rolls: [encRoll] });
    }

    const outcome = findLastJudgmentOutcome(actor.id, "will");
    if (outcome === "failure") {
      // 폭주: 시트 체크만이 아니라 토큰 HUD 상태이상(ActiveEffect)로 토글한다.
      if (typeof actor.toggleStatusEffect === "function") {
        await actor.toggleStatusEffect("berserk", { active: true });
      } else {
        await actor.update({ "system.conditions.berserk.active": true });
      }
      // 타입이 비어 있으면 기본값("-")으로 보정
      if (String(actor.system?.conditions?.berserk?.type ?? "").trim() === "") {
        await actor.update({ "system.conditions.berserk.type": "-" });
      }
    }
  }

  async function applyFearCheck(actor) {
    const open = window.DX3rdRollTypeSelectDialog?.open;
    if (typeof open !== "function") return;
    const picked = await open(actor, { kind: "skill", id: "will", fixedRollType: "fear" });
    if (!picked) return;

    // NPC: 공포 판정은 굴리되 침식률 상승은 하지 않는다.
    if (actor.type === "npc") return;

    // 침식 +2d10 (성공/실패 무관)
    const encRoll = await Roll.create("2d10").evaluate();
    const inc = Math.max(0, Math.trunc(Number(encRoll.total) || 0));
    const prev = Math.trunc(Number(actor.system?.attributes?.encroachment?.value ?? 0) || 0);
    await actor.update({ "system.attributes.encroachment.value": prev + inc });
    if (typeof window.DX3rdInfoChat?.post === "function") {
      const line = game.i18n.format("DX3rd.NarrativeRoll.ImpulseEncroachInfo", { n: inc });
      await window.DX3rdInfoChat.post(actor, foundry.utils.escapeHTML(line), { rolls: [encRoll] });
    }

    const outcome = findLastJudgmentOutcome(actor.id, "will");
    if (outcome !== "failure") return;

    const curEnc = Math.trunc(Number(actor.system?.attributes?.encroachment?.value ?? 0) || 0);
    if (curEnc <= 80) {
      await applyHorrorOnFearFailure(actor);
    } else {
      await applyMadnessOnFearFailure(actor);
    }
  }

  async function openDialog() {
    const dlg = window.DX3rdOverlayDialog?.wait;
    if (typeof dlg !== "function") return;

    const actor = resolveSubjectActor();
    if (!actor) return void warnNoActor();

    const buttons = [
      ...(actor.type === "npc" ? [] : [{ label: L("DX3rd.NarrativeRoll.EnterCheck"), value: "enter" }]),
      { label: L("DX3rd.NarrativeRoll.ImpulseCheck"), value: "impulse" }
    ];
    if (isCrawlingChaosEnabled()) {
      buttons.push({ label: L("DX3rd.NarrativeRoll.FearCheck"), value: "fear" });
    }

    const picked = await dlg({
      id: "dx3rd-narrative-roll-select",
      title: L("DX3rd.NarrativeRoll.ToolTitle"),
      width: 320,
      closeOnEsc: true,
      buttons
    });
    if (picked === "enter") return void applyEnterCheck(actor);
    if (picked === "impulse") return void applyImpulseCheck(actor);
    if (picked === "fear") return void applyFearCheck(actor);
  }

  /**
   * FVTT14: Scene Controls Tool 주입
   * @param {any} controls
   */
  function injectSceneControlTool(controls) {
    if (!controls?.tokens?.tools) return;
    controls.tokens.tools[TOOL_NAME] = {
      name: TOOL_NAME,
      order: 10,
      title: "DX3rd.NarrativeRoll.ToolTitle",
      icon: "fa-solid fa-dice",
      toggle: false,
      button: true,
      onChange: (_event, _active) => {
        void openDialog();
      },
      visible: true
    };
  }

  Hooks.on("getSceneControlButtons", (controls) => injectSceneControlTool(controls));
})();

