import { describe, expect, it } from "vitest";
import { CONTENT_DOC_MAX_BYTES, checkDocSize, parseFrontMatter, parseLessonJson, parseLessonMd, resolveUnitPath, splitCheckSection, toLessonJson, toLessonMd } from "./content-doc";
import type { SummaryUnitRef } from "./summary";

const SUBJECT = "11111111-2222-4333-8444-555555555555";
const head = (extra = "") => `---\nformat: mcquiz-lesson v1\nsubject_id: ${SUBJECT}\nunit_path: 1장 > 가 절\ntitle: 첫 레슨\n${extra}---\n`;

describe("parseFrontMatter", () => {
  it("키: 값을 읽고 따옴표를 벗긴다", () => {
    const r = parseFrontMatter('---\ntitle: "따옴표: 있음"\ntrack: 초급\n---\n본문');
    expect(r).toEqual({ ok: true, data: { meta: { title: "따옴표: 있음", track: "초급" }, body: "본문" } });
  });
  it("앞머리가 없으면 전체가 본문", () => {
    expect(parseFrontMatter("그냥 글")).toEqual({ ok: true, data: { meta: {}, body: "그냥 글" } });
  });
  it("닫히지 않으면 실패", () => {
    expect(parseFrontMatter("---\na: b\n").ok).toBe(false);
  });
  it("키: 값이 아닌 줄은 실패", () => {
    const r = parseFrontMatter("---\n콜론없음\n---\n");
    expect(r.ok).toBe(false);
  });
});

describe("splitCheckSection", () => {
  it("## 개념 확인 줄에서 본문과 확인 절을 가른다", () => {
    expect(splitCheckSection("본문\n## 개념 확인\n### 1.\n질문")).toEqual({ bodyMd: "본문", checkText: "### 1.\n질문" });
  });
  it("코드 울타리 안의 같은 줄은 가르지 않는다", () => {
    expect(splitCheckSection("```\n## 개념 확인\n```\n끝").checkText).toBeNull();
  });
});

describe("parseLessonMd", () => {
  it("앞머리·본문·개념 확인을 읽는다", () => {
    const r = parseLessonMd(`${head("track: 초급\nstatus: draft\n")}## 왜 중요한가\n글\n\n## 설명\n글2\n\n## 개념 확인\n\n### 1.\n질문\n- [x] 가\n- [ ] 나\n- [ ] 다\n- [ ] 라\n`);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data).toMatchObject({ subjectId: SUBJECT, unitPath: ["1장", "가 절"], track: "초급", title: "첫 레슨", status: "draft", pageCount: 2 });
    expect(r.data.bodyMd.startsWith("## 왜 중요한가")).toBe(true);
    expect(r.data.bodyMd).not.toContain("개념 확인");
    expect(r.data.checkText).toContain("### 1.");
  });
  it("status 기본은 published, subject_id·track 은 없어도 된다", () => {
    const r = parseLessonMd("---\nunit_path: 가\ntitle: 제목\n---\n본문");
    expect(r).toMatchObject({ ok: true, data: { status: "published", subjectId: null, track: null, checkText: null } });
  });
  it("unit_path·title·본문이 없으면 실패", () => {
    expect(parseLessonMd("---\ntitle: a\n---\n본문").ok).toBe(false);
    expect(parseLessonMd("---\nunit_path: 가\n---\n본문").ok).toBe(false);
    expect(parseLessonMd("---\nunit_path: 가\ntitle: a\n---\n\n").ok).toBe(false);
  });
  it("다른 형식 이름·잘못된 status·subject_id 는 실패", () => {
    expect(parseLessonMd("---\nformat: mcquiz-lesson v2\nunit_path: 가\ntitle: a\n---\n본문").ok).toBe(false);
    expect(parseLessonMd("---\nunit_path: 가\ntitle: a\nstatus: 몰라\n---\n본문").ok).toBe(false);
    expect(parseLessonMd("---\nunit_path: 가\ntitle: a\nsubject_id: abc\n---\n본문").ok).toBe(false);
  });
  it("본문이 200KB 를 넘으면 실패", () => {
    const r = parseLessonMd(`---\nunit_path: 가\ntitle: a\n---\n${"가".repeat(70_000)}`);
    expect(r.ok).toBe(false);
  });
  it("쪽이 500 을 넘으면 실패", () => {
    const body = Array.from({ length: 501 }, (_, i) => `## ${i}\nx`).join("\n");
    expect(parseLessonMd(`---\nunit_path: 가\ntitle: a\n---\n${body}`).ok).toBe(false);
  });
});

describe("parseLessonJson", () => {
  it("본문·확인 문항 배열을 읽는다", () => {
    const r = parseLessonJson({ format: "mcquiz-lesson v1", subject_id: SUBJECT, unit_path: ["1장", "가 절"], title: "제목", body_md: "## 가\n글", check_questions: [{ prompt: "q" }] });
    expect(r).toMatchObject({ ok: true, data: { unitPath: ["1장", "가 절"], pageCount: 1, checkJson: [{ prompt: "q" }], checkText: null } });
  });
  it("모양이 틀리면 실패", () => {
    expect(parseLessonJson([]).ok).toBe(false);
    expect(parseLessonJson({ unit_path: "가", title: "a" }).ok).toBe(false);
    expect(parseLessonJson({ unit_path: "가", title: "a", body_md: "x", check_questions: "no" }).ok).toBe(false);
  });
});

describe("내보내기 왕복", () => {
  const input = { subjectId: SUBJECT, unitPath: ["1장", "가 절"], track: "초급", title: "제목: 부제", status: "published" as const, bodyMd: "## 가\n글\n\n## 나\n글2" };
  it("MD 로 내보낸 문서를 다시 읽으면 같다", () => {
    const md = toLessonMd(input, "### 1.\n질문\n- [x] 가\n- [ ] 나\n- [ ] 다\n- [ ] 라");
    const r = parseLessonMd(md);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.data).toMatchObject({ ...input, pageCount: 2 });
    if (r.ok) expect(r.data.checkText).toContain("### 1.");
  });
  it("닫히지 않은 코드 울타리가 있어도 개념 확인 절이 살아남는다", () => {
    const md = toLessonMd({ ...input, bodyMd: "## 가\n````js\ncode" }, "### 1.\n질문\n- [x] 가\n- [ ] 나\n- [ ] 다\n- [ ] 라");
    const r = parseLessonMd(md);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.data.checkText).toContain("### 1.");
      expect(r.data.bodyMd).toBe("## 가\n````js\ncode\n````");
    }
  });
  it("JSON 으로 내보낸 문서를 다시 읽으면 같다", () => {
    const r = parseLessonJson(toLessonJson(input, []));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.data).toMatchObject(input);
  });
});

describe("resolveUnitPath", () => {
  const units: SummaryUnitRef[] = [
    { id: "u1", parentId: null, no: 1, title: "총론", sort: 1 },
    { id: "u2", parentId: "u1", no: 2, title: "분류", sort: 1 },
    { id: "u3", parentId: null, no: null, title: "분류", sort: 2 },
  ];
  it("제목 경로·라벨 경로·대소문자와 공백 차이를 같게 본다", () => {
    expect(resolveUnitPath(units, ["총론", "분류"])).toEqual({ ok: true, data: { id: "u2", path: ["1강 - 총론", "2강 - 분류"] } });
    expect(resolveUnitPath(units, ["  1강 -  총론 ", "2강 - 분류"])).toMatchObject({ ok: true, data: { id: "u2" } });
  });
  it("없는 경로는 실패하고 새 단원을 만들라고 하지 않는다", () => {
    const r = resolveUnitPath(units, ["총론", "없음"]);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain("찾을 수 없습니다");
  });
  it("모호하면 실패", () => {
    const dup: SummaryUnitRef[] = [...units, { id: "u4", parentId: null, no: null, title: "분류", sort: 3 }];
    expect(resolveUnitPath(dup, ["분류"]).ok).toBe(false);
  });  it("칸마다 라벨 또는 제목을 섞어 써도 찾는다 (라벨 규칙이 바뀐 옛 문서: 연도 제목 상위 단원)", () => {
    const yearTree: SummaryUnitRef[] = [
      { id: "y1", parentId: null, no: 5, title: "2019 개정 지침", sort: 1 },
      { id: "y2", parentId: "y1", no: 1, title: "기초", sort: 1 },
    ];
    expect(resolveUnitPath(yearTree, ["2019 개정 지침", "1강 - 기초"])).toMatchObject({ ok: true, data: { id: "y2", path: ["5강 - 2019 개정 지침", "1강 - 기초"] } });
  });
});

it("문서 크기 상한", () => {
  expect(checkDocSize("가".repeat(CONTENT_DOC_MAX_BYTES / 3 + 1)).ok).toBe(false);
  expect(checkDocSize("가".repeat(100)).ok).toBe(true);
});
