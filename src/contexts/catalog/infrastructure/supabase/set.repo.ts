import type { Db } from "@/shared/db/types";
import { err, ok } from "@/shared/result";
import type { SetRepo } from "../../application/ports";
import { check, toSet } from "./mappers";

export function setRepo(db: Db): SetRepo {
  const t = () => db.schema("catalog").from("question_sets");
  return {
    async list(subjectId) {
      const { data } = await t().select("*, questions(count)").eq("subject_id", subjectId).order("created_at", { ascending: false });
      return (data ?? []).map(toSet);
    },
    // 오류를 빈 목록으로 삼키지 말아야 하는 호출자용(내 세트): 기존 list 호출자(과목 화면)는 그대로 둔다
    async listChecked(subjectId) {
      const { data, error } = await t().select("*, questions(count)").eq("subject_id", subjectId).order("created_at", { ascending: false });
      if (error) return err(error.message);
      return ok((data ?? []).map(toSet));
    },
    async listAll() {
      const { data } = await t().select("*, questions(count)").order("created_at", { ascending: false });
      return (data ?? []).map(toSet);
    },
    async byId(id) {
      const { data } = await t().select("*").eq("id", id).maybeSingle();
      return data ? toSet(data) : null;
    },
    async idsBySourceFilename(subjectId, filename) {
      const { data } = await t().select("id").eq("subject_id", subjectId).eq("source_filename", filename);
      return (data ?? []).map((s) => s.id);
    },
    async delete(id) {
      check(await t().delete().eq("id", id));
    },
  };
}
