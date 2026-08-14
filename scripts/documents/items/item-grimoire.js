/* global CONFIG, Hooks, foundry */

/**
 * 마도서(`type: "grimoire"`) — 상세: 종별(고정)·해독 난이도·매입 체크·매입/상비화·경험점·해설.
 */

/**
 * @param {object} system
 * @param {foundry.documents.Item | null} [item]
 * @returns {object}
 */
function ensureGrimoireSystemDefaults(system, item) {
  const s = system ?? {};
  if (typeof s.description !== "string") s.description = "";

  if (item?.type === "grimoire") {
    const zStrSell = (v) => {
      if (v === undefined || v === null) return "0";
      const t = String(v).trim();
      return t === "" ? "0" : t;
    };

    if (typeof s.grimoireDifficulty !== "string") s.grimoireDifficulty = "";
    else s.grimoireDifficulty = String(s.grimoireDifficulty);

    s.sell ??= {};
    s.sell.value = zStrSell(s.sell?.value);

    s.stock ??= {};
    s.stock.value = zStrSell(s.stock?.value);

    if (s.expCost === undefined || s.expCost === null) s.expCost = 0;
    else if (typeof s.expCost !== "number") s.expCost = Number(s.expCost) || 0;

    if (typeof s.buy !== "boolean") s.buy = false;

    /** 월드 술식 `Item` UUID 목록(임베디드 아님) */
    let uuids = s.spellUuids;
    if (!Array.isArray(uuids)) uuids = [];
    const seen = new Set();
    s.spellUuids = [];
    for (const raw of uuids) {
      const id = String(raw ?? "").trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      s.spellUuids.push(id);
    }
  }

  return s;
}

Hooks.once("init", () => {
  CONFIG.DX3rd = CONFIG.DX3rd || {};
  CONFIG.DX3rd.defaultArtwork = CONFIG.DX3rd.defaultArtwork || {};
  CONFIG.DX3rd.defaultArtwork.Item = foundry.utils.mergeObject(CONFIG.DX3rd.defaultArtwork.Item || {}, {
    grimoire: "icons/svg/book.svg"
  });
});

Hooks.on("preCreateItem", (document, data, options) => {
  if ((data?.type ?? document.type) !== "grimoire") return;
  if (options?.keepId || options?.fromCompendium) return;
  const patch = {
    system: {
      grimoireDifficulty: "",
      sell: { value: "0" },
      stock: { value: "0" },
      expCost: 0,
      buy: false,
      description: "",
      spellUuids: []
    }
  };
  const mergeDefaults = { inplace: true, insertKeys: true, insertValues: true, overwrite: false };
  foundry.utils.mergeObject(data, patch, mergeDefaults);
  document.updateSource(foundry.utils.mergeObject(foundry.utils.duplicate(document.toObject()), patch, mergeDefaults));
});

window.DX3rdItemTypePrepare = window.DX3rdItemTypePrepare || {};
window.DX3rdItemTypePrepare.grimoire = ensureGrimoireSystemDefaults;

window.DX3rdItemUtils = Object.assign(window.DX3rdItemUtils || {}, {
  ensureGrimoireSystemDefaults
});
