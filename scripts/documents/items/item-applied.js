/* global CONFIG, Hooks, foundry */

/**
 * 적용 효과(`applied`) 임베디드 아이템 — 해설·`active.state`·`targetApplied`(해제 타이밍·속성 보정), 선택적 `sourceItemId`·`sourceActorId`.
 * (`targetApplied.check` 미사용.) `active.state`는 액터에 효과가 적용 중인지이고, `targetApplied.disable`은 적용이 풀리는(삭제되는) 타이밍 설정으로 서로 독립이다.
 */

/**
 * @param {object} system
 * @returns {object}
 */
function ensureAppliedSystemDefaults(system) {
  const s = system ?? {};
  if (typeof s.description !== "string") s.description = "";

  // applied 전용 라운드 카운트: 기본 "-"(카운트 안 함), 숫자 문자열이면 afterRound에서 1씩 감소.
  const rawCount = String(s.count ?? "").trim();
  if (!rawCount || rawCount === "-") {
    s.count = "-";
  } else if (/^\d+$/.test(rawCount)) {
    s.count = String(Math.max(0, Math.trunc(Number(rawCount))));
  } else {
    s.count = "-";
  }

  s.active ??= {};
  if (typeof s.active.state !== "boolean") s.active.state = false;

  // applied의 속성 보정은 액터에 적용되는 효과이므로 `system.attributes`를 사용한다.
  // 과거/이전 구현에서 `targetApplied.attributes`에 저장된 값은 `attributes`로 이관(호환).
  if (s.attributes === undefined && s.targetApplied && typeof s.targetApplied === "object" && "attributes" in s.targetApplied) {
    s.attributes = s.targetApplied.attributes;
  }
  s.attributes = window.DX3rdSharedItem?.normalizeAttributeRows?.(s.attributes) ?? [];

  s.targetApplied ??= {};
  const ta = s.targetApplied;
  if (typeof ta.disable !== "string") ta.disable = "";
  else ta.disable = String(ta.disable);
  delete ta.check;
  // `targetApplied.attributes`는 사용하지 않음(이관 후에도 남아 있을 수 있으므로 정리)
  if (ta.attributes !== undefined) delete ta.attributes;

  if (s.sourceItemId === undefined || s.sourceItemId === null || String(s.sourceItemId).trim() === "") {
    s.sourceItemId = null;
  } else {
    s.sourceItemId = String(s.sourceItemId);
  }

  if (s.sourceActorId === undefined || s.sourceActorId === null || String(s.sourceActorId).trim() === "") {
    s.sourceActorId = null;
  } else {
    s.sourceActorId = String(s.sourceActorId);
  }

  return s;
}

Hooks.once("init", () => {
  CONFIG.DX3rd = CONFIG.DX3rd || {};
  CONFIG.DX3rd.defaultArtwork = CONFIG.DX3rd.defaultArtwork || {};
  CONFIG.DX3rd.defaultArtwork.Item = foundry.utils.mergeObject(CONFIG.DX3rd.defaultArtwork.Item || {}, {
    applied: "icons/svg/aura.svg"
  });
});

window.DX3rdItemTypePrepare = window.DX3rdItemTypePrepare || {};
window.DX3rdItemTypePrepare.applied = ensureAppliedSystemDefaults;

window.DX3rdItemUtils = Object.assign(window.DX3rdItemUtils || {}, {
  ensureAppliedSystemDefaults
});
