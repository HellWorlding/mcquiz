import { allRows } from "@/shared/paginate";
import type { Db, Row } from "@/shared/db/types";
import type { ExamRepo, ExamSittingRow } from "../../application/ports";

type SittingDbRow = Row<"learning", "exam_sittings">;

const toSitting = (r: SittingDbRow): ExamSittingRow => ({
  id: r.id,
  userId: r.user_id,
  subjectId: r.subject_id,
  title: r.title,
  paperKind: r.paper_kind === "drawn" ? "drawn" : "fixed",
  paperRef: r.paper_ref && typeof r.paper_ref === "object" && !Array.isArray(r.paper_ref) ? (r.paper_ref as Record<string, unknown>) : {},
  questionIds: r.question_ids,
  durationSec: r.duration_sec,
  startedAt: r.started_at,
  submittedAt: r.submitted_at,
  submitReason: r.submit_reason === "manual" || r.submit_reason === "timeout" ? r.submit_reason : null,
  correctCount: r.correct_count,
  total: r.total,
  createdAt: r.created_at,
});

/** 모의고사 응시. 읽기는 RLS(본인만), 쓰기는 DB 함수만. DB 가 거부하면 그 메시지로 던진다 */
export function examRepo(db: Db): ExamRepo {
  const s = () => db.schema("learning");
  return {
    async start(i) {
      const { data, error } = await s().rpc("exam_start", {
        p_subject: i.subjectId,
        p_title: i.title,
        p_paper_kind: i.paperKind,
        p_paper_ref: i.paperRef as never,
        p_question_ids: i.questionIds,
        p_duration_sec: i.durationSec,
      });
      if (error) throw new Error(error.message);
      return data;
    },
    async get(id) {
      const { data, error } = await s().from("exam_sittings").select("*").eq("id", id).maybeSingle();
      if (error) throw new Error(error.message);
      return data ? toSitting(data) : null;
    },
    async answers(id) {
      // max_rows(1000) 를 넘는 시험도 끝까지: 기본키 순 고정 정렬 + 페이지 조회
      // 고른 선지는 복합 외래키 (sitting_id, question_id) 로 끼워 읽는다(§7-6, 답안마다 따로 읽지 않는다)
      const data = await allRows((from, to) =>
        s().from("exam_answers").select("question_id, confused, answered_at, is_correct, exam_answer_choices(ord)").eq("sitting_id", id).order("question_id", { ascending: true }).range(from, to),
      );
      return data.map((a) => ({ questionId: a.question_id, selectedOrds: a.exam_answer_choices.map((c) => c.ord).sort((x, y) => x - y), confused: a.confused, answeredAt: a.answered_at, isCorrect: a.is_correct }));
    },
    async answer(i) {
      // p_confused 를 빼면 DB 기본값(null) → 기존 헷갈림 표시 유지. p_ords 빈 목록 = 선택 해제
      const { error } = await s().rpc("exam_answer", {
        p_sitting: i.sittingId,
        p_question: i.questionId,
        p_ords: i.selectedOrds,
        ...(i.confused === undefined ? {} : { p_confused: i.confused }),
      });
      if (error) throw new Error(error.message);
    },
    async submit(id, reason) {
      const { data, error } = await s().rpc("exam_submit", { p_sitting: id, p_reason: reason });
      if (error) throw new Error(error.message);
      if (!data) throw new Error("응시를 찾을 수 없습니다");
      return toSitting(data);
    },
    async listBySubject(subjectId, limit) {
      const { data, error } = await s().from("exam_sittings").select("*").eq("subject_id", subjectId).order("created_at", { ascending: false }).limit(limit);
      if (error) throw new Error(error.message);
      return (data ?? []).map(toSitting);
    },
    async findOpen(subjectId, paperRef) {
      const { data, error } = await s()
        .from("exam_sittings")
        .select("*")
        .eq("subject_id", subjectId)
        .filter("paper_ref", "eq", JSON.stringify(paperRef))
        .is("submitted_at", null)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return data ? toSitting(data) : null;
    },
    async openContaining(questionId) {
      // question_ids(uuid[]) @> {id}. 미제출 응시는 사용자당 몇 개뿐이다
      const { data, error } = await s().from("exam_sittings").select("*").is("submitted_at", null).contains("question_ids", [questionId]);
      if (error) throw new Error(error.message);
      return (data ?? []).map(toSitting);
    },
    async lastDurationFor(subjectId, paperRef) {
      // jsonb 같음 비교 (PostgREST eq 는 값을 jsonb 로 캐스팅한다)
      const { data, error } = await s()
        .from("exam_sittings")
        .select("duration_sec")
        .eq("subject_id", subjectId)
        .filter("paper_ref", "eq", JSON.stringify(paperRef))
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return data?.duration_sec ?? null;
    },
  };
}
