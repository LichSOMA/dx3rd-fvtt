/* global foundry, game, ui, Hooks, Roll, ChatMessage, canvas */

(function () {
  const SYSTEM_ID = "dx3rd-fvtt";
  const FLAG_SCOPE = "dx3rd-fvtt";
  const SOCKET_ACTION_SPELL_DISASTER = "dx3rdSpellDisasterRequest";
  const SOCKET_ACTION_OPEN_APPLY_DAMAGE = "openApplyDamageDialog";

  const TABLE_LABEL_KEY = {
    disaster: "DX3rd.Spells.Disaster",
    calamity: "DX3rd.Spells.Calamity",
    catastrophe: "DX3rd.Spells.Catastrophe"
  };

  function activeGmIds() {
    const id = String(window.DX3rdAuthority?.getGmTaskExecutorId?.(game.userId) ?? "");
    return id ? [id] : [];
  }

  function canModifyActor(actor) {
    if (!actor) return false;
    if (game.user?.isGM) return true;
    return actor.canUserModify?.(game.user, "update") === true;
  }

  function requestGmExecute(payload) {
    const recipientIds = activeGmIds();
    if (!recipientIds.length) return;
    game.socket.emit(`system.${SYSTEM_ID}`, {
      action: SOCKET_ACTION_SPELL_DISASTER,
      recipientIds,
      payload
    });
  }

  function resolveRecipientsForActor(actor) {
    if (!actor) return [];
    const fn = window.DX3rdAuthority?.getActorMutationRecipientIds;
    if (typeof fn === "function") return fn(actor, { initiatorUserId: game.userId });
    if (actor.canUserModify?.(game.user, "update") === true) return [game.userId];
    return activeGmIds();
  }

  function tableTextKey(table, n) {
    const digit = Math.max(1, Math.min(10, Math.trunc(Number(n) || 10))) % 10;
    if (table === "disaster") return `DX3rd.Spells.DisasterText${digit}`;
    if (table === "calamity") return `DX3rd.Spells.CalamityText${digit}`;
    return `DX3rd.Spells.CatastropheText${digit}`;
  }

  function firstActiveTokenForActor(actor) {
    if (!actor) return null;
    try {
      const arr = typeof actor.getActiveTokens === "function" ? actor.getActiveTokens(false) : [];
      if (arr?.length) return arr[0];
    } catch (_e) {
      /* ignore */
    }
    return canvas?.tokens?.placeables?.find((t) => t?.actor?.id === actor.id) ?? null;
  }

  async function postInfo(actor, html, rolls = []) {
    if (typeof window.DX3rdInfoChat?.post === "function") {
      await window.DX3rdInfoChat.post(actor, html, rolls.length ? { rolls } : {});
      return;
    }
    await ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor }),
      content: `<div class="dx3rd-info"><div class="dx3rd-info__line">${html}</div></div>`
    });
  }

  async function postEffectText(table, n, actor, formatData = {}, rolls = []) {
    const key = tableTextKey(table, n);
    const text =
      formatData && typeof formatData === "object" && Object.keys(formatData).length > 0
        ? game.i18n.format(key, formatData)
        : game.i18n.localize(key);
    const label = game.i18n.localize(TABLE_LABEL_KEY[table] ?? TABLE_LABEL_KEY.disaster);
    const line = foundry.utils.escapeHTML(`${label} #${n}\n${String(text ?? "")}`);
    await postInfo(actor, line, rolls);
  }

  async function postEffectTextWithFollowupButton(table, n, actor, followupTable, targetActor, formatData = {}) {
    const key = tableTextKey(table, n);
    const text =
      formatData && typeof formatData === "object" && Object.keys(formatData).length > 0
        ? game.i18n.format(key, formatData)
        : game.i18n.localize(key);
    const label = game.i18n.localize(TABLE_LABEL_KEY[table] ?? TABLE_LABEL_KEY.disaster);
    const target = targetActor ?? actor;
    if (!target) return;
    const safe = foundry.utils.escapeHTML(`${label} #${n}\n${String(text ?? "")}`);
    const speaker = { ...ChatMessage.getSpeaker({ actor: target }), token: null };
    await ChatMessage.create({
      user: game.userId,
      speaker,
      style: globalThis.CONST?.CHAT_MESSAGE_STYLES?.IC,
      content: `<div class="dx3rd-info"><span class="dx3rd-info__text">${safe}</span></div>`,
      flags: {
        [FLAG_SCOPE]: {
          infoChat: true,
          sheetSpellDisasterTable: followupTable,
          sheetSpellDisasterTargetActorId: target.id
        }
      }
    });
  }

  async function createApplied(actor, name, { disable = "afterScene", attrs = [], count = "-" } = {}) {
    if (!actor) return;
    if (!canModifyActor(actor)) return false;
    const nm = String(name ?? "").trim();
    const existing = actor.items?.find?.((it) => it?.type === "applied" && String(it?.name ?? "").trim() === nm) ?? null;
    if (existing) {
      await actor.updateEmbeddedDocuments("Item", [
        {
          _id: existing.id,
          name: nm,
          system: {
            active: { state: true },
            targetApplied: { disable },
            attributes: attrs,
            count
          }
        }
      ]);
      return true;
    }
    await actor.createEmbeddedDocuments("Item", [
      {
        type: "applied",
        name: nm,
        system: {
          description: "",
          active: { state: true },
          targetApplied: { disable },
          attributes: attrs,
          sourceItemId: null,
          sourceActorId: null,
          count
        }
      }
    ]);
    return true;
  }

  async function createRecord(actor, name, encInit) {
    if (!actor) return;
    if (!canModifyActor(actor)) return false;
    await actor.createEmbeddedDocuments("Item", [
      {
        type: "record",
        name,
        system: {
          description: "",
          exp: 0,
          encroach: { init: Math.trunc(Number(encInit) || 0) }
        }
      }
    ]);
    return true;
  }

  function ymd() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    return `${y}.${m}.${dd}`;
  }

  async function createFollowupButtonMessage(table, actor, targetActor) {
    const target = targetActor ?? actor;
    if (!target) return;
    await ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor: target }),
      content: "",
      flags: {
        [FLAG_SCOPE]: {
          sheetSpellDisasterTable: table,
          sheetSpellDisasterTargetActorId: target.id
        }
      }
    });
  }

  async function openApplyDamageDialogForActor(targetActor, damage, { ignoreGuard = true, ignoreArmor = true, ignoreReduce = false } = {}) {
    if (!targetActor) return;
    const payload = {
      attackerId: "",
      attackerName: "",
      defenderId: targetActor.id,
      defenderName: String(targetActor.name ?? ""),
      sourceChatMessageId: "",
      damageTotal: Math.max(0, Math.trunc(Number(damage) || 0)),
      penetrate: 0,
      ignoreGuard,
      ignoreArmor,
      ignoreReduce,
      summaryText: ""
    };
    const recipientIds = resolveRecipientsForActor(targetActor);
    if (!recipientIds.length) return;
    game.socket.emit(`system.${SYSTEM_ID}`, { action: SOCKET_ACTION_OPEN_APPLY_DAMAGE, recipientIds, payload });
    if (recipientIds.includes(game.user.id) && typeof window.DX3rdApplyDamageDialog?.open === "function") {
      window.DX3rdApplyDamageDialog.open(payload);
    }
  }

  async function pickLoisTargetActor(actor) {
    if (!actor) return null;
    const rows = [...(actor.items ?? [])]
      .filter((it) => it?.type === "lois")
      .filter((it) => !["D", "E", "M"].includes(String(it.system?.type ?? "").trim()))
      .map((it) => ({ name: String(it.name ?? "").trim() }))
      .filter((r) => r.name);
    if (!rows.length) return null;
    const esc = window.DX3rdOverlayDialog?.esc ?? ((s) => foundry.utils.escapeHTML(String(s ?? "")));
    const options = rows.map((r) => `<option value="${esc(r.name)}">${esc(r.name)}</option>`).join("");
    const picked = await window.DX3rdOverlayDialog.wait({
      id: "dx3rd-overlay-spell-disaster-lois",
      title: game.i18n.localize("DX3rd.Spells.CatastropheText9"),
      width: 360,
      content: `<div><select id="dx3rd-spell-disaster-lois-name" style="width:100%;">${options}</select></div>`,
      buttons: [
        {
          label: game.i18n.localize("Basic.Confirm"),
          callback: () => {
            const el = document.getElementById("dx3rd-spell-disaster-lois-name");
            const name = String(el?.value ?? "").trim();
            return name || null;
          }
        },
        { label: game.i18n.localize("Basic.Cancel"), callback: () => null }
      ]
    });
    if (!picked) return null;
    return game.actors.find((a) => String(a?.name ?? "").trim() === String(picked).trim()) ?? null;
  }

  async function chooseResultInteractive() {
    const options = [`<option value="-" selected>-</option>`].concat(Array.from({ length: 10 }, (_, i) => {
      const n = i + 1;
      return `<option value="${n}">${n}</option>`;
    })).join("");
    const out = await window.DX3rdOverlayDialog.wait({
      id: "dx3rd-overlay-spell-disaster-roll",
      title: game.i18n.localize("DX3rd.Spells.Roll"),
      width: 360,
      content: `<div><select id="dx3rd-spell-disaster-result" style="width:100%;">${options}</select></div>`,
      buttons: [
        {
          label: game.i18n.localize("Basic.Execute"),
          callback: () => {
            const el = document.getElementById("dx3rd-spell-disaster-result");
            const picked = String(el?.value ?? "-").trim();
            if (!picked || picked === "-") return { mode: "roll" };
            return { mode: "pick", result: Math.max(1, Math.min(10, Math.trunc(Number(picked) || 1))) };
          }
        },
        { label: game.i18n.localize("Basic.Cancel"), callback: () => null }
      ]
    });
    if (!out) return null;
    if (out.mode === "pick") return { result: out.result, roll: null };
    const roll = await Roll.create("1d10").evaluate();
    const n = Math.max(1, Math.min(10, Math.trunc(Number(roll.total) || 1)));
    return { result: n, roll };
  }

  async function resolveResultForUser(_ctx) {
    return await chooseResultInteractive();
  }

  async function applyDisaster(table, n, actor) {
    const tbl = String(table ?? "").trim();
    if (!actor) return;

    // Disaster
    if (tbl === "disaster") {
      if (n === 1) {
        const r = await Roll.create("1d10").evaluate();
        const count = Math.max(1, Math.trunc(Number(r.total) || 1));
        await postEffectText("disaster", n, actor, { count }, [r]);
      } else if (n === 3) {
        await postEffectText("disaster", n, actor);
        const ok = await createApplied(actor, `${game.i18n.localize("DX3rd.Spells.Disaster")} #3`, {
          disable: "afterScene",
          attrs: [{ key: foundry.utils.randomID(), attribute: "initiative", timing: "", conditional: "", formula: "-2" }]
        });
        if (!ok) requestGmExecute({ table: "disaster", targetActorId: actor.id, forcedResult: n, suppressInfo: true });
      } else if (n === 4) {
        await postEffectText("disaster", n, actor);
        const target = await pickLoisTargetActor(actor);
        if (target) await createFollowupButtonMessage("disaster", actor, target);
      } else if (n === 8) {
        await postEffectText("disaster", n, actor);
        const ok = await createApplied(actor, `${game.i18n.localize("DX3rd.Spells.Disaster")} #8`, {
          disable: "afterScene",
          attrs: [{ key: foundry.utils.randomID(), attribute: "spellDice", timing: "", conditional: "", formula: "-1" }]
        });
        if (!ok) requestGmExecute({ table: "disaster", targetActorId: actor.id, forcedResult: n, suppressInfo: true });
      } else if (n === 9) {
        await postEffectText("disaster", n, actor);
        if (!canModifyActor(actor)) {
          requestGmExecute({ table: "disaster", targetActorId: actor.id, forcedResult: n, suppressInfo: true });
          return;
        }
        if (typeof actor.toggleStatusEffect === "function") {
          await actor.toggleStatusEffect("berserk", { active: true });
        } else {
          await actor.update({ "system.conditions.berserk.active": true });
        }
      } else if (n === 10) {
        await postEffectTextWithFollowupButton("disaster", n, actor, "calamity", actor);
      } else {
        await postEffectText("disaster", n, actor);
      }
      return;
    }

    // Calamity
    if (tbl === "calamity") {
      if (n === 1) {
        await postEffectText("calamity", n, actor);
        const ok = await createApplied(actor, `${game.i18n.localize("DX3rd.Spells.Calamity")} #1`, {
          disable: "afterScene",
          attrs: [{ key: foundry.utils.randomID(), attribute: "battleMove", timing: "", conditional: "", formula: "0" }]
        });
        if (!ok) requestGmExecute({ table: "calamity", targetActorId: actor.id, forcedResult: n, suppressInfo: true });
      } else if (n === 4) {
        await postEffectText("calamity", n, actor, { count: 1 });
        const ok = await createRecord(actor, `${game.i18n.localize("DX3rd.Spells.Calamity")}(${ymd()})`, 1);
        if (!ok) requestGmExecute({ table: "calamity", targetActorId: actor.id, forcedResult: n, suppressInfo: true });
      } else if (n === 5) {
        const r = await Roll.create("1d10").evaluate();
        const count = Math.max(1, Math.trunc(Number(r.total) || 1));
        await postEffectText("calamity", n, actor, { count }, [r]);
        const ok = await createApplied(actor, `${game.i18n.localize("DX3rd.Spells.Calamity")} #5`, {
          disable: "afterScene",
          count: String(count)
        });
        if (!ok) requestGmExecute({ table: "calamity", targetActorId: actor.id, forcedResult: n, suppressInfo: true });
      } else if (n === 7) {
        const r = await Roll.create("2d10").evaluate();
        const damage = Math.max(0, Math.trunc(Number(r.total) || 0));
        await postEffectText("calamity", n, actor, { damage }, [r]);
        await openApplyDamageDialogForActor(actor, r.total, { ignoreGuard: true, ignoreArmor: true, ignoreReduce: false });
      } else if (n === 8) {
        await postEffectText("calamity", n, actor);
        const target = await pickLoisTargetActor(actor);
        if (target) await createFollowupButtonMessage("calamity", actor, target);
      } else if (n === 9) {
        const r = await Roll.create("1d10").evaluate();
        const count = Math.max(1, Math.trunc(Number(r.total) || 1));
        await postEffectText("calamity", n, actor, { count }, [r]);
        await openApplyDamageDialogForActor(actor, r.total, { ignoreGuard: true, ignoreArmor: true, ignoreReduce: false });
      } else if (n === 10) {
        await postEffectTextWithFollowupButton("calamity", n, actor, "catastrophe", actor);
      } else {
        await postEffectText("calamity", n, actor);
      }
      return;
    }

    // Catastrophe
    if (n === 2) {
      const r = await Roll.create("1d10").evaluate();
      const count = Math.max(1, Math.trunc(Number(r.total) || 1));
      await postEffectText("catastrophe", n, actor, { count }, [r]);
      const ok = await createRecord(actor, `${game.i18n.localize("DX3rd.Spells.Catastrophe")}(${ymd()})`, count);
      if (!ok) requestGmExecute({ table: "catastrophe", targetActorId: actor.id, forcedResult: n, suppressInfo: true });
    } else if (n === 3) {
      await postEffectText("catastrophe", n, actor);
      const ok = await createApplied(actor, `${game.i18n.localize("DX3rd.Spells.Catastrophe")} #3`, { disable: "afterScenario" });
      if (!ok) requestGmExecute({ table: "catastrophe", targetActorId: actor.id, forcedResult: n, suppressInfo: true });
    } else if (n === 7) {
      const r = await Roll.create("5d10").evaluate();
      const damage = Math.max(0, Math.trunc(Number(r.total) || 0));
      await postEffectText("catastrophe", n, actor, { damage }, [r]);
      const grid = window.DX3rdGridUtils;
      const srcToken = firstActiveTokenForActor(actor);
      if (!srcToken || typeof grid?.getAdjacentTokens !== "function") return;
      const targetActors = new Map();
      targetActors.set(actor.id, actor);
      for (const row of grid.getAdjacentTokens(srcToken)) {
        const a = row?.token?.actor;
        if (a) targetActors.set(a.id, a);
      }
      for (const a of targetActors.values()) {
        await openApplyDamageDialogForActor(a, r.total, { ignoreGuard: true, ignoreArmor: true, ignoreReduce: false });
      }
    } else if (n === 8) {
      await postEffectText("catastrophe", n, actor);
      const grid = window.DX3rdGridUtils;
      const srcToken = firstActiveTokenForActor(actor);
      if (!srcToken || typeof grid?.getAdjacentTokens !== "function") return;
      const targetActors = new Map();
      targetActors.set(actor.id, actor);
      for (const row of grid.getAdjacentTokens(srcToken)) {
        const a = row?.token?.actor;
        if (a) targetActors.set(a.id, a);
      }
      const calamityRoll = await Roll.create("1d10").evaluate();
      const c = Math.max(1, Math.min(10, Math.trunc(Number(calamityRoll.total) || 1)));
      {
        const label = game.i18n.localize(TABLE_LABEL_KEY.calamity);
        const line = foundry.utils.escapeHTML(`${label} (${c})`);
        await postInfo(actor, line, [calamityRoll]);
      }
      for (const a of targetActors.values()) {
        if (canModifyActor(a)) await applyDisaster("calamity", c, a);
        else requestGmExecute({ table: "calamity", actorId: actor.id, targetActorId: a.id, forcedResult: c, suppressInfo: false });
      }
    } else if (n === 9) {
      await postEffectText("catastrophe", n, actor);
      const target = await pickLoisTargetActor(actor);
      if (target) await createFollowupButtonMessage("catastrophe", actor, target);
    } else {
      await postEffectText("catastrophe", n, actor);
    }
  }

  async function executeRequest({ table, actorId, targetActorId, forcedResult = null, sourceMessageId = "", suppressInfo = false } = {}) {
    const actor = game.actors.get(String(targetActorId || actorId || "").trim());
    if (!actor) return;
    const r = forcedResult !== null ? { result: forcedResult, roll: null } : await resolveResultForUser({ isGm: game.user.isGM });
    if (!r) return;
    if (!suppressInfo && r.roll) {
      const label = game.i18n.localize(TABLE_LABEL_KEY[table] ?? TABLE_LABEL_KEY.disaster);
      const line = foundry.utils.escapeHTML(`${label}`);
      await postInfo(actor, line, r.roll ? [r.roll] : []);
    }
    await applyDisaster(table, r.result, actor);
    try {
      const msg = sourceMessageId ? game.messages.get(sourceMessageId) : null;
      if (msg) await msg.setFlag(FLAG_SCOPE, "sheetSpellDisasterClicked", true);
    } catch (_e) {
      /* ignore */
    }
  }

  async function onSpellDisasterButton(message, btn) {
    const table = String(btn?.dataset?.spellDisasterTable ?? "").trim();
    if (!["disaster", "calamity", "catastrophe"].includes(table)) return;
    const targetActorId =
      String(btn?.dataset?.targetActorId ?? "").trim() ||
      String(message?.flags?.[FLAG_SCOPE]?.sheetSpellDisasterTargetActorId ?? "").trim() ||
      String(message?.speaker?.actor ?? "").trim();
    const actorId = String(message?.speaker?.actor ?? "").trim() || targetActorId;
    if (!targetActorId) {
      ui.notifications?.warn?.(game.i18n.localize("Dialogs.DamageRoll.NoActor"));
      return;
    }

    await executeRequest({ table, actorId, targetActorId, sourceMessageId: String(message?.id ?? "") });
  }

  Hooks.once("ready", () => {
    game.socket.on(`system.${SYSTEM_ID}`, async (data) => {
      if (data?.action !== SOCKET_ACTION_SPELL_DISASTER) return;
      const recipientIds = Array.isArray(data?.recipientIds) ? data.recipientIds : [];
      if (!recipientIds.includes(game.user.id)) return;
      if (!game.user.isGM) return;
      await executeRequest(data?.payload ?? {});
    });
  });

  window.DX3rdSpellDisaster = {
    onSpellDisasterButton
  };
})();

