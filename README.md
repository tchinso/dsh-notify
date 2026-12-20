# DSH Notify

[변경 기록](./CHANGELOG.md) · [라이선스](./LICENSE) · [타사 고지](./NOTICE.md)

<p align="center">
  <img src="./dsh-notify-bell-cover/readme-cover.ko.svg" alt="DSH Notify — 에이전트가 당신을 필요로 하는 순간을 위한 의미 있는 소리" width="100%" />
</p>

**DeepSeek Harness(DSH)용 커뮤니티 알림 플러그인**입니다. 에이전트가 정말로 사용자의 주의를 필요로 하는 순간에, 상황마다 다른 소리로 알려 줍니다.

> 개발자 프리뷰 (Developer Preview). 공식 DeepSeek 플러그인이 아닙니다.

## 주요 기능

- 완료, 승인, 질문, 차단, 오류 — 다섯 가지 이벤트에 각각 다른 의미의 소리
- DSH Web에서의 브라우저 재생(Web Audio)
- Windows / WSL / Linux의 호스트(백엔드) 재생
- DSH Web 설정 메뉴에서 알림 켜기/끄기와 재생 위치 변경
- 밝은 테마 / 어두운 테마 지원
- Phosphor `bell` / `bell-slash` 알림 버튼
- 패키지에 포함된 WAV 음원과 BEL 대체(fallback)
- 이벤트별 음소거와 소리 재매핑
- 완료 알림의 최소 소요 시간 설정
- 공식 DSH Cordis 플러그인 형식과 Schemastery 설정 스키마

## 설치

GitHub 저장소에서만 설치합니다.

```bash
dsh plugin --profile web add github:tchinso/dsh-notify
```

설치 후 DSH Web을 다시 시작하세요. 다른 패키지 이름이나 이전 저장소를 통한 설치 방법은 지원하지 않습니다.

## 빠른 시작

DSH Web을 시작하면 **Session log** 옆에 알림 벨이 나타납니다.

```
Session log   🔔
```

벨을 누르면 알림 설정 메뉴가 열립니다.

- **알림** — 모든 알림 소리를 켜거나 끕니다.
- **재생 위치** — 소리를 어디에서 재생할지 고릅니다.
  - **브라우저** — DSH Web 탭에서 재생합니다.
  - **백엔드** — DSH가 실행 중인 컴퓨터에서 재생합니다.
  - **사용 안 함** — 기록만 남기고 소리는 내지 않습니다.

변경 내용은 바로 적용되고 자동으로 저장됩니다.

### 브라우저 재생과 첫 사용자 동작

브라우저는 자동 재생 정책에 따라 사용자가 페이지를 한 번 조작하기 전까지 소리를 낼 수 없습니다.
알림을 받으려면 DSH Web 페이지를 한 번 클릭하거나 키를 누르세요. 이 동작 뒤에 오디오가 준비되고, 그다음부터는 탭이 뒤에 있어도 소리가 납니다.

브라우저 재생은 브라우저 Notification API를 사용하지 않으며, 알림 권한도 필요 없습니다.

## 재생 위치

### 브라우저 (기본값)

DSH 백엔드가 이벤트를 분류해 SSE(`/notify-bell/events`)로 알림을 보내고, DSH Web이 패키지에 들어 있는 WAV를 Web Audio로 재생합니다.

```text
DSH 백엔드
   ↓ (SSE)
DSH Web
   ↓ (Web Audio)
패키지의 WAV
```

### 백엔드

소리를 브라우저가 아니라 DSH 백엔드가 실행 중인 컴퓨터에서 재생합니다.
WAV를 재생할 때는 다음 순서로 파일을 찾습니다.

1. 설정한 사용자 WAV 디렉터리(`wav.directory`)의 같은 이름 파일
2. 패키지에 포함된 같은 이름의 WAV
3. 터미널 BEL (TTY이고 `wav.fallback: "bell"`일 때)

Windows와 WSL에서는 PowerShell `System.Media.SoundPlayer`를 사용합니다. Linux에서는 실제 재생이 필요할 때 `paplay`, `pw-play`, `aplay`, `ffplay`를 차례로 확인해 사용할 수 있는 플레이어를 사용합니다.

기존 설정 호환을 위해 `soundPack: "default"`를 명시하면 WAV 대신 BEL만 사용합니다.

### 사용 안 함

알림 기록만 남기고 소리는 내지 않습니다.

### 재생 위치에 관한 참고

- 한 번의 알림은 선택한 재생 위치 하나에서만 처리됩니다.
- 브라우저 재생이 실패했다고 해서 백엔드로 자동 전환되지는 않습니다. `both` 모드는 없습니다.
- 여러 브라우저 탭이 같은 알림을 각각 받습니다.
- 재생 위치를 바꿔도 브라우저의 상태 동기화 연결은 유지됩니다.

## 알림 이벤트와 소리

| 이벤트 | 언제 | 의미 소리 | 파일 |
| --- | --- | --- | --- |
| 완료 | 에이전트가 최종 답변을 마치고 정상 종료 | `done` | `sounds/done.wav` |
| 승인 | 도구 작업이 사용자의 승인을 기다림 | `permission` | `sounds/permission.wav` |
| 질문 | 에이전트가 `ask_user_question` 도구로 질문함 | `question` | `sounds/question.wav` |
| 차단 | 목표가 차단되어 계속 진행할 수 없음 | `block` | `sounds/block.wav` |
| 오류 | 에이전트 수준의 오류가 발생함 | `error` | `sounds/error.wav` |

`default`는 `done`과 같은 소리(`done.wav`)입니다.
현재 음원은 `sound-showcase/sounds`에 들어 있는 WAV 파일입니다. 음원의 제작자와 이용 조건은 아직 확인되지 않았습니다. `NOTICE.md`의 react-sounds 대응표는 교체 전 음원에 대한 기록입니다.

### 완료 알림의 조건

완료 알림은 다음 조건을 모두 만족할 때만 울립니다.

- 메인 세션의 정상 완료(`turn/end`, `reason.kind === "completed"`)
- 마지막 assistant 메시지에 비어 있지 않은 텍스트 답변이 있음
- 그 최종 답변 뒤에 도구 호출(`tool/call`)이 없음
- 도구 호출만 있는 턴, 중단된 턴, 오류로 끝난 턴, 하위 에이전트 세션의 턴이 아님

도구 호출 없이 최종 텍스트 답변을 남긴 목표 자동 계속 턴도 완료로 처리합니다.

완료 소요 시간은 `turn/start`부터 `turn/end`까지로 계산합니다.
`minDuration`(초)보다 짧은 완료는 기록만 남기고 소리를 내지 않습니다. 기본값은 `0`이므로 모든 정상 완료에 소리가 납니다. `minDuration`이 0보다 클 때 시작 시각을 알 수 없으면 기록만 남깁니다.

### 울리지 않는 경우

다음은 알림을 만들지 않습니다.

- 승인 결과(`approval/decided`)
- 목표 생성 · 수정 · 일시정지 · 재개 · 완료 · 지우기
- 사용자가 취소한 턴
- 일반 도구 호출
- 하위 에이전트의 턴

상태 이름이나 문자열을 비슷하다는 이유로 추측해 분류하지 않습니다. 알려지지 않은 앞으로의 이벤트도 무시합니다.

### 오류 알림에 관한 참고

오류 알림은 DSH의 `agent/error` 이벤트를 기반으로 합니다. 일반 셸 명령이 0이 아닌 종료 코드를 반환했다고 해서 항상 이 이벤트가 발생하는 것은 아닙니다.

## 설정

설정은 공식 DSH Cordis 설정 모델을 따르며, Schemastery `Config` 스키마로 검증됩니다.
우선순위는 다음과 같습니다.

```text
DSH profile의 플러그인 설정  >  notify-bell.json  >  스키마 기본값
```

Cordis 설정은 스키마 기본값과 다른 필드만 파일 설정을 덮습니다. 따라서 스키마 기본값과 같은 값을 Cordis에 명시해도 파일 값이 우선할 수 있습니다.

Web 설정 메뉴가 바꾸는 값(`enabled`, `playback`)은 기존 런타임 상태 파일에 저장됩니다.

```text
~/.config/dsh/notify-bell.json
```

경로는 `DSH_NOTIFY_BELL_CONFIG` 환경 변수로 바꿀 수 있습니다.

### 빠른 설정 예시

```yaml
- id: notify-bell
  config:
    playback: browser
```

### 주요 설정

| 키 | 기본값 | 설명 |
| --- | --- | --- |
| `enabled` | `true` | 모든 알림 소리를 켜거나 끕니다. |
| `playback` | `"browser"` | `browser` \| `backend` \| `none` |
| `soundPack` | `"wav"` | 백엔드 재생 음원: `wav` 또는 BEL만 쓰는 `default` |
| `minDuration` | `0` | 완료 알림의 최소 소요 시간(초). 0 이상의 유한한 숫자 |
| `events.*` | 모두 켬 | 이벤트별 `enabled`와 `sound` |
| `wav.directory` | 패키지의 `sound-showcase/sounds` | 사용자 WAV 디렉터리 |
| `wav.fallback` | `"bell"` | WAV를 재생할 수 없을 때 BEL 사용 |
| `bell.gapMs` | `150` | BEL 사이 간격(ms) |
| `bell.permissionGapMs` | `300` | 승인 BEL 사이 간격(ms) |
| `objective.maxLength` | `120` | 기록에 남기는 요약의 최대 길이 |

### 이벤트별 설정

`events`의 키는 `complete`, `approval`, `question`, `block`, `error`입니다.
각 이벤트는 `enabled`와 `sound`를 가집니다.

```yaml
- id: notify-bell
  config:
    minDuration: 10
    playback: browser
    events:
      complete:
        enabled: true
        sound: done
      approval:
        enabled: true
        sound: permission
```

사용할 수 있는 `sound` 값은 `done`, `permission`, `question`, `block`, `error`, `default`입니다.
예전 설정의 `bellCount`도 계속 읽을 수 있습니다. `sound`가 있으면 `sound`가 우선합니다.
기존 설정 파일을 자동으로 덮어쓰지 않습니다.

### 런타임 상태 파일 예시

```json
{
  "enabled": true,
  "minDuration": 0,
  "objective": { "maxLength": 120 },
  "events": {
    "complete": { "enabled": true, "sound": "done" },
    "block": { "enabled": true, "sound": "block" },
    "approval": { "enabled": true, "sound": "permission" },
    "question": { "enabled": true, "sound": "question" },
    "error": { "enabled": true, "sound": "error" }
  },
  "soundPack": "wav",
  "playback": "browser",
  "wav": { "directory": "~/.config/dsh/notify-bell/sounds", "fallback": "bell" },
  "bell": { "gapMs": 150, "permissionGapMs": 300 }
}
```

## HTTP API (Web 클라이언트용)

- `GET /notify-bell` — `{ ok, value: { enabled, playback }, version }`
- `POST /notify-bell/setEnabled` — 본문 `{ enabled: boolean }`
- `POST /notify-bell/setPlayback` — 본문 `{ playback: "browser" | "backend" | "none" }`
- `POST /notify-bell/toggle` — `enabled` 반전
- `GET /notify-bell/events` — SSE. `ready` / `state` / `notify` 이벤트
- `GET /notify-bell/sounds/<name>.wav` — 패키지에 포함된 WAV. 다섯 파일명만 허용

설정 저장에 실패하면 HTTP 응답은 실패하고, 이전 런타임 상태를 유지합니다.

## 문제 해결

- **소리가 들리지 않아요** — 설정 메뉴에서 알림이 켜져 있는지, 재생 위치가 맞는지 확인하세요.
- **브라우저 재생에서 소리가 없어요** — 페이지를 한 번 클릭하거나 키를 누르세요. 브라우저 개발자 도구 콘솔에서 `[notify-bell]` 오류도 확인할 수 있습니다.
- **완료 소리만 안 나요** — `minDuration`, 최종 답변 유무, 턴이 정상 완료되었는지 확인하세요.
- **백엔드에서 소리가 안 나요** — Linux라면 `paplay`, `pw-play`, `aplay`, `ffplay` 중 하나가 설치되어 있는지 확인하세요. WSL에서는 `wslpath`가 필요합니다.
- **설정을 바꾼 뒤 이상해요** — `~/.config/dsh/notify-bell.json`이 올바른 JSON인지 확인하세요. JSON이 깨져 있으면 경고를 출력하고 기본값으로 동작합니다.
- **업데이트 후** — DSH Web을 다시 시작하고 페이지를 새로 고치세요. 설치 명령은 항상 같은 GitHub 저장소를 사용합니다.

## 호환성

이 플러그인은 DSH **0.3.0-rc.4**의 공개 이벤트 계약을 기준으로 검사합니다. 알려진 이벤트 형태만 정규화하며, 확인하지 않은 미래 버전과의 호환을 보장하지 않습니다. DSH가 바뀌면 계약을 다시 확인하고 회귀 테스트를 갱신해야 합니다.

## 개발

```bash
npm run test:unit       # 단위 테스트
npm run test:session    # 세션 계층 통합 테스트
npm test                # 위 테스트 모두
npm run build:client    # src/client.js 생성
npm run check:client    # 생성된 클라이언트가 원본과 일치하는지 확인
npm pack --dry-run --ignore-scripts
```

개발 의존성은 DSH 0.3.0-rc.4가 사용하는 공개 패키지 버전에 맞춥니다.
테스트는 실제 음향 장치를 사용하지 않고 가짜 오디오·프로세스·SSE 응답을 주입합니다.
실제 DSH 설치, 실제 브라우저 청취, GitHub을 통한 설치 성공 여부는 자동 테스트로 확인하지 않습니다.

### 구조

```text
src/sounds.js        이벤트 → 소리 → WAV 파일 이름 (순수 데이터)
src/events.js        DSH 이벤트 → 알림 의미 정규화
src/turns.js         완료 판정 (메인 세션, 최종 텍스트 답변)
src/config.js        설정 스키마 · 병합 · 저장
src/audio.js         백엔드(WAV→BEL) 재생
src/bell.js          BEL 재생
src/sse.js           SSE 연결과 상태 전송
src/browser-audio.js 브라우저 재생기 (단일 구현)
src/index.js         Cordis 플러그인 연결
src/client.template.js  Web 클라이언트 템플릿
src/client.js        생성된 Web 클라이언트 번들
scripts/build-client.mjs  클라이언트 생성기
```

## 크레딧

- 아이콘: [Phosphor Icons](https://phosphoricons.com/) (MIT)
- [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)용 커뮤니티 플러그인
- 이전 음원의 출처 기록은 [NOTICE.md](./NOTICE.md)를 참고하세요.

## 라이선스

소스 코드는 [MIT License](./LICENSE)로 배포합니다.
이 저장소에는 제3자 아이콘과 음원이 함께 들어 있으며, 자세한 내용은 [NOTICE.md](./NOTICE.md)에 있습니다.
