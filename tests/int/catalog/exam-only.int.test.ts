import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CurrentUser } from "@/contexts/access";
import { makeCatalogApi } from "@/contexts/catalog/server";
import { serviceDb, tempSubject, userDb } from "../helpers";

const who = (id: string, email: string, isAdmin: boolean): CurrentUser => ({ id, email, displayName: null, isAdmin, aiLimit: null });

/** 모의고사 전용 과목 (catalog.subjects.exam_only): 관리자만 바꾸고, 저장소가 examOnly 로 매핑한다 */
describe("catalog 모의고사 전용 과목", () => {
  let subject: Awaited<ReturnType<typeof tempSubject>>;
  let adminApi: ReturnType<typeof makeCatalogApi>;
  let user: Awaited<ReturnType<typeof userDb>>;

  beforeAll(async () => {
    subject = await tempSubject("public");
    const a = await userDb("exam-only-admin@test.local", undefined, { admin: true });
    adminApi = makeCatalogApi(a.db, who(a.id, "exam-only-admin@test.local", true), { ai: null });
    user = await userDb("exam-only-user@test.local");
  });
  afterAll(async () => {
    await subject?.cleanup();
  });

  it("기본은 꺼짐, 관리자가 켜고 끈다", async () => {
    expect((await adminApi.getSubject(subject.id))?.examOnly).toBe(false);
    expect(await adminApi.setSubjectExamOnly({ id: subject.id, on: true })).toEqual({ ok: true, data: undefined });
    expect((await adminApi.getSubject(subject.id))?.examOnly).toBe(true);
    expect(await adminApi.setSubjectExamOnly({ id: subject.id, on: false })).toEqual({ ok: true, data: undefined });
    expect((await adminApi.getSubject(subject.id))?.examOnly).toBe(false);
  });

  it("일반 사용자는 use case 에서 거부되고, 직접 update 해도 RLS 로 바뀌지 않는다", async () => {
    const api = makeCatalogApi(user.db, who(user.id, "exam-only-user@test.local", false), { ai: null });
    expect((await api.setSubjectExamOnly({ id: subject.id, on: true })).ok).toBe(false);
    await user.db.schema("catalog").from("subjects").update({ exam_only: true }).eq("id", subject.id);
    const { data } = await serviceDb().schema("catalog").from("subjects").select("exam_only").eq("id", subject.id).single();
    expect(data?.exam_only).toBe(false);
  });
});
