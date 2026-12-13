import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/shared/db/database.types";
import { createImageUpload, lessonPageImages } from "@/contexts/curriculum";
import { makeImageDeps } from "@/contexts/curriculum/server";
import type { CurrentUser } from "@/contexts/access";
import { serviceDb, tempSubject, userDb } from "../helpers";

/** 레슨 그림: 비공개 버킷·storage 정책·서명 업로드·쪽 단위 서명 읽기를 실제 로컬 Storage 로 검사한다 (학습 모드 11/19). 이름·내용은 지어낸 것 */
const tag = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
const admin = serviceDb();
const BUCKET = "lesson-images";
type U = Awaited<ReturnType<typeof userDb>>;
const asUser = (u: U, isAdmin: boolean): CurrentUser => ({ id: u.id, email: `${u.id}@x`, displayName: null, isAdmin, aiLimit: null });
const depsFor = (u: U, isAdmin = false) => makeImageDeps(u.db, asUser(u, isAdmin));
// 1x1 PNG
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const blob = (b: Buffer, type: string) => new Blob([new Uint8Array(b)], { type });

describe("레슨 그림 (Storage 정책 + use case)", () => {
  const cleanups: (() => Promise<void>)[] = [];
  const objects: string[] = [];
  afterAll(async () => {
    if (objects.length) await admin.storage.from(BUCKET).remove(objects);
    for (const c of cleanups.reverse()) await c();
  });
  let subject: string;
  let boss: U;
  let member: U;
  let outsider: U;
  const anon = () => createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
  let pubPath: string; // 게시 레슨이 참조
  let draftPath: string; // 초안 레슨만 참조
  let loosePath: string; // 어느 레슨도 참조하지 않음
  let lessonPub: string;
  let lessonDraft: string;

  const put = async (path: string) => {
    const { error } = await admin.storage.from(BUCKET).upload(path, blob(PNG, "image/png"));
    if (error) throw error;
    objects.push(path);
  };

  beforeAll(async () => {
    const s = await tempSubject("restricted"); cleanups.push(s.cleanup);
    subject = s.id;
    boss = await userDb(`li-admin-${tag}@example.com`, undefined, { admin: true });
    member = await userDb(`li-member-${tag}@example.com`);
    outsider = await userDb(`li-outsider-${tag}@example.com`);
    await admin.schema("access").from("subject_members").insert({ subject_id: subject, user_id: member.id });
    const id = () => crypto.randomUUID();
    pubPath = `${subject}/${id()}.png`;
    draftPath = `${subject}/${id()}.png`;
    loosePath = `${subject}/${id()}.png`;
    await Promise.all([put(pubPath), put(draftPath), put(loosePath)]);
    const { data: units } = await admin.schema("catalog").from("units").insert([{ subject_id: subject, title: `단원 가 ${tag}` }, { subject_id: subject, title: `단원 나 ${tag}` }]).select("id");
    const { data: rows, error } = await admin.schema("curriculum").from("lessons").insert([
      { subject_id: subject, unit_id: units![0].id, title: `게시 ${tag}`, status: "published", body_md: `## 쪽\n![그림](mcq-image:${pubPath})\n\n## 둘째\n![외부](https://evil.example/x.png)` },
      { subject_id: subject, unit_id: units![1].id, title: `초안 ${tag}`, status: "draft", body_md: `## 쪽\n![그림](mcq-image:${draftPath})` },
    ]).select("id, status");
    if (error) throw error;
    lessonPub = rows!.find((r) => r.status === "published")!.id;
    lessonDraft = rows!.find((r) => r.status === "draft")!.id;
  });

  it("버킷은 비공개이고 2MB·그림 MIME 만 허용한다", async () => {
    const { data } = await admin.storage.getBucket(BUCKET);
    expect(data).toMatchObject({ public: false, file_size_limit: 2097152 });
    expect(data?.allowed_mime_types).toEqual(["image/png", "image/jpeg", "image/webp", "image/gif"]);
  });

  it("권한 없는 로그인 사용자·게스트는 제한 과목 그림을 못 연다", async () => {
    for (const db of [outsider.db, anon()]) {
      const signed = await db.storage.from(BUCKET).createSignedUrl(pubPath, 60);
      expect(signed.data).toBeNull();
      expect((await db.storage.from(BUCKET).download(pubPath)).data).toBeNull();
      const list = await db.storage.from(BUCKET).list(subject);
      expect(list.data ?? []).toEqual([]);
    }
    const r = await lessonPageImages(depsFor(outsider), { lessonId: lessonPub, page: 1 });
    expect(r.ok).toBe(false); // 레슨 자체가 RLS 로 안 보인다
  });

  it("멤버: 게시 레슨이 참조하는 그림만 서명되고, 초안·미참조 그림은 못 본다", async () => {
    const r = await lessonPageImages(depsFor(member), { lessonId: lessonPub, page: 1 });
    expect(r.ok && Object.keys(r.data.urls)).toEqual([pubPath]);
    const url = r.ok ? r.data.urls[pubPath] : "";
    const res = await fetch(url);
    expect(res.status).toBe(200);
    expect((await res.arrayBuffer()).byteLength).toBe(PNG.length);
    for (const p of [draftPath, loosePath]) {
      expect((await member.db.storage.from(BUCKET).createSignedUrl(p, 60)).data).toBeNull();
      expect((await member.db.storage.from(BUCKET).download(p)).data).toBeNull();
    }
    expect((await lessonPageImages(depsFor(member), { lessonId: lessonDraft, page: 1 })).ok).toBe(false);
  });

  it("참조는 정확한 경로 일치다: 게시 본문이 a.png.jpg 만 참조하면 초안 전용 a.png 는 안 열린다", async () => {
    const base = crypto.randomUUID();
    const short = `${subject}/${base}.png`; // 참조되지 않음 (접두 일치만)
    const long = `${subject}/${base}.png.jpg`; // 참조됨
    const exact = `${subject}/${crypto.randomUUID()}.webp`; // 정확히 참조됨, 대소문자 다른 이름은 별개
    const upper = `${subject}/${exact.split("/")[1].toUpperCase()}`;
    for (const p of [short, long, exact, upper]) await put(p);
    const { data: unit } = await admin.schema("catalog").from("units").insert({ subject_id: subject, title: `단원 다 ${tag}` }).select("id").single();
    const { error } = await admin.schema("curriculum").from("lessons").insert({ subject_id: subject, unit_id: unit!.id, title: `정확 ${tag}`, status: "published", body_md: `![a](mcq-image:${long})\n![b](mcq-image:${exact})` });
    if (error) throw error;
    const open = async (p: string) => (await member.db.storage.from(BUCKET).createSignedUrl(p, 60)).data;
    expect(await open(long)).not.toBeNull();
    expect(await open(exact)).not.toBeNull();
    expect(await open(short)).toBeNull();
    expect((await member.db.storage.from(BUCKET).download(short)).data).toBeNull();
    expect(await open(upper)).toBeNull();
  });

  it("외부 그림 주소는 서명 대상이 아니라 blocked 로 나온다", async () => {
    const r = await lessonPageImages(depsFor(member), { lessonId: lessonPub, page: 2 });
    expect(r).toMatchObject({ ok: true, data: { urls: {}, blocked: ["https://evil.example/x.png"], pageCount: 2 } });
  });

  it("편집자(관리자)는 초안·미참조 그림도 서명받는다", async () => {
    const r = await lessonPageImages(depsFor(boss, true), { lessonId: lessonDraft, page: 1 });
    expect(r.ok && Object.keys(r.data.urls)).toEqual([draftPath]);
    expect((await boss.db.storage.from(BUCKET).createSignedUrl(loosePath, 60)).data?.signedUrl).toBeTruthy();
  });

  it("멤버·외부인은 업로드 주소를 못 받고, 직접 올리거나 지울 수도 없다", async () => {
    for (const u of [member, outsider]) {
      expect((await createImageUpload(depsFor(u), { subjectId: subject, mime: "image/png", size: 10 })).ok).toBe(false);
      const direct = `${subject}/${crypto.randomUUID()}.png`;
      const up = await u.db.storage.from(BUCKET).upload(direct, blob(PNG, "image/png"));
      expect(up.error).not.toBeNull();
      const del = await u.db.storage.from(BUCKET).remove([pubPath]);
      expect(del.data ?? []).toEqual([]);
    }
    expect((await admin.storage.from(BUCKET).download(pubPath)).error).toBeNull();
  });

  it("편집자는 서명 업로드로 올리고 멤버가 게시 뒤에 읽는다. 형식·크기 위반은 서버와 버킷이 둘 다 막는다", async () => {
    const t = await createImageUpload(depsFor(boss, true), { subjectId: subject, mime: "image/png", size: PNG.length });
    expect(t.ok).toBe(true);
    if (!t.ok) return;
    expect(t.data.path.startsWith(`${subject}/`)).toBe(true);
    objects.push(t.data.path);
    const up = await boss.db.storage.from(BUCKET).uploadToSignedUrl(t.data.path, t.data.token, blob(PNG, "image/png"), { contentType: "image/png" });
    expect(up.error).toBeNull();
    // 서버 검사
    expect((await createImageUpload(depsFor(boss, true), { subjectId: subject, mime: "image/svg+xml", size: 10 })).ok).toBe(false);
    expect((await createImageUpload(depsFor(boss, true), { subjectId: subject, mime: "image/png", size: 3 * 1024 * 1024 })).ok).toBe(false);
    // 버킷 검사: 서버를 건너뛰어도 MIME·크기를 막는다
    const bad = await boss.db.storage.from(BUCKET).createSignedUploadUrl(`${subject}/${crypto.randomUUID()}.svg`);
    expect(bad.error).toBeNull();
    const svg = await boss.db.storage.from(BUCKET).uploadToSignedUrl(bad.data!.path, bad.data!.token, blob(Buffer.from("<svg/>"), "image/svg+xml"), { contentType: "image/svg+xml" });
    expect(svg.error).not.toBeNull();
    const big = await boss.db.storage.from(BUCKET).createSignedUploadUrl(`${subject}/${crypto.randomUUID()}.png`);
    const bigUp = await boss.db.storage.from(BUCKET).uploadToSignedUrl(big.data!.path, big.data!.token, blob(Buffer.alloc(2 * 1024 * 1024 + 1), "image/png"), { contentType: "image/png" });
    expect(bigUp.error).not.toBeNull();
    // 본문에 참조를 넣고 게시하면 멤버가 읽는다
    const { data: lessons } = await admin.schema("curriculum").from("lessons").select("body_md").eq("id", lessonDraft).single();
    await admin.schema("curriculum").from("lessons").update({ status: "published", body_md: `${lessons!.body_md}\n![새](mcq-image:${t.data.path})` }).eq("id", lessonDraft);
    const seen = await lessonPageImages(depsFor(member), { lessonId: lessonDraft, page: 1 });
    expect(seen.ok && Object.keys(seen.data.urls).sort()).toEqual([draftPath, t.data.path].sort());
  });

  it("다른 과목 폴더로 올리려는 요청은 편집자 권한이 없어 거부된다 (개인 과목 주인은 자기 폴더만)", async () => {
    const other = await tempSubject("restricted"); cleanups.push(other.cleanup);
    const r = await createImageUpload(depsFor(member), { subjectId: other.id, mime: "image/png", size: 10 });
    expect(r.ok).toBe(false);
    // 관리자는 제한 과목 편집자이지만 개인 과목은 주인만 편집자다: 남의 개인 과목 폴더에는 못 올린다
    const owner = await userDb(`li-owner-${tag}@example.com`);
    const base = await tempSubject("public"); cleanups.push(base.cleanup);
    const { data: personal, error } = await owner.db.schema("catalog").rpc("ensure_personal_subject", { p_base: base.id });
    if (error) throw error;
    cleanups.push(async () => void (await admin.schema("catalog").from("subjects").delete().eq("id", personal)));
    expect((await createImageUpload(depsFor(boss, true), { subjectId: personal, mime: "image/png", size: 10 })).ok).toBe(false);
    expect((await createImageUpload(depsFor(owner), { subjectId: personal, mime: "image/png", size: 10 })).ok).toBe(true);
  });
});
