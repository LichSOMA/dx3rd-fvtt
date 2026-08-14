/**
 * NPC(`type: "npc"`) 액터 전용 파생 데이터.
 * `documents/actors/actor.js` 이후 로드 — `DX3rdActor.prototype` 확장.
 *
 * `actor-character.js`와 동일 패턴의 확장점(NPC만의 `prepareDerivedData` 후처리).
 */

(function () {
  const Base = window.DX3rdActor;
  if (!Base?.prototype) return;

  /**
   * `DX3rdActor#prepareDerivedData` 마지막에 `this.type === "npc"`일 때만 호출.
   * 캐릭터 전용 훅과 대칭이며, 공통 파생은 `actor.js`에 둔다.
   */
  Base.prototype._dx3rdPrepareDerivedNpc = function _dx3rdPrepareDerivedNpc() {
    // NPC 전용 파생 (현재 없음)
  };
})();
