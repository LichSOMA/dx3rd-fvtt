/* global canvas, foundry, game */

/**
 * 클라이언트 전용: 액터의 원형 토큰을 현재 장면에서 우선 선택(매크로·채팅 버튼 등의 공통 전처리).
 * @param {string | foundry.documents.Actor | null | undefined} actorOrId
 * @returns {void}
 */
function dx3rdSelectTokenForActorOnScene(actorOrId) {
  if (actorOrId == null) return;
  if (typeof canvas === "undefined" || !canvas?.ready) return;
  if (!canvas.scene) return;
  const actor = typeof actorOrId === "string" ? game.actors.get(String(actorOrId).trim()) : actorOrId;
  if (!actor?.id) return;

  let tokens = typeof actor.getActiveTokens === "function" ? actor.getActiveTokens() : [];
  if (!tokens || tokens.length === 0) {
    if (typeof actor.getActiveTokens === "function") tokens = actor.getActiveTokens(false);
  }
  if (!tokens || tokens.length === 0) {
    const place = canvas.tokens?.placeables;
    if (place?.filter) {
      tokens = place.filter((x) => x?.actor?.id === actor.id);
    } else {
      return;
    }
  }
  if (!tokens.length) return;
  const t = tokens[0];
  const can = game.user?.isGM === true || t.isOwner === true;
  if (!can) return;
  try {
    t.control({ releaseOthers: true });
  } catch (e) {
    console.warn("dx3rd-fvtt | selectTokenForActorOnScene", e);
  }
}

window.DX3rdClientCanvas = {
  selectTokenForActorOnScene: dx3rdSelectTokenForActorOnScene
};
