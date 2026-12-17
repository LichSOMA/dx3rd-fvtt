> **AI 제작 안내: 이 프로젝트는 생성형 AI의 도움을 받아 제작되었습니다.**
> **生成AIの利用：このプロジェクトは生成AIの支援を受けて制作されています。**
> **AI-assisted development: This project was created with the assistance of generative AI.**

# Double Cross 3rd for Foundry VTT

[한국어](#readme-ko) | [日本語](#readme-ja) | [English](#readme-en)

## 배포 버전·설치 안내

- **현재 버전**: 2.1.2
- **Foundry VTT**: 14 (manifest의 verified: 14)
- **최신 릴리즈**: [Double Cross 3rd Releases](https://github.com/LichSOMA/dx3rd-fvtt/releases/latest)
- **설치용 manifest**: [system.json](https://github.com/LichSOMA/dx3rd-fvtt/releases/latest/download/system.json)
- **수동 설치 ZIP**: [dx3rd-fvtt.zip](https://github.com/LichSOMA/dx3rd-fvtt/releases/download/2.1.2/dx3rd-fvtt.zip)

릴리즈 첨부 파일의 `dx3rd-fvtt.zip`을 사용하세요. GitHub의 자동 생성 `Source code` 압축 파일과는 구성이 다릅니다. ZIP에는 실행 파일·자원, README와 라이선스를 포함하며, 테스트·개발용 문서와 이전 압축 파일은 포함하지 않습니다. 개발·API 문서는 GitHub 저장소에서 확인할 수 있습니다.

업데이트 전 월드를 백업하고, 교체 후 월드와 브라우저를 다시 불러오세요. 함께 사용하는 LichSOMA 모듈도 이번 릴리즈 버전으로 업데이트하는 것을 권장합니다.

<a id="readme-ko"></a>

## 한국어

### 소개

Foundry Virtual Tabletop에서 **Double Cross 3rd Edition**을 플레이하기 위한 게임 시스템입니다.

이 시스템은 캐릭터/NPC 시트, 판정과 데미지 처리, 침식률과 백트랙, 로이스, 이펙트·콤보·장비, 전투 프로세스, Action HUD/Action UI, FS 판정용 Focus 액터, Crawling Chaos(CRC) 관련 기능 등을 지원합니다.

> 이 패키지는 게임 시스템 구현을 제공합니다. 룰북의 공식 데이터나 컴펜디움은 포함하지 않으므로, 실제 플레이에 사용할 이펙트·장비·웍스·신드롬 등의 데이터는 사용자가 직접 작성하거나 별도로 준비해야 합니다.

### 호환성·의존성

- **Foundry VTT**: v14
- **시스템 버전**: 2.1.2
- **지원 언어**: 한국어 / 日本語 / English

2.1.2은 Foundry VTT 14를 기준으로 제작되었습니다. 이전 Foundry 버전의 동작은 보장하지 않습니다.

### 설치

수동 설치하거나, 배포된 Manifest URL을 설치 화면의 **Manifest URL** 입력란에 직접 입력합니다.

1. 시스템 폴더를 Foundry 사용자 데이터의 `Data/systems/dx3rd-fvtt`에 배치합니다.
2. 해당 폴더 바로 안에 `system.json`이 있는지 확인합니다.
3. FVTT를 시작하고 **Double Cross 3rd** 시스템으로 월드를 생성합니다.

직접 설치용 Manifest URL:

```text
https://github.com/lichsoma/dx3rd-fvtt/releases/latest/download/system.json
```

업데이트 후 브라우저를 새로고침하세요. 리로드가 필요한 월드 설정을 변경했다면 월드도 다시 불러옵니다.

### 주요 기능·사용법

- **Character / NPC / Focus 액터 시트**
- **능력치·기능 판정과 DX3rd 전용 주사위 처리**
- **데미지 롤, 장갑, 가드, 데미지 경감 및 HP 적용**
- **침식률과 코어 / EA / 기원종 침식률 규칙**
- **백트랙 처리**
- **웍스, 신드롬, 이펙트, 콤보, 무기, 방어구, 비클 및 기타 아이템 관리**
- **로이스 / 타이터스 / 승화 처리**
- **Action UI와 Action HUD**
- **셋업 → 이니셔티브 → 메인 → 클린업 전투 프로세스**
- **DX3rd 전용 Combat Carousel**
- **FS 판정과 Focus 액터**
- **CRC의 술식, 공포, 광기 및 관련 옵션**
- **커스텀 기능과 기능군 보정**
- **아이템 수식에서 능력치·기능·레벨·마술 굴림 결과 참조**
- **한국어 / 일본어 / 영어 로컬라이징**

#### 빠른 시작

처음 월드를 만들었다면 아래 순서로 설정하는 것이 가장 간단합니다.

1. **Configure Settings → System Settings → 기능 관리**를 열어 사용할 기능 이름과 커스텀 기능을 확인합니다.
2. **침식률에 의한 수정 기본값**을 `코어 / EA / 기원종` 중 캠페인에 맞게 선택합니다.
3. CRC를 사용하는 캠페인이라면 **크로울링 케이오스 활성화**와 필요한 CRC 옵션을 켭니다.
4. Character 액터를 만들고 웍스, 신드롬, 능력치와 기능 경험점을 입력합니다.
5. 이펙트, 콤보, 무기와 기타 아이템을 만들고 액터에 추가합니다.
6. 장면에 토큰을 배치하고 토큰을 선택하면 우측 **Action UI**에서 판정과 아이템 사용에 빠르게 접근할 수 있습니다.
7. 전투 시 토큰을 Combat Tracker에 등록하고 전투를 시작합니다. 시스템이 셋업 → 이니셔티브 → 메인 → 클린업 흐름을 관리합니다.

이후 항목은 실제 사용 흐름에 맞추어 설명합니다.

#### 캐릭터와 NPC

##### Character

플레이어 캐릭터를 위한 기본 액터입니다. 침식률, HP, 행동치, 이동, 상비화, 재산점, 능력치, 기능, 웍스, 신드롬, 이펙트, 콤보, 장비, 로이스 등을 관리합니다.

시트 상단에서는 다음 항목을 빠르게 확인할 수 있습니다.

- 침식률 규칙과 현재 침식률
- 침식률에 의한 주사위/레벨 보정
- 백트랙
- 이름과 코드
- 현재 판정 정보
- 경험점
- 상비화
- HP / 행동치 / 이동 / 재산점
- 육체 / 감각 / 정신 / 사회와 각 기능

능력치 이름이나 기능 이름을 클릭하면 해당 판정을 실행할 수 있습니다.

###### 시트 탭

Character 시트는 기본적으로 다음 데이터를 구분해 관리합니다.

- 상세: 웍스, 신드롬, 출신/경험/해후/각성/충동 등 캐릭터 정보
- 콤보
- 이펙트
- 특수: CRC 기능을 사용하는 경우 관련 데이터
- 장비
- 로이스
- 레코드
- 적용 효과

##### NPC

적대자와 일반 NPC를 위한 액터입니다. NPC 전용 능력치 설정과 전투 사용을 지원합니다. Combat Tracker와 Action HUD에서 적/아군용으로 분류해 사용할 수 있습니다.

##### Focus

FS 판정을 관리하기 위한 액터입니다. 진행도, 최대 진행도, 기능, 난이도, 최대 달성치, 종료 조건, 해프닝, 진행도 이벤트 등을 기록할 수 있습니다.

Focus 액터는 일반 캐릭터처럼 행동하는 전투원이 아니라 FS 판정의 진행 상태를 관리하기 위한 데이터입니다. 전투에 연결하면 라운드 진행과 FS 판정 관련 처리를 함께 사용할 수 있습니다.

#### 기능

캐릭터의 기능은 **기능 관리**에서 정의한 월드 공통 설정을 사용합니다. 기본 기능의 표시 이름을 수정할 수 있고, 능력치 그룹별로 커스텀 기능을 추가할 수도 있습니다.

자동화에서는 기능의 **표시 이름과 key를 구분**합니다. 표시 이름은 자유롭게 수정할 수 있지만, 기능군 보정은 key의 접두를 기준으로 처리됩니다.

- 운전 계열: `drive...`
- 예술 계열: `ars...`
- 지식 계열: `know...`
- 정보 계열: `info...`

기능 관리에서 새 커스텀 기능을 만들면 소속 그룹에 따라 key 접두가 자동으로 정규화됩니다. 예를 들어 육체 그룹에서는 `car`, `Car`, `CAR`, `DriveCar`, `drivecar` 중 무엇을 입력해도 `drivecar`가 됩니다.

기능의 표시 이름은 생성 후에도 자유롭게 수정할 수 있습니다. 수식에서는 기능 key 또는 현재 표시 이름을 참조할 수 있습니다.

판정 시 시스템 또는 월드에 정의된 기능이 액터 데이터에 없으면 기능값은 **0**으로 처리합니다. 기본 능력치는 기본 기능 정의 또는 커스텀 기능의 소속 능력치를 사용하며, 콤보·이펙트 등에서 능력치를 별도로 지정한 경우에는 지정한 능력치가 우선합니다.

##### 기능군 전체 보정

이펙트나 장비 등의 **능력치/기능 추가** 조건으로 `Drive`, `Ars`, `Know`, `Info`를 지정하면 해당 접두로 시작하는 모든 기능 key에 보정이 적용됩니다.

- `Drive` → `drive...`
- `Ars` → `ars...`
- `Know` → `know...`
- `Info` → `info...`

호환성을 위해 CRC 기본 `cthulhu` 기능(표시 이름 `지식: 크툴루`)에도 `Know` 보정이 적용됩니다.

#### 이펙트와 콤보

##### 이펙트 (Power)

이펙트에는 DX3rd의 이펙트 데이터를 기록합니다. 레벨, 타이밍, 기능, 난이도, 대상, 사정거리, 침식치, 제한, 사용 횟수와 각종 능력치/기능 보정을 설정할 수 있습니다.

적용 가능한 이펙트는 **적용(Active)** 상태에 따라 액터의 파생 능력치와 판정에 보정을 줄 수 있습니다. **능력치/기능 추가**에서는 대상, 조건, 타이밍, 수식을 조합해 특정 능력치·기능 또는 기능군 전체에 보정을 적용할 수 있습니다.

자기 자신을 다시 참조해 무한 순환이 발생할 수 있는 가산 수식은 저장 시 안전을 위해 제거될 수 있습니다.

##### 콤보 (Combo)

콤보에는 사용할 이펙트를 연결할 수 있습니다. 콤보 사용 시 연결된 이펙트의 사용 가능 여부와 데이터를 확인한 뒤 필요한 판정/채팅 처리를 이어갑니다.

등록된 이펙트가 삭제되었거나 사용 횟수가 소진되어 있다면 시스템이 콤보 사용을 제한할 수 있습니다.

#### 장비와 기타 데이터

무기, 방어구, 비클뿐 아니라 웍스, 신드롬, 로이스, 술식 같은 시스템 데이터도 Foundry 내부에서는 `Item` 문서로 저장됩니다. 이 README에서는 혼동을 줄이기 위해 가능한 한 룰에서 사용하는 명칭으로 구분해 설명합니다.

| 종류 | 용도 |
|---|---|
| Syndrome | 신드롬과 능력치 보정 |
| Works | 웍스와 기본 능력치/기능 보정 |
| Weapon | 무기 |
| Protect | 방어구 |
| Vehicle | 비클 |
| Connection | 커넥션 |
| Etc | 기타 장비/데이터 |
| Expendable | 일회용 장비 |
| Grimoire | 마도서 |
| Psionic | 사이오닉 |
| Spell | CRC 술식 |
| Lois | 로이스 / 타이터스 / 메모리 등 |
| Record | 세션 기록 |
| Applied | 적용 효과 데이터 |

시트의 `+` 버튼으로 새 데이터를 만들거나, 이미 작성한 데이터를 액터 시트에 드래그해 추가할 수 있습니다.

##### 장비

무기, 방어구, 비클, 커넥션, 기타 장비와 일회용 장비를 액터에 추가할 수 있습니다. 적용 상태와 설정에 따라 공격력, 가드, 장갑, 이동, 능력치/기능 보정 등이 파생값에 반영됩니다.

장비에서 **매입**을 체크한 경우, 해당 장비의 상비화 비용으로 인해 캐릭터의 남은 상비점이 감소하지 않습니다.

#### 판정과 수식

##### 기본 판정

Character 시트에서 능력치 또는 기능을 클릭하면 판정 다이얼로그를 열 수 있습니다. 무기, 콤보, 이펙트, 술식 등의 채팅 카드에서도 필요한 판정을 이어갈 수 있습니다.

전투 외의 **등장 체크 / 충동 판정 / 공포 판정**은 Token Controls의 **내러티브 롤** 버튼에서도 실행할 수 있습니다.

##### 수식의 대괄호 참조

아이템의 수식에는 대괄호를 사용해 현재 액터나 아이템의 값을 참조할 수 있습니다.

예시:

```text
[레벨] + [육체]
[Lv] + [BODY]
[백병] + 2
[Melee] + 2
[운전: 사륜]
[drivecar]
```

지원되는 대표 참조는 다음과 같습니다.

- 레벨: `[레벨]`, `[Level]`, `[Lv]`, `[レベル]`
- 능력치: 육체/Body/肉体, 감각/Sense/感覚, 정신/Mind/精神, 사회/Social/社会
- 기본 기능: 각 언어의 기능명과 호환 영문 별칭
- 커스텀 기능: **기능 key 또는 현재 표시 이름**

영문 별칭은 대소문자를 구분하지 않습니다. 예를 들어 `[BODY]`, `[Body]`, `[body]`는 같은 참조입니다.

커스텀 기능 key/name은 다국어 별칭보다 우선해서 판정하므로, 커스텀 기능 이름이 `Art`, `Knowledge` 같은 기존 호환 별칭과 같아도 해당 커스텀 기능을 정상 참조합니다.

> `Drive / Ars / Know / Info`는 기능군 전체에 보정을 주기 위한 **조건부 그룹**입니다. 여러 기능 값을 하나의 숫자로 합산하는 일반 수식 토큰으로 사용하는 용도가 아닙니다.

##### 술식의 마술 굴림 결과 참조

CRC 술식의 일부 수식에서는 직전 마술 굴림 결과를 참조할 수 있습니다.

지원 토큰:

```text
[DX3rd.Spells.Roll]
[마술 굴림]
[魔術ロール]
[Spell Roll]
```

`[Spell Roll]`은 대소문자를 구분하지 않습니다.

술식 피해 주사위 수식에서는 마술 굴림 결과를 10으로 나눈 뒤 버린 값이 사용되고, 저항 난이도처럼 전체 달성치를 요구하는 위치에서는 마술 굴림 전체 결과가 사용됩니다.

#### 침식률과 백트랙

Character 시트 최상단에서 침식률을 직접 수정할 수 있습니다. 침식률 변화에 따라 선택한 규칙의 주사위/레벨 보정이 자동으로 갱신됩니다.

**백트랙** 버튼은 Character 액터에서 사용할 수 있습니다. 백트랙 다이얼로그는 현재 침식률을 기준으로 메모리, E로이스, 로이스, 추가 굴림 등 필요한 단계를 진행하고 최종 침식률과 성공/실패 결과를 기록합니다.

등장 체크와 충동 판정처럼 침식률을 증가시키는 시스템 기능은 필요한 경우 채팅에도 변화 내용을 출력합니다.

#### Action UI와 Action HUD

##### Action UI

Action UI는 현재 **선택한 토큰**을 기준으로 화면 우측에 표시되는 빠른 행동 메뉴입니다.

비전투에서는 판정, 이지 이펙트, 이펙트/콤보/장비/로이스 등의 주요 기능에 접근할 수 있습니다. 전투 중에는 현재 프로세스와 타이밍에 맞추어 사용할 수 있는 행동과 아이템을 정리해 보여줍니다.

##### Action HUD

Token Controls의 **Action HUD** 버튼으로 HUD를 열고 닫을 수 있습니다.

액터 시트의 HUD 설정에서는 액터를 `Player / Ally / Enemy / Troop / NPC(표시 안 함)`으로 분류하고 HUD 이미지를 설정할 수 있습니다. HUD에서 HP와 침식률을 빠르게 확인하고, 권한이 있는 경우 값을 수정할 수 있습니다.

Focus 액터는 FS 관리용이므로 Action HUD 대상에서 제외됩니다.

#### 전투

토큰을 Foundry의 Combat Tracker에 등록한 뒤 전투를 시작하면 DX3rd 전용 전투 흐름이 시작됩니다.

기본 진행은 다음과 같습니다.

```text
셋업 프로세스
    ↓
이니셔티브 프로세스
    ↓
메인 프로세스
    ↓
다음 이니셔티브 / 메인 프로세스
    ↓
클린업 프로세스
    ↓
다음 라운드
```

GM은 셋업 프로세스를 마친 뒤 **셋업 완료**를 눌러 이니셔티브로 진행합니다. 메인 프로세스의 현재 전투원은 Combat Tracker에서 **행동 종료** 또는 **행동 대기**를 선택할 수 있습니다.

전투 중 행동치가 변경되면 Combat Tracker의 이니셔티브에도 반영됩니다. 전투 종료 시에는 관련 전투 상태와 UI가 정리됩니다.

##### 전용 전투 추적기

시스템 설정에서 활성화하면 화면 하단에 DX3rd 전용 Combat Carousel을 표시합니다. 한 번에 보여줄 슬롯 수는 5 또는 7로 선택할 수 있습니다.

Combat Carousel은 현재 라운드와 프로세스, 전투원 순서, 현재 행동 상태를 빠르게 확인하기 위한 보조 UI입니다. Foundry의 기본 Combat Tracker와 함께 동작합니다.

#### 장면 관리와 내러티브 롤

Token Controls에는 DX3rd 플레이용 보조 도구가 추가됩니다.

##### 장면 관리

GM 전용 **장면 관리** 버튼에서 장면 번호와 장면 타이틀을 입력하고, 접속 중인 플레이어의 등장 여부를 선택할 수 있습니다. 사용한 장면은 현재 세션의 지난 장면 목록에 기록됩니다.

프리 플레이 / 애프터 플레이 메시지도 같은 도구에서 출력할 수 있습니다.

##### 내러티브 롤

**내러티브 롤** 버튼에서는 선택한 토큰 또는 사용자에게 할당된 Character를 기준으로 다음 판정을 빠르게 실행합니다.

- 등장 체크
- 충동 판정
- CRC 사용 시 공포 판정

#### 확장 규칙

##### FS 판정

FS 판정은 **Focus 액터**로 진행 상태를 관리합니다. 진행도, 최대 진행도, 기능, 난이도, 최대 달성치, 종료 조건, 해프닝, 진행도 이벤트 등을 설정할 수 있습니다.

전투와 함께 사용할 경우 라운드 진행과 FS 판정 처리를 연결해서 사용할 수 있습니다.

##### CRC / 술식 / 공포와 광기

CRC 모드를 활성화하면 Character 시트와 아이템 시스템에 CRC 관련 기능이 추가됩니다.

Spell 아이템은 마술 굴림, 발동, 저항, 피해 공식 등 술식 처리를 지원합니다. Grimoire는 연결된 술식을 관리하고 필요한 술식을 선택하는 용도로 사용할 수 있습니다.

공포 판정 실패 시 일시적 공포를 선택하거나 굴릴 수 있으며, 영구적 광기와 관련된 처리도 지원합니다. CRC를 사용하지 않는 캠페인에서는 이 기능들을 켤 필요가 없습니다.

#### 로이스와 승화

Lois 아이템에서 로이스 상태, 타이터스, 승화 등을 관리할 수 있습니다. 사용 가능한 승화 효과는 현재 로이스 상태와 상황에 따라 다이얼로그에서 선택됩니다.

시스템 설정에서 **로이스 승화 컷인**을 활성화하면 승화를 확정할 때 컷인 연출을 표시할 수 있습니다. 별도의 사운드 파일과 볼륨도 지정할 수 있습니다.

#### 사용 팁 및 문제 해결

##### Action UI가 보이지 않습니다

Action UI는 기본적으로 선택된 토큰의 액터를 사용합니다. 다음을 확인하세요.

1. 장면에 토큰이 있는가
2. 사용할 토큰을 실제로 선택했는가
3. 해당 액터에 접근 권한이 있는가
4. 전투 메인 프로세스라면 현재 조작해야 할 토큰을 선택했는가

##### 새 커스텀 기능에 그룹 보정이 적용되지 않습니다

기능의 **표시 이름이 아니라 key**를 확인하세요.

- 운전: `drive...`
- 예술: `ars...`
- 지식: `know...`
- 정보: `info...`

기능 관리에서 새 기능을 추가하면 이 접두는 자동으로 정규화됩니다.

##### 수식의 `[기능명]`이 숫자로 변환되지 않습니다

현재 액터가 실제로 그 기능을 가지고 있는지 확인하고, 기능 관리에서 key와 표시 이름을 확인하세요. 커스텀 기능은 key 또는 현재 표시 이름으로 참조할 수 있습니다.

`Drive / Ars / Know / Info` 자체는 기능군 조건부용 값이므로 일반적인 `[Drive]` 식으로 전체 기능값을 가져오는 용도가 아닙니다.

##### 아이템 보정이 적용되지 않습니다

아이템의 적용 상태, 속성 종류, 타이밍, 조건부를 확인하세요. 특히 능력치/기능 추가 보정은 조건부 대상과 수식이 자기 자신을 순환 참조하지 않아야 합니다.

##### 설정을 바꿨는데 UI가 바로 바뀌지 않습니다

일부 월드 설정은 월드 재로딩이 필요합니다. 설정 설명에 reload가 필요한 옵션은 저장 후 월드를 다시 불러오세요.

##### CRC 입력이 보이지 않습니다

**크로울링 케이오스 활성화**가 켜져 있는지 확인하고 월드를 다시 불러오세요.

##### 대상에게 효과나 회복을 적용할 수 없습니다

액터/토큰 권한과 접속 중인 GM 상태를 확인하세요. 일부 대상 갱신은 권한이 있는 클라이언트 또는 GM을 통해 처리됩니다.

##### 사용 팁

- 기능 이름은 자유롭게 바꿀 수 있지만, 자동화와 그룹 보정을 위해 **기능 key는 가능한 한 유지**하는 것을 권장합니다.
- 커스텀 기능은 기능 관리에서 생성해 `drive / ars / know / info` 접두 규칙을 유지하세요.
- 아이템 계산식은 표시 문자열을 직접 하드코딩하기보다 `[레벨]`, `[육체]`, `[기능명]` 또는 기능 key 참조를 사용하면 유지보수가 쉽습니다.
- 콤보에 연결한 이펙트를 삭제하거나 교체했다면 구성이 정상인지 다시 확인하세요.
- 월드 전체 규칙을 크게 변경하기 전에는 월드 백업을 권장합니다.

### 설정

#### 기능 관리

**Configure Settings → System Settings → 기능 관리**에서 월드 전체가 사용할 기능을 관리합니다.

기본 기능의 **표시 이름은 수정할 수 있습니다.** 표시 이름을 변경해도 내부 key는 유지되므로 기존 캐릭터 데이터와 판정 구조는 그대로 사용됩니다.

커스텀 기능은 능력치 그룹별로 추가할 수 있습니다. 새 기능의 key는 다음 접두 규칙을 사용합니다.

| 능력치 | 기능군 | 자동 key 접두 |
|---|---|---|
| 육체 / Body / 肉体 | 운전 / Drive / 運転 | `drive` |
| 감각 / Sense / 感覚 | 예술 / Ars / 芸術 | `ars` |
| 정신 / Mind / 精神 | 지식 / Know / 知識 | `know` |
| 사회 / Social / 社会 | 정보 / Info / 情報 | `info` |

예를 들어 육체 그룹에 새 기능을 만들 때 key에 `car`, `Car`, `CAR`, `DriveCar`, `drivecar` 중 무엇을 입력해도 새 key는 `drivecar`로 정규화됩니다. 이미 `drive`가 붙어 있으면 다시 중복해서 붙이지 않습니다.

이름에는 현재 Foundry 언어에 맞는 기능군 접두가 자동으로 붙습니다. 예를 들어 한국어 환경에서 육체 기능 이름에 `사륜`을 입력하면 `운전: 사륜`으로 생성됩니다. 생성한 뒤에는 기능 관리 화면에서 이름을 자유롭게 다시 수정할 수 있습니다.

##### 기능군 전체 보정

아이템의 **능력치/기능 추가** 등에서 조건부로 `Drive`, `Ars`, `Know`, `Info`를 선택하면 해당 접두로 시작하는 모든 기능 key에 보정이 적용됩니다.

- `Drive` → `drive...`
- `Ars` → `ars...`
- `Know` → `know...`
- `Info` → `info...`

CRC의 기본 `cthulhu` 기능은 호환성을 위해 `Know` 기능군 보정을 받습니다.

기능군 보정은 **표시 이름이 아니라 key 기준**입니다. 커스텀 기능을 추가할 때 시스템이 생성하는 접두 key를 그대로 사용하는 것을 권장합니다.

#### 침식률 규칙

**침식률에 의한 수정 기본값**은 새 Character 액터에 사용할 초기 규칙을 결정합니다.

- 코어
- EA
- 기원종

캐릭터가 생성된 뒤에는 캐릭터 시트 상단에서 개별적으로 변경할 수 있습니다. 침식률 값을 수정하면 선택한 규칙에 따라 침식률 주사위 보너스와 이펙트 레벨 보정이 자동 계산됩니다.

#### CRC 관련 설정

Crawling Chaos 스테이지를 사용하는 경우 **크로울링 케이오스 활성화**를 켭니다. CRC 전용 마술·공포·광기·관련 아이템/옵션이 필요한 캠페인에서 사용합니다.

**크로울링 케이오스 침식률 설정**은 CRC의 등장 침식률 규칙을 별도로 적용할 때 사용합니다.

CRC를 사용하지 않는 월드에서는 CRC 전용 입력과 옵션 일부가 UI에서 표시되지 않습니다. 기존 데이터는 옵션을 껐다가 다시 켜도 가능한 한 보존하도록 설계되어 있습니다.

#### 그 밖의 주요 설정

- **기본 크리티컬 값**: 월드의 기본 Critical Value를 설정합니다.
- **간소화된 이동 규칙**: 전투이동을 `[행동치 / 2] + 2`로 계산하는 하우스룰입니다.
- **비클 스팟 규칙**: CRC의 비클 이동 관련 옵션을 적용합니다.
- **변이 충동 규칙**: 변이 충동 관련 처리를 활성화합니다.
- **로이스 컬러 규칙**: Color Lois 관련 처리를 활성화합니다.
- **채팅 메시지에 아이템 아이콘 표시**: 아이템을 채팅으로 보낼 때 아이콘 표시 여부를 정합니다.
- **전용 전투 추적기**: 화면 하단의 전투 Carousel과 표시 슬롯 수를 설정합니다.
- **Action HUD 자동 열기/닫기**: 월드 로드, 전투 시작, 전투 종료 시 Action HUD의 자동 동작을 설정합니다.
- **Action UI 효과음**: Action UI 버튼의 로컬 효과음을 켜거나 끕니다.
- **로이스 승화 컷인**: 승화 시 컷인과 선택적 사운드를 사용합니다.
- **Action HUD / Action UI 웹폰트 CSS**: 각 UI에 사용할 웹폰트 CSS를 직접 지정할 수 있습니다.
- **시스템 테마**: 심플 다크(기본)·심플 라이트·터미널 그린·터미널 레드를 클라이언트별로 선택합니다. DX3rd 시트·전용 다이얼로그·Action UI에 적용하며 터미널 테마는 시트에 CRT 효과를 표시합니다. 공통 창·다른 모듈·채팅 카드·Action HUD의 테마는 변경하지 않습니다.
- **시스템 웹폰트 CSS**: GM의 월드 설정으로 DX3rd 시트·전용 다이얼로그에 적용합니다. `@font-face`와 적용할 글꼴·굵기·기울임·가변 폰트 축을 지정할 수 있으며 비우면 테마 글꼴을 사용합니다.
- **채팅 카드 웹폰트 CSS**: GM의 월드 설정으로 DX3rd 카드의 제목·표·판정·주사위와 HTML 채팅 로그에 적용합니다. 비워두면 시스템 웹폰트를 따르고, 둘 다 비어 있으면 채팅 테마의 기본 글꼴을 사용합니다. 발화자 헤더와 일반 채팅은 스피커 셀렉터 설정을, Action UI와 HUD는 각각의 전용 웹폰트 설정을 사용합니다.
- **시트 구분선**: 네 테마에 맞는 은은한 구분선을 표시하며 기존의 기울어진 칸 모양과 자원 바 색상은 유지합니다.

설정 순서는 시스템 테마 → 시스템 웹폰트 CSS → 채팅 카드 웹폰트 CSS → Action HUD 웹폰트 CSS → Action UI 웹폰트 CSS이며 열린 창과 카드에도 즉시 반영됩니다. 웹폰트 CSS 예시:

```css
@font-face {
  font-family: "MyDXFont";
  src: url("https://example.com/MyDXFont.woff2") format("woff2");
  font-weight: 100 900;
}
.dx3rd-webfont-settings {
  font-family: "MyDXFont";
  font-weight: 500;
  font-style: normal;
  font-variation-settings: "wght" 500;
}
```

### 개발 문서

- 기본 기능의 **표시 이름은 수정 가능**하지만 내부 key는 가능한 한 변경하지 않는 것을 권장합니다.
- 커스텀 기능은 기능 관리에서 생성해 `drive / ars / know / info` 접두 규칙을 유지하세요.
- 기능군 전체 보정은 표시 이름이 아닌 key 접두 기준으로 적용됩니다.
- 아이템 수식에서는 기능 key 또는 현재 표시 이름을 사용할 수 있습니다.
- 다국어 환경을 고려한 데이터라면 기능 key를 이용한 수식 참조가 가장 안정적입니다.
- 콤보와 아이템의 연결 관계를 수정한 뒤에는 실제 채팅/판정 흐름을 한 번 확인하는 것을 권장합니다.

### 라이선스·크레딧

이 소프트웨어의 소스 코드는 `LICENSE.md`에 명시된 MIT License를 따릅니다.

Double Cross 및 관련 게임 콘텐츠의 권리는 각 권리자에게 있습니다. 이 저장소의 라이선스는 소프트웨어 구현 자체에 적용됩니다.

제작: **LichSOMA**

### 업데이트 내역

#### 2.1.2 업데이트

- 테마별 입력 안내 문구와 입력 커서의 가시성을 개선했습니다.
- 플레이스홀더 전용 색상을 분리하고 입력값의 명도를 조정해, 안내 문구와 실제 값을 명확히 구분했습니다.

#### 2.1.1 업데이트

- 테마 적용 시 버튼 UI를 개선했습니다.

#### 2.1.0 업데이트

- 클라이언트별 시스템 테마(심플 다크·심플 라이트·터미널 그린·터미널 레드)와 시스템 웹폰트 CSS를 추가했습니다. DX3rd 시트·전용 다이얼로그·Action UI에 적용하며, 공통 창과 다른 모듈의 UI는 제외합니다.
- 시트 구분선·기능 관리·헤더 버튼의 표시를 정리했습니다.
- 공격 후처리·대상 효과 적용과 해제, 침식률·무기 비용·명중·가드 처리를 보완했습니다.
- 커스텀 기능 판정과 아이템 검색 동작을 개선했습니다.

#### 2.0.0 업데이트

- 가드·장갑·경감 등 수치 효과에 `nD10` 수식을 지원하며, 사용 시 굴린 값을 Applied 효과로 고정합니다.
- 다중 GM/플레이어 환경의 액터 변경·GM 대행을 단일 실행자로 모아 중복 적용을 줄였습니다.
- 기능·능력치가 다른 콤보 판정, 확장 상태이상의 대상·발동 조건과 포트레잇 표시를 보완했습니다.

---

<a id="readme-ja"></a>

## 日本語

### はじめに

Foundry Virtual Tabletopで **ダブルクロス The 3rd Edition** をプレイするためのゲームシステムです。

このシステムは、Character/NPCシート、判定とダメージ処理、侵蝕率とバックトラック、ロイス、エフェクト、コンボ、装備、戦闘プロセス、Action HUD/Action UI、FS判定用のFocusアクター、Crawling Chaos（CRC）関連機能などをサポートします。

> このパッケージはゲームシステムの実装のみを提供します。ルールブックの公式データやコンペンディウムは含まれていません。実際のプレイに使用するエフェクト、装備、ワークス、シンドロームなどのデータは、ユーザー側で作成するか別途用意してください。

### 対応環境・依存関係

- **Foundry VTT**: v14
- **システムバージョン**: 2.1.2
- **対応言語**: 한국어 / 日本語 / English

2.1.2はFoundry VTT 14を基準に制作されています。以前のFoundryバージョンでの動作は保証されません。

### インストール

手動で配置するか、配布されたManifest URLをインストール画面の **Manifest URL** 欄に直接入力します。

1. システムフォルダーをFoundryユーザーデータの `Data/systems/dx3rd-fvtt` に配置します。
2. フォルダー直下に `system.json` があることを確認します。
3. FVTTを起動し、**Double Cross 3rd** システムでワールドを作成します。

直接インストール用Manifest URL:

```text
https://github.com/lichsoma/dx3rd-fvtt/releases/latest/download/system.json
```

更新後はブラウザーを再読み込みしてください。再読み込みが必要なワールド設定を変更した場合はワールドも再読み込みします。

### 主な機能・使い方

- **Character / NPC / Focusアクターシート**
- **能力値・技能判定とDX3rd専用ダイス処理**
- **ダメージロール、装甲、ガード、ダメージ軽減、HP適用**
- **コア / EA / 起源種の侵蝕率ルール**
- **バックトラック処理**
- **ワークス、シンドローム、エフェクト、コンボ、武器、防具、ヴィークルなどのデータ管理**
- **ロイス / タイタス / 昇華の管理**
- **Action UIとAction HUD**
- **セットアップ → イニシアチブ → メイン → クリンナップの戦闘プロセス**
- **DX3rd専用Combat Carousel**
- **FS判定とFocusアクター**
- **CRCの術式、恐怖、狂気および関連オプション**
- **カスタム技能と技能グループ補正**
- **エフェクト・コンボ・装備などの数式から能力値・技能・レベル・魔術ロール結果を参照**
- **韓国語 / 日本語 / 英語ローカライズ**

#### クイックスタート

新しいワールドでは、次の順番で設定するとスムーズに始められます。

1. **Configure Settings → System Settings → 技能管理**を開き、使用する技能名とカスタム技能を確認します。
2. **侵蝕率による修正の初期値**を、キャンペーンに合わせて `コア / EA / 起源種` から選択します。
3. CRCを使用する場合は **クロウリングケイオスを有効化** と必要なCRCオプションを有効にします。
4. Characterアクターを作成し、ワークス、シンドローム、能力値経験点、技能経験点を入力します。
5. エフェクト、コンボ、武器、その他の装備・データを作成してアクターに追加します。
6. シーンにトークンを配置して選択すると、画面右側の **Action UI** から判定や各種データに素早くアクセスできます。
7. 戦闘ではトークンをCombat Trackerに登録して戦闘を開始します。システムがセットアップ → イニシアチブ → メイン → クリンナップの流れを管理します。

以下では、実際の使用順に沿って各機能を説明します。

#### キャラクターとNPC

##### Character

プレイヤーキャラクター用の基本アクターです。侵蝕率、HP、行動値、移動、常備P、財産P、能力値、技能、ワークス、シンドローム、エフェクト、コンボ、装備、ロイスなどを管理します。

シート上部では次の項目を素早く確認できます。

- 侵蝕率ルールと現在の侵蝕率
- 侵蝕率によるダイス/レベル補正
- バックトラック
- 名前とコード（コードネーム）
- 現在の判定情報
- 経験点
- 常備P
- HP / 行動値 / 移動 / 財産P
- 肉体 / 感覚 / 精神 / 社会と各技能

能力値名または技能名をクリックすると対応する判定を実行できます。

> **注記:** シート上の `コード` は、ルール上の **コードネーム** を名前欄の限られた幅に収めるためだけに短縮したUI表記です。別のルール用語を意味するものではありません。

###### シートタブ

Characterシートでは、主に次のデータを分けて管理します。

- 詳細: ワークス、シンドローム、出自/経験/邂逅/覚醒/衝動などのキャラクター情報
- コンボ
- エフェクト
- 特殊: CRC機能を使用する場合の関連データ
- 装備
- ロイス
- レコード
- 適用効果

##### NPC

敵対者や一般NPC用のアクターです。NPC専用の能力値設定と戦闘利用をサポートします。Combat TrackerやAction HUDでは味方/敵などに分類して表示できます。

##### Focus

FS判定の進行状態を管理するアクターです。進行値、最大進行値、技能、難易度、最大達成値、終了条件、ハプニング、進行値イベントなどを記録できます。

Focusアクターは通常の戦闘員ではなく、FS判定の状態を管理するためのデータです。戦闘と併用すると、ラウンド進行とFS判定処理を連動させることができます。

#### 技能

キャラクターの技能は **技能管理** で定義したワールド共通設定を使用します。基本技能の表示名は変更でき、カスタム技能も能力値グループごとに追加できます。

自動化では技能の **表示名とkeyを区別**します。表示名は自由に変更できますが、技能グループ補正はkey接頭辞を基準に処理されます。

- 運転系: `drive...`
- 芸術系: `ars...`
- 知識系: `know...`
- 情報系: `info...`

技能管理で新しいカスタム技能を作成すると、所属グループに応じてkey接頭辞が自動で正規化されます。たとえば肉体グループでは `car`、`Car`、`CAR`、`DriveCar`、`drivecar` のいずれも `drivecar` になります。

技能の表示名は作成後も自由に変更できます。数式では技能keyまたは現在の表示名を参照できます。

判定時、システムまたはワールドで定義されている技能がアクターデータに存在しない場合、その技能値は **0** として扱われます。基本能力値は基本技能の定義またはカスタム技能の所属能力値を使用し、コンボやエフェクトなどで能力値が別途指定されている場合は、その指定が優先されます。

##### 技能グループ全体への補正

エフェクトや装備などの **能力値／技能追加** の条件として `Drive`、`Ars`、`Know`、`Info` を指定すると、その接頭辞で始まるすべての技能keyに補正が適用されます。

- `Drive` → `drive...`
- `Ars` → `ars...`
- `Know` → `know...`
- `Info` → `info...`

互換性のため、CRCの基本 `cthulhu` 技能（表示名 `知識：クトゥルフ`）にも `Know` 補正が適用されます。

#### エフェクトとコンボ

##### エフェクト（Power）

エフェクトではDX3rdのエフェクトデータを管理します。レベル、タイミング、技能、難易度、対象、射程、侵蝕値、制限、使用回数、各種能力値／技能補正などを設定できます。

適用可能なエフェクトは **適用（Active）** 状態に応じてアクターの派生能力値や判定に補正を与えます。**能力値／技能追加** では、対象、条件、タイミング、数式を組み合わせて、特定の能力値・技能または技能グループ全体に補正を与えられます。

自分自身を再参照して無限ループを起こす可能性がある加算数式は、保存時に安全のため除去される場合があります。

##### コンボ（Combo）

コンボには使用するエフェクトを登録できます。コンボ使用時には登録エフェクトの使用可否とデータを確認し、その後の判定/チャット処理へ進みます。

登録したエフェクトが削除されている、または使用回数を使い切っている場合、システムがコンボの使用を制限することがあります。

#### 装備とその他のデータ

武器、防具、ヴィークルだけでなく、ワークス、シンドローム、ロイス、術式などのシステムデータもFoundry内部では `Item` ドキュメントとして保存されます。このREADMEでは混乱を避けるため、可能な限りルール上の名称で区別して説明します。

| 種類 | 用途 |
|---|---|
| Syndrome | シンドロームと能力値補正 |
| Works | ワークスと基本技能/能力値補正 |
| Weapon | 武器 |
| Protect | 防具 |
| Vehicle | ヴィークル |
| Connection | コネ |
| Etc | その他の装備/データ |
| Expendable | 使い捨て装備 |
| Grimoire | 魔導書 |
| Psionic | サイオニック |
| Spell | CRC術式 |
| Lois | ロイス / タイタス / メモリーなど |
| Record | セッション記録 |
| Applied | 適用効果データ |

シートの `+` ボタンから新しいデータを作成するか、既存データをアクターシートへドラッグして追加できます。

##### 装備

武器、防具、ヴィークル、コネ、その他の装備、使い捨て装備をアクターに追加できます。適用状態と設定に応じて、攻撃力、ガード、装甲、移動、能力値／技能補正などが派生値に反映されます。

装備で **購入** にチェックを入れた場合、その装備の常備化コストによってキャラクターの残り常備Pは減少しません。

##### ワークスとシンドローム

ワークスとシンドロームは能力値・技能の基本値や補正計算に使用されます。キャラクターに追加されたデータは派生値の計算へ自動的に反映されます。

##### その他のデータ

ロイスについては **ロイスと昇華**、CRCの術式・魔導書・恐怖・狂気については **拡張ルール** の項目で詳しく説明します。

#### 判定と数式

##### 基本判定

Characterシートで能力値または技能をクリックすると判定ダイアログを開けます。武器、コンボ、エフェクト、術式などのチャットカードから必要な判定へ進むこともできます。

戦闘外の **登場判定 / 衝動判定 / 恐怖判定** は、Token Controlsの **ナラティブロール** ボタンからも実行できます。

##### 数式の角括弧参照

数式では角括弧トークンを使用して、現在のアクターやデータの値を参照できます。

例:

```text
[レベル] + [肉体]
[Lv] + [BODY]
[白兵] + 2
[Melee] + 2
[運転：四輪]
[drivecar]
```

主な参照は次のとおりです。

- レベル: `[레벨]`, `[Level]`, `[Lv]`, `[レベル]`
- 能力値: 肉体/Body/육체、感覚/Sense/감각、精神/Mind/정신、社会/Social/사회
- 基本技能: 各言語の技能名と互換用英語別名
- カスタム技能: **技能keyまたは現在の表示名**

英語の別名は大文字・小文字を区別しません。たとえば `[BODY]`、`[Body]`、`[body]` は同じ参照です。

カスタム技能のkey/nameは多言語互換別名より優先して解決されます。そのため、カスタム技能名が `Art` や `Knowledge` など既存の互換別名と同じでも、そのカスタム技能を正常に参照できます。

> `Drive / Ars / Know / Info` は技能グループ全体へ補正を与えるための **条件グループ** です。グループ内の複数技能値をひとつの数値へ合算する通常の数式トークンではありません。

##### 魔術ロール結果の参照

CRC術式の一部の数式では、直前の魔術ロール結果を参照できます。

対応トークン:

```text
[DX3rd.Spells.Roll]
[마술 굴림]
[魔術ロール]
[Spell Roll]
```

`[Spell Roll]` は大文字・小文字を区別しません。

術式のダメージダイス数式では魔術ロール結果を 10 で割って切り捨てた値を使用し、抵抗難易度など達成値全体を必要とする箇所では魔術ロールの結果全体を使用します。

#### 侵蝕率とバックトラック

Characterシート最上部で侵蝕率を直接変更できます。侵蝕率が変化すると、選択したルールに応じてダイス/レベル補正が自動更新されます。

**バックトラック** ボタンはCharacterアクターで使用できます。バックトラックダイアログでは現在の侵蝕率を基準に、メモリー、Eロイス、ロイス、追加ロールなど必要な手順を進め、最終侵蝕率と成功/失敗結果を記録します。

登場判定や衝動判定など侵蝕率を増加させるシステム機能は、必要に応じてチャットにも変化内容を出力します。

#### Action UIとAction HUD

##### Action UI

Action UIは、現在 **選択しているトークン** を基準に画面右側へ表示されるクイックアクションメニューです。

非戦闘時は判定、イージーエフェクト、エフェクト、コンボ、装備、ロイスなど主要機能へアクセスできます。戦闘中は現在のプロセスとタイミングに応じて使用可能な行動やデータを整理して表示します。

##### Action HUD

Token Controlsの **Action HUD** ボタンでHUDを開閉できます。

アクターシートのHUD設定では、アクターを `Player / Ally / Enemy / Troop / NPC（非表示）` に分類し、HUD画像を設定できます。HUDからHPと侵蝕率を素早く確認でき、権限がある場合は値を変更できます。

FocusアクターはFS管理用のためAction HUDの対象外です。

#### 戦闘

トークンをFoundryのCombat Trackerに登録して戦闘を開始すると、DX3rd専用の戦闘進行が始まります。

基本的な流れは次のとおりです。

```text
セットアッププロセス
    ↓
イニシアチブプロセス
    ↓
メインプロセス
    ↓
次のイニシアチブ / メインプロセス
    ↓
クリンナッププロセス
    ↓
次のラウンド
```

GMはセットアッププロセス終了後、**セットアップ完了** を押してイニシアチブへ進みます。メインプロセス中の現在の戦闘参加者は、Combat Trackerから **行動終了** または **行動待機** を選択できます。

戦闘中に行動値が変更された場合はCombat Trackerのイニシアチブにも反映されます。戦闘終了時には関連する戦闘状態とUIが整理されます。

##### 専用戦闘トラッカー

システム設定で有効にすると、画面下部にDX3rd専用Combat Carouselを表示します。一度に表示するスロット数は 5 または 7 から選択できます。

Combat Carouselは現在のラウンドとプロセス、戦闘参加者の順番、現在の行動状態を素早く確認するための補助UIです。Foundry標準のCombat Trackerと併用できます。

#### シーン管理とナラティブロール

Token ControlsにはDX3rdプレイ用の補助ツールが追加されます。

##### シーン管理

GM専用の **シーン管理** ボタンでは、シーン番号とシーンタイトルを入力し、接続中プレイヤーの登場有無を選択できます。使用したシーンは現在のセッションの過去シーン一覧に記録されます。

プリプレイ / アフタープレイのメッセージも同じツールから出力できます。

##### ナラティブロール

**ナラティブロール** ボタンでは、選択中のトークンまたは現在のユーザーに割り当てられたCharacterを基準に、次の判定を素早く実行できます。

- 登場判定
- 衝動判定
- CRC使用時の恐怖判定

#### 拡張ルール

##### FS判定

FS判定は **Focusアクター** で進行状態を管理します。進行値、最大進行値、技能、難易度、最大達成値、終了条件、ハプニング、進行値イベントなどを設定できます。

戦闘と併用する場合は、ラウンド進行とFS判定処理を連動させることができます。

##### CRC / 術式 / 恐怖と狂気

CRCモードを有効にすると、CharacterシートとシステムデータにCRC関連機能が追加されます。

術式データは魔術ロール、発動、抵抗、ダメージ数式などの処理をサポートします。魔導書には関連する術式を登録し、使用時に必要な術式を選択できます。

恐怖判定に失敗した場合は一時的恐怖を選択またはロールでき、永続的狂気に関する処理もサポートします。CRCを使用しないキャンペーンでは、これらの機能を有効にする必要はありません。

#### ロイスと昇華

ロイスデータでは、ロイス状態、タイタス、昇華などを管理できます。使用可能な昇華効果は、現在のロイス状態や状況に応じてダイアログに表示されます。

システム設定で **ロイス昇華カットイン** を有効にすると、昇華確定時にカットイン演出を表示できます。別途サウンドファイルと音量も設定できます。

#### 使用上のヒントとトラブルシューティング

##### Action UIが表示されません

Action UIは基本的に選択中トークンのアクターを使用します。次を確認してください。

1. シーンにトークンが配置されているか
2. 使用するトークンを実際に選択しているか
3. そのアクターへのアクセス権限があるか
4. 戦闘のメインプロセス中なら、現在操作すべきトークンを選択しているか

##### 新しいカスタム技能にグループ補正が適用されません

技能の **表示名ではなくkey** を確認してください。

- 運転: `drive...`
- 芸術: `ars...`
- 知識: `know...`
- 情報: `info...`

技能管理から新しい技能を追加すると、この接頭辞は自動で正規化されます。

##### 数式の `[技能名]` が数値に変換されません

現在のアクターが実際にその技能を持っているか確認し、技能管理でkeyと表示名を確認してください。カスタム技能はkeyまたは現在の表示名で参照できます。

`Drive / Ars / Know / Info` 自体は技能グループ条件用の値であり、`[Drive]` のような記述でグループ全体の技能値を取得するためのものではありません。

##### エフェクト/装備の補正が適用されません

エフェクトや装備の適用状態、属性種別、タイミング、条件を確認してください。特に能力値／技能追加の数式は、同じ値を循環参照する構造にならないようにしてください。

##### 設定を変更してもUIがすぐ変わりません

一部のワールド設定はワールドの再読み込みが必要です。設定説明でreloadが必要とされている場合は、保存後にワールドを再読み込みしてください。

##### CRCの入力欄が表示されません

**クロウリングケイオスを有効化** が有効になっていることを確認し、ワールドを再読み込みしてください。

##### 対象へ効果や回復を適用できません

アクター/トークンの権限と、GMが接続しているかを確認してください。一部の対象更新は十分な権限を持つクライアントまたはGMを通じて処理されます。

##### 使用上のヒント

- 技能の表示名は自由に変更できますが、自動化とグループ補正のため **技能keyは可能な限り維持**することを推奨します。
- カスタム技能は技能管理から作成し、`drive / ars / know / info` の接頭辞ルールを維持してください。
- エフェクト、コンボ、装備などの数式では、表示文字列を直接ハードコードするより `[レベル]`、`[肉体]`、`[技能名]` または技能keyを参照する方が保守しやすくなります。
- コンボに登録したエフェクトを削除・交換した場合は、コンボ構成を再確認してください。
- ワールド全体のルールを大きく変更する前にワールドをバックアップすることを推奨します。

### 設定

#### 技能管理

**Configure Settings → System Settings → 技能管理** で、ワールド全体で使用する技能を管理します。

基本技能の **表示名は変更できます**。表示名を変更しても内部keyは維持されるため、既存のキャラクターデータや判定構造はそのまま使用できます。

カスタム技能は能力値グループごとに追加できます。新しいカスタム技能のkeyには次の接頭辞が使用されます。

| 能力値 | 技能グループ | 自動key接頭辞 |
|---|---|---|
| 肉体 | 運転 | `drive` |
| 感覚 | 芸術 | `ars` |
| 精神 | 知識 | `know` |
| 社会 | 情報 | `info` |

たとえば肉体グループに新しい技能を追加する場合、keyに `car`、`Car`、`CAR`、`DriveCar`、`drivecar` のどれを入力しても、新しいkeyは `drivecar` に正規化されます。すでに `drive` で始まっている場合、接頭辞は重複して追加されません。

表示名には、現在のFoundry言語に対応する技能グループ名が自動で付与されます。日本語環境で肉体技能の名前に `四輪` と入力すると `運転：四輪` として作成されます。作成後は技能管理画面で表示名を自由に変更できます。

##### 技能グループ全体への補正

**能力値／技能追加**などの条件として `Drive`、`Ars`、`Know`、`Info` を指定すると、対応する接頭辞で始まるすべての技能keyに補正が適用されます。

- `Drive` → `drive...`
- `Ars` → `ars...`
- `Know` → `know...`
- `Info` → `info...`

CRCの基本 `cthulhu` 技能（表示名 `知識：クトゥルフ`）は互換性のため `Know` グループの補正を受けます。

技能グループ補正は **表示名ではなくkeyを基準**に処理されます。カスタム技能は、技能管理で自動生成される接頭辞付きkeyをそのまま使用することを推奨します。

#### 侵蝕率ルール

**侵蝕率による修正の初期値** は、新しく作成するCharacterアクターに適用する初期ルールを決定します。

- コア
- EA
- 起源種

キャラクター作成後は、Characterシート上部から個別に変更できます。侵蝕率が変化すると、選択したルールに応じてダイスボーナスとエフェクトレベル補正が自動計算されます。

#### CRC関連設定

Crawling Chaosステージを使用する場合は **クロウリングケイオスを有効化** を有効にします。CRC専用の魔術、恐怖、狂気、関連データ・オプションが必要なキャンペーンで使用します。

**クロウリングケイオス侵蝕率設定** は、CRC固有の登場侵蝕率ルールを適用する場合に使用します。

CRCを使用しないワールドでは、一部のCRC専用入力欄やオプションはUIに表示されません。CRCを一度無効にしてから再度有効にした場合も、既存データは可能な限り保持されるよう設計されています。

#### その他の主な設定

- **基本クリティカル値**: ワールドの基本クリティカル値を設定します。
- **ハウスルール：簡略化移動ルール**: 戦闘移動を `[行動値 / 2] + 2` で計算します。
- **ヴィークルのスポットルールを適用**: CRCのヴィークル移動関連オプションを適用します。
- **変異暴走ルールを適用**: 変異暴走関連の処理を有効にします。
- **カラーロイスルールを適用**: カラーロイス関連の処理を有効にします。
- **チャットメッセージにアイテムアイコンを表示**: データをチャットへ送信するときのアイコン表示を設定します。
- **専用戦闘トラッカーを有効化**: 画面下部のCombat Carouselと表示スロット数を設定します。
- **Action HUDの自動動作**: ワールド読み込み、戦闘開始、戦闘終了時のAction HUDの自動開閉を設定します。
- **Action UI効果音**: Action UIボタンのローカル効果音を有効・無効にします。
- **ロイス昇華カットイン**: 昇華時のカットインと任意のサウンドを使用します。
- **Action HUD / Action UI WebフォントCSS**: 各UIに使用するWebフォントCSSを直接指定できます。
- **システムテーマ**: シンプルダーク（標準）・シンプルライト・ターミナルグリーン・ターミナルレッドをクライアント別に選択します。DX3rdのシート・専用ダイアログ・Action UIに適用し、ターミナルテーマではシートにCRT効果を表示します。共通ウィンドウ・他モジュール・チャットカード・Action HUDのテーマは変更しません。
- **システムWebフォントCSS**: GM専用のワールド設定で、DX3rdのシート・専用ダイアログに適用します。空欄ではテーマの標準フォントを使用します。
- **チャットカードWebフォントCSS**: GM専用のワールド設定で、カードのタイトル・表・判定・ダイスとHTMLログに適用します。空ならシステムWebフォント、両方空ならチャットテーマの標準フォントを使用します。話者ヘッダーと通常チャットはSpeaker Selector、Action UIとHUDは各専用フォント設定を使用します。設定順はシステムテーマ → システムWebフォント → カードWebフォント → HUD → Action UIです。
- **シートの区切り線**: 各テーマに合う控えめな線を表示し、傾いたセルの形状やリソースバーの色を維持します。

### 開発資料

- 基本技能の **表示名は変更可能**ですが、内部keyは可能な限り変更しないことを推奨します。
- カスタム技能は技能管理から作成し、`drive / ars / know / info` のkey接頭辞ルールを維持してください。
- 技能グループ全体への補正は表示名ではなくkey接頭辞を基準に適用されます。
- エフェクト、コンボ、装備などの数式では、技能keyまたは現在の表示名を使用できます。
- 多言語環境を考慮する場合は、技能keyを使った数式参照が最も安定します。
- コンボに紐づくエフェクトや関連データを変更した後は、実際のチャット/判定フローを一度確認することを推奨します。

### ライセンス・クレジット

このソフトウェアのソースコードは `LICENSE.md` に記載されたMIT Licenseに従います。

Double Crossおよび関連ゲームコンテンツの権利は、それぞれの権利者に帰属します。このリポジトリのライセンスはソフトウェア実装そのものにのみ適用されます。

制作: **LichSOMA**

### 更新履歴

#### 2.1.2 更新

- テーマごとの入力ヒントと入力カーソルの視認性を改善しました。
- プレースホルダー専用の配色と入力値の明度を調整し、案内文と入力済みの値を区別しやすくしました。

#### 2.1.1 更新

- テーマ適用時のボタンUIを改善しました。

#### 2.1.0 更新

- クライアント別のシステムテーマ（シンプルダーク・シンプルライト・ターミナルグリーン・ターミナルレッド）とシステムWebフォントCSSを追加しました。DX3rdのシート・専用ダイアログ・Action UIに適用し、共通ウィンドウや他モジュールのUIは除外します。
- シートの区切り線・技能管理・ヘッダーボタンの表示を整理しました。
- 攻撃後処理・対象効果の適用と解除、侵蝕率・武器コスト・命中・ガード処理を改善しました。
- カスタム技能判定とアイテム検索を改善しました。

#### 2.0.0 更新

- ガード・装甲・軽減などの数値効果で `nD10` 式を使用し、ロール結果をApplied効果として固定できます。
- 複数GM/プレイヤー環境のアクター更新とGM代理処理を単一実行者へ集約し、重複適用を抑えました。
- 技能と能力値が異なるコンボ判定、拡張状態異常の対象・発動条件、ポートレート表示を改善しました。

---

<a id="readme-en"></a>

## English

### Introduction

A game system for playing **Double Cross 3rd Edition** in Foundry Virtual Tabletop.

This system supports Character/NPC sheets, checks and damage handling, Encroachment Rate and Backtrack, Loises, Powers, Combos, equipment, the combat process, Action HUD/Action UI, Focus actors for FS Checks, and Crawling Chaos (CRC) features.

> This package provides the game-system implementation only. It does not include official rulebook data or compendiums. Powers, equipment, Works, Syndromes, and other game data used in play must be created by the user or prepared separately.

### Compatibility and Dependencies

- **Foundry VTT**: v14
- **System version**: 2.1.2
- **Languages**: 한국어 / 日本語 / English

Version 2.1.2 is built for Foundry VTT 14. Operation on earlier Foundry versions is not guaranteed.

### Installation

Install manually or paste the supplied manifest URL directly into the installation screen’s **Manifest URL** field.

1. Place the system folder in `Data/systems/dx3rd-fvtt` under your Foundry user-data directory.
2. Check that `system.json` is directly inside that folder.
3. Start FVTT and create a world using **Double Cross 3rd**.

Direct installation manifest URL:

```text
https://github.com/lichsoma/dx3rd-fvtt/releases/latest/download/system.json
```

Refresh the browser after updating. Reload the world after changing a setting that requires a reload.

### Features and Usage

- **Character / NPC / Focus actor sheets**
- **DX3rd attribute and skill checks with dedicated dice handling**
- **Damage Rolls, Armor, Guard, damage reduction, and HP application**
- **Core / EA / Origin Breed Encroachment Rate rules**
- **Backtrack processing**
- **Works, Syndromes, Powers, Combos, weapons, armor, vehicles, and other game data**
- **Lois / Titus / Sublimation management**
- **Action UI and Action HUD**
- **Setup → Initiative → Main → Cleanup combat process**
- **Dedicated DX3rd Combat Carousel**
- **FS Checks and Focus actors**
- **CRC spells, Fear, Madness, and related options**
- **Custom skills and skill-group modifiers**
- **Formula references to attributes, skills, levels, and Spell Roll results in Powers, Combos, equipment, and other data**
- **Korean / Japanese / English localization**

#### Quick Start

For a new world, the following order is the simplest way to get started.

1. Open **Configure Settings → System Settings → Skill Management** and review the skill names and any custom skills you want to use.
2. Set **Default Encroachment Rate Modifiers** to the rule used by your campaign: `Core / EA / Origin Breed`.
3. If your campaign uses CRC, enable **Enable Crawling Chaos** and any CRC options you need.
4. Create a Character actor and enter its Works, Syndromes, attribute XP, and skill XP.
5. Create Powers, Combos, weapons, and other equipment/game data and add them to the actor.
6. Place the token in a Scene and select it. The **Action UI** on the right side of the screen gives quick access to checks and game data.
7. For combat, add tokens to the Combat Tracker and start combat. The system manages the Setup → Initiative → Main → Cleanup flow.

The sections below follow the normal order in which these features are used.

#### Characters and NPCs

##### Character

The main actor type for player characters. It manages Encroachment Rate, HP, Initiative, movement, Stock, Saving, attributes, skills, Works, Syndromes, Powers, Combos, equipment, Loises, and related data.

The top of the sheet provides quick access to:

- Encroachment Rate rule and current Encroachment Rate
- Encroachment-based dice/level modifiers
- Backtrack
- Name and Code (Code Name)
- Current check information
- Experience Points
- Stock
- HP / Initiative / movement / Saving
- Body / Sense / Mind / Social and their skills

Click an attribute or skill name to make the corresponding check.

> **Note:** The sheet label `Code` is an abbreviated UI label for **Code Name**. It is shortened only to fit the limited width of the name area and does not represent a different rules term.

###### Sheet Tabs

The Character sheet separates its data into the following areas:

- Details: Works, Syndromes, Origin/Experience/Encounter/Awakening/Impulse, and other character information
- Combos
- Powers
- Specials: CRC-related data when those features are enabled
- Equipment
- Loises
- Records
- Applied Effects

##### NPC

Used for enemies and general NPCs. It supports NPC-specific attribute configuration and combat use. NPCs can be categorized for ally/enemy display in the Combat Tracker and Action HUD.

##### Focus

A Focus actor manages FS Check progress. It can store Progress, Maximum Progress, skill, Difficulty, Maximum Result, completion conditions, Happenings, and Progress Events.

A Focus actor is not a normal combatant. It is a data actor for tracking an FS Check. When used together with combat, FS processing can be tied to round progression.

#### Skills

Character skills use the world-wide configuration defined in **Skill Management**. Default skill display names can be edited, and custom skills can be added to each attribute group.

Automation distinguishes between a skill's **display name and key**. Display names can be edited freely, while skill-group modifiers use key prefixes.

- Drive skills: `drive...`
- Ars skills: `ars...`
- Know skills: `know...`
- Info skills: `info...`

When a new custom skill is created in Skill Management, its key prefix is normalized automatically. In the Body group, for example, `car`, `Car`, `CAR`, `DriveCar`, and `drivecar` all become `drivecar`.

A skill's display name remains editable after creation. Formulas may reference either the skill key or the skill's current display name.

During a check, if a skill is defined by the system or world settings but has no row in the actor data, its skill value is treated as **0**. Its default attribute comes from the built-in or custom skill definition; an explicit attribute override from a Combo, Power, or similar source takes precedence.

##### Skill-Group Modifiers

When `Drive`, `Ars`, `Know`, or `Info` is used as the conditional target of an **Attribute/Skill Add** modifier on a Power, equipment entry, or similar data, the modifier applies to all skill keys beginning with that prefix.

- `Drive` → `drive...`
- `Ars` → `ars...`
- `Know` → `know...`
- `Info` → `info...`

For compatibility, the default CRC `cthulhu` skill also receives `Know` modifiers.

#### Powers and Combos

##### Power

Powers store DX3rd Power data. You can configure Level, Timing, Skill, Difficulty, Target, Range, Encroachment, restrictions, usage limits, and various attribute/skill modifiers.

Applicable Powers can affect derived attributes and checks while **Active**. Under **Attribute/Skill Add**, you can combine a target, conditional target, timing, and formula to modify a specific attribute, a specific skill, or an entire skill group.

Additive formulas that would recursively reference themselves and create an infinite loop may be removed when the data is saved.

##### Combo

A Combo can link the Powers used by that Combo. When a Combo is used, the system checks the linked Powers and continues into the relevant check/chat processing.

If a registered Power has been deleted or has exhausted its available uses, the system may prevent the Combo from being used.

#### Equipment and Other Data

Weapons, armor, and vehicles are not the only data stored as Foundry `Item` documents. Works, Syndromes, Loises, Spells, and other system data also use Foundry's Item document internally. To avoid confusion, this README refers to them by their game-rule names wherever possible.

| Type | Purpose |
|---|---|
| Syndrome | Syndrome and attribute modifiers |
| Works | Works and base attribute/skill modifiers |
| Weapon | Weapon |
| Protect | Armor |
| Vehicle | Vehicle |
| Connection | Connection |
| Etc | Other equipment/data |
| Expendable | Consumable equipment |
| Grimoire | Grimoire |
| Psionic | Psionic |
| Spell | CRC Spell |
| Lois | Lois / Titus / Memory and related data |
| Record | Session record |
| Applied | Applied-effect data |

Use the `+` buttons on actor sheets to create new data, or drag existing data onto an actor sheet.

##### Equipment

Weapons, armor, vehicles, Connections, other equipment, and consumable equipment can be added to actors. Depending on their Active state and settings, they may affect Attack Power, Guard, Armor, movement, attributes, skills, and other derived values.

If **Procure** is checked on an equipment entry, that equipment's Stock cost does not reduce the character's remaining Stock.

##### Works and Syndromes

Works and Syndromes contribute to base attributes, base skills, and related modifiers. Data attached to the Character is automatically included in derived-value calculations.

##### Other Data

Loises are covered under **Loises and Sublimation**. CRC Spells, Grimoires, Fear, and Madness are covered under **Extended Rules**.

#### Checks and Formulas

##### Basic Checks

Click an attribute or skill on the Character sheet to open its check dialog. Checks can also be continued from chat cards for weapons, Combos, Powers, Spells, and other data.

Outside combat, **Scene Entry Check / Impulse Check / Fear Check** can also be made from the **Narrative Checks** button under Token Controls.

##### Bracket References in Formulas

Formulas can use bracket tokens to reference the current actor or data values.

Examples:

```text
[Level] + [Body]
[Lv] + [BODY]
[Melee] + 2
[Drive: Car]
[drivecar]
```

Representative references include:

- Level: `[레벨]`, `[Level]`, `[Lv]`, `[レベル]`
- Attributes: Body/육체/肉体, Sense/감각/感覚, Mind/정신/精神, Social/사회/社会
- Default skills: localized skill names and supported compatibility aliases
- Custom skills: **skill key or current display name**

English aliases are case-insensitive. `[BODY]`, `[Body]`, and `[body]`, for example, all refer to the same value.

Custom-skill keys and names take priority over multilingual compatibility aliases. Therefore, a custom skill whose display name is `Art` or `Knowledge` still resolves to that custom skill rather than being intercepted by a compatibility alias.

> `Drive / Ars / Know / Info` are **conditional groups** for applying modifiers to a skill group. They are not ordinary formula tokens that combine every skill in that group into one numeric value.

##### Referencing a Spell Roll Result

Some CRC Spell formulas can reference the immediately preceding Spell Roll result.

Supported tokens:

```text
[DX3rd.Spells.Roll]
[마술 굴림]
[魔術ロール]
[Spell Roll]
```

`[Spell Roll]` is case-insensitive.

In a Spell damage-dice formula, the Spell Roll result is divided by 10 and rounded down. In locations such as Resistance Difficulty that require the full Result, the complete Spell Roll result is used.

#### Encroachment Rate and Backtrack

The current Encroachment Rate can be edited directly at the top of the Character sheet. Changes automatically update dice and level modifiers according to the selected Encroachment rule.

The **Backtrack** button is available on Character actors. The Backtrack dialog processes the necessary steps using the current Encroachment Rate, including Memories, E-Loises, Loises, and additional rolls, and records the final Encroachment Rate and success/failure result.

System actions that increase Encroachment Rate, such as Scene Entry Checks and Impulse Checks, also post the change to chat when appropriate.

#### Action UI and Action HUD

##### Action UI

The Action UI is a quick-action menu displayed on the right side of the screen for the **currently selected token**.

Outside combat it provides quick access to checks, Simple Powers, Powers, Combos, equipment, Loises, and other major actions. During combat it filters actions and data according to the current process and timing.

##### Action HUD

Use the **Action HUD** button under Token Controls to open or close the HUD.

In an actor's HUD settings, the actor can be categorized as `Player / Ally / Enemy / Troop / NPC (Hidden)` and assigned a HUD image. The HUD provides quick access to HP and Encroachment Rate and, when the user has permission, allows those values to be edited.

Focus actors are excluded from the Action HUD because they are used for FS management rather than normal character display.

#### Combat

Add tokens to Foundry's Combat Tracker and start combat to begin the DX3rd-specific combat flow.

The basic process is:

```text
Setup Process
    ↓
Initiative Process
    ↓
Main Process
    ↓
Next Initiative / Main Process
    ↓
Cleanup Process
    ↓
Next Round
```

After the Setup Process, the GM selects **Setup Complete** to proceed to Initiative. During the Main Process, the active combatant can choose **End Action** or **Wait** from the Combat Tracker.

If Initiative changes during combat, the Combat Tracker initiative is updated as well. When combat ends, related combat state and UI are cleaned up.

##### Dedicated Combat Tracker

When enabled in System Settings, the dedicated DX3rd Combat Carousel is shown at the bottom of the screen. The number of simultaneously visible slots can be set to 5 or 7.

The Combat Carousel is a supplemental UI for quickly reviewing the current round/process, combatant order, and action state. It operates alongside Foundry's standard Combat Tracker.

#### Scene Management and Narrative Checks

DX3rd-specific helper tools are added to Token Controls.

##### Scene Management

The GM-only **Scene Management** tool lets the GM enter a Scene number and Scene title and choose whether each connected player enters the Scene. Used Scenes are recorded in the current session's Scene history.

Pre-Game and After-Game messages can also be posted from the same tool.

##### Narrative Checks

The **Narrative Checks** button uses the selected token, or the Character assigned to the current user, to quickly make:

- Scene Entry Check
- Impulse Check
- Fear Check when CRC is enabled

#### Extended Rules

##### FS Checks

FS Check progress is managed with a **Focus actor**. You can configure Progress, Maximum Progress, skill, Difficulty, Maximum Result, completion conditions, Happenings, and Progress Events.

When FS Checks are used together with combat, their processing can be tied to round progression.

##### CRC / Spells / Fear and Madness

Enabling CRC mode adds Crawling Chaos features to Character sheets and system data.

Spell data supports Spell Rolls, invocation, resistance, damage formulas, and other Spell processing. Grimoires can contain linked Spells and allow the appropriate Spell to be selected when used.

When a Fear Check fails, a temporary Fear can be selected or rolled, and the system also supports handling for Permanent Madness. These features do not need to be enabled in campaigns that do not use CRC.

#### Loises and Sublimation

Lois data can track Lois state, Titus, Sublimation, and related information. Available Sublimation effects are presented in a dialog according to the current Lois state and situation.

If **Lois Sublimation Cut-In** is enabled in System Settings, a cut-in animation can be shown when Sublimation is confirmed. A separate sound file and volume can also be configured.

#### Tips and Troubleshooting

##### The Action UI Is Not Visible

The Action UI normally uses the actor belonging to the selected token. Check the following:

1. Is there a token in the Scene?
2. Is the token actually selected?
3. Do you have permission to access that actor?
4. During the combat Main Process, have you selected the token that should currently act?

##### A New Custom Skill Does Not Receive Its Group Modifier

Check the skill's **key, not its display name**.

- Drive: `drive...`
- Ars: `ars...`
- Know: `know...`
- Info: `info...`

When a new skill is added through Skill Management, the prefix is normalized automatically.

##### `[Skill Name]` in a Formula Does Not Become a Number

Confirm that the current actor actually has that skill and review its key and display name in Skill Management. Custom skills can be referenced by key or by their current display name.

`Drive / Ars / Know / Info` themselves are conditional values for skill groups and are not intended to retrieve the total value of the entire group through `[Drive]` or similar syntax.

##### Power/Equipment Modifiers Are Not Applied

Check the Power/equipment Active state, attribute type, timing, and conditional target. In particular, an Attribute/Skill Add formula must not recursively refer to the same value in a way that creates a circular calculation.

##### I Changed a Setting but the UI Did Not Update

Some world settings require the world to be reloaded. If a setting indicates that a reload is required, reload the world after saving it.

##### CRC Fields Are Not Visible

Confirm that **Enable Crawling Chaos** is enabled, then reload the world.

##### I Cannot Apply an Effect or Healing to a Target

Check actor/token permissions and whether a GM is connected. Some target updates are processed through a client with sufficient permission or through the GM.

##### Usage Tips

- Skill display names may be changed freely, but keeping skill **keys** stable is recommended for automation and group modifiers.
- Create custom skills through Skill Management so the `drive / ars / know / info` prefix rules are preserved.
- In formulas for Powers, Combos, equipment, and other data, using `[Level]`, `[Body]`, `[Skill Name]`, or a skill key is easier to maintain than hard-coding display text.
- If Powers linked to a Combo are deleted or replaced, review the Combo configuration afterward.
- Back up the world before making major changes to world-wide rules.

### Settings

#### Skill Management

Use **Configure Settings → System Settings → Skill Management** to manage the skills used throughout the world.

The **display names of default skills can be edited**. Changing a display name does not change its internal key, so existing character data and check logic continue to work.

Custom skills can be added by attribute group. New custom-skill keys use the following prefixes:

| Attribute | Skill group | Automatic key prefix |
|---|---|---|
| Body | Drive | `drive` |
| Sense | Ars | `ars` |
| Mind | Know | `know` |
| Social | Info | `info` |

For example, when adding a Body skill, entering `car`, `Car`, `CAR`, `DriveCar`, or `drivecar` as the key always normalizes the new key to `drivecar`. If the key already begins with `drive`, the prefix is not duplicated.

The display name automatically receives the skill-group prefix for the current Foundry language. In English, entering `Car` as the name of a Body custom skill creates `Drive: Car`. You can freely edit the display name again after the skill has been created.

##### Skill-Group Modifiers

When `Drive`, `Ars`, `Know`, or `Info` is selected as a conditional target for **Attribute/Skill Add** or a similar modifier, the modifier applies to every skill key that begins with the corresponding prefix.

- `Drive` → `drive...`
- `Ars` → `ars...`
- `Know` → `know...`
- `Info` → `info...`

For compatibility, the default CRC `cthulhu` skill also receives `Know` group modifiers.

Skill-group modifiers are based on the **key**, not the display name. For custom skills, using the prefix generated by Skill Management is recommended.

#### Encroachment Rate Rules

**Default Encroachment Rate Modifiers** determines the initial rule assigned to newly created Character actors.

- Core
- EA
- Origin Breed

After a character is created, this rule can be changed individually from the top of the Character sheet. When the Encroachment Rate changes, the system automatically recalculates the dice bonus and Power level modifier for the selected rule.

#### CRC Settings

Enable **Enable Crawling Chaos** when using the Crawling Chaos stage. This enables CRC-specific magic, Fear, Madness, and related game data/options.

Use **Crawling Chaos Encroachment Settings** when your campaign uses the CRC-specific Scene-entry Encroachment Rate rules.

When CRC is disabled, some CRC-only fields and options are hidden. Existing data is designed to remain preserved as far as possible if CRC is later enabled again.

#### Other Major Settings

- **Default Critical Value**: Sets the world's default Critical Value.
- **House Rule: Simplified Movement**: Calculates Battle Move as `[Initiative / 2] + 2`.
- **Apply Vehicle Spot Rule**: Enables the CRC vehicle-movement option.
- **Apply Mutation Impulse Rules**: Enables Mutation Impulse handling.
- **Apply Color Lois Rules**: Enables Color Lois handling.
- **Show Item Icons in Chat**: Controls whether icons are shown when game data is posted to chat.
- **Enable Dedicated Combat Tracker**: Enables the bottom-screen Combat Carousel and configures how many slots are visible.
- **Action HUD automatic behavior**: Controls whether the Action HUD opens on world load/combat start and closes when combat ends.
- **Action UI Sound Effects**: Enables or disables local Action UI button sounds.
- **Lois Sublimation Cut-In**: Enables a cut-in animation and optional sound when a Lois is Sublimated.
- **Action HUD / Action UI Webfont CSS**: Lets you directly specify webfont CSS for these interfaces.
- **System Theme**: Choose Simple Dark (default), Simple Light, Terminal Green or Terminal Red per client. Applies to DX3rd sheets, owned dialogs and Action UI; terminal themes add CRT effects to sheets. Shared windows, other modules, chat cards and Action HUD keep their own themes.
- **System Webfont CSS**: A GM-only world setting for DX3rd sheets and owned dialogs. Clear it to restore the theme font.
- **Chat Card Webfont CSS**: A GM-only world setting for card titles, tables, judgments and dice, including HTML logs. Empty follows System Webfont; if both are empty, uses the chat theme font. Speaker headers and ordinary chat retain Speaker Selector settings; Action UI and HUD keep their dedicated fonts. Settings appear in this order: System Theme → System Webfont → Chat Card Webfont → HUD Webfont → Action UI Webfont.
- **Sheet Dividers**: Subtle theme-colored lines preserve the existing slanted cells and resource-bar colors.

### Development Documentation

- Default skill **display names can be edited**, but keeping their internal keys unchanged is recommended.
- Create custom skills through Skill Management and preserve the `drive / ars / know / info` key-prefix rules.
- Skill-group modifiers use key prefixes, not display names.
- Formulas in Powers, Combos, equipment, and other data may reference a skill by key or current display name.
- For multilingual worlds, formulas that reference skill keys are the most stable option.
- After changing Powers or related data linked to a Combo, run a real chat/check flow once to verify the result.

### License and Credits

The source code of this software is distributed under the MIT License described in `LICENSE.md`.

Double Cross and related game content are the property of their respective rights holders. The repository license applies only to the software implementation.

Created by **LichSOMA**

### Release Notes

#### 2.1.2 Update

- Improved themed input hints and text cursor visibility.
- Give placeholders dedicated colors and distinguish them clearly from entered values.

#### 2.1.1 Update

- Improved button UI when a theme is applied.

#### 2.1.0 Update

- Added client-level System Theme choices (Simple Dark, Simple Light, Terminal Green and Terminal Red) and System Webfont CSS for DX3rd sheets, owned dialogs and Action UI. Shared windows and other modules' interfaces remain excluded.
- Improved sheet dividers, skill management and header button styling.
- Improved attack follow-up, target effect application and removal, Encroachment, weapon costs, hit modifiers and guard handling.
- Improved custom skill checks and item search behavior.

#### 2.0.0 Update

- Added `nD10` formulas for numeric effects such as Guard, Armor and Damage Reduction, storing each rolled value as an Applied effect.
- Routed actor updates and GM-delegated actions through one executor in multi-GM/player sessions to reduce duplicate application.
- Improved Combo checks with separate skills and attributes, extension condition targets and triggers, and portrait display.
