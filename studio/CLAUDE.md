# 나의 아트 스튜디오 — 작업 규칙 (항상 지킴)

사용자 요청(2026-12-11): 이 폴더(studio/)를 고칠 때는 **매번** 아래를 반영한다.

## 1. 결과물
`cd studio && npm i && npm run build:local` 한 번으로 아래가 모두 나온다.

| 파일 | 용도 |
|---|---|
| `local/art-studio.html` | 로컬판(HTML 하나) — 더블클릭 실행, CSP로 인터넷 연결 자체를 막음 |
| `local/art-studio-<판>.zip` | 위 파일 + `사용설명서.html`(= `manual.html`) + `README.txt` |

- 외부 이미지 생성 기능은 v0.3.0에서 삭제했다(사용자 요청). 인터넷을 부르는 기능을 다시 넣지 않는다.
- 기능을 바꾸면 `manual.html`(사용설명서)과 `README.md`도 같이 고친다.
- 판 번호는 `js/util.js` 의 `VERSION` 하나만 바꾼다(빌드·설명서·ZIP 이름이 따라감). `package.json` version도 맞춘다.
- 사용자에게 전달할 때는 **ZIP 파일**을 보낸다.

## 2. 배포 전 시험 (실패 0건일 때만 커밋)
```bash
node tests/e2e.cjs            # 웹판 (https://studio.test 로 route 제공 — WebCodecs는 보안 연결 필요)
node tests/e2e.cjs --local    # 로컬판 (file://, 인터넷 요청 0건 확인)
```
- 빌드는 JS에 인터넷 주소(`pollinations`, `http(s)://`)가 남으면 실패한다 — 이 검사를 지우지 않는다.
- 새 기능에는 양성(되는 것)·음성(막아야 하는 것) 시험을 같이 넣는다.

## 3. 코드 규칙
- 모듈은 서로 직접 부르지 않고 `app.*` 로 연결한다 (`main.js`).
- 바깥 CDN을 쓰지 않는다. 라이브러리는 `vendor/` 에 두고 라이선스를 함께 둔다.
- 메뉴는 탭마다 `.menubar` 주메뉴 → `.menuList` 세부 메뉴. 패널 칸은 `details.sec[data-sec]`(접힘 상태 저장).
- 확인 안 된 기능을 "된다"고 쓰지 않는다. 한계는 설명서 5절에 솔직하게 적는다.
