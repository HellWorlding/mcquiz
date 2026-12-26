import { describe, expect, it } from "vitest";
import { unitNoFromFilename as catalogFromFilename } from "@/contexts/catalog";
import { unitNoFromFilename } from "../domain/toc";

/**
 * 파일명 단원 번호 규칙은 catalog(domain/import/unit-no.ts·parse-text.ts) 와 knowledge(domain/toc.ts) 에 복사돼 있다
 * (domain 은 다른 컨텍스트를 import 하지 않는다). 한쪽만 고쳐 어긋나지 않도록 같은 입력표로 두 결과를 맞춘다.
 */
const CASES: [string, number | null][] = [
  ["과목_26강.txt", 26],
  ["31강 교원.txt", 31],
  ["part5.txt", 5],
  ["Day 12.md", 12],
  ["7.txt", 7],
  ["notes.txt", null],
  ["2024 1강.txt", 1],
  ["2015 개정 2강.txt", 2],
  ["2022 개정_3강.txt", 3],
  ["Part 2 개정 교육과정.md", 2],
  ["unit 12 년도별 정리.txt", 12],
  ["1 개정 사항.txt", 1],
  ["2022 개정 교육과정.md", null],
  ["2024학년도 기출.pdf", null],
  ["15개정 해설.txt", null],
  ["22년 기출.txt", null],
  ["2022 과학.txt", null],
  ["2024 자료 9.md", null],
  ["2024년 6월 모의평가.pdf", null],
  ["2024학년도 6월 모평.txt", null],
  ["2024-06 기출.txt", null],
  ["2023 1학기 기말.txt", null],
  ["2022 개정 교육과정 해설 2판.md", null],
];

describe("파일명 단원 번호: catalog 와 knowledge 가 같은 규칙", () => {
  it.each(CASES)("%s → %s", (name, want) => {
    expect(unitNoFromFilename(name)).toBe(want);
    expect(catalogFromFilename(name)).toBe(want);
  });
});
