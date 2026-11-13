/* global CONFIG, Hooks, foundry, game */

/**
 * 비클(`type: "vehicle"`) — 상세 탭은 전용 필드, 효과·대상 탭 스키마는 무기와 동일(`attributes`·`targetApplied` 등).
 */

/**
 * @param {object} system
 * @param {foundry.documents.Item | null} [item]
 * @returns {object}
 */
function ensureVehicleSystemDefaults(system, item) {
  const s = system ?? {};
  if (typeof s.description !== "string") s.description = "";

  if (item?.type === "vehicle") {
    if (typeof s.skill !== "string") s.skill = "";
    /** 공격·장갑·이동·행동치·매입·상비화 — 빈 값은 `0` 문자열 */
    const zStr = (v) => {
      if (v === undefined || v === null) return "0";
      const t = String(v).trim();
      return t === "" ? "0" : t;
    };
    s.attack = zStr(s.attack);
    s.initiative = zStr(s.initiative);
    s.armor = zStr(s.armor);
    s.move = zStr(s.move);

    s.sell ??= {};
    s.sell.value = zStr(s.sell.value);

    s.stock ??= {};
    s.stock.value = zStr(s.stock.value);

    if (s.expCost === undefined || s.expCost === null) s.expCost = 0;
    else if (typeof s.expCost !== "number") s.expCost = Number(s.expCost) || 0;

    if (typeof s.equipment !== "boolean") s.equipment = false;
    if (typeof s.broken !== "boolean") s.broken = false;
    if (typeof s.buy !== "boolean") s.buy = false;
    if (typeof s.created !== "boolean") s.created = false;

    if (typeof s.runTiming !== "string") s.runTiming = "";
    if (typeof s.macro !== "string") s.macro = "";

    // 확장(공격 제한 플래그): 장갑 무시 / 가드 불가 / 경감 불가
    s.restriction ??= {};
    const r = s.restriction;
    if (typeof r.ignoreArmor !== "boolean") r.ignoreArmor = false;
    if (typeof r.ignoreGuard !== "boolean") r.ignoreGuard = false;
    if (typeof r.ignoreReduce !== "boolean") r.ignoreReduce = false;

    // 확장(원본 데이터 초기화): afterScene 시 상세 수치를 원본값으로 되돌림
    s.extension ??= {};
    const ext = s.extension;
    ext.resetBase ??= {};
    const rb = ext.resetBase;
    if (typeof rb.enabled !== "boolean") rb.enabled = false;
    rb.values ??= {};
    const v = rb.values;
    if (typeof v.attack !== "string") v.attack = String(s.attack ?? "");
    if (typeof v.initiative !== "string") v.initiative = String(s.initiative ?? "");
    if (typeof v.armor !== "string") v.armor = String(s.armor ?? "");
    if (typeof v.move !== "string") v.move = String(s.move ?? "");

    /** 확장 — 공격/가드/사용 시 침식·HP 비용(무기와 동일 필드) */
    ext.actionCosts ??= {};
    const ac = ext.actionCosts;
    const encDefault = "0";
    if (typeof ac.attackEncroach !== "string") ac.attackEncroach = encDefault;
    else ac.attackEncroach = String(ac.attackEncroach);
    if (typeof ac.guardEncroach !== "string") ac.guardEncroach = encDefault;
    else ac.guardEncroach = String(ac.guardEncroach);
    if (typeof ac.useEncroach !== "string") ac.useEncroach = encDefault;
    else ac.useEncroach = String(ac.useEncroach);
    if (typeof ac.attackHpCost !== "string") ac.attackHpCost = encDefault;
    else ac.attackHpCost = String(ac.attackHpCost);
    if (typeof ac.guardHpCost !== "string") ac.guardHpCost = encDefault;
    else ac.guardHpCost = String(ac.guardHpCost);
    if (typeof ac.useHpCost !== "string") ac.useHpCost = encDefault;
    else ac.useHpCost = String(ac.useHpCost);

    s.option ??= {};
    if (typeof s.option.state !== "boolean") s.option.state = false;
    s.active ??= {};
    if (typeof s.active.state !== "boolean") s.active.state = false;
    if (s.broken === true) {
      s.active.state = false;
      s.equipment = false;
    }
    if (typeof s.disable !== "string") s.disable = "";
    else s.disable = String(s.disable);
    s.used ??= {};
    const wu = s.used;
    if (wu.state === undefined || wu.state === null) wu.state = 0;
    else wu.state = Number(wu.state) || 0;
    if (wu.max === undefined || wu.max === null) wu.max = 0;
    else wu.max = Number(wu.max) || 0;
    if (wu.reset === undefined || wu.reset === null) wu.reset = "";
    else wu.reset = String(wu.reset);
    wu.useLevel = false;
    if (wu.attackState === undefined || wu.attackState === null) wu.attackState = 0;
    else wu.attackState = Number(wu.attackState) || 0;
    if (wu.attackMax === undefined || wu.attackMax === null) wu.attackMax = 0;
    else wu.attackMax = Number(wu.attackMax) || 0;
    if (wu.attackReset === undefined || wu.attackReset === null) wu.attackReset = "";
    else wu.attackReset = String(wu.attackReset);

    if (s.option?.state !== true) {
      s.runTiming = "";
      s.disable = "";
      s.used.reset = "";
      s.active ??= {};
      s.active.state = false;
    }

    window.DX3rdItemUtils?.applyWeaponOptionRulesToSystem?.(s);
  }

  s.attributes = window.DX3rdSharedItem.normalizeAttributeRows(s.attributes);

  s.targetApplied ??= {};
  window.DX3rdSharedItem.ensureTargetAppliedPrepared(s.targetApplied);

  return s;
}

Hooks.once("init", () => {
  CONFIG.DX3rd = CONFIG.DX3rd || {};
  CONFIG.DX3rd.defaultArtwork = CONFIG.DX3rd.defaultArtwork || {};
  CONFIG.DX3rd.defaultArtwork.Item = foundry.utils.mergeObject(CONFIG.DX3rd.defaultArtwork.Item || {}, {
    vehicle: "icons/svg/target.svg"
  });
});

Hooks.on("preCreateItem", (document, data, options) => {
  if ((data?.type ?? document.type) !== "vehicle") return;
  if (options?.keepId || options?.fromCompendium) return;
  const patch = {
    system: {
      skill: "",
      attack: "0",
      initiative: "0",
      armor: "0",
      move: "0",
      sell: { value: "0" },
      stock: { value: "0" },
      expCost: 0,
      equipment: false,
      broken: false,
      buy: false,
      created: false,
      option: { state: false }
    }
  };
  const mergeDefaults = { inplace: true, insertKeys: true, insertValues: true, overwrite: false };
  foundry.utils.mergeObject(data, patch, mergeDefaults);
  document.updateSource(foundry.utils.mergeObject(foundry.utils.duplicate(document.toObject()), patch, mergeDefaults));
});

/** Actor별 비클 단독 장착 후처리를 순차 실행한다. */
const _dx3rdVehicleEquipExclusiveChains = new Map();

async function dx3rdQueueVehicleEquipExclusive(actor, itemId) {
  const aid = String(actor?.id ?? actor?.uuid ?? "").trim();
  const iid = String(itemId ?? "").trim();
  if (!aid || !iid) return;

  const previous = _dx3rdVehicleEquipExclusiveChains.get(aid) ?? Promise.resolve();
  const current = previous
    .catch(() => undefined)
    .then(async () => {
      const equipped = actor.items?.get?.(iid);
      // 대기 중 다시 해제되었거나 삭제된 요청은 이미 낡은 요청이므로 건드리지 않는다.
      if (!equipped || equipped.type !== "vehicle" || equipped.system?.equipment !== true) return;

      const patches = [];
      for (const it of actor.items ?? []) {
        if (it.id === iid) continue;
        if (it.type !== "vehicle") continue;
        if (it.system?.equipment === true) patches.push({ _id: it.id, "system.equipment": false });
      }
      if (!patches.length) return;
      await actor.updateEmbeddedDocuments("Item", patches, { dx3rdVehicleEquipExclusive: true });
    });

  _dx3rdVehicleEquipExclusiveChains.set(aid, current);
  try {
    await current;
  } finally {
    if (_dx3rdVehicleEquipExclusiveChains.get(aid) === current) {
      _dx3rdVehicleEquipExclusiveChains.delete(aid);
    }
  }
}

/**
 * 비클은 액터당 1개만 장착 가능.
 * - 어떤 비클이 `system.equipment: true`로 켜지면, 같은 액터의 다른 비클 장착을 모두 해제한다.
 * - 단일 actor mutation executor에서 Actor별로 직렬 처리하여 연속/동시 장착의 마지막 요청이 수렴하도록 한다.
 */
Hooks.on("updateItem", async (item, changes, options, userId) => {
  try {
    if (!item || item.type !== "vehicle") return;
    if (options?.dx3rdVehicleEquipExclusive === true) return;
    const nextEquip = changes?.system?.equipment;
    if (nextEquip !== true) return;
    const actor = item.parent;
    if (!actor) return;

    const isExecutor = window.DX3rdAuthority?.isCurrentActorMutationExecutor?.(actor, {
      initiatorUserId: userId ?? "",
      allowInitiatorGm: userId !== undefined && userId !== null
    });
    if (isExecutor !== true) return;

    await dx3rdQueueVehicleEquipExclusive(actor, item.id);
  } catch (e) {
    console.warn("dx3rd-fvtt | vehicle equipment exclusive update failed", e);
  }
});

window.DX3rdItemTypePrepare = window.DX3rdItemTypePrepare || {};
window.DX3rdItemTypePrepare.vehicle = ensureVehicleSystemDefaults;

window.DX3rdItemUtils = Object.assign(window.DX3rdItemUtils || {}, {
  ensureVehicleSystemDefaults
});
