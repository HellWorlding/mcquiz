/**
 * 코드 구문 색 (CodeBlock 이 언어가 붙은 코드 블록을 만났을 때만 동적 import 한다).
 * highlight.js core + 아래 9개 언어만 등록해 전송량을 작게 둔다. 모르는 언어는 null → 색 없이 고정폭.
 */
import hljs from "highlight.js/lib/core";
import sql from "highlight.js/lib/languages/sql";
import python from "highlight.js/lib/languages/python";
import java from "highlight.js/lib/languages/java";
import c from "highlight.js/lib/languages/c";
import cpp from "highlight.js/lib/languages/cpp";
import javascript from "highlight.js/lib/languages/javascript";
import typescript from "highlight.js/lib/languages/typescript";
import bash from "highlight.js/lib/languages/bash";
import json from "highlight.js/lib/languages/json";

hljs.registerLanguage("sql", sql);
hljs.registerLanguage("python", python);
hljs.registerLanguage("java", java);
hljs.registerLanguage("c", c);
hljs.registerLanguage("cpp", cpp);
hljs.registerLanguage("javascript", javascript);
hljs.registerLanguage("typescript", typescript);
hljs.registerLanguage("bash", bash);
hljs.registerLanguage("json", json);
// 흔한 별칭 (highlight.js 언어 정의에 없는 것만)
hljs.registerAliases(["py", "py3"], { languageName: "python" });
hljs.registerAliases(["mysql", "postgresql", "postgres", "plsql"], { languageName: "sql" });
hljs.registerAliases(["c++"], { languageName: "cpp" });

/** 색을 입힌 HTML (highlight.js 가 본문을 이스케이프한다). 등록되지 않은 언어면 null */
export function highlightCode(code: string, lang: string): string | null {
  const name = lang.toLowerCase();
  if (!hljs.getLanguage(name)) return null;
  try {
    return hljs.highlight(code, { language: name, ignoreIllegals: true }).value;
  } catch {
    return null;
  }
}
