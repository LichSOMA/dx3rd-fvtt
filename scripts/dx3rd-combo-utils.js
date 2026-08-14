/* global foundry, game, ui, Hooks */

/**
 * 콤보에 등록된 파워(`power`) id 목록·비용 합산·가용성 검사.
 * `item-combo.js`의 `system.comboPowers.powerItemIds` 를 사용한다.
 * 멤버가 비어 있어도 `validateComboForUse` 는 허용(NPC 등 단순 데이터용 콤보).
 */
(function () {
  /**
   * @param {string} s
   * @returns {string}
   */
  function _simplifyD10CostDisplay(s) {
    const raw = String(s ?? "")
      .replace(/\s/g, "")
      .trim();
    if (!raw || raw === "-" || raw === "0") return "0";
    let d10pool = 0;
    const rest = raw.replace(/(\d+)([dD]10)/g, (_m, n) => {
      d10pool += Math.trunc(Number(n) || 0) || 0;
      return "";
    });
    const flatTokens = String(rest)
      .split(/(?=[+-])/)
      .map((t) => t.trim())
      .filter(Boolean);
    let flat = 0;
    for (const t of flatTokens) {
      if (/^[-+]?\d+$/.test(t)) flat += Math.trunc(Number(t) || 0) || 0;
    }
    const parts = [];
    if (d10pool > 0) parts.push(`${d10pool}D10`);
    if (flat !== 0) {
      if (flat > 0) parts.length ? parts.push(`+${flat}`) : parts.push(String(flat));
      else parts.push(String(flat));
    }
    if (!parts.length) return "0";
    return parts.join("").replace(/\+\+/g, "+");
  }

  /**
   * @param {string[]} rawParts
   * @returns {string}
   */
  function mergeEncroachOrHpFormulasForDisplay(rawParts) {
    const j = (Array.isArray(rawParts) ? rawParts : [])
      .map((r) => String(r ?? "").trim())
      .filter((t) => t && t !== "-");
    if (!j.length) return "0";
    return _simplifyD10CostDisplay(j.join("+"));
  }

  /**
   * @param {foundry.documents.Item} comboItem
   * @returns {string[]}
   */
  function getComboMemberPowerIds(comboItem) {
    const ids = Array.isArray(comboItem?.system?.comboPowers?.powerItemIds)
      ? comboItem.system.comboPowers.powerItemIds
      : [];
    const out = [];
    const seen = new Set();
    for (const id of ids) {
      const sid = String(id ?? "").trim();
      if (!sid || seen.has(sid)) continue;
      seen.add(sid);
      out.push(sid);
    }
    return out;
  }

  /**
   * @param {foundry.documents.Actor} actor
   * @param {foundry.documents.Item} comboItem
   * @returns {string}
   */
  function getAggregatedBookEncroachString(actor, comboItem) {
    const ids = getComboMemberPowerIds(comboItem);
    const raw = [];
    for (const id of ids) {
      const p = actor?.items?.get(id);
      if (p?.type === "power") {
        const c = String(p.system?.encroach?.cost ?? "0").trim();
        if (c && c !== "-") raw.push(c);
      }
    }
    return mergeEncroachOrHpFormulasForDisplay(raw);
  }

  /**
   * @param {foundry.documents.Actor} actor
   * @param {foundry.documents.Item} comboItem
   * @returns {string}
   */
  function getAggregatedBookUseHpString(actor, comboItem) {
    const ids = getComboMemberPowerIds(comboItem);
    const raw = [];
    for (const id of ids) {
      const p = actor?.items?.get(id);
      if (p?.type === "power") {
        const c = String(p.system?.extension?.actionCosts?.useHpCost ?? "0").trim();
        if (c && c !== "-") raw.push(c);
      }
    }
    return mergeEncroachOrHpFormulasForDisplay(raw);
  }

  /**
   * 콤보의 무기 슬롯에 등록된 무기 아이템 ID 목록.
   * `attackType !== ""` 일 때만 의미 있다.
   * @param {foundry.documents.Item} comboItem
   * @returns {string[]}
   */
  function getComboWeaponSlotIds(comboItem) {
    const ids = Array.isArray(comboItem?.system?.weaponSlot?.weaponItemIds)
      ? comboItem.system.weaponSlot.weaponItemIds
      : [];
    const out = [];
    const seen = new Set();
    for (const id of ids) {
      const sid = String(id ?? "").trim();
      if (!sid || seen.has(sid)) continue;
      seen.add(sid);
      out.push(sid);
    }
    return out;
  }

  /**
   * 콤보의 attackType이 설정되어 있고 무기 슬롯에 무기가 있을 때,
   * 무기의 공격 침식 비용 합산 문자열을 반환한다.
   * @param {foundry.documents.Actor} actor
   * @param {foundry.documents.Item} comboItem
   * @returns {string}
   */
  function getAggregatedWeaponAttackEncroachString(actor, comboItem) {
    const attackType = String(comboItem?.system?.attackType ?? "").trim();
    if (!attackType) return "0";
    const ids = getComboWeaponSlotIds(comboItem);
    const raw = [];
    for (const id of ids) {
      const w = actor?.items?.get(id);
      if (w?.type === "weapon") {
        const c = String(w.system?.extension?.actionCosts?.attackEncroach ?? "0").trim();
        if (c && c !== "-") raw.push(c);
      }
    }
    return mergeEncroachOrHpFormulasForDisplay(raw);
  }

  /**
   * 콤보의 attackType이 설정되어 있고 무기 슬롯에 무기가 있을 때,
   * 무기의 공격 HP 비용 합산 문자열을 반환한다.
   * @param {foundry.documents.Actor} actor
   * @param {foundry.documents.Item} comboItem
   * @returns {string}
   */
  function getAggregatedWeaponAttackHpString(actor, comboItem) {
    const attackType = String(comboItem?.system?.attackType ?? "").trim();
    if (!attackType) return "0";
    const ids = getComboWeaponSlotIds(comboItem);
    const raw = [];
    for (const id of ids) {
      const w = actor?.items?.get(id);
      if (w?.type === "weapon") {
        const c = String(w.system?.extension?.actionCosts?.attackHpCost ?? "0").trim();
        if (c && c !== "-") raw.push(c);
      }
    }
    return mergeEncroachOrHpFormulasForDisplay(raw);
  }

  /**
   * 파워 `used` 추적: 소진 여부(콤보 가용성)
   * @param {foundry.documents.Item} powerItem
   * @returns {boolean}
   */
  function isPowerUseExhausted(powerItem) {
    if (!powerItem || powerItem.type !== "power" || powerItem.system?.broken) return true;
    const u = powerItem.system?.used;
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
    return useTracked && maxN > 0 && state >= maxN;
  }

  /**
   * @param {foundry.documents.Actor} actor
   * @param {foundry.documents.Item} comboItem
   * @returns {boolean} — 멤버가 없으면 true(미등록 콤보도 사용 허용). 있으면 모두 존재·비소진일 때만 true
   */
  function isComboUsableMemberState(actor, comboItem) {
    const ids = getComboMemberPowerIds(comboItem);
    if (!ids.length) return true;
    for (const id of ids) {
      const p = actor?.items?.get(id);
      if (!p || p.type !== "power") return false;
      if (isPowerUseExhausted(p)) return false;
    }
    return true;
  }

  /**
   * @param {foundry.documents.Actor} actor
   * @param {foundry.documents.Item} comboItem
   * @returns {{ ok: true }|{ ok: false, notifyKey: string }}
   */
  function validateComboForUse(actor, comboItem) {
    if (!actor || !comboItem || comboItem.type !== "combo")
      return { ok: false, notifyKey: "DX3rd.Combo.ErrorInvalid" };
    const ids = getComboMemberPowerIds(comboItem);
    if (!ids.length) return { ok: true };
    for (const id of ids) {
      const p = actor.items.get(id);
      if (!p || p.type !== "power") {
        return { ok: false, notifyKey: "DX3rd.Combo.MemberMissing" };
      }
      if (isPowerUseExhausted(p)) {
        return { ok: false, notifyKey: "DX3rd.Combo.MemberExhausted" };
      }
    }
    return { ok: true };
  }

  Hooks.once("init", () => {
    window.DX3rdComboUtils = {
      getComboMemberPowerIds,
      getComboWeaponSlotIds,
      getAggregatedBookEncroachString,
      getAggregatedBookUseHpString,
      getAggregatedWeaponAttackEncroachString,
      getAggregatedWeaponAttackHpString,
      mergeEncroachOrHpFormulasForDisplay,
      isPowerUseExhausted,
      isComboUsableMemberState,
      validateComboForUse
    };
  });
})();
