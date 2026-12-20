# README 표지 사용 안내 (cover-snippet.md)

이 폴더에는 저장소의 README 표지와 관련 기록이 있습니다.

## 파일

| 파일 | 용도 |
| --- | --- |
| `readme-cover.ko.svg` | 한국어 기본 표지(순수 정적 SVG). README.md가 참조하는 표지 |
| `readme-cover.svg` / `readme-cover.png` | 이전 영어 표지 원본(삭제·재인코딩하지 않음) |
| `readme-cover.zh.svg` / `readme-cover.zh.png` | 이전 중국어 표지 원본(삭제·재인코딩하지 않음) |
| `brand-spec.md` | 브랜드 시각 규칙 |
| `cover-snippet.md` | 이 파일 |

## README에 넣기

README.md의 제목 아래에 한국어 표지를 상대 경로로 넣습니다.

```html
<p align="center">
  <img src="./dsh-notify-bell-cover/readme-cover.ko.svg" alt="DSH Notify — 에이전트가 당신을 필요로 하는 순간을 위한 의미 있는 소리" width="100%" />
</p>
```

한국어 README에서는 이전 언어용 PNG나 설정 메뉴 스크린샷을 참조하지 않습니다.
실제 한국어 설정 화면을 새로 캡처하기 전에는 설정 메뉴 이미지를 넣지 않습니다.

## 표지 수정

`readme-cover.ko.svg`는 순수 정적 파일입니다. 텍스트와 도형을 직접 고치면 되며 별도 빌드나 의존성이 필요 없습니다.

## PNG가 필요할 때

공유 카드처럼 PNG가 꼭 필요한 경우에만 SVG를 2x(2560×1280)로 내보내
`readme-cover.ko.png`에 새로 저장하세요. 기존 영어·중국어 PNG 파일은 덮어쓰지 않습니다.
