/* global foundry, game, ui, Roll */

/**
 * 백트랙 (DialogV2 + InfoChat)
 * - 캐릭터 시트의 `.backtrack-roll` 버튼에서 호출한다.
 * - 요구사항(사용자 정의): 메모리 → E로이스 → 로이스×1/×2 → (100 초과 시) 추가 굴림 → 성공/실패 + 레코드 생성
 */
(function () {
  const SYSTEM_ID = "dx3rd-fvtt";
  const { DialogV2 } = foundry.applications.api;

  const L = (k) => game.i18n.localize(k);
  const F = (k, data) => game.i18n.format(k, data);
  const esc = (s) => foundry.utils.escapeHTML(String(s ?? ""));

  function encOf(actor) {
    return Math.max(0, Math.trunc(Number(actor?.system?.attributes?.encroachment?.value) || 0));
  }

  async function postInfo(actor, text, options = {}) {
    const info = window.DX3rdInfoChat;
    if (info?.post) return await info.post(actor, text, options);
    // fallback: 최소한의 IC 채팅
    await ChatMessage.create({
      user: game.userId,
      content: `<div class="dx3rd-info"><span class="dx3rd-info__text">${String(text ?? "")}</span></div>`,
      speaker: { ...ChatMessage.getSpeaker({ actor }), token: null },
      style: CONST.CHAT_MESSAGE_STYLES.IC,
      flags: { dx3rd: { infoChat: true } }
    });
  }

  function memoryCountOf(actor) {
    // 메모리: 로이스 타입 M
    return (actor?.items ?? []).filter((it) => it?.type === "lois" && String(it.system?.type ?? "-") === "M").length;
  }

  function nonTitusLoisCountOf(actor) {
    // D 로이스, 메모리(M) 제외 + titus 체크 안 된 로이스
    return (actor?.items ?? []).filter((it) => {
      if (!it || it.type !== "lois") return false;
      const t = String(it.system?.type ?? "-");
      if (t === "M" || t === "D") return false;
      if (it.system?.titus === true) return false;
      return true;
    }).length;
  }

  async function waitNumberDialog({ title, labelHtml, min = 0, max = null, step = 1, confirmLabel, inputLabelHtml = "" }) {
    const maxAttr = max === null ? "" : `max="${Number(max)}"`;
    const inputLabel = String(inputLabelHtml ?? "").trim();
    const hasInputLabel = Boolean(inputLabel);
    const content = `
      <form class="standard-form">
        ${
          hasInputLabel
            ? `
        <div class="form-group" style="flex-direction: column; align-items: stretch;">
          <div style="margin: 0; white-space: normal;">${labelHtml}</div>
        </div>
        <div class="form-group">
          <label>${inputLabel}</label>
          <div class="form-fields">
            <input type="number" name="n" value="0" min="${Number(min)}" ${maxAttr} step="${Number(step)}" />
          </div>
        </div>
        `
            : `
        <div class="form-group">
          <label style="white-space: normal;">${labelHtml}</label>
          <div class="form-fields">
            <input type="number" name="n" value="0" min="${Number(min)}" ${maxAttr} step="${Number(step)}" />
          </div>
        </div>
        `
        }
      </form>
    `;
    const out = await DialogV2.wait({
      classes: ["dx3rd-fvtt", "dx3rd-system-dialog"],
      window: { title },
      position: { width: 320, height: "auto" },
      content,
      modal: false,
      rejectClose: false,
      buttons: [
        {
          action: "ok",
          label: confirmLabel,
          callback: (_event, button) => {
            const n = button?.form?.elements?.n?.valueAsNumber;
            return Number.isFinite(n) ? Math.trunc(n) : 0;
          }
        },
        { action: "cancel", label: game.i18n.localize("Basic.Cancel"), default: true, callback: () => null }
      ]
    });
    return out;
  }

  async function waitChooseMultiplierDialog({ title, labelHtml, hasLois, loisCount }) {
    const baseLois = Math.max(0, Math.trunc(Number(loisCount) || 0));
    const content = `
      <form class="standard-form">
        <div class="form-group" style="flex-direction: column; align-items: center; text-align: center;">
          <div style="width: 100%; text-align: center; font-weight: 600;">${labelHtml}</div>
        </div>
        <div class="form-group">
          <label>${esc(L("DX3rd.Backtrack.LoisPenaltyLabel"))}</label>
          <div class="form-fields">
            <input type="number" name="penalty" value="0" min="0" step="1" />
          </div>
        </div>
      </form>
    `;
    const out = await DialogV2.wait({
      classes: ["dx3rd-fvtt", "dx3rd-system-dialog"],
      window: { title },
      position: { width: 320, height: "auto" },
      content,
      modal: false,
      rejectClose: false,
      buttons: [
        {
          action: "x1",
          label: "×1",
          callback: (_event, button) => {
            const pRaw = button?.form?.elements?.penalty?.valueAsNumber;
            const penalty = Number.isFinite(pRaw) ? Math.max(0, Math.trunc(pRaw)) : 0;
            const dice = Math.max(0, baseLois - penalty);
            return { multiplier: 1, penalty, dice };
          },
          default: true
        },
        {
          action: "x2",
          label: "×2",
          callback: (_event, button) => {
            const pRaw = button?.form?.elements?.penalty?.valueAsNumber;
            const penalty = Number.isFinite(pRaw) ? Math.max(0, Math.trunc(pRaw)) : 0;
            const dice = Math.max(0, baseLois * 2 - penalty);
            return { multiplier: 2, penalty, dice };
          }
        }
      ]
    });
    return out;
  }

  async function waitExtraRollDialog({ title, labelHtml }) {
    const content = `
      <form class="standard-form">
        <div class="form-group">
          <label>${labelHtml}</label>
        </div>
      </form>
    `;
    const out = await DialogV2.wait({
      classes: ["dx3rd-fvtt", "dx3rd-system-dialog"],
      window: { title },
      position: { width: 320, height: "auto" },
      content,
      modal: false,
      rejectClose: false,
      buttons: [
        { action: "extra", label: L("DX3rd.Backtrack.ExtraTitle"), callback: () => true, default: true },
        { action: "finish", label: L("DX3rd.Backtrack.Finish"), callback: () => false }
      ]
    });
    return Boolean(out);
  }

  function recordNameToday() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, "0");
    const d = String(now.getDate()).padStart(2, "0");
    return `Record(${y}.${m}.${d})`;
  }

  async function createBacktrackRecord(actor, { finalEnc, multiplier, usedExtra, success }) {
    const suffix = usedExtra ? L("DX3rd.Backtrack.ExtraTitle") : `×${multiplier}`;
    const ok = success ? L("DX3rd.Backtrack.Success") : L("DX3rd.Backtrack.Failure");
    const html = `${esc(L("DX3rd.Backtrack.RecordFinalEnc"))}: ${finalEnc}% (${esc(suffix)})/${esc(ok)}`;
    await actor.createEmbeddedDocuments("Item", [
      {
        name: recordNameToday(),
        type: "record",
        system: { description: html }
      }
    ]);
  }

  async function applyEncroachment(actor, next) {
    const v = Math.max(0, Math.trunc(Number(next) || 0));
    await actor.update({ "system.attributes.encroachment.value": v });
    return v;
  }

  async function rollNd10(n) {
    const dice = Math.max(0, Math.trunc(Number(n) || 0));
    const roll = new Roll(`${dice}d10`);
    await roll.evaluate();
    return roll;
  }

  async function runBacktrackDisableHooks(actor) {
    const H = window.DX3rdDisableHooks;
    if (!H?.runForActor) return;
    const timings = [
      "afterRoll",
      "afterDamageRoll",
      "afterReaction",
      "afterSpell",
      "afterMajor",
      "afterMain",
      "afterRound",
      "afterScene",
      "afterScenario"
    ];
    for (const t of timings) {
      const reset = t === "afterMain" || t === "afterRound" || t === "afterScene" || t === "afterScenario";
      try {
        await H.runForActor(actor, t, reset ? { resetUses: true, resetAttacks: true } : undefined);
      } catch (e) {
        console.error("dx3rd-fvtt | backtrack disable hook failed", t, e);
      }
    }
  }

  async function recoverAfterBacktrack(actor) {
    if (!actor) return;
    const hpMax = Number(actor.system?.attributes?.hp?.max);
    const savingMax = Number(actor.system?.attributes?.saving?.max);
    /** @type {Record<string, unknown>} */
    const patch = {};
    if (Number.isFinite(hpMax)) patch["system.attributes.hp.value"] = Math.trunc(hpMax);
    if (Number.isFinite(savingMax)) patch["system.attributes.saving.value"] = Math.trunc(savingMax);
    if (Object.keys(patch).length) {
      try {
        await actor.update(patch);
      } catch (_e) {
        /* ignore */
      }
    }
    // HP 회복 메시지가 먼저 0 경계 이동을 등록한 뒤 상태를 해제해야 중복 알림이 발생하지 않는다.
    try {
      if (typeof actor.toggleStatusEffect === "function") {
        await actor.toggleStatusEffect("defeated", { active: false });
      }
    } catch (_e) {
      /* ignore */
    }
  }

  async function runBacktrack(actor) {
    if (!actor) return;
    if (!actor.isOwner && game.user?.isGM !== true) {
      ui.notifications?.warn?.(L("DX3rd.Warn.NoPermission"));
      return;
    }
    if (actor.type !== "character") {
      ui.notifications?.warn?.(L("DX3rd.Backtrack.OnlyCharacter"));
      return;
    }

    const nameEsc = esc(actor.name ?? "");
    const startEnc = encOf(actor);

    await postInfo(actor, F("DX3rd.Backtrack.StartLine", { Name: nameEsc, Enc: startEnc }));

    // 2) 메모리
    const memCount = memoryCountOf(actor);
    let curEnc = startEnc;
    let usedMemory = 0;
    if (memCount > 0) {
      const n = await waitNumberDialog({
        title: L("DX3rd.Backtrack.MemoryTitle"),
        labelHtml: F("DX3rd.Backtrack.MemoryLabel", { Enc: curEnc, Count: memCount }),
        inputLabelHtml: esc(L("DX3rd.Backtrack.MemoryTitle")),
        min: 0,
        max: memCount,
        confirmLabel: L("Basic.Execute")
      });
      if (n === null) return;
      usedMemory = Math.max(0, Math.min(memCount, Math.trunc(Number(n) || 0)));
      if (usedMemory > 0) {
        const next = Math.max(0, curEnc - usedMemory * 10);
        const after = await applyEncroachment(actor, next);
        await postInfo(actor, F("DX3rd.Backtrack.MemoryLine", { Name: nameEsc, Count: usedMemory, Before: curEnc, After: after }));
        curEnc = after;
      }
    }

    // 3) E로이스
    const eN = await waitNumberDialog({
      title: L("DX3rd.Backtrack.EloisTitle"),
      labelHtml: F("DX3rd.Backtrack.EloisLabel", { Enc: curEnc }),
      inputLabelHtml: esc(L("DX3rd.Backtrack.EloisInputLabel")),
      min: 0,
      max: null,
      confirmLabel: L("Basic.Execute")
    });
    if (eN === null) return;
    const usedE = Math.max(0, Math.trunc(Number(eN) || 0));
    if (usedE > 0) {
      const roll = await rollNd10(usedE);
      const next = Math.max(0, curEnc - Math.trunc(Number(roll.total) || 0));
      const after = await applyEncroachment(actor, next);
      await postInfo(
        actor,
        F("DX3rd.Backtrack.EloisLine", { Name: nameEsc, Count: usedE, Before: curEnc, After: after }),
        { rolls: [roll] }
      );
      curEnc = after;
    }

    // 4) 로이스 ×1 / ×2 (조건: 타이터스 아닌 로이스가 없으면 여기서 종료)
    const roisCount = nonTitusLoisCountOf(actor);
    if (roisCount <= 0) {
      const success = curEnc <= 100;
      await postInfo(
        actor,
        F(success ? "DX3rd.Backtrack.SuccessLine" : "DX3rd.Backtrack.FailureLine", { Name: nameEsc, Enc: curEnc }),
        { variant: success ? "success" : "error" }
      );
      await createBacktrackRecord(actor, { finalEnc: curEnc, multiplier: 1, usedExtra: false, success });
      await recoverAfterBacktrack(actor);
      await runBacktrackDisableHooks(actor);
      return;
    }

    const mult = await waitChooseMultiplierDialog({
      title: L("DX3rd.Backtrack.LoisTitle"),
      labelHtml: F("DX3rd.Backtrack.LoisLabel", { Enc: curEnc, Count: roisCount }),
      hasLois: roisCount > 0,
      loisCount: roisCount
    });
    if (!mult) return;
    const multiplier = mult?.multiplier === 2 ? 2 : 1;
    const penalty = Math.max(0, Math.trunc(Number(mult?.penalty) || 0));
    const diceCount = Math.max(0, Math.trunc(Number(mult?.dice) || 0));
    const firstRoll = await rollNd10(diceCount);
    let next = Math.max(0, curEnc - Math.trunc(Number(firstRoll.total) || 0));
    let after = await applyEncroachment(actor, next);
    await postInfo(
      actor,
      F("DX3rd.Backtrack.LoisLineWithPenalty", {
        Name: nameEsc,
        Count: roisCount,
        Mult: multiplier,
        Pen: penalty,
        Dice: diceCount,
        Before: curEnc,
        After: after
      }),
      { rolls: [firstRoll] }
    );
    curEnc = after;

    // 5) 100 초과면 추가 굴림(1회)
    let usedExtra = false;
    if (curEnc > 100) {
      const doExtra = await waitExtraRollDialog({
        title: L("DX3rd.Backtrack.ExtraTitle"),
        labelHtml: F("DX3rd.Backtrack.ExtraLabel", { Enc: curEnc, Count: roisCount })
      });
      if (doExtra) {
        usedExtra = true;
        const extraRoll = await rollNd10(roisCount);
        next = Math.max(0, curEnc - Math.trunc(Number(extraRoll.total) || 0));
        after = await applyEncroachment(actor, next);
        await postInfo(actor, F("DX3rd.Backtrack.ExtraLine", { Name: nameEsc, Count: roisCount, Before: curEnc, After: after }), {
          rolls: [extraRoll]
        });
        curEnc = after;
      }
    }

    const success = curEnc <= 100;
    await postInfo(
      actor,
      F(success ? "DX3rd.Backtrack.SuccessLine" : "DX3rd.Backtrack.FailureLine", { Name: nameEsc, Enc: curEnc }),
      { variant: success ? "success" : "error" }
    );
    await createBacktrackRecord(actor, { finalEnc: curEnc, multiplier, usedExtra, success });
    await recoverAfterBacktrack(actor);
    await runBacktrackDisableHooks(actor);
  }

  window.DX3rdBacktrack = Object.assign(window.DX3rdBacktrack || {}, {
    run: runBacktrack
  });
})();

