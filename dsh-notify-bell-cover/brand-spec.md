# DSH Notify — 브랜드 시각 규칙

한 문장 요약: 플러그인 자체의 DSH Web 어두운 테마(#131722 배경 + #4d6bfe 브랜드 파랑 + 얇은 테두리 카드 + Phosphor 벨)를 이어,
README 상단 배너를 "제품 배너이면서 GitHub 공유 카드"인 어두운 기술풍 표지로 만듭니다.

근거: `sound-showcase/styles.css`의 어두운 테마 토큰과 저장소의 README / NOTICE.

## 여섯 가지 OKLch 토큰

| 토큰 | Hex | OKLch |
|---|---|---|
| `--bg` | `#131722` | `oklch(0.2060 0.0247 293.0)` |
| `--surface` | `#1b1f2a` | `oklch(0.2404 0.0237 293.1)` |
| `--fg` | `#e7e9f0` | `oklch(0.9345 0.0105 293.8)` |
| `--muted` | `#7b8398` | `oklch(0.6107 0.0359 293.0)` |
| `--border` | `#323a4e` | `oklch(0.3498 0.0395 292.8)` |
| `--accent` | `#4d6bfe` | `oklch(0.5915 0.2382 293.2)` |

보조색: 밝은 강조 `#86a0ff` `oklch(0.7263 0.1531 293.4)`; 보조 텍스트 `#a4acbd` `oklch(0.7435 0.0279 292.4)`; 밝은 텍스트 `#c9cfdc` `oklch(0.8538 0.0206 292.5)`; 상태색 성공 `#6fd39a`, 위험 `#ff7a7a`, 앰버 `#ffd166`, 주황 `#ff9e64`, 하늘 `#7cc7ff`.
## 글꼴

- 본문 / UI: `"Segoe UI", system-ui, -apple-system, "Helvetica Neue", Arial, "PingFang SC", "Microsoft YaHei", sans-serif`
- 표시용(패키지 이름 / 기술 식별자): `ui-monospace, "Cascadia Code", "SF Mono", Menlo, Consolas, monospace`

## 시각 규칙

1. 어두운 배경 + 얇은 테두리(1px `#323a4e`) + 큰 모서리(12–16px) 카드, 아주 옅은 그림자.
2. 브랜드 파랑은 상호 작용·선택 상태와 브랜드 강조에만 쓰고 배경 전체를 채우지 않습니다.
3. 다섯 의미 이벤트는 각각 낮은 채도의 상태색을 가지고, 나머지 텍스트는 중성 회색 단계(fg → muted)를 씁니다.
4. 패키지 이름·버전·경로는 고정폭 글꼴, 본문은 Segoe UI를 씁니다. 한국어 문서에서는 한국어를 기본으로 합니다.
5. 아이콘은 모두 Phosphor 윤곽선 방식(저장소의 bell / bell-slash)을 따릅니다.

## 문서용 표지

- `readme-cover.ko.svg`: 한국어 README용 기본 표지입니다. README.md가 참조합니다.
- `readme-cover.svg` / `readme-cover.zh.svg`와 각 PNG는 이전 언어용 원본으로 남겨 둡니다(삭제·재인코딩하지 않음).
- 실제 한국어 설정 화면을 새로 캡처하기 전에는 설정 메뉴 스크린샷을 README에 넣지 않습니다.
