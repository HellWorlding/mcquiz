import { describe, expect, it } from "vitest";
import { validateVariantRequest } from "./variant-request";

const metas = [
  { id: "a", readable: true, passage: false },
  { id: "b", readable: true, passage: true },
  { id: "c", readable: false, passage: false },
  { id: "d", readable: true, passage: false },
];
const run = (items: { questionId: string; count: number }[]) => validateVariantRequest({ items }, metas);
const code = (r: ReturnType<typeof run>) => (r.ok ? "ok" : r.code);

describe("validateVariantRequest", () => {
  it("빈 요청은 empty", () => expect(code(run([]))).toBe("empty"));
  it("개수 경계: 0·6 거부, 1·5 허용", () => {
    expect(code(run([{ questionId: "a", count: 0 }]))).toBe("count_range");
    expect(code(run([{ questionId: "a", count: 6 }]))).toBe("count_range");
    expect(code(run([{ questionId: "a", count: 1 }]))).toBe("ok");
    expect(code(run([{ questionId: "a", count: 5 }]))).toBe("ok");
  });
  it("소수·NaN 개수 거부", () => {
    expect(code(run([{ questionId: "a", count: 1.5 }]))).toBe("count_range");
    expect(code(run([{ questionId: "a", count: NaN }]))).toBe("count_range");
  });
  it("합 5 허용, 6 거부", () => {
    expect(code(run([{ questionId: "a", count: 3 }, { questionId: "d", count: 2 }]))).toBe("ok");
    expect(code(run([{ questionId: "a", count: 3 }, { questionId: "d", count: 3 }]))).toBe("total_over");
  });
  it("같은 문항 중복 거부", () =>
    expect(code(run([{ questionId: "a", count: 1 }, { questionId: "a", count: 1 }]))).toBe("duplicate"));
  it("읽을 수 없거나 모르는 문항 거부", () => {
    expect(code(run([{ questionId: "c", count: 1 }]))).toBe("not_readable");
    expect(code(run([{ questionId: "zz", count: 1 }]))).toBe("not_readable");
  });
  it("지문형은 허용하고 passage 로 표시", () => {
    const r = run([{ questionId: "a", count: 1 }, { questionId: "b", count: 2 }]);
    expect(r.ok && r.data.hasPassage).toBe(true);
    expect(r.ok && r.data.items.map((i) => i.passage)).toEqual([false, true]);
    expect(r.ok && r.data.total).toBe(3);
  });
});
