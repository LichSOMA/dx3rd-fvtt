/**
 * 캐릭터(`type: "character"`) 액터 전용 파생 데이터.
 * `documents/actors/actor.js` 이후 로드 — `DX3rdActor.prototype` 확장.
 *
 * Foundry는 타입별 Actor 클래스를 등록하지 않으므로, 프로토타입 훅으로만 타입 분기한다.
 * 본 파일은 **캐릭터만의 추가 `prepareDerivedData` 단계**를 넣기 위한 확장점이다(현재 본문 비어 있음).
 */

(function () {
  const Base = window.DX3rdActor;
  if (!Base?.prototype) return;

  /**
   * `DX3rdActor#prepareDerivedData` 마지막에 `this.type === "character"`일 때만 호출.
   * NPC·공통과 분리된 파생만 여기에 둔다(`actor.js` 단일 클래스와의 역할 분담).
   */
  Base.prototype._dx3rdPrepareDerivedCharacter = function _dx3rdPrepareDerivedCharacter() {
    // 캐릭터 전용 파생 (현재 없음)
  };
})();
