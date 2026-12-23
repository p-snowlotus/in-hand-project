# In-Hand Manipulation with a Two-Finger Robot Hand

카메라 없이, 손가락 밑 6축 힘/토크 센서만으로 원통을 굴려 옮기는 두 손가락 로봇 손 프로젝트 페이지입니다.

- 페이지: https://p-snowlotus.github.io/in-hand-project/
- 플래너 (브라우저에서 바로 실행): https://p-snowlotus.github.io/in-hand-project/planner.html

## 화면에서 직접 고치기 (편집 모드)

```bash
python3 tools/edit_server.py
```

브라우저에서 `http://localhost:8000/?edit` 가 열립니다.

- 글자: 클릭해서 바로 고치기 (Enter = 줄바꿈)
- 블록(영상, 그림, 문단, 섹션 등): 클릭하면 위에 도구가 나옴. 삭제 · ▲▼ 이동 · 복제 · 파일 바꾸기 · 링크 · 바깥 선택
- 새 영상이나 그림 추가: 비슷한 블록을 **복제**한 뒤 **파일 바꾸기**
- 크기: 블록 선택 후 **가− 가+** (글자), **폭− 폭+** (박스·칸 너비), **정렬**, **기본** (원래대로)
- 페이지 전체: 아래 막대의 **전체 글자**, **페이지 폭**
- 글자 일부 굵게/기울임: 드래그 후 Ctrl+B / Ctrl+I
- **저장**(Ctrl+S)하면 `index.html`에 바로 저장. 이전 버전은 `.edit_backups/`, 안 쓰게 된 파일은 `.edit_trash/`로 옮겨짐
- 끝나면 터미널에서 Ctrl+C, 그다음 `git add . && git commit -m "..." && git push`

편집 기능은 내 컴퓨터(localhost)에서만 켜지고, 공개 페이지에는 보이지 않습니다.

## 로컬에서 보기

빌드 과정이 없는 정적 사이트입니다.

```bash
python3 -m http.server 8000
# http://localhost:8000
```

## 구성

| 경로 | 내용 |
|---|---|
| `index.html` | 메인 페이지 |
| `planner.html` | 굴리기 경로 플래너 |
| `tools/edit_server.py` | 편집 모드 서버 |
| `static/js/editor.js`, `static/css/editor.css` | 편집 모드 (localhost에서만 불러옴) |
| `static/css/` | 스타일 |
| `static/images/` | 사진, CAD, 그래프 |
| `static/videos/` | 시연 영상 (720p 이하, 무음) |
