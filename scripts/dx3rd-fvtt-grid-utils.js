/* global canvas, game */

/**
 * 그리드 유틸 — 인접 토큰 판정(가변 크기 토큰 지원)
 * - 셀 좌표(AABB) 기준으로 "경계 바깥 1셀"에 닿아 있는 토큰을 인접으로 본다(8방향).
 */
(function () {
  const SYSTEM_ID = "dx3rd-fvtt";

  /**
   * @param {Token} token
   * @param {number} gridSize
   */
  function tokenToCellAabb(token, gridSize) {
    const doc = token?.document;
    const size = Math.max(1, Math.trunc(Number(gridSize) || 0));
    const x = Math.round(Number(doc?.x ?? 0) / size);
    const y = Math.round(Number(doc?.y ?? 0) / size);
    const w = Math.max(1, Math.trunc(Number(doc?.width) || 1));
    const h = Math.max(1, Math.trunc(Number(doc?.height) || 1));
    return { left: x, right: x + w - 1, top: y, bottom: y + h - 1, w, h };
  }

  /**
   * AABB(셀 좌표) 인접 판정.
   * - 겹침(중첩)은 false
   * - 변/코너로 바로 닿아있으면 true (gapX=0 && gapY=0)
   * @param {{left:number,right:number,top:number,bottom:number}} a
   * @param {{left:number,right:number,top:number,bottom:number}} b
   */
  function isAdjacentCellAabb(a, b) {
    const overlapX = !(a.right < b.left || b.right < a.left);
    const overlapY = !(a.bottom < b.top || b.bottom < a.top);
    if (overlapX && overlapY) return false;

    const gapX =
      a.right < b.left ? b.left - a.right - 1 : b.right < a.left ? a.left - b.right - 1 : 0;
    const gapY =
      a.bottom < b.top ? b.top - a.bottom - 1 : b.bottom < a.top ? a.top - b.bottom - 1 : 0;

    return gapX === 0 && gapY === 0;
  }

  /**
   * @typedef {object} DX3rdAdjacentTokenResult
   * @property {Token} token
   * @property {{left:number,right:number,top:number,bottom:number,w:number,h:number}} cellBox
   */

  /**
   * 기준 토큰과 인접한 토큰 목록.
   * @param {Token} src
   * @param {{ includeInvisible?: boolean }} [options]
   * @returns {DX3rdAdjacentTokenResult[]}
   */
  function getAdjacentTokens(src, options = {}) {
    const includeInvisible = options.includeInvisible === true;
    const gridSize = Number(canvas?.scene?.grid?.size) || 0;
    if (!src || !gridSize || !canvas?.tokens?.placeables) return [];

    const srcBox = tokenToCellAabb(src, gridSize);
    /** @type {DX3rdAdjacentTokenResult[]} */
    const out = [];
    for (const t of canvas.tokens.placeables) {
      if (!t || t === src) continue;
      if (!includeInvisible && !t.visible) continue;
      const box = tokenToCellAabb(t, gridSize);
      if (isAdjacentCellAabb(srcBox, box)) out.push({ token: t, cellBox: box });
    }
    return out;
  }

  window.DX3rdGridUtils = Object.assign(window.DX3rdGridUtils || {}, {
    SYSTEM_ID,
    tokenToCellAabb,
    isAdjacentCellAabb,
    getAdjacentTokens
  });
})();

