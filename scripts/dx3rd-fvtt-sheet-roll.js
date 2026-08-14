/* global Hooks, game, foundry, Roll, ChatMessage, ui, $, CONST */

/**
 * 플레이 모드 — 판정 다이얼로그에서 `dx3rdRollTypeSelected` 시 DX 굴림(크리 입력 수정 후에는 L 하한 재적용 없음).
 * `roll-type-select-dialog` 가 발생시키는 `dx3rdRollTypeSelected` 를 처리한다.
 * 공격 판정 메시지에는 데미지 롤 버튼을 붙이며, 클릭 시 `Hooks.callAll("dx3rdAttackDamageRoll", message, { actorId, attackKind })` 호출(대상 미선택 시 다이얼로그 열지 않음 — 공격 판정과 동일).
 * 데미지 롤 메시지는 `sheetDamageRollSummary` 를 본문 상단 박스로 삽입(플레이버 아님).
 * 데미지 롤 결과에는 다이스 아래 `데미지 적용` 버튼을 붙이며, 클릭 시 `Hooks.callAll("dx3rdApplyDamageFromChat", message, { actorId })` 호출 → `dx3rd-fvtt-socket.js`가 소켓으로 대상 소유자에게 다이얼로그 전달.
 * 공격자: `speaker.actor` → 없으면 플래그 `sheetDamageAttackerActorId`(없어도 적용 가능). 표시용 이름은 `sheetDamageAttackerName`.
 * 판정 굴림이 채팅에 올라간 뒤: 메이저·폭주·공포 등 → `afterRoll`, 리액션 → `afterReaction`, 닷지 → `afterRoll` 후 `afterReaction` (둘 다 평가).
 * 콤보 고정 명중(명중 롤 생략) 메이저 공격은 추가로 `afterMajor`도 호출한다.
 */
(function () {
  const FLAG_SCOPE = "dx3rd-fvtt";
  const CUSTOM_DICE_TERM_NAMES = new Set(["DX3rdDiceTerm", "DS3rdDiceTerm"]);

  /**
   * 공격 명중 판정 채팅 직후 — 타겟 NPC의 `evasion.active`가 켜져 있으면 달성치 vs 회피치로 닷지 성공/실패 시스템 채팅.
   * 달성치 ≤ 회피치 → 닷지 성공(그린), 달성치 > 회피치 → 닷지 실패(레드).
   * @param {number} achievementTotal
   * @returns {Promise<void>}
   */
  /**
   * 콤보 옵션「고정 명중」: 공격 타입이 판정과 일치하고 달성치≥1이면 그 숫자를 반환, 아니면 null.
   * @param {foundry.documents.Actor} actor
   * @param {string} sourceItemId
   * @param {string} attackKind
   * @returns {number | null}
   */
  function resolveComboFixedHitAchievement(actor, sourceItemId, attackKind) {
    const sid = String(sourceItemId ?? "").trim();
    if (!sid || (attackKind !== "melee" && attackKind !== "ranged")) return null;
    const it = actor?.items?.get?.(sid);
    if (!it || it.type !== "combo") return null;
    const sys = it.system ?? {};
    if (sys.fixedHit !== true) return null;
    const at = String(sys.attackType ?? "").trim();
    if (at !== "melee" && at !== "ranged") return null;
    if (at !== attackKind) return null;
    const ach = Math.trunc(Number(sys.fixedHitAchievement ?? 0));
    if (!Number.isFinite(ach) || ach < 1) return null;
    return ach;
  }

  async function postNpcDodgeCompareAfterAttackRoll(achievementTotal) {
    const postFn = window.DX3rdSystemChat?.post;
    if (typeof postFn !== "function") return;
    const atk = Math.trunc(Number(achievementTotal) || 0);
    const targets = [...(game.user?.targets ?? [])];
    if (!targets.length) return;

    for (const t of targets) {
      const actor = t.actor;
      if (!actor || actor.type !== "npc") continue;
      const ev = actor.system?.attributes?.evasion;
      if (!ev || typeof ev !== "object") continue;
      if (ev.active === false) continue;
      const n = Math.max(0, Math.trunc(Number(ev.value) || 0));
      const dodgeSuccess = atk <= n;
      const nameEsc = foundry.utils.escapeHTML(String(actor.name ?? "").trim() || "?");
      const key = dodgeSuccess
        ? "DX3rd.Combat.DodgeVsAchievementSuccess"
        : "DX3rd.Combat.DodgeVsAchievementFail";
      const text = game.i18n.format(key, { name: nameEsc, n });
      try {
        await postFn(text, {
          variant: dodgeSuccess ? "hp-heal" : "hp-damage",
          actor
        });
      } catch (e) {
        console.warn("dx3rd-fvtt | dodge vs achievement system chat failed", e);
      }
    }
  }

  /** @see docs/dx3rd-fvtt-disable-hooks.md */
  const DISABLE_TIMING_AFTER_ROLL = "afterRoll";
  const DISABLE_TIMING_AFTER_REACTION = "afterReaction";

  /**
   * 채팅 액션(행위 주체)에 해당하는 토큰이 장면에 있으면 먼저 선택.
   * @param {string | undefined} datasetActorId 버튼 `data-actor-id` 등
   * @param {ChatMessage} message
   */
  function dx3rdSelectTokenForChatActionActor(datasetActorId, message) {
    const S = window.DX3rdClientCanvas?.selectTokenForActorOnScene;
    if (typeof S !== "function") return;
    let id = String(datasetActorId ?? "").trim();
    if (!id) id = String(message?.flags?.[FLAG_SCOPE]?.sheetDamageAttackerActorId ?? "").trim();
    if (!id) id = String(message?.flags?.[FLAG_SCOPE]?.sheetHealAttackerActorId ?? "").trim();
    if (!id) {
      const sp = message?.speaker?.actor;
      if (sp) id = String(sp);
    }
    S(id);
  }

  /**
   * 롤 타입 선택 → DX 굴림 `toMessage` 성공 직후, 해당 액터 임베디드 아이템 해제 타이밍.
   * 닷지는 판정이므로 `afterRoll`(판정 직후)과 `afterReaction`(리액션 직후)을 순서대로 모두 호출한다.
   * @param {foundry.documents.Actor} actor
   * @param {string} rollType — `payload.rollType` (`major` | `reaction` | `dodge` | …)
   */
  async function runSheetRollDisableHookForActor(actor, rollType) {
    const H = window.DX3rdDisableHooks;
    if (!actor || typeof H?.runForActor !== "function") return;
    const rt = String(rollType ?? "").trim().toLowerCase();
    try {
      if (rt === "dodge") {
        await H.runForActor(actor, DISABLE_TIMING_AFTER_ROLL);
        await H.runForActor(actor, DISABLE_TIMING_AFTER_REACTION);
      } else if (rt === "reaction") {
        await H.runForActor(actor, DISABLE_TIMING_AFTER_REACTION);
      } else {
        await H.runForActor(actor, DISABLE_TIMING_AFTER_ROLL);
      }
    } catch (err) {
      console.error(err);
    }
  }

  /**
   * @param {unknown} term
   * @returns {boolean}
   */
  function termIsDx3rdCustom(term) {
    if (!term || typeof term !== "object") return false;
    if (CUSTOM_DICE_TERM_NAMES.has(term.constructor?.name)) return true;
    if (CUSTOM_DICE_TERM_NAMES.has(term.class)) return true;
    return false;
  }

  /**
   * @param {unknown[]} terms
   * @returns {boolean}
   */
  function walkRollTerms(terms) {
    if (!Array.isArray(terms)) return false;
    for (const term of terms) {
      if (termIsDx3rdCustom(term)) return true;
      if (term?.terms && walkRollTerms(term.terms)) return true;
      if (term?.roll?.terms && walkRollTerms(term.roll.terms)) return true;
    }
    return false;
  }

  const DS_DICE_TERM_NAMES = new Set(["DS3rdDiceTerm"]);

  /**
   * @param {unknown} term
   * @returns {boolean}
   */
  function termIsDs3rdDice(term) {
    if (!term || typeof term !== "object") return false;
    if (DS_DICE_TERM_NAMES.has(term.constructor?.name)) return true;
    if (DS_DICE_TERM_NAMES.has(term.class)) return true;
    return false;
  }

  /**
   * 평가 완료된 Roll에서 DS3rdDiceTerm의 overflowCount 합(복수 텀은 합산).
   * @param {foundry.dice.Roll} roll
   * @returns {number}
   */
  function sumDsOverflowFromRoll(roll) {
    let sum = 0;
    function walk(terms) {
      if (!Array.isArray(terms)) return;
      for (const term of terms) {
        if (!term) continue;
        if (termIsDs3rdDice(term)) {
          sum += Math.max(0, Math.trunc(Number(term.overflowCount) || 0));
        }
        if (term.terms) walk(term.terms);
        if (term.roll?.terms) walk(term.roll.terms);
      }
    }
    if (roll?.terms) walk(roll.terms);
    return sum;
  }

  /**
   * 마술 폭주/대폭주/재액 채팅 버튼용 플래그. overflow 0이면 빈 객체.
   * @param {foundry.dice.Roll} roll
   * @returns {Record<string, unknown>}
   */
  function dsSpellDisasterFlagsFromRoll(roll) {
    const oc = sumDsOverflowFromRoll(roll);
    if (oc <= 0) return {};
    let table;
    if (oc === 1) table = "disaster";
    else if (oc <= 3) table = "calamity";
    else table = "catastrophe";
    return {
      sheetDsOverflowCount: oc,
      sheetSpellDisasterTable: table
    };
  }

  /**
   * 채팅 메시지에 DX/DS 커스텀 텀이 포함된 굴림인지 — 시트 외 매크로·인라인 등 동일 박스 적용.
   * @param {ChatMessage} message
   * @returns {boolean}
   */
  function messageHasDx3rdCustomDiceRoll(message) {
    const rolls = message?.rolls;
    if (!Array.isArray(rolls) || rolls.length === 0) return false;
    for (const roll of rolls) {
      if (roll?.terms && walkRollTerms(roll.terms)) return true;
    }
    return false;
  }

  /**
   * 난이도 입력이 순수 숫자일 때만 비교에 사용 (그 외 문자열은 null).
   * @param {string} raw
   * @returns {number | null}
   */
  function parseDifficultyAsNumber(raw) {
    const s = String(raw ?? "").trim();
    if (!s) return null;
    if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  }

  /**
   * 마지막 줄에서 난이도 레이블(`{Difficulty}: …`)이 시작하는 인덱스. 없으면 -1.
   * @param {string} lastLine
   * @param {string} diffLabel `DX3rd.CommonData.Difficulty` 로컬라이즈 문자열
   * @returns {number}
   */
  function indexOfDifficultyBlock(lastLine, diffLabel) {
    const line = String(lastLine ?? "");
    const dl = String(diffLabel ?? "");
    if (!line || !dl) return -1;
    const withSpace = `${dl}: `;
    let i = line.lastIndexOf(withSpace);
    if (i >= 0) return i;
    const colon = `${dl}:`;
    i = line.lastIndexOf(colon);
    return i;
  }

  const TARGET_NAME_FALLBACK = "";

  /**
   * 현재 클라이언트 사용자가 타겟으로 지정한 토큰 표시 이름(복수면 `, `로 연결).
   * @returns {string}
   */
  function currentUserTargetNamesDisplay() {
    try {
      const targets = game.user?.targets;
      if (!targets || targets.size === 0) return TARGET_NAME_FALLBACK;
      const names = [];
      for (const token of targets) {
        const nm = token?.name ?? token?.document?.name;
        const s = nm != null ? String(nm).trim() : "";
        if (s) names.push(s);
      }
      return names.length ? names.join(", ") : TARGET_NAME_FALLBACK;
    } catch {
      return TARGET_NAME_FALLBACK;
    }
  }

  /**
   * 아이템명에 `|` 가 있으면 그 앞만(뒤 생략).
   * @param {string} name
   * @returns {string}
   */
  function itemNameBeforeFirstPipe(name) {
    const s = String(name ?? "").trim();
    if (!s) return "";
    const i = s.indexOf("|");
    return (i >= 0 ? s.slice(0, i) : s).trim();
  }

  /**
   * 판정 2행 — 능력·기능·타이밍·난이도를 ` | ` 로 연결 (기능 없음·능력치 단독 판정 시 기능 칸 생략).
   * @param {"ability"|"skill"} kind
   * @param {string} id
   * @param {Record<string, unknown>} row
   * @param {"major"|"reaction"|"dodge"|"urge"|"fear"} view
   * @param {string} difficultyText
   * @returns {string}
   */
  function buildSheetJudgmentLine2(kind, id, row, view, difficultyText) {
    const timingKey =
      view === "urge"
        ? "DX3rd.NarrativeRoll.ImpulseCheck"
        : view === "fear"
          ? "DX3rd.NarrativeRoll.FearCheck"
        : view === "reaction"
          ? "DX3rd.Timings.Reaction"
          : view === "dodge"
            ? "DX3rd.Dodge"
            : "DX3rd.Timings.Major";
    const timing = game.i18n.localize(timingKey);

    const Utils = window.DX3rdActorUtils;
    const abilityKeys = Utils?.DX3RD_ABILITY_LABEL_KEYS;

    /**
     * @param {string} abilityId
     */
    const abilityName = (abilityId) => {
      const aid = String(abilityId ?? "").trim() || "body";
      const lk = abilityKeys?.[aid];
      return lk ? game.i18n.localize(lk) : aid;
    };

    /** @type {string[]} */
    const segments = [];
    if (kind === "ability") {
      segments.push(abilityName(id));
    } else if (kind === "skill") {
      const baseId = String(row?.base ?? "body").trim() || "body";
      segments.push(abilityName(baseId));
      const skillLabel =
        typeof Utils?.formatItemSkillKeyLabel === "function" ? Utils.formatItemSkillKeyLabel(id) : String(id ?? "");
      if (String(skillLabel ?? "").trim()) segments.push(skillLabel);
    }
    segments.push(timing);

    const d = String(difficultyText ?? "").trim();
    let line = segments.join(" | ");
    if (d) {
      line += ` | ${game.i18n.localize("DX3rd.CommonData.Difficulty")}: ${d}`;
    }
    return line;
  }

  /**
   * 시트 판정 라벨 문자열.
   * 공격 판정(`melee`/`ranged`): 1행 `{아이템(|앞)} | {공격 타입}` · 2행 `능력치 | 기능 | 타이밍 | 난이도` · 3행 `Notes.ToTarget`.
   * 그 외: 기존 한 줄(`{능력치|기능|타이밍}` + 난이도).
   * @param {"ability"|"skill"} kind
   * @param {string} id
   * @param {Record<string, unknown>} row
   * @param {"major"|"reaction"|"dodge"|"urge"} view
   * @param {string} [difficultyText]
   * @param {string} [attackKind]
   * @param {foundry.documents.Actor | null} [actor]
   * @param {string} [weaponItemId]
   * @returns {string}
   */
  function buildSheetJudgmentLabel(
    kind,
    id,
    row,
    view,
    difficultyText,
    attackKind,
    actor,
    weaponItemId,
    sourceItemId
  ) {
    const timingKey =
      view === "urge"
        ? "DX3rd.NarrativeRoll.ImpulseCheck"
        : view === "fear"
          ? "DX3rd.NarrativeRoll.FearCheck"
        : view === "reaction"
          ? "DX3rd.Timings.Reaction"
          : view === "dodge"
            ? "DX3rd.Dodge"
            : "DX3rd.Timings.Major";
    const timing = game.i18n.localize(timingKey);

    const Utils = window.DX3rdActorUtils;
    const abilityKeys = Utils?.DX3RD_ABILITY_LABEL_KEYS;

    /**
     * @param {string} abilityId
     */
    const abilityName = (abilityId) => {
      const aid = String(abilityId ?? "").trim() || "body";
      const lk = abilityKeys?.[aid];
      return lk ? game.i18n.localize(lk) : aid;
    };

    const atkHead =
      attackKind === "ranged"
        ? game.i18n.localize("DX3rd.CommonData.AttackRanged")
        : attackKind === "melee"
          ? game.i18n.localize("DX3rd.CommonData.AttackMelee")
          : "";

    if (attackKind === "melee" || attackKind === "ranged") {
      const dash = "";
      let itemPart = dash;
      const sid = String(sourceItemId ?? "").trim();
      const wid = String(weaponItemId ?? "").trim();
      if (actor?.items?.get) {
        const preferId = sid || wid;
        if (preferId) {
          const it = actor.items.get(preferId);
        const cut = itemNameBeforeFirstPipe(String(it?.name ?? ""));
        if (cut) itemPart = cut;
        }
      }
      const line1 = `${itemPart} | ${atkHead}`;
      const line2 = buildSheetJudgmentLine2(kind, id, row, view, difficultyText);
      const line3 = game.i18n.format("Notes.ToTarget", {
        target: currentUserTargetNamesDisplay()
      });
      return `${line1}\n${line2}\n${line3}`;
    }

    let core;
    if (kind === "ability") {
      core = `${abilityName(id)} | ${timing}`;
    } else if (kind === "skill") {
      const baseId = String(row?.base ?? "body").trim() || "body";
      const ability = abilityName(baseId);
      const skill =
        typeof Utils?.formatItemSkillKeyLabel === "function" ? Utils.formatItemSkillKeyLabel(id) : id;
      const parts = [ability];
      if (String(skill ?? "").trim()) parts.push(skill);
      parts.push(timing);
      core = parts.join(" | ");
    } else {
      core = timing;
    }

    const d = String(difficultyText ?? "").trim();
    if (!d) return core;
    const diffLabel = game.i18n.localize("DX3rd.CommonData.Difficulty");
    return `${core} | ${diffLabel}: ${d}`;
  }

  Hooks.once("init", () => {
    window.DX3rdSheetRoll = window.DX3rdSheetRoll || {};
    window.DX3rdSheetRoll.dsSpellDisasterFlagsFromRoll = dsSpellDisasterFlagsFromRoll;

    Hooks.on("renderChatMessageHTML", (message, html) => {
      const el =
        html instanceof HTMLElement ? html : html && typeof html.get === "function" ? html.get(0) : html?.[0];
      if (!el?.classList || typeof el.querySelector !== "function") return;

      if (message?.flags?.[FLAG_SCOPE]?.sheetDamageMiss === true) {
        el.classList.add("dx3rd-sheet-roll-message");
      }

      /** 시트 판정 — `content`에 넣지 않고 여기서 삽입해야 v14에서 `rolls` 렌더가 유지된다. */
      const content = el.querySelector(".message-content");

      /** 데미지/회복 롤 요약 — DX 굴림 여부와 무관, 본문 최상단 박스(플레이버 미사용). */
      const damageSummary = message?.flags?.[FLAG_SCOPE]?.sheetDamageRollSummary;
      const healSummary = message?.flags?.[FLAG_SCOPE]?.sheetHealRollSummary;
      if (
        typeof (damageSummary ?? healSummary) === "string" &&
        String(damageSummary ?? healSummary).trim() &&
        content &&
        !content.querySelector(".dx3rd-roll-damage-summary")
      ) {
        el.classList.add("dx3rd-sheet-roll-message");
        const wrap = document.createElement("div");
        wrap.className = "dx3rd-roll-damage-summary";
        const line = document.createElement("div");
        line.className = "dx3rd-roll-damage-summary__line";
        const textSpan = document.createElement("span");
        textSpan.className = "dx3rd-roll-damage-summary__text";
        const summary = String(damageSummary ?? healSummary).trim();
        const lines = summary.split(/\r?\n/);
        const head = lines[0] ?? "";
        const rest = lines.length > 1 ? lines.slice(1).join("\n") : "";
        const extHpSummary = message?.flags?.[FLAG_SCOPE]?.sheetExtensionHpDamage === true;
        const extHealSummary = message?.flags?.[FLAG_SCOPE]?.sheetExtensionHpHeal === true;

        if (extHpSummary || extHealSummary) {
          textSpan.textContent = summary;
        } else {
        // 첫 줄 뒤에 「명중!」 배지 추가 (명중 실패와 동일한 방식)
        textSpan.appendChild(document.createTextNode(head));
        const hit = document.createElement("span");
        hit.className = "dx3rd-damage-hit-label";
        hit.textContent = game.i18n.localize("Dialogs.DamageRoll.HitAnnounce");
        textSpan.appendChild(hit);
        if (rest) textSpan.appendChild(document.createTextNode(`\n${rest}`));
        }
        line.appendChild(textSpan);
        wrap.appendChild(line);
        content.insertBefore(wrap, content.firstChild);
      }

      const judgmentLabel = message?.flags?.[FLAG_SCOPE]?.sheetJudgmentLabel;
      const judgmentOutcome = message?.flags?.[FLAG_SCOPE]?.sheetJudgmentOutcome;
      const judgmentOutcomeLine = String(message?.flags?.[FLAG_SCOPE]?.sheetJudgmentOutcomeLine ?? "").trim();
      const pseudoRollTotalRaw = message?.flags?.[FLAG_SCOPE]?.sheetPseudoRollTotal;
      const insertRoot = content?.querySelector?.(".dx3rd-info") ?? content;
      if (typeof judgmentLabel === "string" && judgmentLabel.trim()) {
        if (insertRoot && !insertRoot.querySelector(".dx3rd-roll-judgment-label")) {
          const wrap = document.createElement("div");
          wrap.className = "dx3rd-roll-judgment-label";

          const hasOutcome = judgmentOutcome === "success" || judgmentOutcome === "failure";
          const diffLabel = game.i18n.localize("DX3rd.CommonData.Difficulty");

          const makeOutcomeBadge = () => {
            const badge = document.createElement("span");
            badge.className =
              judgmentOutcome === "success"
                ? "dx3rd-roll-judgment-outcome dx3rd-roll-judgment-outcome--success"
                : "dx3rd-roll-judgment-outcome dx3rd-roll-judgment-outcome--failure";
            badge.textContent = game.i18n.localize(
              judgmentOutcome === "success"
                ? "Dialogs.RollTypeSelect.OutcomeSuccess"
                : "Dialogs.RollTypeSelect.OutcomeFailure"
            );
            return badge;
          };

          /**
           * 난이도 줄: 텍스트 + 성공·실패 배지를 **한 줄 안에 인라인**으로 붙임(별도 flex 행을 두지 않음).
           * @param {HTMLSpanElement} span
           * @param {string} lineText
           */
          const appendDifficultyLineWithBadge = (span, lineText) => {
            const diffStart = indexOfDifficultyBlock(lineText, diffLabel);
            if (diffStart >= 0) {
              span.appendChild(document.createTextNode(lineText.slice(0, diffStart)));
              const diffSpan = document.createElement("span");
              diffSpan.className = "dx3rd-roll-judgment-label__diff";
              diffSpan.textContent = lineText.slice(diffStart);
              span.appendChild(diffSpan);
            } else {
              span.appendChild(document.createTextNode(lineText));
            }
            span.appendChild(makeOutcomeBadge());
          };

          if (hasOutcome) {
            const lines = judgmentLabel.split(/\r?\n/);
            let diffLineIdx = -1;
            for (let i = 0; i < lines.length; i++) {
              if (indexOfDifficultyBlock(lines[i] ?? "", diffLabel) >= 0) {
                diffLineIdx = i;
                break;
              }
            }
            const outcomeIdx =
              judgmentOutcomeLine === "first" ? 0 : diffLineIdx >= 0 ? diffLineIdx : lines.length - 1;

            const lineEl = document.createElement("div");
            lineEl.className = "dx3rd-roll-judgment-label__line";
            const textSpan = document.createElement("span");
            textSpan.className = "dx3rd-roll-judgment-label__text";

            {
              const prefix = outcomeIdx > 0 ? lines.slice(0, outcomeIdx).join("\n") : "";
              const mid = lines[outcomeIdx] ?? "";
              const suffix = outcomeIdx < lines.length - 1 ? lines.slice(outcomeIdx + 1).join("\n") : "";
              if (prefix) textSpan.appendChild(document.createTextNode(`${prefix}\n`));
              appendDifficultyLineWithBadge(textSpan, mid);
              if (suffix) textSpan.appendChild(document.createTextNode(`\n${suffix}`));
            }

            lineEl.appendChild(textSpan);
            wrap.appendChild(lineEl);
          } else {
            const line = document.createElement("div");
            line.className = "dx3rd-roll-judgment-label__line";
            const textSpan = document.createElement("span");
            textSpan.className = "dx3rd-roll-judgment-label__text";
            textSpan.textContent = judgmentLabel;
            line.appendChild(textSpan);
            wrap.appendChild(line);
          }

          insertRoot.insertBefore(wrap, insertRoot.firstChild);
        }
      }

      // 자동 성공 등: 실제 굴림 카드 없이도 "주사위 결과 박스"처럼 표시
      if (insertRoot && pseudoRollTotalRaw !== undefined && pseudoRollTotalRaw !== null) {
        const n = Math.trunc(Number(pseudoRollTotalRaw));
        if (Number.isFinite(n) && !insertRoot.querySelector(".dx3rd-sheet-pseudo-roll")) {
          const box = document.createElement("div");
          box.className = "dx3rd-sheet-pseudo-roll";
          const inner = document.createElement("div");
          inner.className = "dx3rd-sheet-pseudo-roll__box";
          inner.textContent = String(n);
          box.appendChild(inner);

          const jl = insertRoot.querySelector(".dx3rd-roll-judgment-label");
          if (jl) jl.after(box);
          else insertRoot.insertBefore(box, insertRoot.firstChild);
        }
      }

      const sheetDamageRollMsg = message?.flags?.[FLAG_SCOPE]?.sheetDamageRoll === true;
      const sheetHealRollMsg = message?.flags?.[FLAG_SCOPE]?.sheetHealRoll === true;
      const byRolls = messageHasDx3rdCustomDiceRoll(message);
      const byDom =
        el.querySelector(".dice-roll li.roll.dx3rddiceterm, .dice-roll li.roll.ds3rddiceterm") !== null;
      const sheetAttackKindGate = message?.flags?.[FLAG_SCOPE]?.sheetAttackKind;
      const isAttackLike =
        sheetAttackKindGate === "melee" || sheetAttackKindGate === "ranged" || sheetAttackKindGate === "spell";
      // 확장 HP 회복/데미지 행은 roll 카드가 없을 수 있으므로(ext 플래그 기준) 렌더 대상에 포함
      const extHp = message?.flags?.[FLAG_SCOPE]?.sheetExtensionHpDamage === true;
      const extHeal = message?.flags?.[FLAG_SCOPE]?.sheetExtensionHpHeal === true;
      const spellDisasterTableGate = String(message?.flags?.[FLAG_SCOPE]?.sheetSpellDisasterTable ?? "").trim();
      const hasSpellDisasterTable =
        spellDisasterTableGate === "disaster" ||
        spellDisasterTableGate === "calamity" ||
        spellDisasterTableGate === "catastrophe";
      const treatAsHealRoll = sheetHealRollMsg || extHeal;
      const treatAsDamageRoll = sheetDamageRollMsg || extHp;
      if (!byRolls && !byDom && !treatAsDamageRoll && !treatAsHealRoll && !isAttackLike && !hasSpellDisasterTable) return;

      el.classList.add("dx3rd-sheet-roll-message");

      // 술식 발동 버튼(성공 시만: afterSuccess) — 버튼 클릭 시에만 적용/어플라이드 생성
      const spellInvoke = message?.flags?.[FLAG_SCOPE]?.sheetSpellInvoke;
      if (
        content &&
        spellInvoke &&
        typeof spellInvoke === "object" &&
        String(spellInvoke.action ?? "") === "invoke" &&
        !content.querySelector(".dx3rd-sheet-roll__spell-invoke")
      ) {
        const row = document.createElement("div");
        row.className = "dx3rd-sheet-roll__spell-invoke";
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "dx3rd-sheet-roll__spell-invoke-btn";
        btn.dataset.actorId = String(spellInvoke.actorId ?? "");
        btn.dataset.itemId = String(spellInvoke.itemId ?? "");
        btn.dataset.targetActorIds = Array.isArray(spellInvoke.targetActorIds) ? spellInvoke.targetActorIds.join(",") : "";
        btn.textContent = game.i18n.localize("Buttons.SpellInvoke");
        row.appendChild(btn);

        // 위치: 실제 주사위 결과(roll card) 아래 → 없으면 가짜 결과 아래 → 없으면 판정 라벨 아래
        const diceRolls = content.querySelectorAll(".dice-roll");
        const lastDice = diceRolls.length ? diceRolls[diceRolls.length - 1] : null;
        const pseudo = content.querySelector(".dx3rd-sheet-pseudo-roll");
        const jl = content.querySelector(".dx3rd-roll-judgment-label");
        if (lastDice) lastDice.after(row);
        else if (pseudo) pseudo.after(row);
        else if (jl) jl.after(row);
        else content.appendChild(row);
      }

      // 마술 폭주 / 대폭주 / 재액 — DS 최종 overflow 기준(플래그는 toMessage 시 설정)
      const spellDisasterTable = String(message?.flags?.[FLAG_SCOPE]?.sheetSpellDisasterTable ?? "").trim();
      if (
        content &&
        (spellDisasterTable === "disaster" ||
          spellDisasterTable === "calamity" ||
          spellDisasterTable === "catastrophe") &&
        !content.querySelector(".dx3rd-sheet-roll__spell-disaster")
      ) {
        const row = document.createElement("div");
        row.className = "dx3rd-sheet-roll__spell-disaster";
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "dx3rd-sheet-roll__spell-disaster-btn";
        btn.dataset.spellDisasterTable = spellDisasterTable;
        const targetActorId = String(message?.flags?.[FLAG_SCOPE]?.sheetSpellDisasterTargetActorId ?? "").trim();
        if (targetActorId) btn.dataset.targetActorId = targetActorId;
        const ocRaw = message?.flags?.[FLAG_SCOPE]?.sheetDsOverflowCount;
        if (ocRaw !== undefined && ocRaw !== null)
          btn.dataset.dsOverflowCount = String(ocRaw);
        if (message?.flags?.[FLAG_SCOPE]?.sheetSpellDisasterClicked === true) {
          btn.classList.add("dx3rd-btn--applied");
        }
        const disasterKey =
          spellDisasterTable === "disaster"
            ? "DX3rd.Spells.Disaster"
            : spellDisasterTable === "calamity"
              ? "DX3rd.Spells.Calamity"
              : "DX3rd.Spells.Catastrophe";
        btn.textContent = game.i18n.localize(disasterKey);
        row.appendChild(btn);

        const invokeRow = content.querySelector(".dx3rd-sheet-roll__spell-invoke");
        const diceRolls = content.querySelectorAll(".dice-roll");
        const lastDice = diceRolls.length ? diceRolls[diceRolls.length - 1] : null;
        const pseudo = content.querySelector(".dx3rd-sheet-pseudo-roll");
        const jl = content.querySelector(".dx3rd-roll-judgment-label");
        if (invokeRow) invokeRow.after(row);
        else if (lastDice) lastDice.after(row);
        else if (pseudo) pseudo.after(row);
        else if (jl) jl.after(row);
        else content.appendChild(row);
      }

      // 비공격 콤보/파워/사이오닉 판정 성공·실패 버튼
      const itemJudge = message?.flags?.[FLAG_SCOPE]?.sheetItemJudge;
      if (
        content &&
        itemJudge &&
        typeof itemJudge === "object" &&
        !content.querySelector(".dx3rd-sheet-roll__item-judge")
      ) {
        // 난이도가 숫자로 지정된 경우: 성공이면 성공 버튼만, 실패면 버튼 없음
        // 난이도가 비어있거나 비숫자(대결 등)이면: 성공·실패 버튼 모두 표시
        const outcome = String(message?.flags?.[FLAG_SCOPE]?.sheetJudgmentOutcome ?? "").trim();
        const hasNumericOutcome = outcome === "success" || outcome === "failure";

        // 숫자 난이도로 실패한 경우 버튼을 아예 렌더하지 않음
        if (!(hasNumericOutcome && outcome === "failure")) {
          const row = document.createElement("div");
          row.className = "dx3rd-sheet-roll__item-judge";

          // 이전 클릭 상태 복원 (새로고침 후에도 색상 유지)
          const judgeClicked = String(message?.flags?.[FLAG_SCOPE]?.sheetItemJudgeClicked ?? "").trim();

          const successBtn = document.createElement("button");
          successBtn.type = "button";
          successBtn.className = "dx3rd-sheet-roll__item-judge-success-btn";
          if (judgeClicked === "success") successBtn.classList.add("dx3rd-judge-btn--success-applied");
          successBtn.dataset.actorId = String(itemJudge.actorId ?? "");
          successBtn.dataset.itemId = String(itemJudge.itemId ?? "");
          successBtn.textContent = game.i18n.localize("Buttons.JudgmentSuccess");
          row.appendChild(successBtn);

          // 비숫자 난이도일 때만 실패 버튼 추가
          if (!hasNumericOutcome) {
            const failureBtn = document.createElement("button");
            failureBtn.type = "button";
            failureBtn.className = "dx3rd-sheet-roll__item-judge-failure-btn";
            if (judgeClicked === "failure") failureBtn.classList.add("dx3rd-judge-btn--failure-applied");
            failureBtn.dataset.actorId = String(itemJudge.actorId ?? "");
            failureBtn.dataset.itemId = String(itemJudge.itemId ?? "");
            failureBtn.textContent = game.i18n.localize("Buttons.JudgmentFailure");
            row.appendChild(failureBtn);
          }

          const diceRolls = content.querySelectorAll(".dice-roll");
          const lastDice = diceRolls.length ? diceRolls[diceRolls.length - 1] : null;
          const pseudo = content.querySelector(".dx3rd-sheet-pseudo-roll");
          const jl = content.querySelector(".dx3rd-roll-judgment-label");
          if (lastDice) lastDice.after(row);
          else if (pseudo) pseudo.after(row);
          else if (jl) jl.after(row);
          else content.appendChild(row);
        }
      }

      const sheetAttackKind = message?.flags?.[FLAG_SCOPE]?.sheetAttackKind;
      if (
        content &&
        (sheetAttackKind === "melee" || sheetAttackKind === "ranged" || sheetAttackKind === "spell") &&
        !content.querySelector(".dx3rd-sheet-roll__damage")
      ) {
        const row = document.createElement("div");
        row.className = "dx3rd-sheet-roll__damage";
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "dx3rd-sheet-roll__damage-btn";
        btn.dataset.attackKind = sheetAttackKind;
        const spActor = message.speaker?.actor;
        if (spActor) btn.dataset.actorId = spActor;
        btn.textContent = game.i18n.localize("DX3rd.Attributes.DamageRoll");
        if (message?.flags?.[FLAG_SCOPE]?.sheetDamageRollClicked) btn.classList.add("dx3rd-btn--applied");
        row.appendChild(btn);

        const missBtn = document.createElement("button");
        missBtn.type = "button";
        missBtn.className = "dx3rd-sheet-roll__damage-miss-btn";
        missBtn.dataset.attackKind = sheetAttackKind;
        if (spActor) missBtn.dataset.actorId = spActor;
        missBtn.textContent = game.i18n.localize("Dialogs.DamageRoll.RollMiss");
        if (message?.flags?.[FLAG_SCOPE]?.sheetDamageMissClicked) missBtn.classList.add("dx3rd-btn--failed");
        row.appendChild(missBtn);

        const diceRolls = content.querySelectorAll(".dice-roll");
        const lastDice = diceRolls.length ? diceRolls[diceRolls.length - 1] : null;
        if (lastDice) lastDice.after(row);
        else {
          const pseudo = content.querySelector(".dx3rd-sheet-pseudo-roll");
          const jl = content.querySelector(".dx3rd-roll-judgment-label");
          if (pseudo) pseudo.after(row);
          else if (jl) jl.after(row);
          else content.appendChild(row);
        }
      }

      if (
        sheetDamageRollMsg &&
        content &&
        !content.querySelector(".dx3rd-sheet-roll__apply-damage")
      ) {
        const row = document.createElement("div");
        row.className = "dx3rd-sheet-roll__apply-damage";
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "dx3rd-sheet-roll__apply-damage-btn";
        const spActor = message.speaker?.actor;
        const flagAttackerId = String(message?.flags?.[FLAG_SCOPE]?.sheetDamageAttackerActorId ?? "").trim();
        if (spActor) btn.dataset.actorId = spActor;
        else if (flagAttackerId) btn.dataset.actorId = flagAttackerId;
        btn.textContent = game.i18n.localize("Buttons.ApplyDamage");
        if (message?.flags?.[FLAG_SCOPE]?.sheetApplyDamageClicked) btn.classList.add("dx3rd-btn--applied");
        row.appendChild(btn);
        const diceRolls = content.querySelectorAll(".dice-roll");
        const lastDice = diceRolls.length ? diceRolls[diceRolls.length - 1] : null;
        if (lastDice) lastDice.after(row);
        else {
          const ds = content.querySelector(".dx3rd-roll-damage-summary");
          if (ds) ds.after(row);
          else content.appendChild(row);
        }
      }

      const resurrectHeal = message?.flags?.[FLAG_SCOPE]?.sheetHealResurrect === true;
      const healTargetModeRaw = String(message?.flags?.[FLAG_SCOPE]?.sheetHealTargetMode ?? "").trim();
      const healTargetMode =
        resurrectHeal || healTargetModeRaw === "self"
          ? "self"
          : healTargetModeRaw === "all"
            ? "all"
            : "target";
      if (
        treatAsHealRoll &&
        (healTargetMode === "target" || healTargetMode === "all") &&
        content &&
        !content.querySelector(".dx3rd-sheet-roll__apply-heal")
      ) {
        const row = document.createElement("div");
        row.className = "dx3rd-sheet-roll__apply-heal";
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "dx3rd-sheet-roll__apply-heal-btn";
        const spActor = message.speaker?.actor;
        const flagAttackerId = String(message?.flags?.[FLAG_SCOPE]?.sheetHealAttackerActorId ?? "").trim();
        if (spActor) btn.dataset.actorId = spActor;
        else if (flagAttackerId) btn.dataset.actorId = flagAttackerId;
        btn.textContent = game.i18n.localize("DX3rd.CommonData.HpHeal");
        try {
          const targets = game.user?.targets;
          btn.disabled =
            healTargetMode === "target" && (!targets || targets.size === 0);
        } catch (_e) {
          btn.disabled = false;
        }
        row.appendChild(btn);
        const diceRolls = content.querySelectorAll(".dice-roll");
        const lastDice = diceRolls.length ? diceRolls[diceRolls.length - 1] : null;
        if (lastDice) lastDice.after(row);
        else {
          const ds = content.querySelector(".dx3rd-roll-damage-summary");
          if (ds) ds.after(row);
          else content.appendChild(row);
        }
      }

      // HP 회복(자신/리저렉트): 버튼 없이 즉시 적용
      if (treatAsHealRoll && healTargetMode === "self") {
        const already = message?.flags?.[FLAG_SCOPE]?.sheetHealAutoApplied === true;
        const authorId = String(
          typeof message.author === "string"
            ? message.author
            : message.author?.id ?? (typeof message.user === "string" ? message.user : message.user?.id ?? "")
        ).trim();

        // renderChatMessageHTML은 모든 클라이언트에서 실행된다. 자동 적용/토큰 선택은
        // 실제 메시지 작성자 클라이언트에서만 실행해 다른 사용자의 선택 상태를 건드리지 않는다.
        if (!already && authorId && authorId === game.user.id) {
          const spActor = message.speaker?.actor;
          const flagAttackerId = String(message?.flags?.[FLAG_SCOPE]?.sheetHealAttackerActorId ?? "").trim();
          const actorId = spActor || flagAttackerId;
          queueMicrotask(() => {
            if (typeof window.DX3rdClientCanvas?.selectTokenForActorOnScene === "function") {
              window.DX3rdClientCanvas.selectTokenForActorOnScene(actorId);
            }
            Hooks.callAll("dx3rdApplyHealFromChat", message, { actorId });
          });
          try {
            void message.setFlag(FLAG_SCOPE, "sheetHealAutoApplied", true);
          } catch (_e) {
            /* ignore */
          }
        }
      }

      if (content?.querySelector(".dx3rd-sheet-roll__damage-btn")) {
        const $el = $(el);
        $el.off("click.dx3rdSheetDamageRoll");
        $el.on("click.dx3rdSheetDamageRoll", ".dx3rd-sheet-roll__damage-btn", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          const b = ev.currentTarget;
          dx3rdSelectTokenForChatActionActor(b?.dataset?.actorId, message);
          const targets = game.user?.targets;
          if (!targets || targets.size === 0) {
            ui.notifications?.info?.(game.i18n.localize("Notes.NotificationSelectTarget"));
            return;
          }
          if (b.classList.contains("dx3rd-btn--applied")) {
            b.classList.remove("dx3rd-btn--applied");
            message.unsetFlag(FLAG_SCOPE, "sheetDamageRollClicked").catch(() => {});
            return;
          }
          b.classList.add("dx3rd-btn--applied");
          message.setFlag(FLAG_SCOPE, "sheetDamageRollClicked", true).catch(() => {});
          Hooks.callAll("dx3rdAttackDamageRoll", message, {
            actorId: String(b?.dataset?.actorId ?? ""),
            attackKind: String(b?.dataset?.attackKind ?? "")
          });
        });
      }

      if (content?.querySelector(".dx3rd-sheet-roll__spell-invoke-btn")) {
        const $el = $(el);
        $el.off("click.dx3rdSheetSpellInvoke");
        $el.on("click.dx3rdSheetSpellInvoke", ".dx3rd-sheet-roll__spell-invoke-btn", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          const b = ev.currentTarget;
          dx3rdSelectTokenForChatActionActor(b?.dataset?.actorId, message);
          Hooks.callAll("dx3rdSpellInvokeFromChat", message, {
            actorId: String(b?.dataset?.actorId ?? ""),
            itemId: String(b?.dataset?.itemId ?? ""),
            targetActorIds: String(b?.dataset?.targetActorIds ?? "")
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean)
          });
        });
      }

      if (content?.querySelector(".dx3rd-sheet-roll__spell-disaster-btn")) {
        const $el = $(el);
        $el.off("click.dx3rdSheetSpellDisaster");
        $el.on("click.dx3rdSheetSpellDisaster", ".dx3rd-sheet-roll__spell-disaster-btn", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          const b = ev.currentTarget;
          if (b?.classList?.contains("dx3rd-btn--applied")) {
            b.classList.remove("dx3rd-btn--applied");
            message.unsetFlag(FLAG_SCOPE, "sheetSpellDisasterClicked").catch(() => {});
            return;
          }
          b?.classList?.add("dx3rd-btn--applied");
          message.setFlag(FLAG_SCOPE, "sheetSpellDisasterClicked", true).catch(() => {});
          if (typeof window.DX3rdSpellDisaster?.onSpellDisasterButton === "function") {
            window.DX3rdSpellDisaster.onSpellDisasterButton(message, b).catch(() => {
              b?.classList?.remove("dx3rd-btn--applied");
              message.unsetFlag(FLAG_SCOPE, "sheetSpellDisasterClicked").catch(() => {});
            });
          }
        });
      }

      if (content?.querySelector(".dx3rd-sheet-roll__item-judge-success-btn")) {
        const $el = $(el);
        $el.off("click.dx3rdSheetItemJudgeSuccess");
        $el.on("click.dx3rdSheetItemJudgeSuccess", ".dx3rd-sheet-roll__item-judge-success-btn", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          const b = ev.currentTarget;
          dx3rdSelectTokenForChatActionActor(b?.dataset?.actorId, message);
          if (b.classList.contains("dx3rd-judge-btn--success-applied")) {
            b.classList.remove("dx3rd-judge-btn--success-applied");
            message.unsetFlag(FLAG_SCOPE, "sheetItemJudgeClicked").catch(() => {});
            return;
          }
          b.classList.add("dx3rd-judge-btn--success-applied");
          message.setFlag(FLAG_SCOPE, "sheetItemJudgeClicked", "success").catch(() => {});
          Hooks.callAll("dx3rdItemJudgeSuccessFromChat", message, {
            actorId: String(b?.dataset?.actorId ?? ""),
            itemId: String(b?.dataset?.itemId ?? "")
          });
        });
      }

      if (content?.querySelector(".dx3rd-sheet-roll__item-judge-failure-btn")) {
        const $el = $(el);
        $el.off("click.dx3rdSheetItemJudgeFailure");
        $el.on("click.dx3rdSheetItemJudgeFailure", ".dx3rd-sheet-roll__item-judge-failure-btn", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          const b = ev.currentTarget;
          dx3rdSelectTokenForChatActionActor(b?.dataset?.actorId, message);
          if (b.classList.contains("dx3rd-judge-btn--failure-applied")) {
            b.classList.remove("dx3rd-judge-btn--failure-applied");
            message.unsetFlag(FLAG_SCOPE, "sheetItemJudgeClicked").catch(() => {});
            return;
          }
          b.classList.add("dx3rd-judge-btn--failure-applied");
          message.setFlag(FLAG_SCOPE, "sheetItemJudgeClicked", "failure").catch(() => {});
        });
      }

      if (content?.querySelector(".dx3rd-sheet-roll__damage-miss-btn")) {
        const $el = $(el);
        $el.off("click.dx3rdSheetDamageMiss");
        $el.on("click.dx3rdSheetDamageMiss", ".dx3rd-sheet-roll__damage-miss-btn", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          const b = ev.currentTarget;
          dx3rdSelectTokenForChatActionActor(b?.dataset?.actorId, message);
          if (b.classList.contains("dx3rd-btn--failed")) {
            b.classList.remove("dx3rd-btn--failed");
            message.unsetFlag(FLAG_SCOPE, "sheetDamageMissClicked").catch(() => {});
            return;
          }
          b.classList.add("dx3rd-btn--failed");
          message.setFlag(FLAG_SCOPE, "sheetDamageMissClicked", true).catch(() => {});
          Hooks.callAll("dx3rdAttackDamageMiss", message, {
            actorId: String(b?.dataset?.actorId ?? ""),
            attackKind: String(b?.dataset?.attackKind ?? "")
          });
        });
      }

      if (content?.querySelector(".dx3rd-sheet-roll__apply-damage-btn")) {
        const $el = $(el);
        $el.off("click.dx3rdSheetApplyDamage");
        $el.on("click.dx3rdSheetApplyDamage", ".dx3rd-sheet-roll__apply-damage-btn", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          const b = ev.currentTarget;
          dx3rdSelectTokenForChatActionActor(b?.dataset?.actorId, message);
          const targets = game.user?.targets;
          if (!targets || targets.size === 0) {
            ui.notifications?.info?.(game.i18n.localize("Notes.NotificationSelectTarget"));
            return;
          }
          if (b.classList.contains("dx3rd-btn--applied")) {
            b.classList.remove("dx3rd-btn--applied");
            message.unsetFlag(FLAG_SCOPE, "sheetApplyDamageClicked").catch(() => {});
            return;
          }
          b.classList.add("dx3rd-btn--applied");
          message.setFlag(FLAG_SCOPE, "sheetApplyDamageClicked", true).catch(() => {});
          Hooks.callAll("dx3rdApplyDamageFromChat", message, {
            actorId: String(b?.dataset?.actorId ?? "")
          });
        });
      }

      if (content?.querySelector(".dx3rd-sheet-roll__apply-heal-btn")) {
        const $el = $(el);
        $el.off("click.dx3rdSheetApplyHeal");
        $el.on("click.dx3rdSheetApplyHeal", ".dx3rd-sheet-roll__apply-heal-btn", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          const b = ev.currentTarget;
          dx3rdSelectTokenForChatActionActor(b?.dataset?.actorId, message);
          Hooks.callAll("dx3rdApplyHealFromChat", message, {
            actorId: String(b?.dataset?.actorId ?? "")
          });
        });
      }
    });

    Hooks.on("dx3rdRollTypeSelected", async (actor, payload) => {
      /** 콤보 멤버 즉시 타이밍 확장 루프용(소스가 콤보일 때만 채움). */
      let immediateMemberIds = [];
      /** 콤보 본체 즉시 확장용 id(`get`으로 재조회). */
      let immediateComboSourceId = "";
      /** 콤보 멤버의 자기 Roll-on-Apply를 합치기 위한 즉시 배치. */
      let immediateComboSelfRollBatchToken = "";
      if (!actor || !payload) return;
      const Utils = window.DX3rdActorUtils;
      if (!Utils?.dx3rdDiceInfoValuesForView) return;

      const kind = String(payload.kind ?? "").trim();
      const id = String(payload.id ?? "").trim();
      const rollType = String(payload.rollType ?? "major").trim();
      const difficultyRaw = String(payload.difficulty ?? "").trim();
      const adjustDice = Math.trunc(Number(payload.adjustDice)) || 0;
      const adjustCritical = Math.trunc(Number(payload.adjustCritical)) || 0;
      const adjustModify = Math.trunc(Number(payload.adjustModify)) || 0;
      const attackKindRaw = String(payload.attackKind ?? "").trim();
      const attackKind = attackKindRaw === "ranged" || attackKindRaw === "melee" ? attackKindRaw : "";
      const weaponItemId = String(payload.weaponItemId ?? "").trim();
      const sourceItemId = String(payload.sourceItemId ?? "").trim();
      // weaponItemIds: 복수 무기/비클 배열(weaponSlot). 비어 있으면 단일 weaponItemId 로 대체.
      const weaponItemIdsRaw = Array.isArray(payload.weaponItemIds) ? payload.weaponItemIds : [];
      const effectiveWeaponIds = weaponItemIdsRaw.length > 0
        ? weaponItemIdsRaw.map((id) => String(id ?? "").trim()).filter(Boolean)
        : weaponItemId ? [weaponItemId] : [];
      if (attackKind === "melee" || attackKind === "ranged") {
        const targets = game.user?.targets;
        if (!targets || targets.size === 0) {
          ui.notifications?.info?.(game.i18n.localize("Notes.NotificationSelectTarget"));
          return;
        }
      }
      if (!id || (kind !== "ability" && kind !== "skill")) return;

      // 폭주(-): 리액션 제한이 있는 타입만 chat-info (차단은 하지 않음)
      // 요청: "-" + 살육/투쟁/망상/공포/증오
      if (rollType === "reaction" && actor?.system?.conditions?.berserk?.active === true) {
        const t = String(actor?.system?.conditions?.berserk?.type ?? "-").trim().toLowerCase() || "-";
        const noReaction =
          t === "-" || t === "" || t === "slaughter" || t === "battlelust" || t === "delusion" || t === "fear" || t === "hatred";
        if (!noReaction) {
          // 다른 변이폭주는 리액션 제한 없음
          // (ex: 해방/기아/흡혈/파괴/가학/혐오/자학 등)
        } else {
        try {
          const info = window.DX3rdInfoChat;
          if (typeof info?.post === "function") {
            // 변이폭주 타입이면 "변이폭주: {유형}" 라벨로 출력
            let label;
            if (t === "-" || t === "") {
              label = game.i18n.localize("DX3rd.Conditions.Berserk");
            } else {
              const key =
                t === "release"
                  ? "DX3rd.Conditions.UrgeRelease"
                  : t === "hunger"
                    ? "DX3rd.Conditions.UrgeHunger"
                    : t === "bloodsucking"
                      ? "DX3rd.Conditions.UrgeBloodsucking"
                      : t === "slaughter"
                        ? "DX3rd.Conditions.UrgeSlaughter"
                        : t === "destruction"
                          ? "DX3rd.Conditions.UrgeDestruction"
                          : t === "tourture"
                            ? "DX3rd.Conditions.UrgeTourture"
                            : t === "distaste"
                              ? "DX3rd.Conditions.UrgeDistaste"
                              : t === "battlelust"
                                ? "DX3rd.Conditions.UrgeBattlelust"
                                : t === "delusion"
                                  ? "DX3rd.Conditions.UrgeDelusion"
                                  : t === "selfmutilation"
                                    ? "DX3rd.Conditions.UrgeSelfmutilation"
                                    : t === "fear"
                                      ? "DX3rd.Conditions.UrgeFear"
                                      : t === "hatred"
                                        ? "DX3rd.Conditions.UrgeHatred"
                                        : "";
              const urge = key ? game.i18n.localize(key) : t;
              label = game.i18n.format("DX3rd.Conditions.MutationBerserkLabelFormat", { urge });
            }
            await info.post(
              actor,
              foundry.utils.escapeHTML(game.i18n.format("DX3rd.Conditions.ChatBerserkNoReactionFormat", { label }))
            );
          }
        } catch (_e) {
          /* ignore */
        }
        }
      }

      const rb = actor.system?.attributes?.sheetRollBreakdown;
      if (!rb || typeof rb !== "object") return;

      const skillBaseAbilityIdRaw = String(payload.skillBaseAbilityId ?? "").trim();
      const skillBaseAbilityId = ["body", "sense", "mind", "social"].includes(skillBaseAbilityIdRaw)
        ? skillBaseAbilityIdRaw
        : "";

      let row =
        kind === "ability" ? rb.abilitiesById?.[id] : kind === "skill" ? rb.skillsByKey?.[id] : null;
      if (
        kind === "skill" &&
        skillBaseAbilityId &&
        typeof Utils.dx3rdSkillRollRowForAbilityBase === "function"
      ) {
        const alt = Utils.dx3rdSkillRollRowForAbilityBase(actor, id, skillBaseAbilityId);
        if (alt && typeof alt === "object") row = alt;
      }
      if (!row || typeof row !== "object") return;

      const view =
        rollType === "urge"
          ? "urge"
          : rollType === "fear"
            ? "fear"
            : rollType === "reaction" || rollType === "dodge"
              ? rollType
              : "major";

      const comboFixedAchievement = resolveComboFixedHitAchievement(actor, sourceItemId, attackKind);

      /** @type {boolean} */
      let sheetConditionFearApplied = false;
      /** @type {boolean} */
      let sheetUrgeDistasteAdjacentPenalty = false;
      /** @type {string} */
      let formula = "";

      if (comboFixedAchievement === null) {
        const isHitRoll = attackKind === "melee" || attackKind === "ranged" || attackKind === "spell";
        const vals =
          typeof Utils.dx3rdDiceInfoValuesForViewWithOptions === "function"
            ? Utils.dx3rdDiceInfoValuesForViewWithOptions(row, view, { includeHit: isHitRoll })
            : Utils.dx3rdDiceInfoValuesForView(row, view);

        let diceN = Math.max(0, Math.trunc(Number(vals.dice)));
        if (!Number.isFinite(diceN)) diceN = 0;
        diceN += adjustDice;

        // 공포 판정: `system.attributes.encroachment.dice`(침식 주사위 보너스)만큼 주사위를 차감한다.
        if (rollType === "fear") {
          const encDice = Math.max(0, Math.trunc(Number(actor.system?.attributes?.encroachment?.dice ?? 0) || 0));
          diceN = Math.max(1, diceN - encDice);
        }

        // 공포(의존): 장면 중 인접 인게이지에 "로이스 대상"이 없으면 모든 판정 주사위 -4.
        const depFn = window.DX3rdConditions?.isHorrorDependencePenaltyActive;
        if (typeof depFn === "function" && depFn(actor)) {
          // 의존 패널티는 "최소 1" 보장을 하지 않는다.
          diceN -= 4;
        }

        // 영구적 광기(편집증): 인접 토큰 중 비로이스 토큰이 있으면 주사위 -2 (최소 1 보정 없음)
        const paranoiaFn = window.DX3rdConditions?.isMadnessParanoiaPenaltyActive;
        if (typeof paranoiaFn === "function" && paranoiaFn(actor)) {
          diceN -= 2;
        }
        /** 일반 상태이상 〔공포〕 — 명중 주사위 −2 (최소 1), 대상 포함 시만 */
        const fearFn = window.DX3rdConditions?.isFearTargetIncludedInUserTargets;
        if (
          (attackKind === "melee" || attackKind === "ranged") &&
          typeof fearFn === "function" &&
          fearFn(actor)
        ) {
          diceN = Math.max(1, diceN - 2);
          sheetConditionFearApplied = true;
        }
        if (diceN <= 0) {
          ui.notifications?.warn?.(game.i18n.localize("Dialogs.RollTypeSelect.NoDice"));
          return;
        }

        const defaultCrit = game.settings.get("dx3rd-fvtt", "defaultCritical") || 10;
        let critN = Math.trunc(Number(vals.critical));
        if (!Number.isFinite(critN) || critN < 2) critN = defaultCrit;
        const critMinN = Math.trunc(Number(vals.critMin));
        if (Number.isFinite(critMinN) && critMinN >= 2) critN = Math.max(critN, critMinN);
        critN = Math.max(2, critN + adjustCritical);

        const addN = Math.trunc(Number(vals.add));
        // effectiveWeaponIds 의 모든 무기/비클 수정치 합산
        let weaponModifyBonus = 0;
        for (const wid of effectiveWeaponIds) {
          const wItem = actor.items.get(wid);
          if (wItem?.type === "weapon" && Utils.dx3rdWeaponAttackBonusesForRoll) {
            weaponModifyBonus += Utils.dx3rdWeaponAttackBonusesForRoll(actor, wItem).modifyToHit;
          } else if (wItem?.type === "vehicle") {
            const evalFn = Utils?.evalItemAddFormula;
            if (typeof evalFn === "function") {
              weaponModifyBonus += Math.trunc(Number(evalFn(actor, wItem, wItem.system?.modify)) || 0);
            }
          }
        }
        /** 변이 폭주【혐오】 — 인접 그리드에 다른 토큰이 있으면 modify −10 */
        const distasteFn = window.DX3rdConditions?.isUrgeDistasteAdjacentPenaltyActive;
        if (typeof distasteFn === "function" && distasteFn(actor)) {
          sheetUrgeDistasteAdjacentPenalty = true;
        }
        const addSafe =
          (Number.isFinite(addN) ? addN : 0) +
          adjustModify +
          weaponModifyBonus -
          (sheetUrgeDistasteAdjacentPenalty ? 10 : 0);
        const modPart =
          addSafe === 0 ? "" : addSafe > 0 ? `+${addSafe}` : `${addSafe}`;
        formula = `${diceN}dx${critN}${modPart}`;
      }

      // 무기·비클 확장: 공격/가드 침식·HP (`attackEncroach` / `attackHpCost` 등). 실패 시 롤·공격 횟수 소모 없음.
      // effectiveWeaponIds 의 모든 무기/비클에 대해 비용 처리.
      // 단, 콤보·파워·사이오닉이 공격 주체(sourceItemId 있음)이면 무기 독립 공격 비용은 건너뜀
      // (소스 아이템 비용에 무기 공격 비용이 합산돼 있어 이중 청구 방지).
      const _skipWeaponAttackCost = !!sourceItemId;
      if (!_skipWeaponAttackCost && effectiveWeaponIds.length > 0 && typeof Utils.dx3rdApplyItemCost === "function") {
          let wMode = null;
          if (attackKind === "melee" || attackKind === "ranged") wMode = "attack";
          else if (rollType === "reaction") wMode = "guard";
          if (wMode) {
          for (const wid of effectiveWeaponIds) {
            const wItem = actor.items?.get?.(wid);
            if (!wItem || (wItem.type !== "weapon" && wItem.type !== "vehicle")) continue;
            try {
              const costRes = await Utils.dx3rdApplyItemCost(actor, wItem, { mode: wMode });
              if (costRes?.ok === false) return;
              if (costRes?.ok && typeof Utils.dx3rdPostItemUseExtensionInfoChats === "function") {
                await Utils.dx3rdPostItemUseExtensionInfoChats(actor, wItem, costRes);
              }
            } catch (e) {
              console.warn("dx3rd-fvtt | weapon/vehicle attack extension costs failed", e);
              return;
            }
          }
        }
      }

      // 무기·비클 공격 횟수 추적: 비용 처리 후, 판정 굴림 직전에 1회 소모 → `attackState` +1
      for (const wid of effectiveWeaponIds) {
        try {
          const wItem = actor.items?.get?.(wid);
          if (wItem?.type === "weapon" || wItem?.type === "vehicle") {
            const u = wItem.system?.used;
            const r = u && typeof u === "object" ? String(u.attackReset ?? "").trim() : "";
            const tracked = r !== "" && r !== "-";
            if (tracked) {
              const cur = Math.max(0, Math.trunc(Number(u.attackState ?? 0) || 0));
              await wItem.update({ "system.used.attackState": cur + 1 });
            }
          }
        } catch (e) {
          console.warn("dx3rd-fvtt | weapon/vehicle attackState increment failed", e);
        }
      }

      let judgmentLabel;
      if (comboFixedAchievement !== null) {
        judgmentLabel = buildSheetJudgmentLabel(
          kind,
          id,
          row,
          view,
          difficultyRaw,
          attackKind,
          actor,
          weaponItemId,
          sourceItemId
        );
        judgmentLabel = `${judgmentLabel}\n${game.i18n.format("DX3rd.Combo.FixedHitLine", {
          n: comboFixedAchievement
        })}`;
      } else {
        judgmentLabel = buildSheetJudgmentLabel(
          kind,
          id,
          row,
          view,
          difficultyRaw,
          attackKind,
          actor,
          weaponItemId,
          sourceItemId
        );
        if (sheetUrgeDistasteAdjacentPenalty) {
          judgmentLabel = `${judgmentLabel}\n${game.i18n.localize("DX3rd.Conditions.UrgeDistasteModifyNotice")}`;
        }
      }
      /** 은밀 — 무기·공격 타입 명중 판정 시 타겟별 고지(SSOT: 대상 액터 `conditions.stealth`) */
      const stealthRowsForLabel =
        (attackKind === "melee" || attackKind === "ranged") &&
        typeof window.DX3rdConditions?.collectStealthTargetsFromUserTargets === "function"
          ? window.DX3rdConditions.collectStealthTargetsFromUserTargets()
          : [];
      if (stealthRowsForLabel.length) {
        for (const st of stealthRowsForLabel) {
          judgmentLabel = `${judgmentLabel}\n${game.i18n.format("DX3rd.Conditions.StealthTargetNoticeLine", {
            name: String(st.name ?? "").trim() || "?"
          })}`;
        }
      }
      const difficultyNum = parseDifficultyAsNumber(difficultyRaw);

      // 콤보/이펙트/사이오닉: 침식·HP 비용 및 인포 채팅을 먼저 처리한 뒤 판정 롤 메시지를 출력한다.
      if (sourceItemId && typeof Utils?.dx3rdApplyItemCost === "function") {
        try {
          const sourceItem = actor.items?.get?.(sourceItemId);
          if (
            sourceItem &&
            (sourceItem.type === "combo" || sourceItem.type === "power" || sourceItem.type === "psionic")
          ) {
            const costRes = await Utils.dx3rdApplyItemCost(actor, sourceItem, { postInfoChat: true });
            if (costRes?.ok === false) return;

            // 콤보: 멤버 파워 used.state +1(사용 횟수 소비) + active.state(no-rollと同様)
            if (sourceItem.type === "combo") {
              immediateComboSelfRollBatchToken =
                window.DX3rdActorUtils?.beginComboSelfRollSnapshotBatch?.(sourceItem, "immediate") ?? "";
              const C = window.DX3rdComboUtils;
              if (C?.getComboMemberPowerIds) {
                const memberIds = C.getComboMemberPowerIds(sourceItem);
                /** @type {string[]} 새로 활성화(self)된 즉시 타이밍 파워 이름(escapeHTML 완료) */
                const activatedImmediatePowerNames = [];
                /** @type {string[]} 롤 이후 확장 처리가 필요한 즉시 타이밍 멤버 파워 ID */
                immediateMemberIds = [];
                immediateComboSourceId = "";
                for (const pid of memberIds) {
                  const p = actor.items?.get?.(pid);
                  if (!p || p.type !== "power") continue;
                  try {
                    const tracksUse =
                      typeof window.DX3rdItemUtils?.itemUsedResetTracksUses === "function"
                        ? window.DX3rdItemUtils.itemUsedResetTracksUses(p.system?.used?.reset)
                        : (() => {
                            const r = String(p.system?.used?.reset ?? "").trim();
                            return r !== "" && r !== "-";
                          })();
                    const prev = Math.trunc(Number(p.system?.used?.state ?? 0) || 0);
                    /** @type {Record<string, unknown>} */
                    const patch = {};
                    if (tracksUse) patch["system.used.state"] = prev + 1;
                    const rt =
                      typeof window.DX3rdItemUtils?.itemEffectRunTimingForRules === "function"
                        ? window.DX3rdItemUtils.itemEffectRunTimingForRules(p)
                        : String(p.system?.runTiming ?? "").trim();
                    const disable = String(p.system?.disable ?? "").trim();
                    const broken = p.system?.broken === true;
                    const willActivate =
                      !broken && rt === "immediate" && disable !== "" && p.system?.active?.state !== true;
                    if (willActivate) {
                      patch["system.active.state"] = true;
                      const rawName = String(p.name ?? "");
                      const cut = rawName.split("|")[0]?.trim() || rawName.trim();
                      activatedImmediatePowerNames.push(foundry.utils.escapeHTML(cut || rawName));
                    }
                    if (Object.keys(patch).length > 0) {
                      await p.update(patch);
                    }
                    if (willActivate && typeof window.DX3rdActorUtils?.refreshSelfRollSnapshotApplied === "function") {
                      await window.DX3rdActorUtils.refreshSelfRollSnapshotApplied(p);
                    }
                    // 즉시 타이밍 멤버 파워: 확장·대상 전달은 롤 메시지 출력 이후에 처리 (채팅 순서 일관성)
                    if (!broken && rt === "immediate") {
                      immediateMemberIds.push(pid);
                    }
                  } catch (e) {
                    console.warn("dx3rd-fvtt | combo member power used.state increment failed", e);
                  }
                }
                try {
                  const cs = sourceItem.system ?? {};
                  const cRt =
                    typeof window.DX3rdItemUtils?.itemEffectRunTimingForRules === "function"
                      ? window.DX3rdItemUtils.itemEffectRunTimingForRules(sourceItem)
                      : String(cs.runTiming ?? "").trim();
                  const cDisable = String(cs.disable ?? "").trim();
                  const cBroken = cs.broken === true;
                  if (!cBroken && cRt === "immediate" && cDisable !== "" && cs.active?.state !== true) {
                    await sourceItem.update({ "system.active.state": true });
                    if (typeof window.DX3rdActorUtils?.refreshSelfRollSnapshotApplied === "function") {
                      await window.DX3rdActorUtils.refreshSelfRollSnapshotApplied(sourceItem);
                    }
                  }
                  if (!cBroken && cRt === "immediate") immediateComboSourceId = sourceItem.id;
                } catch (e) {
                  console.warn("dx3rd-fvtt | combo source immediate active update failed", e);
                }
                // afterDamage 타이밍 콤보 멤버 파워 처리를 위해 현재 사용 중인 콤보 ID를 임시 추적
                window._dx3rdCurrentAttackComboId = window._dx3rdCurrentAttackComboId || {};
                window._dx3rdCurrentAttackComboId[actor.id] = sourceItem.id;
              }
            }
          }
        } catch (e) {
          console.warn("dx3rd-fvtt | item use encroachment cost apply failed", e);
        }
      }

      try {
        /** @type {"success" | "failure" | undefined} */
        let sheetJudgmentOutcome;
        /** @type {number | null} */
        let sheetAttackAchievement;
        let totalNum;

        // 비공격 콤보/파워/사이오닉: 판정 성공·실패 버튼으로 afterSuccess를 트리거하기 위한 플래그
        const srcItemForJudge = sourceItemId ? actor.items?.get?.(sourceItemId) : null;
        const isNonAttackItemJudge =
          !attackKind &&
          srcItemForJudge &&
          (srcItemForJudge.type === "combo" ||
            srcItemForJudge.type === "power" ||
            srcItemForJudge.type === "psionic");

        if (comboFixedAchievement !== null) {
          totalNum = comboFixedAchievement;
          sheetAttackAchievement = totalNum;
          if (difficultyNum !== null && Number.isFinite(totalNum)) {
            sheetJudgmentOutcome = totalNum >= difficultyNum ? "success" : "failure";
          }
          await ChatMessage.create({
            user: game.user.id,
            speaker: { ...ChatMessage.getSpeaker({ actor }), token: null },
            content: `<div class="dx3rd-info"><span class="dx3rd-info__text"></span></div>`,
            style: CONST.CHAT_MESSAGE_STYLES.IC,
            flags: {
              [FLAG_SCOPE]: {
                sheetJudgmentLabel: judgmentLabel,
                ...(sheetJudgmentOutcome ? { sheetJudgmentOutcome } : {}),
                sheetJudgmentOutcomeLine: "first",
                sheetPseudoRollTotal: totalNum,
                ...(attackKind ? { sheetAttackKind: attackKind } : {}),
                ...(sheetConditionFearApplied ? { sheetConditionFearApplied: true } : {}),
                ...(sheetUrgeDistasteAdjacentPenalty ? { sheetUrgeDistasteAdjacentPenalty: true } : {}),
                ...(stealthRowsForLabel.length
                  ? { sheetStealthTargetIds: stealthRowsForLabel.map((r) => r.id) }
                  : {}),
                sheetRollKind: kind,
                sheetRollTargetId: id,
                sheetAttackAchievement: totalNum,
                ...(sourceItemId ? { sheetSourceItemId: sourceItemId } : {}),
                ...(isNonAttackItemJudge
                  ? { sheetItemJudge: { actorId: actor.id, itemId: sourceItemId } }
                  : {}),
                ...(effectiveWeaponIds.length > 0
                  ? {
                      sheetWeaponItemId: effectiveWeaponIds[0],
                      ...(effectiveWeaponIds.length > 1 ? { sheetWeaponItemIds: effectiveWeaponIds } : {})
                    }
                  : weaponItemId ? { sheetWeaponItemId: weaponItemId } : {})
              }
            }
          });
        } else {
          const roll = await Roll.create(formula).evaluate();
          const rawTotal = roll.total;
          totalNum = typeof rawTotal === "number" ? rawTotal : Number(rawTotal);
          if (difficultyNum !== null && Number.isFinite(totalNum)) {
            sheetJudgmentOutcome = totalNum >= difficultyNum ? "success" : "failure";
          }
          sheetAttackAchievement = Number.isFinite(totalNum) ? totalNum : null;

          await roll.toMessage({
            speaker: { ...ChatMessage.getSpeaker({ actor }), token: null },
            flavor: "",
            flags: {
              [FLAG_SCOPE]: {
                sheetJudgmentLabel: judgmentLabel,
                ...(sheetJudgmentOutcome ? { sheetJudgmentOutcome } : {}),
                ...(attackKind ? { sheetAttackKind: attackKind } : {}),
                ...(sheetConditionFearApplied ? { sheetConditionFearApplied: true } : {}),
                ...(sheetUrgeDistasteAdjacentPenalty ? { sheetUrgeDistasteAdjacentPenalty: true } : {}),
                ...(stealthRowsForLabel.length
                  ? { sheetStealthTargetIds: stealthRowsForLabel.map((r) => r.id) }
                  : {}),
                sheetRollKind: kind,
                sheetRollTargetId: id,
                ...(sheetAttackAchievement !== null ? { sheetAttackAchievement } : {}),
                ...(sourceItemId ? { sheetSourceItemId: sourceItemId } : {}),
                ...(isNonAttackItemJudge
                  ? { sheetItemJudge: { actorId: actor.id, itemId: sourceItemId } }
                  : {}),
                ...(effectiveWeaponIds.length > 0
                  ? {
                      sheetWeaponItemId: effectiveWeaponIds[0],
                      ...(effectiveWeaponIds.length > 1 ? { sheetWeaponItemIds: effectiveWeaponIds } : {})
                    }
                  : weaponItemId ? { sheetWeaponItemId: weaponItemId } : {}),
                ...dsSpellDisasterFlagsFromRoll(roll)
              }
            }
          });
        }

        if (
          (attackKind === "melee" || attackKind === "ranged") &&
          sheetAttackAchievement !== null &&
          Number.isFinite(totalNum)
        ) {
          try {
            await postNpcDodgeCompareAfterAttackRoll(sheetAttackAchievement);
          } catch (e) {
            console.warn("dx3rd-fvtt | NPC dodge compare after attack roll failed", e);
          }
        }

        await runSheetRollDisableHookForActor(actor, rollType);

        if (comboFixedAchievement !== null && rollType === "major") {
          const Hmajor = window.DX3rdDisableHooks;
          if (typeof Hmajor?.runForActor === "function") {
            try {
              await Hmajor.runForActor(actor, "afterMajor");
            } catch (majErr) {
              console.warn("dx3rd-fvtt | afterMajor disable hook (combo fixed hit) failed", majErr);
            }
          }
        }

        // 콤보 targetApplied는 콤보 본체+멤버를 같은 적용 시점에서 한 번에 병합한다.
        const immediateBatchComboItem = sourceItemId ? actor.items?.get?.(sourceItemId) : null;
        const immediateComboTargetBatchToken =
          immediateBatchComboItem?.type === "combo"
            ? window.DX3rdTargetApplied?.beginComboTargetAppliedBatch?.(immediateBatchComboItem, "immediate") ?? ""
            : "";

        // 콤보/이펙트/사이오닉 소스: 즉시 확장 — 멤버 파워 루프와 동일 순서, 매크로는 맨 마지막
        if (sourceItemId) {
          const src = actor.items?.get?.(sourceItemId);
          if (src && (src.type === "combo" || src.type === "power" || src.type === "psionic")) {
            try {
              if (typeof window.DX3rdExtensionHpDamage?.postRowsForItem === "function") {
                await window.DX3rdExtensionHpDamage.postRowsForItem(actor, src, "immediate");
                if (typeof window.DX3rdExtensionHpDamage?.postHealRowsForItem === "function") {
                  await window.DX3rdExtensionHpDamage.postHealRowsForItem(actor, src, "immediate");
                }
                if (typeof window.DX3rdExtensionHpDamage?.enqueueAfterMainProcessForItem === "function") {
                  await window.DX3rdExtensionHpDamage.enqueueAfterMainProcessForItem(actor, src);
                }
              }
              if (typeof window.DX3rdExtensionCondition?.applyConditionRowsForItem === "function") {
                await window.DX3rdExtensionCondition.applyConditionRowsForItem(actor, src, "immediate");
              }
              if (typeof window.DX3rdExtensionCreateWeapon?.applyRowsForItem === "function") {
                await window.DX3rdExtensionCreateWeapon.applyRowsForItem(actor, src);
              }
              if (typeof window.DX3rdExtensionCreateProtect?.applyRowsForItem === "function") {
                await window.DX3rdExtensionCreateProtect.applyRowsForItem(actor, src);
              }
              if (typeof window.DX3rdExtensionCreateVehicle?.applyRowsForItem === "function") {
                await window.DX3rdExtensionCreateVehicle.applyRowsForItem(actor, src);
              }
              if (typeof window.DX3rdExtensionUpdateWeapon?.applyRowsForItem === "function") {
                await window.DX3rdExtensionUpdateWeapon.applyRowsForItem(actor, src);
              }
              if (typeof window.DX3rdExtensionUpdateProtect?.applyRowsForItem === "function") {
                await window.DX3rdExtensionUpdateProtect.applyRowsForItem(actor, src);
              }
              if (typeof window.DX3rdExtensionUpdateVehicle?.applyRowsForItem === "function") {
                await window.DX3rdExtensionUpdateVehicle.applyRowsForItem(actor, src);
              }
            } catch (extSrc) {
              console.warn("dx3rd-fvtt | sheet roll source(immediate) extension failed", extSrc);
            }
            if (src.system?.targetApplied?.check === true) {
              try {
                const taTargets = [...(game.user?.targets ?? [])].map((t) => t?.actor).filter(Boolean);
                if (taTargets.length) {
                  const taFn = window.DX3rdTargetApplied?.requestCreateAppliedItemsForTargets;
                  if (typeof taFn === "function") {
                    const fresh = actor.items.get(src.id);
                    if (fresh) {
                      const delivered = await taFn(fresh, taTargets);
                      if (delivered) {
                        const sc = window.DX3rdSystemChat;
                        if (sc?.post && typeof sc.post === "function") {
                          const scFmt = sc.formatItemEffectRecipientNamesHtml;
                          const rawName = String(src.name ?? "");
                          const iName = foundry.utils.escapeHTML(
                            (rawName.split("|")[0]?.trim() || rawName.trim()) || ""
                          );
                          const iKindKey =
                            src.type === "combo"
                              ? "DX3rd.Items.Combo"
                              : src.type === "psionic"
                                ? "DX3rd.Items.Psionic"
                                : "DX3rd.Items.Power";
                          const iKind = foundry.utils.escapeHTML(game.i18n.localize(iKindKey));
                          const tHtml =
                            typeof scFmt === "function"
                              ? scFmt(actor, false, taTargets)
                              : taTargets.map((t) => foundry.utils.escapeHTML(String(t?.name ?? ""))).join(", ");
                          const portraitActor = taTargets[0] ?? actor;
                          await sc.post(
                            game.i18n.format("Chat.ItemEffectAppliedSystemBook", {
                              actor: tHtml,
                              kind: iKind,
                              item: iName
                            }),
                            { actor: portraitActor }
                          );
                        }
                      }
                    }
                  }
                }
              } catch (taSrc) {
                console.warn("dx3rd-fvtt | sheet roll source(immediate) targetApplied failed", taSrc);
              }
            }
            try {
              if (window.DX3rdItemMacros?.runForItem) {
                const srcFresh = actor.items?.get?.(src.id) ?? src;
                await window.DX3rdItemMacros.runForItem(actor, srcFresh, "immediate");
              }
            } catch (e) {
              console.warn("dx3rd-fvtt | item macro (immediate, sheet roll source) failed", e);
            }
          }
        }

        // 콤보 본체·멤버 즉시(immediate) 확장 + 대상 전달 — 롤 메시지 출력 이후 (채팅 순서 일관성)
        /** @param {foundry.documents.Item} itemDoc */
        const dx3rdApplyImmediateExtensionsForSheetRollItem = async (itemDoc, extWarnLabel, macroWarnLabel) => {
          if (!itemDoc) return;
          try {
            if (typeof window.DX3rdExtensionHpDamage?.postRowsForItem === "function") {
              await window.DX3rdExtensionHpDamage.postRowsForItem(actor, itemDoc, "immediate");
              if (typeof window.DX3rdExtensionHpDamage?.postHealRowsForItem === "function") {
                await window.DX3rdExtensionHpDamage.postHealRowsForItem(actor, itemDoc, "immediate");
              }
              if (typeof window.DX3rdExtensionHpDamage?.enqueueAfterMainProcessForItem === "function") {
                await window.DX3rdExtensionHpDamage.enqueueAfterMainProcessForItem(actor, itemDoc);
              }
            }
            if (typeof window.DX3rdExtensionCondition?.applyConditionRowsForItem === "function") {
              await window.DX3rdExtensionCondition.applyConditionRowsForItem(actor, itemDoc, "immediate");
            }
            if (typeof window.DX3rdExtensionCreateWeapon?.applyRowsForItem === "function") {
              await window.DX3rdExtensionCreateWeapon.applyRowsForItem(actor, itemDoc);
            }
            if (typeof window.DX3rdExtensionCreateProtect?.applyRowsForItem === "function") {
              await window.DX3rdExtensionCreateProtect.applyRowsForItem(actor, itemDoc);
            }
            if (typeof window.DX3rdExtensionCreateVehicle?.applyRowsForItem === "function") {
              await window.DX3rdExtensionCreateVehicle.applyRowsForItem(actor, itemDoc);
            }
            if (typeof window.DX3rdExtensionUpdateWeapon?.applyRowsForItem === "function") {
              await window.DX3rdExtensionUpdateWeapon.applyRowsForItem(actor, itemDoc);
            }
            if (typeof window.DX3rdExtensionUpdateProtect?.applyRowsForItem === "function") {
              await window.DX3rdExtensionUpdateProtect.applyRowsForItem(actor, itemDoc);
            }
            if (typeof window.DX3rdExtensionUpdateVehicle?.applyRowsForItem === "function") {
              await window.DX3rdExtensionUpdateVehicle.applyRowsForItem(actor, itemDoc);
            }
          } catch (extE) {
            console.warn(`dx3rd-fvtt | ${extWarnLabel} extension failed`, extE);
          }
          if (itemDoc.system?.targetApplied?.check === true) {
            try {
              const taTargets = [...(game.user?.targets ?? [])].map((t) => t?.actor).filter(Boolean);
              if (taTargets.length) {
                const taFn = window.DX3rdTargetApplied?.requestCreateAppliedItemsForTargets;
                if (typeof taFn === "function") {
                  const fresh = actor.items.get(itemDoc.id);
                  if (fresh) {
                    const delivered = await taFn(fresh, taTargets);
                    if (delivered) {
                      const sc = window.DX3rdSystemChat;
                      if (sc?.post && typeof sc.post === "function") {
                        const scFmt = sc.formatItemEffectRecipientNamesHtml;
                        const pName = foundry.utils.escapeHTML(
                          (String(itemDoc.name ?? "").split("|")[0]?.trim() || String(itemDoc.name ?? "").trim()) || ""
                        );
                        const kindKey =
                          itemDoc.type === "combo" ? "DX3rd.Items.Combo" : "DX3rd.Items.Power";
                        const pKind = foundry.utils.escapeHTML(game.i18n.localize(kindKey));
                        const tHtml =
                          typeof scFmt === "function"
                            ? scFmt(actor, false, taTargets)
                            : taTargets.map((t) => foundry.utils.escapeHTML(String(t?.name ?? ""))).join(", ");
                        const portraitActor = taTargets[0] ?? actor;
                        await sc.post(
                          game.i18n.format("Chat.ItemEffectAppliedSystemBook", { actor: tHtml, kind: pKind, item: pName }),
                          { actor: portraitActor }
                        );
                      }
                    }
                  }
                }
              }
            } catch (taE) {
              console.warn(`dx3rd-fvtt | ${extWarnLabel} targetApplied failed`, taE);
            }
          }
          try {
            if (window.DX3rdItemMacros?.runForItem) {
              const pFresh = actor.items?.get?.(itemDoc.id) ?? itemDoc;
              await window.DX3rdItemMacros.runForItem(actor, pFresh, "immediate");
            }
          } catch (mE) {
            console.warn(`dx3rd-fvtt | item macro (immediate, ${macroWarnLabel}) failed`, mE);
          }
        };
        if (immediateComboSourceId) {
          const cItem = actor.items?.get?.(immediateComboSourceId);
          if (cItem?.type === "combo") {
            await dx3rdApplyImmediateExtensionsForSheetRollItem(
              cItem,
              "combo source(immediate)",
              "combo source"
            );
          }
        }
        if (immediateMemberIds.length > 0) {
          for (const pid of immediateMemberIds) {
            const p = actor.items?.get?.(pid);
            if (!p || p.type !== "power") continue;
            await dx3rdApplyImmediateExtensionsForSheetRollItem(
              p,
              "combo member power(immediate)",
              "combo member"
            );
          }
        }
        if (immediateComboTargetBatchToken) {
          try {
            await window.DX3rdTargetApplied?.flushComboTargetAppliedBatch?.(immediateComboTargetBatchToken);
          } catch (e) {
            console.warn("dx3rd-fvtt | combo immediate merged targetApplied failed", e);
          }
        }
        if (immediateComboSelfRollBatchToken) {
          try {
            await window.DX3rdActorUtils?.flushComboSelfRollSnapshotBatch?.(immediateComboSelfRollBatchToken);
          } catch (e) {
            console.warn("dx3rd-fvtt | combo immediate merged roll-on-apply failed", e);
          }
          immediateComboSelfRollBatchToken = "";
        }

        // 비공격 타입(attackKind 없음)은 채팅 버튼 클릭으로 afterSuccess를 트리거하므로 자동 실행 제외
        if (
          sheetJudgmentOutcome === "success" &&
          sourceItemId &&
          attackKind &&
          typeof window.DX3rdExtensionHpDamage?.postRowsForItem === "function"
        ) {
          try {
            const si = actor.items?.get?.(sourceItemId);
            if (
              si &&
              (si.type === "combo" || si.type === "power" || si.type === "psionic")
            ) {
              await window.DX3rdExtensionHpDamage.postRowsForItem(actor, si, "afterSuccess");
              if (typeof window.DX3rdExtensionHpDamage?.postHealRowsForItem === "function") {
                await window.DX3rdExtensionHpDamage.postHealRowsForItem(actor, si, "afterSuccess");
              }
              if (typeof window.DX3rdExtensionCondition?.applyConditionRowsForItem === "function") {
                await window.DX3rdExtensionCondition.applyConditionRowsForItem(actor, si, "afterSuccess");
              }
              try {
                if (window.DX3rdItemMacros?.runForItem) {
                  const si2 = actor.items?.get?.(si.id) ?? si;
                  await window.DX3rdItemMacros.runForItem(actor, si2, "afterSuccess");
                }
              } catch (siM) {
                console.warn("dx3rd-fvtt | item macro (afterSuccess, attack success, source) failed", siM);
              }
              // 콤보: 멤버 파워도 afterSuccess 확장 실행
              if (si.type === "combo") {
                const C = window.DX3rdComboUtils;
                if (C?.getComboMemberPowerIds) {
                  for (const pid of C.getComboMemberPowerIds(si)) {
                    const mp = actor.items?.get?.(pid);
                    if (!mp || mp.type !== "power") continue;
                    try {
                      await window.DX3rdExtensionHpDamage.postRowsForItem(actor, mp, "afterSuccess");
                      if (typeof window.DX3rdExtensionHpDamage?.postHealRowsForItem === "function") {
                        await window.DX3rdExtensionHpDamage.postHealRowsForItem(actor, mp, "afterSuccess");
                      }
                      if (typeof window.DX3rdExtensionCondition?.applyConditionRowsForItem === "function") {
                        await window.DX3rdExtensionCondition.applyConditionRowsForItem(actor, mp, "afterSuccess");
                      }
                    } catch (mpE) {
                      console.warn("dx3rd-fvtt | combo member power(afterSuccess) extension failed", mpE);
                    }
                    try {
                      if (window.DX3rdItemMacros?.runForItem) {
                        const mpF = actor.items?.get?.(mp.id) ?? mp;
                        await window.DX3rdItemMacros.runForItem(actor, mpF, "afterSuccess");
                      }
                    } catch (mMacroE) {
                      console.warn("dx3rd-fvtt | item macro (afterSuccess, attack success, member) failed", mMacroE);
                    }
                  }
                }
              }

              // afterSuccess: targetApplied 대상 전달 (공격 롤 자동 성공 경로)
              const afterSuccessComboBatchToken =
                si.type === "combo"
                  ? window.DX3rdTargetApplied?.beginComboTargetAppliedBatch?.(si, "afterSuccess") ?? ""
                  : "";
              try {
                const taTargets = [...(game.user?.targets ?? [])].map((t) => t?.actor).filter(Boolean);
                if (taTargets.length) {
                  const taFn = window.DX3rdTargetApplied?.requestCreateAppliedItemsForTargets;
                  if (typeof taFn === "function") {
                    const siRt =
                      typeof window.DX3rdItemUtils?.itemEffectRunTimingForRules === "function"
                        ? window.DX3rdItemUtils.itemEffectRunTimingForRules(si)
                        : String(si.system?.runTiming ?? "").trim();
                    if (siRt === "afterSuccess" && si.system?.targetApplied?.check === true) {
                      const delivered = await taFn(si, taTargets);
                      if (delivered) {
                        const sc = window.DX3rdSystemChat;
                        if (sc?.post && typeof sc.post === "function") {
                          const scFmt = sc.formatItemEffectRecipientNamesHtml;
                          const iName = foundry.utils.escapeHTML(
                            (String(si.name ?? "").split("|")[0]?.trim() || String(si.name ?? "").trim()) || ""
                          );
                          const iKindKey =
                            si.type === "combo" ? "DX3rd.Items.Combo"
                            : si.type === "psionic" ? "DX3rd.Items.Psionic"
                            : "DX3rd.Items.Power";
                          const iKind = foundry.utils.escapeHTML(game.i18n.localize(iKindKey));
                          const tHtml =
                            typeof scFmt === "function"
                              ? scFmt(actor, false, taTargets)
                              : taTargets.map((t) => foundry.utils.escapeHTML(String(t?.name ?? ""))).join(", ");
                          await sc.post(
                            game.i18n.format("Chat.ItemEffectAppliedSystemBook", { actor: tHtml, kind: iKind, item: iName }),
                            { actor: taTargets[0] ?? actor }
                          );
                        }
                      }
                    }
                    // 콤보: afterSuccess 타이밍 멤버 파워의 targetApplied
                    if (si.type === "combo") {
                      const C = window.DX3rdComboUtils;
                      if (C?.getComboMemberPowerIds) {
                        for (const pid of C.getComboMemberPowerIds(si)) {
                          const mp = actor.items?.get?.(pid);
                          if (!mp || mp.type !== "power") continue;
                          const mpRt =
                            typeof window.DX3rdItemUtils?.itemEffectRunTimingForRules === "function"
                              ? window.DX3rdItemUtils.itemEffectRunTimingForRules(mp)
                              : String(mp.system?.runTiming ?? "").trim();
                          if (mpRt !== "afterSuccess") continue;
                          if (mp.system?.targetApplied?.check !== true) continue;
                          try {
                            const delivered = await taFn(mp, taTargets);
                            if (delivered) {
                              const sc = window.DX3rdSystemChat;
                              if (sc?.post && typeof sc.post === "function") {
                                const scFmt = sc.formatItemEffectRecipientNamesHtml;
                                const mpName = foundry.utils.escapeHTML(
                                  (String(mp.name ?? "").split("|")[0]?.trim() || String(mp.name ?? "").trim()) || ""
                                );
                                const mpKind = foundry.utils.escapeHTML(game.i18n.localize("DX3rd.Items.Power"));
                                const tHtml =
                                  typeof scFmt === "function"
                                    ? scFmt(actor, false, taTargets)
                                    : taTargets.map((t) => foundry.utils.escapeHTML(String(t?.name ?? ""))).join(", ");
                                await sc.post(
                                  game.i18n.format("Chat.ItemEffectAppliedSystemBook", { actor: tHtml, kind: mpKind, item: mpName }),
                                  { actor: taTargets[0] ?? actor }
                                );
                              }
                            }
                          } catch (mpTaE) {
                            console.warn("dx3rd-fvtt | combo member power(afterSuccess) targetApplied failed", mpTaE);
                          }
                        }
                      }
                    }
                  }
                }
              } catch (taE) {
                console.warn("dx3rd-fvtt | afterSuccess (attack roll) targetApplied failed", taE);
              }
              if (afterSuccessComboBatchToken) {
                try {
                  await window.DX3rdTargetApplied?.flushComboTargetAppliedBatch?.(afterSuccessComboBatchToken);
                } catch (e) {
                  console.warn("dx3rd-fvtt | combo afterSuccess merged targetApplied failed", e);
                }
              }
            }
          } catch (e) {
            console.warn("dx3rd-fvtt | extension HP damage (afterSuccess, skill item) failed", e);
          }
        }
      } catch (err) {
        const msg = err && typeof err === "object" && "message" in err ? err.message : String(err);
        ui.notifications?.error?.(msg);
        console.error(err);
      }
    });

    // 채팅 "판정 성공" 버튼 처리: 비공격 콤보·파워·사이오닉의 afterSuccess 트리거
    Hooks.on("dx3rdItemJudgeSuccessFromChat", async (message, payload) => {
      try {
        const actorId = String(payload?.actorId ?? "").trim();
        const itemId = String(payload?.itemId ?? "").trim();
        if (!actorId || !itemId) return;

        const actor = game.actors?.get?.(actorId) ?? null;
        if (!actor) return;
        if (!actor.isOwner && !game.user.isGM) return;
        const item = actor.items?.get?.(itemId) ?? null;
        if (!item || !["combo", "power", "psionic"].includes(item.type)) return;

        if (typeof window.DX3rdExtensionHpDamage?.postRowsForItem === "function") {
          try {
            await window.DX3rdExtensionHpDamage.postRowsForItem(actor, item, "afterSuccess");
            if (typeof window.DX3rdExtensionHpDamage?.postHealRowsForItem === "function") {
              await window.DX3rdExtensionHpDamage.postHealRowsForItem(actor, item, "afterSuccess");
            }
            if (typeof window.DX3rdExtensionCondition?.applyConditionRowsForItem === "function") {
              await window.DX3rdExtensionCondition.applyConditionRowsForItem(actor, item, "afterSuccess");
            }
            try {
              if (window.DX3rdItemMacros?.runForItem) {
                const it2 = actor.items?.get?.(item.id) ?? item;
                await window.DX3rdItemMacros.runForItem(actor, it2, "afterSuccess");
              }
            } catch (mIt) {
              console.warn("dx3rd-fvtt | item macro (afterSuccess, judge btn, source) failed", mIt);
            }
            // 콤보: 멤버 파워도 afterSuccess 확장 실행
            if (item.type === "combo") {
              const C = window.DX3rdComboUtils;
              if (C?.getComboMemberPowerIds) {
                for (const pid of C.getComboMemberPowerIds(item)) {
                  const mp = actor.items?.get?.(pid);
                  if (!mp || mp.type !== "power") continue;
                  try {
                    await window.DX3rdExtensionHpDamage.postRowsForItem(actor, mp, "afterSuccess");
                    if (typeof window.DX3rdExtensionHpDamage?.postHealRowsForItem === "function") {
                      await window.DX3rdExtensionHpDamage.postHealRowsForItem(actor, mp, "afterSuccess");
                    }
                    if (typeof window.DX3rdExtensionCondition?.applyConditionRowsForItem === "function") {
                      await window.DX3rdExtensionCondition.applyConditionRowsForItem(actor, mp, "afterSuccess");
                    }
                  } catch (mpE) {
                    console.warn("dx3rd-fvtt | combo member power(afterSuccess, judge btn) extension failed", mpE);
                  }
                  try {
                    if (window.DX3rdItemMacros?.runForItem) {
                      const mpF = actor.items?.get?.(mp.id) ?? mp;
                      await window.DX3rdItemMacros.runForItem(actor, mpF, "afterSuccess");
                    }
                  } catch (mMacroE) {
                    console.warn("dx3rd-fvtt | item macro (afterSuccess, judge btn, member) failed", mMacroE);
                  }
                }
              }
            }
          } catch (e) {
            console.warn("dx3rd-fvtt | extension afterSuccess (item judge btn) failed", e);
          }
        }

        // afterSuccess: targetApplied 대상 전달
        const judgeAfterSuccessComboBatchToken =
          item.type === "combo"
            ? window.DX3rdTargetApplied?.beginComboTargetAppliedBatch?.(item, "afterSuccess") ?? ""
            : "";
        try {
          const taTargets = [...(game.user?.targets ?? [])].map((t) => t?.actor).filter(Boolean);
          if (taTargets.length) {
            const taFn = window.DX3rdTargetApplied?.requestCreateAppliedItemsForTargets;
            if (typeof taFn === "function") {
              // 소스 아이템(파워/사이오닉/콤보) 자신의 targetApplied
              const itemRt =
                typeof window.DX3rdItemUtils?.itemEffectRunTimingForRules === "function"
                  ? window.DX3rdItemUtils.itemEffectRunTimingForRules(item)
                  : String(item.system?.runTiming ?? "").trim();
              if (itemRt === "afterSuccess" && item.system?.targetApplied?.check === true) {
                const delivered = await taFn(item, taTargets);
                if (delivered) {
                  const sc = window.DX3rdSystemChat;
                  if (sc?.post && typeof sc.post === "function") {
                    const scFmt = sc.formatItemEffectRecipientNamesHtml;
                    const iName = foundry.utils.escapeHTML(
                      (String(item.name ?? "").split("|")[0]?.trim() || String(item.name ?? "").trim()) || ""
                    );
                    const iKindKey =
                      item.type === "combo" ? "DX3rd.Items.Combo"
                      : item.type === "psionic" ? "DX3rd.Items.Psionic"
                      : "DX3rd.Items.Power";
                    const iKind = foundry.utils.escapeHTML(game.i18n.localize(iKindKey));
                    const tHtml =
                      typeof scFmt === "function"
                        ? scFmt(actor, false, taTargets)
                        : taTargets.map((t) => foundry.utils.escapeHTML(String(t?.name ?? ""))).join(", ");
                    await sc.post(
                      game.i18n.format("Chat.ItemEffectAppliedSystemBook", { actor: tHtml, kind: iKind, item: iName }),
                      { actor: taTargets[0] ?? actor }
                    );
                  }
                }
              }
              // 콤보: afterSuccess 타이밍 멤버 파워의 targetApplied
              if (item.type === "combo") {
                const C = window.DX3rdComboUtils;
                if (C?.getComboMemberPowerIds) {
                  for (const pid of C.getComboMemberPowerIds(item)) {
                    const mp = actor.items?.get?.(pid);
                    if (!mp || mp.type !== "power") continue;
                    const mpRt =
                      typeof window.DX3rdItemUtils?.itemEffectRunTimingForRules === "function"
                        ? window.DX3rdItemUtils.itemEffectRunTimingForRules(mp)
                        : String(mp.system?.runTiming ?? "").trim();
                    if (mpRt !== "afterSuccess") continue;
                    if (mp.system?.targetApplied?.check !== true) continue;
                    try {
                      const delivered = await taFn(mp, taTargets);
                      if (delivered) {
                        const sc = window.DX3rdSystemChat;
                        if (sc?.post && typeof sc.post === "function") {
                          const scFmt = sc.formatItemEffectRecipientNamesHtml;
                          const mpName = foundry.utils.escapeHTML(
                            (String(mp.name ?? "").split("|")[0]?.trim() || String(mp.name ?? "").trim()) || ""
                          );
                          const mpKind = foundry.utils.escapeHTML(game.i18n.localize("DX3rd.Items.Power"));
                          const tHtml =
                            typeof scFmt === "function"
                              ? scFmt(actor, false, taTargets)
                              : taTargets.map((t) => foundry.utils.escapeHTML(String(t?.name ?? ""))).join(", ");
                          await sc.post(
                            game.i18n.format("Chat.ItemEffectAppliedSystemBook", { actor: tHtml, kind: mpKind, item: mpName }),
                            { actor: taTargets[0] ?? actor }
                          );
                        }
                      }
                    } catch (mpTaE) {
                      console.warn("dx3rd-fvtt | combo member power(afterSuccess, judge btn) targetApplied failed", mpTaE);
                    }
                  }
                }
              }
            }
          }
        } catch (taE) {
          console.warn("dx3rd-fvtt | afterSuccess (judge btn) targetApplied failed", taE);
        }
        if (judgeAfterSuccessComboBatchToken) {
          try {
            await window.DX3rdTargetApplied?.flushComboTargetAppliedBatch?.(judgeAfterSuccessComboBatchToken);
          } catch (e) {
            console.warn("dx3rd-fvtt | combo afterSuccess(judge) merged targetApplied failed", e);
          }
        }
      } catch (e) {
        console.error(e);
      }
    });

    // 채팅의 "술식 발동" 버튼 처리: 성공 시만(afterSuccess)인 경우에만 여기로 내려옴
    Hooks.on("dx3rdSpellInvokeFromChat", async (message, payload) => {
      try {
        const actorId = String(payload?.actorId ?? "").trim();
        const itemId = String(payload?.itemId ?? "").trim();
        const targetActorIds = Array.isArray(payload?.targetActorIds) ? payload.targetActorIds : [];
        if (!actorId || !itemId) return;

        const actor = game.actors?.get?.(actorId) ?? null;
        if (!actor) return;
        if (!actor.isOwner && !game.user.isGM) return;
        const item = actor.items?.get?.(itemId) ?? null;
        if (!item || item.type !== "spell") return;

        // 마술 재액 #3 / 마술 대폭주 #5: 술식 "사용(발동)" 차단 + 알림
        try {
          const applied = actor.items?.filter?.((it) => it?.type === "applied" && it.system?.active?.state === true) ?? [];
          const c3 = `${game.i18n.localize("DX3rd.Spells.Catastrophe")} #3`;
          // 우선순위: 재액 #3이 있으면 대폭주 #5는 무시
          if (applied.some((it) => String(it?.name ?? "").trim() === c3)) {
            ui.notifications?.info?.(game.i18n.localize("DX3rd.Spells.WarnNoSpellScenario"));
            return;
          }
          const c5 = `${game.i18n.localize("DX3rd.Spells.Calamity")} #5`;
          const it5 = applied.find((it) => String(it?.name ?? "").trim() === c5);
          if (it5) {
            const raw = String(it5?.system?.count ?? "").trim();
            const n = Math.max(1, Math.trunc(Number(raw) || 1));
            ui.notifications?.info?.(game.i18n.format("DX3rd.Spells.WarnNoSpellRoundsFormat", { count: n }));
            return;
          }
        } catch (_e) {
          /* ignore */
        }

        const fn = window.DX3rdActorUtils?.dx3rdApplySpellEffectsForChat;
        if (typeof fn !== "function") return;
        await fn(actor, item, { targetActorIds, sourceMessage: message, invoke: true });
        try {
          if (typeof window.DX3rdExtensionHpDamage?.postRowsForItem === "function") {
            await window.DX3rdExtensionHpDamage.postRowsForItem(actor, item, "afterSuccess");
            if (typeof window.DX3rdExtensionHpDamage?.postHealRowsForItem === "function") {
              await window.DX3rdExtensionHpDamage.postHealRowsForItem(actor, item, "afterSuccess");
            }
          }
          if (typeof window.DX3rdExtensionCondition?.applyConditionRowsForItem === "function") {
            await window.DX3rdExtensionCondition.applyConditionRowsForItem(actor, item, "afterSuccess");
          }
          if (typeof window.DX3rdExtensionCreateWeapon?.applyRowsForItem === "function") {
            await window.DX3rdExtensionCreateWeapon.applyRowsForItem(actor, item);
          }
          if (typeof window.DX3rdExtensionCreateProtect?.applyRowsForItem === "function") {
            await window.DX3rdExtensionCreateProtect.applyRowsForItem(actor, item);
          }
          if (typeof window.DX3rdExtensionCreateVehicle?.applyRowsForItem === "function") {
            await window.DX3rdExtensionCreateVehicle.applyRowsForItem(actor, item);
          }
          if (typeof window.DX3rdExtensionUpdateWeapon?.applyRowsForItem === "function") {
            await window.DX3rdExtensionUpdateWeapon.applyRowsForItem(actor, item);
          }
          if (typeof window.DX3rdExtensionUpdateProtect?.applyRowsForItem === "function") {
            await window.DX3rdExtensionUpdateProtect.applyRowsForItem(actor, item);
          }
          if (typeof window.DX3rdExtensionUpdateVehicle?.applyRowsForItem === "function") {
            await window.DX3rdExtensionUpdateVehicle.applyRowsForItem(actor, item);
          }
        } catch (e) {
          console.warn("dx3rd-fvtt | extension (afterSuccess, spell invoke) failed", e);
        }
        try {
          if (window.DX3rdItemMacros?.runForItem) {
            const it2 = actor.items?.get?.(item.id) ?? item;
            await window.DX3rdItemMacros.runForItem(actor, it2, "afterSuccess");
          }
        } catch (e) {
          console.warn("dx3rd-fvtt | item macro (afterSuccess, spell invoke) failed", e);
        }
      } catch (e) {
        console.error(e);
      }
    });
  });
})();
