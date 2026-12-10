import { makeCatalogApi } from "@/contexts/catalog/server";
import { difficultyFromDoc, difficultyToDoc } from "@/contexts/catalog";
import type { CurrentUser } from "@/contexts/access";
import type { Db, Row } from "@/shared/db/types";
import { err, ok } from "@/shared/result";
import type { PublishQuestion, PublishRequest, PublishRequestRepo, PublishSetReader, PublishStatus } from "../../application/ports";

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
        const ids = await catalog.questionIds({ kind: "set", setId });
        const qs = await catalog.questionsByIds(ids);
        const questions: PublishQuestion[] = qs.map((q) => ({
          prompt: q.prompt,
          choices: q.choices.map((c) => ({ text: c.text, ...(c.explanation ? { explanation: c.explanation } : {}) })),
          correct: q.correctChoice,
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
      const { data, error } = await db.schema("authoring").rpc("pending_request_preview", { p_request_id: requestId });
      if (error) return err(error.message);
      return ok(
        (data ?? []).map((r) => {
          const choices = (Array.isArray(r.choices) ? r.choices : []) as { text?: string; explanation?: string | null }[];
          return {
            prompt: r.prompt,
            choices: choices.map((c) => ({ text: String(c.text ?? ""), ...(c.explanation ? { explanation: c.explanation } : {}) })),
            correct: r.correct_choice ?? null,
            ...(r.explanation ? { explanation: r.explanation } : {}),
            tags: [],
          };
        }),
      );
    },
  };
}

function difficultyOf(name: string | null): 1 | 2 | 3 | 4 | null {
  if (!name) return null;
  const d = difficultyFromDoc(name);
  return d ? (difficultyToDoc(d) as 1 | 2 | 3 | 4) : null;
}
