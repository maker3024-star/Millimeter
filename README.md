# 밀리미터 출석부

목수팀 출퇴근 · 공수 · 정산 관리 웹앱입니다.

- 앱 주소: https://maker3024-star.github.io/millimeter-attendance/
- 스마트폰 브라우저로 위 주소를 연 뒤 **홈 화면에 추가**하면 앱처럼 쓸 수 있습니다.
- 로그인 계정은 팀 관리자가 등록합니다.

## 구성

- `index.html` — 앱 셸
- `app.js` — 로그인 · 화면 전환
- `views/` — 출퇴근, 일정(월별 달력), 현장, 팀원, 정산, 내 정보 화면
- `lib/` — Firebase 연동, 공수 계산, 공통 UI
- `firebase-config.js` — Firebase 웹 클라이언트 설정 (공개되어도 되는 값)
- `manifest.webmanifest`, `sw.js` — 홈 화면 추가 · 오프라인 캐시

`main` 브랜치 루트가 그대로 GitHub Pages로 배포됩니다. (Jekyll 처리 생략용 `.nojekyll` 포함)
