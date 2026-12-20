# 변경 기록

dsh-notify 버전별 사용자 변화 기록입니다. 과거 버전의 날짜와 변경 사실은 그대로 보존합니다.

## [Unreleased]

### Changed

- 저장소의 문서와 화면 문구를 한국어로 통합했습니다. 웹 클라이언트의 설정 문구도 항상 한국어로 표시됩니다.
- 패키지 이름을 `dsh-notify`로 맞추고, 설치 안내를 `github:tchinso/dsh-notify` 하나로 정리했습니다.
- 기본 음원을 저장소의 `sound-showcase/sounds` WAV 다섯 개로 바꿨습니다. 기본 `soundPack`은 `wav`, 기본 `minDuration`은 `0`입니다.
- 백엔드 WAV 기본 위치를 패키지에 포함된 음원으로 바꾸고, 사용자 파일 → 번들 파일 → BEL 순서로 찾도록 정리했습니다.
- 알림과 설정 상태를 DSH 0.3.0-rc.4의 공개 이벤트 계약에 맞춰 정규화했습니다. 알려지지 않은 이벤트는 무시합니다.
- SSE가 `ready`와 함께 `state` 이벤트로 설정 상태를 알리고, 브라우저 플레이어와 설정 UI가 같은 상태를 구독하도록 바꿨습니다.
- 클라이언트를 `scripts/build-client.mjs`가 템플릿에서 생성하도록 정리했습니다. `npm run check:client`로 생성물 일치를 확인합니다.
- 음악 미리 듣기 페이지의 재생 시간을 미리 정해 둔 값 대신 실제 파일 메타데이터에서 읽도록 바꿨습니다.

### Fixed

- 브라우저 오디오가 잠긴 동안이나 음소거·재생 위치 변경 뒤에 늦게 도착한 소리가 재생되던 문제를 막았습니다.
- SSE 연결이 닫히거나 오래 막힐 때 해당 연결만 정리하고, 마지막 연결이 끊기면 하트비트를 멈추도록 했습니다.
- 완료 턴 판정에서 뒤늦게 들어온 오래된 이벤트가 최신 상태를 덮어쓰지 않도록 순서를 확인합니다.
- 중복 제거 키가 같은 `unknown` 값으로 서로 다른 이벤트를 합치지 않도록 했습니다.

### Compatibility

- 기준 DSH 버전: 0.3.0-rc.4. 향후 버전과의 호환을 보장하지 않습니다.

## [0.12.0] - 2026-08-16

### Added

- Web 재생 위치 선택기: 오른쪽 위 벨을 누르면 알림 설정 메뉴(알림 켜기/끄기 + 재생 위치 라디오 버튼: Browser / Backend / None)가 열립니다. 설정은 실시간으로 적용되고 `~/.config/dsh/notify-bell.json`에 원자적으로 저장되며(재시작 불필요), 백엔드 설정이 유일한 기준입니다. 메뉴는 바깥 클릭/Escape 닫기, 기본 라디오 키보드 조작, 한국어·영어·중국어(DSH 공식 locale), 밝은/어두운 테마, focus-visible을 지원합니다.
- `playback` 세 가지 값: `browser`(SSE → 브라우저 Web Audio 재생), `backend`(로컬 BEL/WAV 재생), `none`(기록만 남기고 양쪽 모두 소리 없음). 기본값은 `browser`.
- API: `GET /notify-bell`은 `{ enabled, playback }`을 반환하고, `POST /notify-bell/setPlayback`은 잘못된 값 400, 저장 실패 500 및 런타임 상태 유지; `writePlayback`은 원자적으로 저장합니다.
- 브라우저 소리 매핑에 `default`(→ done.wav, 백엔드 BEL/WAV와 동일)를 추가했습니다.
- SSE 보강: 연결이 0이 되면 하트비트를 멈추고, 연결 상한(기본 8, 초과 시 503)을 둡니다.

### Changed

- `playback`이 정적 설정에서 런타임 변경 상태가 되었습니다(`enabled`와 같은 수준이며 둘은 독립적).
- 클라이언트 locale 사전 등록을 `ctx.effect` 수명 주기에 포함했습니다(HMR 재로드 안전). `dsh.client.inject`에 `@deepseek-ai/dsh-client-locale`을 선언합니다.
- `soundPack`의 의미 정리: `playback: backend`에만 영향을 줍니다. 브라우저는 항상 패키지의 WAV를 재생합니다.

### Migration

- **기본 재생 위치 변경**: v0.11.x에서 올라온 뒤 `playback`을 명시하지 않은 사용자는 기본값이 `browser`가 됩니다(DSH Web 브라우저에서 재생, 로컬은 무음). 터미널만 쓰는 환경은 `"playback": "backend"`를 명시하고, 기록만 원하면 `playback: none`을 설정하세요. Web 메뉴에서 언제든 바꿀 수 있습니다.

## [0.11.2] - 2026-08-16

### Added

- `/notify-bell` HTTP API 성공 응답에 `version` 필드(`package.json`의 `PLUGIN_VERSION`)를 추가해 실행 중인 플러그인 버전을 확인할 수 있습니다.

## [0.11.1] - 2026-08-16

### Fixed

- 완료 알림을 엄격한 "최종 답변" 기준으로 바꿨습니다: 마지막 `assistant/message`에 비어 있지 않은 `text` 블록이 있어야 하고 그 뒤에 `tool/call`이 없어야 합니다. 도구 호출만 있는 경우, concludes-turn, 빈 no-op 턴은 완전히 조용합니다.
- 알림 중복 제거 상태를 유한 크기 컨테이너(FIFO 제거)로 바꾸고 `session/disposed`에서 해제해 긴 세션의 메모리가 무한히 늘지 않게 했습니다.

### Added

- 실제 DSH SessionStore 기반 세션 계층 통합 테스트(`src/session-layer.test.js`).

### Changed

- README와 소스 주석을 엄격한 final-answer 완료 의미에 맞췄습니다.

## [0.11.0] - 2026-08-16

### Changed

- 완료 알림을 `turn/end`(`reason.kind = completed`)에서 울리도록 바꿨습니다. 최종 assistant 턴이 끝날 때 알리며 goal 완료에 의존하지 않습니다.
- 완료 소요 시간을 `turn/start`부터 `turn/end`까지로 계산합니다.
- 완료 기록에 사용자 요청 요약을 표시합니다.

### Added

- `delegationDepth`로 하위 에이전트 턴을 제외하고 메인 세션에서만 알립니다.
- sound-showcase 음원 미리 듣기 페이지(중·영문 페이지, 언어 전환, 브랜드 아이콘 #4176e6).

### Fixed

- goal 완료(`goal/changed`의 `operation = complete`)가 done 알림을 중복으로 울리지 않습니다(조용).

### Compatibility

- DSH는 아직 Developer Preview 단계이며, 상위 플러그인/이벤트 API가 바뀔 수 있습니다.

## [0.10.0] - 2026-08-16

### Added

- 의미 있는 알림: complete, approval, question, block, error 다섯 이벤트와 각각의 개별 의미 소리.
- 공식 Cordis 플러그인 형식: `Config` 스키마 내보내기(잘못된 설정은 로드 시 실패) + `dsh.bundle` 패치.
- WAV 음원 패키지와 자동 BEL 대체.
- Windows / WSL(PowerShell + System.Media.SoundPlayer)과 Linux(paplay / pw-play / aplay / ffplay 탐색) 오디오 재생.
- DSH Web UI에서 런타임 음소거/켜기(Phosphor `bell` / `bell-slash` 버튼).
- 밝은/어두운 테마.
- npm 첫 공개(`dsh-notify-bell@0.10.0`).

### Compatibility

- Developer Preview 공개. 커뮤니티 테스트와 의견을 환영합니다.
