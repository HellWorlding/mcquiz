import { makeCatalogApi } from "@/contexts/catalog/server";
import { difficultyFromDoc, difficultyToDoc } from "@/contexts/catalog";
import type { CurrentUser } from "@/contexts/access";
import type { Db, Row } from "@/shared/db/types";
import { allRows } from "@/shared/paginate";
import { err, ok } from "@/shared/result";
import type { PublishApprovalPort, PublishQuestion, PublishRequest, PublishRequestRepo, PublishSetReader, PublishStatus } from "../../application/ports";

/**
 * 공개 요청 저장소 (조각 21). 세션 클라이언트 + RLS: 소유자는 자기 요청 생성·읽기, 관리자는 읽기·검토.
 * 세트 본문은 소유자 = catalog 공개 API(makeCatalogApi, 개인 과목 RLS), 관리자 = authoring.pending_request_preview(UG3)로만 읽는다.
 */
const toRequest = (r: Row<"authoring", "publish_requests">): PublishRequest => ({
  id: r.id,
  setId: r.set_id,
  ownerId: r.owner_id,
  status: r.status as PublishStatus,
  requestedAt: r.requested_at,
  reviewedAt: r.reviewed_at,
  reviewedBy: r.reviewed_by,
  reason: r.reason,
  publishedSetId: r.published_set_id,
  contentHash: r.content_hash,
});

/** DB 오류 → 포트가 약속한 코드 */
function createCode(error: { code?: string; message: string }): string {
  if (error.message.includes("pending_limit")) return "pending_limit";
  if (error.code === "23505") return "already_pending";
  if (error.code === "42501") return "not_owner";
  return error.message;
}

export function publishRequestRepo(db: Db): PublishRequestRepo {
  const a = () => db.schema("authoring");
  return {
    async create(setId, ownerId) {
      const { data, error } = await a().from("publish_requests").insert({ set_id: setId, owner_id: ownerId }).select("*").single();
      if (error) return err(createCode(error));
      return ok(toRequest(data));
    },
    async get(id) {
      const { data, error } = await a().from("publish_requests").select("*").eq("id", id).maybeSingle();
      if (error) return err(error.message);
      return ok(data ? toRequest(data) : null);
    },
    async listPending() {
      const { data, error } = await a().from("publish_requests").select("*").eq("status", "pending").order("requested_at").limit(200);
      if (error) return err(error.message);
      return ok((data ?? []).map(toRequest));
    },
    async withdraw(id) {
      const { data, error } = await a().rpc("withdraw_publish_request", { p_request_id: id });
      if (error) return err(error.message);
      return ok(data === true);
    },
    async review(id, v) {
      const { data, error } = await a()
        .from("publish_requests")
        .update({ status: v.status, reviewed_at: v.reviewedAt, reviewed_by: v.reviewerId, reason: v.reason, published_set_id: v.publishedSetId })
        .eq("id", id)
        .eq("status", "pending")
        .select("id");
      if (error) return err(error.message);
      return ok((data ?? []).length > 0);
    },
  };
}

export function publishSetReader(db: Db, user: CurrentUser | null): PublishSetReader {
  const catalog = makeCatalogApi(db, user, { ai: null });
  return {
    async ownSet(setId) {
      try {
        const set = await catalog.getSet(setId);
        if (!set) return ok(null);
        // 내 개인 과목의 세트만(공개 세트·남의 세트는 없는 것으로). 최종 소유 확인은 요청 삽입 RLS 가 한 번 더 한다
        const subject = await catalog.getSubject(set.subjectId);
        if (!subject || subject.visibility !== "personal" || !user || subject.ownerId !== user.id) return ok(null);
        const ids = await catalog.questionIds({ kind: "set", setId });
        const qs = await catalog.questionsByIds(ids);
        const questions: PublishQuestion[] = qs.map((q) => ({
          prompt: q.prompt,
          choices: q.choices.map((c) => ({ text: c.text, ...(c.explanation ? { explanation: c.explanation } : {}) })),
          correct: correctPositions(q.choices.map((c) => c.isCorrect)),
          ...(q.explanation ? { explanation: q.explanation } : {}),
          ...(q.hint ? { hint: q.hint } : {}),
          ...(difficultyOf(q.difficulty) ? { difficulty: difficultyOf(q.difficulty)! } : {}),
          tags: q.tags,
          sourceQuote: q.sourceQuote,
        }));
        return ok({ title: set.title, questions });
      } catch (e) {
        return err((e as Error).message);
      }
    },
    async pendingPreview(requestId) {
      // PostgREST 는 한 번에 1000행까지 → 안정 순서(ord, question_id)로 전체 쪽을 읽는다. 오류는 err 로
      let rows;
      try {
        rows = await allRows((from, to) =>
          db.schema("authoring").rpc("pending_request_preview", { p_request_id: requestId }).order("ord").order("question_id").range(from, to),
        );
      } catch (e) {
        return err((e as Error).message);
      }
      return ok({
        contentHash: rows[0]?.content_hash ?? null,
        questions: rows.map((r) => {
          // 선지 JSON 은 ord 순이고 정답 표시(is_correct)를 싣는다 (20261224222355_multi_answer_publish_lesson)
          const choices = (Array.isArray(r.choices) ? r.choices : []) as { text?: string; explanation?: string | null; is_correct?: boolean }[];
          const diff = difficultyOf(r.difficulty);
          return {
            prompt: r.prompt,
            choices: choices.map((c) => ({ text: String(c.text ?? ""), ...(c.explanation ? { explanation: c.explanation } : {}) })),
            correct: correctPositions(choices.map((c) => c.is_correct)),
            ...(r.explanation ? { explanation: r.explanation } : {}),
            ...(r.hint ? { hint: r.hint } : {}),
            ...(diff ? { difficulty: diff } : {}),
            tags: r.tags ?? [],
            sourceQuote: r.source_quote,
          };
        }),
      });
    },
  };
}

/** 선지(ord 순)의 정답 표시 → 정답 위치 목록 (1부터) */
function correctPositions(marks: (boolean | undefined)[]): number[] {
  return marks.flatMap((m, i) => (m === true ? [i + 1] : []));
}

function difficultyOf(name: string | null): 1 | 2 | 3 | 4 | null {
  if (!name) return null;
  const d = difficultyFromDoc(name);
  return d ? (difficultyToDoc(d) as 1 | 2 | 3 | 4) : null;
}

const APPROVE_CODES = [
  "admin_only", "already_reviewed", "request_not_found", "subject_not_found", "subject_personal", "subject_exam_only",
  "passage_set", "source_quote_set", "all_held", "empty_set", "invalid_title", "invalid_unit_path", "invalid_memo", "content_changed",
];

/** 승인: DB 함수 한 번 호출(한 트랜잭션). 예외 메시지의 코드만 돌려준다 */
export function publishApproval(db: Db): PublishApprovalPort {
  return {
    async approve(i) {
      const { data, error } = await db.schema("authoring").rpc("approve_publish_request", {
        p_request_id: i.requestId, p_subject: i.subjectId, p_unit_path: i.unitPath, p_title: i.title, p_content_hash: i.contentHash, ...(i.memo ? { p_memo: i.memo } : {}),
      });
      if (error) return err(APPROVE_CODES.find((c) => error.message.includes(c)) ?? error.message);
      const o = data as { published_set_id?: unknown; inserted?: unknown; held?: unknown } | null;
      if (!o || typeof o.published_set_id !== "string") return err("승인 결과를 읽지 못했습니다");
      return ok({ publishedSetId: o.published_set_id, inserted: Number(o.inserted ?? 0), held: Number(o.held ?? 0) });
    },
  };
}
