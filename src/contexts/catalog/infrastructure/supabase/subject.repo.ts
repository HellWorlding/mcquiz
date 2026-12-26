import type { Db } from "@/shared/db/types";
import type { SubjectRepo } from "../../application/ports";
import { check, must, toSubject } from "./mappers";

export function subjectRepo(db: Db): SubjectRepo {
  const t = () => db.schema("catalog").from("subjects");
  return {
    async list({ publicOnly }) {
      let q = t().select("*").order("created_at");
      if (publicOnly) q = q.eq("visibility", "public");
      const { data } = await q;
      return (data ?? []).map(toSubject);
    },
    async byId(id, { publicOnly }) {
      let q = t().select("*").eq("id", id);
      if (publicOnly) q = q.eq("visibility", "public");
      const { data } = await q.maybeSingle();
      return data ? toSubject(data) : null;
    },
    async byName(name) {
      const { data } = await t().select("*").eq("name", name.trim()).neq("visibility", "personal").maybeSingle();
      return data ? toSubject(data) : null;
    },
    async create(name, visibility) {
      const res = await t().insert({ name, visibility }).select("*").single();
      if (res.error) throw new Error(`과목 "${name}" 생성 실패: ${res.error.message}`);
      return toSubject(must(res));
    },
    async setVisibility(id, visibility) {
      check(await t().update({ visibility }).eq("id", id));
    },
    async setExamOnly(id, on) {
      check(await t().update({ exam_only: on }).eq("id", id));
    },
    // 바뀐 행을 돌려받아 센다: RLS 에 막힌 쓰기는 오류 없이 0행이므로 여기서 실패로 바꾼다
    async setCategory(id, categoryId) {
      if (must(await t().update({ category_id: categoryId }).eq("id", id).select("id")).length === 0) throw new Error("과목을 찾을 수 없습니다.");
    },
    async setShortName(id, shortName) {
      if (must(await t().update({ short_name: shortName }).eq("id", id).select("id")).length === 0) throw new Error("과목을 찾을 수 없습니다.");
    },
    async questionCounts() {
      return must(await db.schema("catalog").rpc("question_counts_by_subject")).map((r) => ({ subjectId: r.subject_id, n: Number(r.n) }));
    },
  };
}
