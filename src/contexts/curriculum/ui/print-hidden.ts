import type { ImageDeps } from "../application/ports";

/**
 * 레슨 인쇄에서 숨긴 단원(하위 포함, D-053)의 레슨을 뺀다: 본문 읽기 포트를 감싸 그 단원의 레슨을 거른다 — 그래서 그 레슨의 그림도 서명하지 않는다.
 * 숨긴 단원 id 는 learning 이 모은 것을 화면(app)이 넘긴다. 숨긴 것이 없으면 deps 를 그대로 돌려준다
 */
export function withoutHiddenLessons(deps: ImageDeps, gone: ReadonlySet<string>): ImageDeps {
  if (gone.size === 0) return deps;
  const { lessons } = deps;
  return { ...deps, lessons: { ...lessons, listWithBody: async (subjectId) => (await lessons.listWithBody(subjectId)).filter((l) => !gone.has(l.unitId)) } };
}
