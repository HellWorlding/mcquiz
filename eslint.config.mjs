import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import boundaries from "eslint-plugin-boundaries";

/**
 * 계층 경계 (PRD-ddd-04 §8).
 *  domain → shared 만 · application → 자기 domain, shared, 다른 컨텍스트의 index(공개 API)
 *  infrastructure → 자기 application·domain, shared · ui → 자기 application·domain, shared, 다른 ctx index
 *  app/scripts → ctx 의 index 또는 ui, shared · shared → shared 만
 */
const CTX = "src/contexts/([^/]+)";
const el = (type, ctx) => ({ to: { element: ctx ? { type, captured: { ctx } } : { type } } });
const fl = (categories, ctx) => ({ to: { file: ctx ? { categories, captured: { ctx } } : { categories } } });
const OWN_EL = "{{ from.element.captured.ctx }}";
const OWN_FL = "{{ from.file.captured.ctx }}";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts"]),
  {
    files: ["src/**/*.{ts,tsx}", "scripts/**/*.ts"],
    plugins: { boundaries },
    settings: {
      "boundaries/include": ["src/**/*", "scripts/**/*"],
      "boundaries/elements": [
        { type: "shared", pattern: "src/shared", partialMatch: false },
        { type: "ui-components", pattern: `${CTX}/ui/components`, partialMatch: false, capture: ["ctx"] },
        { type: "domain", pattern: `${CTX}/domain`, partialMatch: false, capture: ["ctx"] },
        { type: "application", pattern: `${CTX}/application`, partialMatch: false, capture: ["ctx"] },
        { type: "infrastructure", pattern: `${CTX}/infrastructure`, partialMatch: false, capture: ["ctx"] },
        { type: "ui", pattern: `${CTX}/ui`, partialMatch: false, capture: ["ctx"] },
        { type: "app", pattern: "src/app", partialMatch: false },
        { type: "scripts", pattern: "scripts", partialMatch: false },
      ],
      "boundaries/files": [
        { category: "ctx-index", pattern: `${CTX}/index.ts`, capture: ["ctx"] },
        { category: "ctx-server", pattern: `${CTX}/server.ts`, capture: ["ctx"] },
        { category: "ctx-ui", pattern: `${CTX}/ui/index.ts`, capture: ["ctx"] },
        { category: "proxy", pattern: "src/proxy.ts" },
      ],
    },
    rules: {
      "boundaries/dependencies": [
        "error",
        {
          default: "disallow",
          policies: [
            { from: { element: { type: "shared" } }, allow: [el("shared")] },
            { from: { element: { type: "domain" } }, allow: [el("shared"), el("domain", OWN_EL)] },
            { from: { element: { type: "application" } }, allow: [el("shared"), el("domain", OWN_EL), el("application", OWN_EL), fl("ctx-index")] },
            { from: { element: { type: "infrastructure" } }, allow: [el("shared"), el("domain", OWN_EL), el("application", OWN_EL), el("infrastructure", OWN_EL), fl("ctx-index"), fl("ctx-server")] },
            // 클라이언트 컴포넌트: 서버 조립(server.ts)·인프라 금지. 다른 ctx 는 index 와 ui/index 만
            { from: { element: { type: "ui-components" } }, allow: [el("shared"), el("domain", OWN_EL), el("application", OWN_EL), el("ui", OWN_EL), el("ui-components", OWN_EL), fl("ctx-index"), fl("ctx-ui")] },
            { from: { element: { type: "ui" }, file: { isUnknown: true } }, allow: [el("shared"), el("domain", OWN_EL), el("application", OWN_EL), el("infrastructure", OWN_EL), el("ui", OWN_EL), el("ui-components", OWN_EL), fl("ctx-index"), fl("ctx-server"), fl("ctx-ui")] },
            { from: { file: { categories: "ctx-index" } }, allow: [el("shared"), el("domain", OWN_FL), el("application", OWN_FL)] },
            { from: { file: { categories: "ctx-server" } }, allow: [el("shared"), el("domain", OWN_FL), el("application", OWN_FL), el("infrastructure", OWN_FL)] },
            { from: { file: { categories: "ctx-ui" } }, allow: [el("shared"), el("ui", OWN_FL), el("ui-components", OWN_FL)] },
            { from: [{ element: { type: "app" } }, { file: { categories: "proxy" } }], allow: [el("shared"), fl("ctx-index"), fl("ctx-server"), fl("ctx-ui"), el("ui"), el("ui-components"), el("app")] },
            { from: { element: { type: "scripts" } }, allow: [el("shared"), fl("ctx-index"), fl("ctx-server"), el("scripts")] },
          ],
        },
      ],
      // 컨텍스트 폴더 밖에서 다른 컨텍스트 내부 파일을 직접 import 하는 것은 dependencies 가 막는다
    },
  },
]);

export default eslintConfig;
