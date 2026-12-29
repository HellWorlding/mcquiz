/**
 * public/fonts/error-display-v1.woff2 에 담은 글자 (Black Han Sans 원본 TTF 에서 잘라 낸 것). 오류 화면 제목·숫자를 바꿔
 * 여기 없는 글자가 생기면 그 글자만 대체 글꼴로 보이므로 scenes.test.ts 가 막는다. 글자를 더할 때는 파일 이름의 v 를 올려 다시 만든다:
 *   pyftsubset BlackHanSans-Regular.ttf --text="<아래 글자>" --flavor=woff2 --name-IDs='*' --name-languages='*' --layout-features='*' --output-file=error-display-v2.woff2
 * (원본: github.com/google/fonts ofl/blackhansans, OFL 1.1 — 저작권·라이선스 문구는 --name-IDs='*' 로 파일 안에 남긴다)
 */
export const DISPLAY_GLYPHS = "0123456789 가갈결겼계고관그깐끊너넷늦다답들러로를리만무버부서수쉬어없연요을응이인있자잠졌지찾터페필해";
