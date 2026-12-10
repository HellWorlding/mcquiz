import { err, ok, type Result } from "@/shared/result";

/** 전체 페이지 조회(allRows)는 오류를 던진다: 페이지 경계에서 Result 로 바꿔 빈 값으로 숨기지 않고 화면이 오류를 안내하게 한다 */
export async function guarded<T>(run: () => Promise<T>): Promise<Result<T>> {
  try {
    return ok(await run());
  } catch (e) {
    // 상세(DB 문구)는 서버 로그로만, 화면에는 고정 문구
    console.error("catalog loader failed", e);
    return err("조회에 실패했습니다");
  }
}
