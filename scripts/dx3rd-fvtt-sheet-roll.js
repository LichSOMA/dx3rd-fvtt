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
  const SPELL_INVOKE_IN_FLIGHT = new Set();

  function spellInvokeInFlightKey(message, actorId, itemId) {
    const messageId = String(message?.id ?? "").trim();
    const aid = String(actorId ?? "").trim();
    const iid = String(itemId ?? "").trim();
    if (!messageId || !aid || !iid) return "";
    return `${messageId}:${aid}:${iid}`;
  }

  function setSpellInvokeButtonDisabled(button, disabled) {
    if (!(button instanceof HTMLButtonElement)) return;
    button.disabled = disabled === true;
  }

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
          const actorId = String(b?.dataset?.actorId ?? "");
          const itemId = String(b?.dataset?.itemId ?? "");
          const inFlightKey = spellInvokeInFlightKey(message, actorId, itemId);
          if (inFlightKey && SPELL_INVOKE_IN_FLIGHT.has(inFlightKey)) return;
          setSpellInvokeButtonDisabled(b, true);
          dx3rdSelectTokenForChatActionActor(actorId, message);
          Hooks.callAll("dx3rdSpellInvokeFromChat", message, {
            actorId,
            itemId,
            targetActorIds: String(b?.dataset?.targetActorIds ?? "")
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean),
            button: b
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
      if (!actor || !payload) return;
      /** 이번 판정 사용 인스턴스. 후속 확장/피해 단계까지 동일 값을 전달한다. */
      const useId = String(payload.useId ?? "").trim() || foundry.utils.randomID();
      /** 콤보 멤버의 자기 Roll-on-Apply를 합치기 위한 즉시 배치(채팅 클릭 단계에서 생성). */
      let immediateComboSelfRollBatchToken = String(payload.comboSelfRollBatchToken ?? "").trim();
      /** 판정 준비 단계에서 새로 켠 아이템. 사용 실패 시 반드시 원복한다. */
      const preActivatedItemIds = Array.isArray(payload.preActivatedItemIds)
        ? [...new Set(payload.preActivatedItemIds.map((v) => String(v ?? "").trim()).filter(Boolean))]
        : [];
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
      const payloadTargetActorIds = Array.isArray(payload.targetActorIds)
        ? payload.targetActorIds.map((v) => String(v ?? "").trim()).filter(Boolean)
        : [];
      const targetActorIds = [...new Set(
        payloadTargetActorIds.length
          ? payloadTargetActorIds
          : [...(game.user?.targets ?? [])].map((t) => String(t?.actor?.id ?? "").trim()).filter(Boolean)
      )];
      const targetActors = targetActorIds.map((aid) => game.actors?.get?.(aid)).filter(Boolean);
      let useCommitted = false;
      const rollbackPreparedUse = async () => {
        if (useCommitted) return;
        for (const iid of preActivatedItemIds) {
          const it = actor.items?.get?.(iid);
          if (!it || it.system?.active?.state !== true) continue;
          try {
            await it.update({ "system.active.state": false });
            await window.DX3rdActorUtils?.refreshSelfRollSnapshotApplied?.(it);
          } catch (e) {
            console.warn("dx3rd-fvtt | prepared immediate effect rollback failed", e);
          }
        }
        if (immediateComboSelfRollBatchToken) {
          window.DX3rdActorUtils?.cancelComboSelfRollSnapshotBatch?.(immediateComboSelfRollBatchToken);
          immediateComboSelfRollBatchToken = "";
        }
      };
      // weaponItemIds: 복수 무기/비클 배열(weaponSlot). 비어 있으면 단일 weaponItemId 로 대체.
      const weaponItemIdsRaw = Array.isArray(payload.weaponItemIds) ? payload.weaponItemIds : [];
      const effectiveWeaponIds = weaponItemIdsRaw.length > 0
        ? weaponItemIdsRaw.map((id) => String(id ?? "").trim()).filter(Boolean)
        : weaponItemId ? [weaponItemId] : [];
      if ((attackKind === "melee" || attackKind === "ranged") && targetActorIds.length === 0) {
        ui.notifications?.info?.(game.i18n.localize("Notes.NotificationSelectTarget"));
        await rollbackPreparedUse();
        return;
      }
      if (!id || (kind !== "ability" && kind !== "skill")) {
        await rollbackPreparedUse();
        return;
      }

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
      if (!rb || typeof rb !== "object") {
        await rollbackPreparedUse();
        return;
      }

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
      if (!row || typeof row !== "object") {
        await rollbackPreparedUse();
        return;
      }

      const view =
        rollType === "urge"
          ? "urge"
          : rollType === "fear"
            ? "fear"
            : rollType === "reaction" || rollType === "dodge"
              ? rollType
              : "major";

      const comboFixedAchievement = resolveComboFixedHitAchievement(actor, sourceItemId, attackKind);
      // 실제 Dice Roll이 있는 사용만 침식률을 판정 종료 직후로 지연한다.
      // 고정 달성치처럼 Roll.evaluate()가 없는 사용은 기존 즉시 비용 처리를 유지한다.
      const deferItemCostsForActualRoll = comboFixedAchievement === null;
      /** @type {{ item: foundry.documents.Item, result: object }[]} */
      const preparedItemCostEntries = [];
      let preparedHpCommitted = false;
      let preparedEncroachmentCommitted = !deferItemCostsForActualRoll;
      let preparedCostInfoPosted = !deferItemCostsForActualRoll;

      const commitPreparedEncroachment = async () => {
        if (!deferItemCostsForActualRoll || preparedEncroachmentCommitted || !preparedItemCostEntries.length) return;
        if (typeof Utils?.dx3rdCommitPreparedItemCosts !== "function") {
          throw new Error("DX3rd prepared cost commit helper is unavailable.");
        }
        const res = await Utils.dx3rdCommitPreparedItemCosts(actor, preparedItemCostEntries, {
          phase: "encroachment"
        });
        if (res?.ok === false) throw new Error("DX3rd prepared encroachment commit failed.");
        preparedEncroachmentCommitted = true;
      };

      const postPreparedCostInfos = async () => {
        if (!deferItemCostsForActualRoll || preparedCostInfoPosted || !preparedItemCostEntries.length) return;
        preparedCostInfoPosted = true;
        if (typeof Utils?.dx3rdPostPreparedItemCostInfo !== "function") return;
        for (const entry of preparedItemCostEntries) {
          try {
            await Utils.dx3rdPostPreparedItemCostInfo(actor, entry.item, entry.result);
          } catch (e) {
            console.warn("dx3rd-fvtt | prepared item cost info chat failed", entry.item?.id, e);
          }
        }
      };

      const finalizePreparedCostsOnCommittedFailure = async () => {
        if (!preparedHpCommitted) return;
        try {
          await commitPreparedEncroachment();
        } catch (e) {
          console.warn("dx3rd-fvtt | deferred encroachment fallback commit failed", e);
        }
        await postPreparedCostInfos();
      };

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
          await rollbackPreparedUse();
          return;
        }

        const defaultCrit = game.settings.get("dx3rd-fvtt", "defaultCritical") || 10;
        let critN = Math.trunc(Number(vals.critical));
        if (!Number.isFinite(critN) || critN < 2) critN = defaultCrit;
        const critMinN = Math.trunc(Number(vals.critMin));
        if (Number.isFinite(critMinN) && critMinN >= 2) critN = Math.max(critN, critMinN);
        critN = Math.max(2, critN + adjustCritical);

        const addN = Math.trunc(Number(vals.add));
        // 실제 사용 무기/비클 + (무기 공격일 때) 같은 공격 종별의 장비 중 무기 명중 수정 합산.
        let weaponModifyBonus = 0;
        weaponModifyBonus = Utils.dx3rdWeaponHitModifyBonusForAttack(actor, effectiveWeaponIds, attackKind);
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

      // 무기·비클 확장: 실제 Dice Roll이면 비용을 먼저 계산만 하고 HP/침식을 분리 커밋한다.
      // 고정 달성치처럼 실제 Roll이 없는 사용은 기존 즉시 비용 처리를 유지한다.
      // 콤보·파워·사이오닉이 공격 주체(sourceItemId 있음)이면 무기 비용은 소스 비용에 합산되어 별도 청구하지 않는다.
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
              const costRes = await Utils.dx3rdApplyItemCost(actor, wItem, {
                mode: wMode,
                prepareOnly: deferItemCostsForActualRoll
              });
              if (costRes?.ok === false) {
                await rollbackPreparedUse();
                return;
              }
              if (deferItemCostsForActualRoll) {
                preparedItemCostEntries.push({ item: wItem, result: costRes });
              } else if (costRes?.ok && typeof Utils.dx3rdPostItemUseExtensionInfoChats === "function") {
                await Utils.dx3rdPostItemUseExtensionInfoChats(actor, wItem, costRes);
              }
            } catch (e) {
              console.warn("dx3rd-fvtt | weapon/vehicle attack extension costs failed", e);
              await rollbackPreparedUse();
              return;
            }
          }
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

      // 콤보/이펙트/사이오닉: 실제 Dice Roll이면 비용 공식/훅을 지금 확정하되 침식률은 아직 올리지 않는다.
      const sourceItem = sourceItemId ? actor.items?.get?.(sourceItemId) : null;
      if (
        sourceItem &&
        (sourceItem.type === "combo" || sourceItem.type === "power" || sourceItem.type === "psionic") &&
        typeof Utils?.dx3rdApplyItemCost === "function"
      ) {
        try {
          const costRes = await Utils.dx3rdApplyItemCost(actor, sourceItem, {
            postInfoChat: !deferItemCostsForActualRoll,
            // 무기 공격 비용만 source 비용에 합산한다. 가드/비공격 판정의 무기 비용은 실제 사용 시 별도 처리한다.
            weaponItemIds:
              attackKind === "melee" || attackKind === "ranged" ? effectiveWeaponIds : [],
            prepareOnly: deferItemCostsForActualRoll
          });
          if (costRes?.ok === false) {
            await rollbackPreparedUse();
            return;
          }
          if (deferItemCostsForActualRoll) {
            preparedItemCostEntries.push({ item: sourceItem, result: costRes });
          }
        } catch (e) {
          console.warn("dx3rd-fvtt | item use encroachment cost apply failed", e);
          await rollbackPreparedUse();
          return;
        }
      }

      // 실제 Roll 경로의 HP 비용은 모든 비용을 준비한 뒤 합산 검증/커밋한다.
      // 침식률은 Roll.evaluate() 종료 직후까지 보류한다.
      if (deferItemCostsForActualRoll && preparedItemCostEntries.length) {
        try {
          if (typeof Utils?.dx3rdCommitPreparedItemCosts !== "function") {
            throw new Error("DX3rd prepared cost commit helper is unavailable.");
          }
          const hpCommit = await Utils.dx3rdCommitPreparedItemCosts(actor, preparedItemCostEntries, { phase: "hp" });
          if (hpCommit?.ok === false) {
            await rollbackPreparedUse();
            return;
          }
          preparedHpCommitted = true;
        } catch (e) {
          console.warn("dx3rd-fvtt | prepared HP cost commit failed", e);
          await rollbackPreparedUse();
          return;
        }
      }

      // 비용 성공 후 source/member 사용 횟수 커밋. 콤보 본체 자체는 멤버 사용 횟수를 대표하지 않는다.
      try {
        const itemUpdates = [];
        const addTrackedUseUpdate = (it) => {
          if (!it || (it.type !== "power" && it.type !== "psionic")) return;
          const tracks =
            typeof window.DX3rdItemUtils?.itemUsedResetTracksUses === "function"
              ? window.DX3rdItemUtils.itemUsedResetTracksUses(it.system?.used?.reset)
              : (() => {
                  const r = String(it.system?.used?.reset ?? "").trim();
                  return r !== "" && r !== "-";
                })();
          if (!tracks) return;
          const prev = Math.max(0, Math.trunc(Number(it.system?.used?.state ?? 0) || 0));
          itemUpdates.push({ _id: it.id, "system.used.state": prev + 1 });
        };

        if (sourceItem?.type === "power" || sourceItem?.type === "psionic") {
          addTrackedUseUpdate(sourceItem);
        } else if (sourceItem?.type === "combo") {
          if (!immediateComboSelfRollBatchToken) {
            immediateComboSelfRollBatchToken =
              window.DX3rdActorUtils?.beginComboSelfRollSnapshotBatch?.(sourceItem, "immediate") ?? "";
          }
          for (const member of window.DX3rdComboUtils?.getExecutionSourceItems?.(actor, sourceItem.id) ?? []) {
            if (member.id === sourceItem.id || member.type !== "power") continue;
            addTrackedUseUpdate(member);
          }
        }
        if (itemUpdates.length) await actor.updateEmbeddedDocuments("Item", itemUpdates);
      } catch (e) {
        console.warn("dx3rd-fvtt | item/member used.state commit failed", e);
        await finalizePreparedCostsOnCommittedFailure();
        await rollbackPreparedUse();
        return;
      }

      // 비용 및 아이템 사용 횟수 커밋이 끝난 뒤 실제 사용 무기/비클의 공격 횟수를 한 번만 소모한다.
      try {
        const attackUpdates = [];
        for (const wid of effectiveWeaponIds) {
          const wItem = actor.items?.get?.(wid);
          if (!wItem || (wItem.type !== "weapon" && wItem.type !== "vehicle")) continue;
          const u = wItem.system?.used;
          const tracked =
            typeof window.DX3rdItemUtils?.itemUsedResetTracksUses === "function"
              ? window.DX3rdItemUtils.itemUsedResetTracksUses(u?.attackReset)
              : (() => {
                  const r = String(u?.attackReset ?? "").trim();
                  return r !== "" && r !== "-";
                })();
          if (!tracked) continue;
          const cur = Math.max(0, Math.trunc(Number(u?.attackState ?? 0) || 0));
          attackUpdates.push({ _id: wItem.id, "system.used.attackState": cur + 1 });
        }
        if (attackUpdates.length) await actor.updateEmbeddedDocuments("Item", attackUpdates);
      } catch (e) {
        console.warn("dx3rd-fvtt | weapon/vehicle attackState commit failed", e);
        await finalizePreparedCostsOnCommittedFailure();
        await rollbackPreparedUse();
        return;
      }

      useCommitted = true;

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
                sheetUseId: useId,
                ...(targetActorIds.length ? { sheetTargetActorIds: targetActorIds } : {}),
                ...(isNonAttackItemJudge
                  ? { sheetItemJudge: { actorId: actor.id, itemId: sourceItemId } }
                  : {}),
                ...(effectiveWeaponIds.length > 0
                  ? { sheetWeaponItemId: effectiveWeaponIds[0], sheetWeaponItemIds: effectiveWeaponIds }
                  : {})
              }
            }
          });
        } else {
          const roll = await Roll.create(formula).evaluate();
          // 룰북 기준: 실제 판정은 사용 전 침식률로 수행하고, 판정 종료 직후 침식률을 상승시킨다.
          await commitPreparedEncroachment();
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
                sheetUseId: useId,
                ...(targetActorIds.length ? { sheetTargetActorIds: targetActorIds } : {}),
                ...(isNonAttackItemJudge
                  ? { sheetItemJudge: { actorId: actor.id, itemId: sourceItemId } }
                  : {}),
                ...(effectiveWeaponIds.length > 0
                  ? { sheetWeaponItemId: effectiveWeaponIds[0], sheetWeaponItemIds: effectiveWeaponIds }
                  : {}),
                ...dsSpellDisasterFlagsFromRoll(roll)
              }
            }
          });
          await postPreparedCostInfos();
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

        // 이번 사용의 source + 콤보 멤버를 고정한다. 이후 actor.items 전체나 현재 UI target을 재조회하지 않는다.
        const executionSourceItems =
          window.DX3rdComboUtils?.getExecutionSourceItems?.(actor, sourceItemId) ??
          (sourceItem ? [sourceItem] : []);

        const immediateComboTargetBatchToken =
          sourceItem?.type === "combo"
            ? window.DX3rdTargetApplied?.beginComboTargetAppliedBatch?.(sourceItem, "immediate") ?? ""
            : "";
        try {
          for (const itemDoc of executionSourceItems) {
            await window.DX3rdComboUtils?.runExecutionExtensionsForTiming?.(actor, itemDoc, "immediate", {
              targetActors,
              useId
            });

            const targetRt =
              typeof window.DX3rdItemUtils?.targetAppliedRunTimingForRules === "function"
                ? window.DX3rdItemUtils.targetAppliedRunTimingForRules(itemDoc)
                : String(itemDoc.system?.targetApplied?.runTiming ?? "").trim();
            if (targetRt === "immediate" && itemDoc.system?.targetApplied?.check === true && targetActors.length) {
              try {
                await window.DX3rdTargetApplied?.requestCreateAppliedItemsForTargets?.(itemDoc, targetActors, {
                  batchToken: immediateComboTargetBatchToken,
                  runTiming: "immediate"
                });
              } catch (e) {
                console.warn("dx3rd-fvtt | execution item immediate targetApplied failed", itemDoc?.id, e);
              }
            }

            // Power/Combo/Psionic 매크로는 매크로 자체 timing을 SSOT로 한다. 무기/비클은 여기 포함되지 않는다.
            try {
              await window.DX3rdItemMacros?.runForItem?.(actor, actor.items?.get?.(itemDoc.id) ?? itemDoc, "immediate");
            } catch (e) {
              console.warn("dx3rd-fvtt | execution item macro (immediate) failed", itemDoc?.id, e);
            }
          }

          if (immediateComboTargetBatchToken) {
            await window.DX3rdTargetApplied?.flushComboTargetAppliedBatch?.(immediateComboTargetBatchToken);
          }
          if (immediateComboSelfRollBatchToken) {
            await window.DX3rdActorUtils?.flushComboSelfRollSnapshotBatch?.(immediateComboSelfRollBatchToken);
            immediateComboSelfRollBatchToken = "";
          }
        } catch (e) {
          console.warn("dx3rd-fvtt | immediate combo execution dispatch failed", e);
          if (immediateComboTargetBatchToken) {
            window.DX3rdTargetApplied?.cancelComboTargetAppliedBatch?.(immediateComboTargetBatchToken);
          }
          if (immediateComboSelfRollBatchToken) {
            window.DX3rdActorUtils?.cancelComboSelfRollSnapshotBatch?.(immediateComboSelfRollBatchToken);
            immediateComboSelfRollBatchToken = "";
          }
        }

        // 비공격 타입(attackKind 없음)은 채팅 버튼 클릭으로 afterSuccess를 트리거하므로 자동 실행 제외.
        if (sheetJudgmentOutcome === "success" && sourceItemId && attackKind) {
          const afterSuccessComboTargetBatchToken =
            sourceItem?.type === "combo"
              ? window.DX3rdTargetApplied?.beginComboTargetAppliedBatch?.(sourceItem, "afterSuccess") ?? ""
              : "";
          const afterSuccessComboSelfBatchToken =
            sourceItem?.type === "combo"
              ? window.DX3rdActorUtils?.beginComboSelfRollSnapshotBatch?.(sourceItem, "afterSuccess") ?? ""
              : "";
          try {
            for (const itemDoc of executionSourceItems) {
              // 확장은 본체 runTiming과 독립적으로 자신의 row timing만 검사한다.
              await window.DX3rdComboUtils?.runExecutionExtensionsForTiming?.(actor, itemDoc, "afterSuccess", {
                targetActors,
                useId
              });

              // 매크로 역시 콤보 본체+실제 멤버만 대상으로 하고 macro timing 자체를 SSOT로 한다.
              try {
                await window.DX3rdItemMacros?.runForItem?.(actor, actor.items?.get?.(itemDoc.id) ?? itemDoc, "afterSuccess");
              } catch (e) {
                console.warn("dx3rd-fvtt | execution item macro (afterSuccess) failed", itemDoc?.id, e);
              }

              if (itemDoc.system?.broken === true) continue;
              const rt =
                typeof window.DX3rdItemUtils?.itemEffectRunTimingForRules === "function"
                  ? window.DX3rdItemUtils.itemEffectRunTimingForRules(itemDoc)
                  : String(itemDoc.system?.runTiming ?? "").trim();

              if (rt === "afterSuccess") {
                const disable = String(itemDoc.system?.disable ?? "").trim();
                if (disable && itemDoc.system?.active?.state !== true) {
                  await itemDoc.update({ "system.active.state": true });
                  await window.DX3rdActorUtils?.refreshSelfRollSnapshotApplied?.(itemDoc, {
                    comboBatchToken: afterSuccessComboSelfBatchToken
                  });
                }
              }

              const targetRt =
                typeof window.DX3rdItemUtils?.targetAppliedRunTimingForRules === "function"
                  ? window.DX3rdItemUtils.targetAppliedRunTimingForRules(itemDoc)
                  : String(itemDoc.system?.targetApplied?.runTiming ?? "").trim();
              if (targetRt === "afterSuccess" && itemDoc.system?.targetApplied?.check === true && targetActors.length) {
                const delivered = await window.DX3rdTargetApplied?.requestCreateAppliedItemsForTargets?.(
                  itemDoc,
                  targetActors,
                  { batchToken: afterSuccessComboTargetBatchToken, runTiming: "afterSuccess" }
                );
                // 콤보 배치는 flush가 통합 시스템 메시지를 생성한다. 단독 아이템만 즉시 메시지 출력.
                if (delivered === true && sourceItem?.type !== "combo") {
                  const sc = window.DX3rdSystemChat;
                  if (sc?.post && typeof sc.post === "function") {
                    const fmt = sc.formatItemEffectRecipientNamesHtml;
                    const tHtml =
                      typeof fmt === "function"
                        ? fmt(actor, false, targetActors)
                        : targetActors.map((t) => foundry.utils.escapeHTML(String(t?.name ?? ""))).join(", ");
                    const rawName = String(itemDoc.name ?? "");
                    const itemName = foundry.utils.escapeHTML((rawName.split("|")[0]?.trim() || rawName.trim()) || "");
                    const kindKey =
                      itemDoc.type === "psionic" ? "DX3rd.Items.Psionic"
                      : itemDoc.type === "combo" ? "DX3rd.Items.Combo"
                      : "DX3rd.Items.Power";
                    await sc.post(
                      game.i18n.format("Chat.ItemEffectAppliedSystemBook", {
                        actor: tHtml,
                        kind: foundry.utils.escapeHTML(game.i18n.localize(kindKey)),
                        item: itemName
                      }),
                      { actor: targetActors[0] ?? actor }
                    );
                  }
                }
              }
            }

            if (afterSuccessComboTargetBatchToken) {
              await window.DX3rdTargetApplied?.flushComboTargetAppliedBatch?.(afterSuccessComboTargetBatchToken);
            }
            if (afterSuccessComboSelfBatchToken) {
              await window.DX3rdActorUtils?.flushComboSelfRollSnapshotBatch?.(afterSuccessComboSelfBatchToken);
            }
          } catch (e) {
            console.warn("dx3rd-fvtt | afterSuccess execution dispatch failed", e);
            if (afterSuccessComboTargetBatchToken) {
              window.DX3rdTargetApplied?.cancelComboTargetAppliedBatch?.(afterSuccessComboTargetBatchToken);
            }
            if (afterSuccessComboSelfBatchToken) {
              window.DX3rdActorUtils?.cancelComboSelfRollSnapshotBatch?.(afterSuccessComboSelfBatchToken);
            }
          }
        }
      } catch (err) {
        if (useCommitted || preparedHpCommitted) {
          await finalizePreparedCostsOnCommittedFailure();
        }
        const msg = err && typeof err === "object" && "message" in err ? err.message : String(err);
        ui.notifications?.error?.(msg);
        console.error(err);
      }
    });

    // 채팅 "판정 성공" 버튼 처리: 비공격 콤보·파워·사이오닉의 afterSuccess 트리거.
    Hooks.on("dx3rdItemJudgeSuccessFromChat", async (message, payload) => {
      const actorId = String(payload?.actorId ?? "").trim();
      const itemId = String(payload?.itemId ?? "").trim();
      if (!actorId || !itemId) return;

      const actor = game.actors?.get?.(actorId) ?? null;
      if (!actor || (!actor.isOwner && !game.user.isGM)) return;
      const item = actor.items?.get?.(itemId) ?? null;
      if (!item || !["combo", "power", "psionic"].includes(item.type)) return;

      const msgFlags = message?.flags?.[FLAG_SCOPE] ?? {};
      const targetActorIds = Array.isArray(msgFlags.sheetTargetActorIds)
        ? [...new Set(msgFlags.sheetTargetActorIds.map((v) => String(v ?? "").trim()).filter(Boolean))]
        : [];
      const targetActors = targetActorIds.map((aid) => game.actors?.get?.(aid)).filter(Boolean);
      const executionItems =
        window.DX3rdComboUtils?.getExecutionSourceItems?.(actor, item.id) ?? [item];
      const targetBatchToken =
        item.type === "combo"
          ? window.DX3rdTargetApplied?.beginComboTargetAppliedBatch?.(item, "afterSuccess") ?? ""
          : "";
      const selfBatchToken =
        item.type === "combo"
          ? window.DX3rdActorUtils?.beginComboSelfRollSnapshotBatch?.(item, "afterSuccess") ?? ""
          : "";

      try {
        for (const itemDoc of executionItems) {
          await window.DX3rdComboUtils?.runExecutionExtensionsForTiming?.(actor, itemDoc, "afterSuccess", {
            targetActors,
            useId: String(msgFlags.sheetUseId ?? "").trim()
          });
          try {
            await window.DX3rdItemMacros?.runForItem?.(actor, actor.items?.get?.(itemDoc.id) ?? itemDoc, "afterSuccess");
          } catch (e) {
            console.warn("dx3rd-fvtt | judge afterSuccess macro failed", itemDoc?.id, e);
          }

          if (itemDoc.system?.broken === true) continue;
          const rt =
            typeof window.DX3rdItemUtils?.itemEffectRunTimingForRules === "function"
              ? window.DX3rdItemUtils.itemEffectRunTimingForRules(itemDoc)
              : String(itemDoc.system?.runTiming ?? "").trim();
          if (rt === "afterSuccess") {
            const disable = String(itemDoc.system?.disable ?? "").trim();
            if (disable && itemDoc.system?.active?.state !== true) {
              await itemDoc.update({ "system.active.state": true });
              await window.DX3rdActorUtils?.refreshSelfRollSnapshotApplied?.(itemDoc, {
                comboBatchToken: selfBatchToken
              });
            }
          }
          const targetRt =
            typeof window.DX3rdItemUtils?.targetAppliedRunTimingForRules === "function"
              ? window.DX3rdItemUtils.targetAppliedRunTimingForRules(itemDoc)
              : String(itemDoc.system?.targetApplied?.runTiming ?? "").trim();
          if (targetRt === "afterSuccess" && itemDoc.system?.targetApplied?.check === true && targetActors.length) {
            const delivered = await window.DX3rdTargetApplied?.requestCreateAppliedItemsForTargets?.(
              itemDoc,
              targetActors,
              { batchToken: targetBatchToken, runTiming: "afterSuccess" }
            );
            if (delivered === true && item.type !== "combo") {
              const sc = window.DX3rdSystemChat;
              if (sc?.post && typeof sc.post === "function") {
                const fmt = sc.formatItemEffectRecipientNamesHtml;
                const tHtml =
                  typeof fmt === "function"
                    ? fmt(actor, false, targetActors)
                    : targetActors.map((t) => foundry.utils.escapeHTML(String(t?.name ?? ""))).join(", ");
                const rawName = String(itemDoc.name ?? "");
                const itemName = foundry.utils.escapeHTML((rawName.split("|")[0]?.trim() || rawName.trim()) || "");
                const kindKey =
                  itemDoc.type === "psionic" ? "DX3rd.Items.Psionic"
                  : itemDoc.type === "combo" ? "DX3rd.Items.Combo"
                  : "DX3rd.Items.Power";
                await sc.post(
                  game.i18n.format("Chat.ItemEffectAppliedSystemBook", {
                    actor: tHtml,
                    kind: foundry.utils.escapeHTML(game.i18n.localize(kindKey)),
                    item: itemName
                  }),
                  { actor: targetActors[0] ?? actor }
                );
              }
            }
          }
        }

        if (targetBatchToken) await window.DX3rdTargetApplied?.flushComboTargetAppliedBatch?.(targetBatchToken);
        if (selfBatchToken) await window.DX3rdActorUtils?.flushComboSelfRollSnapshotBatch?.(selfBatchToken);
      } catch (e) {
        console.error(e);
        if (targetBatchToken) window.DX3rdTargetApplied?.cancelComboTargetAppliedBatch?.(targetBatchToken);
        if (selfBatchToken) window.DX3rdActorUtils?.cancelComboSelfRollSnapshotBatch?.(selfBatchToken);
      }
    });

    // 채팅의 "술식 발동" 버튼 처리: 성공 시만(afterSuccess)인 경우에만 여기로 내려옴
    Hooks.on("dx3rdSpellInvokeFromChat", async (message, payload) => {
      const actorId = String(payload?.actorId ?? "").trim();
      const itemId = String(payload?.itemId ?? "").trim();
      const targetActorIds = Array.isArray(payload?.targetActorIds) ? payload.targetActorIds : [];
      const inFlightKey = spellInvokeInFlightKey(message, actorId, itemId);
      if (!actorId || !itemId) {
        setSpellInvokeButtonDisabled(payload?.button, false);
        return;
      }
      if (inFlightKey && SPELL_INVOKE_IN_FLIGHT.has(inFlightKey)) return;
      if (inFlightKey) SPELL_INVOKE_IN_FLIGHT.add(inFlightKey);

      try {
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
      } finally {
        if (inFlightKey) SPELL_INVOKE_IN_FLIGHT.delete(inFlightKey);
        setSpellInvokeButtonDisabled(payload?.button, false);
      }
    });
  });
})();
