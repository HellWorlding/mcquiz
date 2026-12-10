/**
 * 공개 요청·승인·반려·철회 use case (조각 21). 공개 과목에 문항이 들어가는 길은 관리자 승인 하나뿐이다(UG4).
 * 자동 승인은 없다. 승인은 PublicImportPort(catalog apply_import 경유)로만 쓰고 saveQuestionSet 을 직접 부르지 않는다.
 */
import { createHash } from "node:crypto";
import { normalizePrompt } from "@/contexts/catalog";
import { err, ok, type Result } from "@/shared/result";
import { checkPublishable, isPassageItem } from "../domain/publish-rules";
import type { PublishDeps, PublishQuestion, PublishRequest } from "./ports";

export const PUBLISH_TITLE_MAX = 100;
export const PUBLISH_REASON_MAX = 500;
export const NOTIFY_TITLE_MAX = 80;

const need = (deps: PublishDeps, admin: boolean): Result<{ id: string }> => {
  if (!deps.user) return err("로그인이 필요합니다");
  if (admin && !deps.user.isAdmin) return err("관리자만 할 수 있습니다");
  return ok({ id: deps.user.id });
};

const clean = (s: string) => s.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ").replace(/\s+/g, " ").trim();
const hashId = (id: string) => createHash("sha256").update(id).digest("hex").slice(0, 16);

const CREATE_ERRORS: Record<string, string> = {
  pending_limit: "대기 중인 공개 요청은 5건까지입니다. 검토가 끝난 뒤 다시 요청하세요",
  already_pending: "이미 공개 요청 중인 세트입니다",
  not_owner: "내 개인 세트만 공개 요청할 수 있습니다",
};

/** 요청(소유자). 지문형·원문 인용 세트는 거부(UG5, 서버 판정). 알림은 한 번, 실패해도 요청은 성공 */
export async function requestPublish(deps: PublishDeps, input: { setId: string }): Promise<Result<PublishRequest>> {
  const u = need(deps, false);
  if (!u.ok) return u;
  const set = await deps.sets.ownSet(input.setId);
  if (!set.ok) return set;
  if (!set.data) return err("내 개인 세트만 공개 요청할 수 있습니다");
  const check = checkPublishable(set.data.questions);
  if (!check.ok) return err(check.error);
  const created = await deps.requests.create(input.setId, u.data.id);
  if (!created.ok) return err(CREATE_ERRORS[created.error] ?? created.error);
  try {
    await deps.notifier.publishRequested({
      setId: input.setId,
      ownerIdHash: hashId(u.data.id),
      title: Array.from(clean(set.data.title)).slice(0, NOTIFY_TITLE_MAX).join(""),
    });
  } catch {
    /* 알림 실패는 요청에 영향 없음 */
  }
  return created;
}

export type ApprovePublishInput = {
  requestId: string;
  /** 공개 과목(대상). 개인 과목은 거부 */
  subjectId: string;
  /** 대상 단원 경로(없으면 만든다). 최소 한 단계 */
  unitPath: string[];
  /** 공개본 세트 이름 */
  title: string;
  memo?: string;
};
export type ApprovePublishOutput = { publishedSetId: string; inserted: number; held: number };

/** 승인(관리자). 이미 있는 질문문은 덮어쓰지 않고 보류(UG6). 새 문항이 하나도 없으면 승인하지 않는다 */
export async function approvePublish(deps: PublishDeps, input: ApprovePublishInput): Promise<Result<ApprovePublishOutput>> {
  const a = need(deps, true);
  if (!a.ok) return a;
  const title = clean(input.title);
  if (!title) return err("공개 세트 이름을 입력하세요");
  if (Array.from(title).length > PUBLISH_TITLE_MAX) return err(`세트 이름은 ${PUBLISH_TITLE_MAX}자 이하여야 합니다`);
  const unitPath = input.unitPath.map(clean).filter(Boolean);
  if (!input.subjectId || unitPath.length === 0) return err("대상 과목과 단원을 고르세요");
  const memo = input.memo ? clean(input.memo).slice(0, PUBLISH_REASON_MAX) : null;

  const req = await deps.requests.get(input.requestId);
  if (!req.ok) return req;
  if (!req.data) return err("요청을 찾을 수 없습니다");
  if (req.data.status !== "pending") return err("이미 처리되었거나 철회된 요청입니다");

  const preview = await deps.sets.pendingPreview(input.requestId);
  if (!preview.ok) return preview;
  const questions = preview.data;
  if (questions.length === 0) return err("승인할 문항을 읽을 수 없습니다");
  // 요청 뒤 내용이 바뀌었을 수 있다 — 승인 때도 지문형은 막는다(UG5)
  if (questions.some(isPassageItem)) return err("지문형 문항이 든 세트는 공개할 수 없습니다");

  const existing = await deps.importer.existingPrompts(input.subjectId, questions.map((q) => q.prompt));
  if (!existing.ok) return existing;
  const taken = new Set(existing.data.map(normalizePrompt));
  const fresh: PublishQuestion[] = [];
  for (const q of questions) {
    const key = normalizePrompt(q.prompt);
    if (taken.has(key)) continue; // 보류: 기존 문항을 덮어쓰지 않는다
    taken.add(key); // 세트 안 중복도 한 번만
    fresh.push(q);
  }
  if (fresh.length === 0) return err("모든 문항이 대상 과목에 이미 있어 승인하지 않았습니다 (보류). 반려하거나 다른 과목을 고르세요");

  const imported = await deps.importer.importNew({ subjectId: input.subjectId, unitPath, title, sourceFilename: null, questions: fresh });
  if (!imported.ok) return imported;
  if (!imported.data.setId || imported.data.inserted === 0) return err("공개 과목에 문항을 넣지 못했습니다");

  const reviewed = await deps.requests.review(input.requestId, {
    status: "approved",
    reviewerId: a.data.id,
    reviewedAt: deps.clock.now().toISOString(),
    reason: memo,
    publishedSetId: imported.data.setId,
  });
  if (!reviewed.ok) return err(`문항은 공개되었지만 요청 상태를 바꾸지 못했습니다(공개 세트 ${imported.data.setId}): ${reviewed.error}`);
  if (!reviewed.data) return err(`문항은 공개되었지만 요청이 이미 처리되어 있습니다(공개 세트 ${imported.data.setId})`);
  return ok({ publishedSetId: imported.data.setId, inserted: imported.data.inserted, held: questions.length - fresh.length });
}

/** 반려(관리자). 사유 필수 */
export async function rejectPublish(deps: PublishDeps, input: { requestId: string; reason: string }): Promise<Result<void>> {
  const a = need(deps, true);
  if (!a.ok) return a;
  const reason = clean(input.reason);
  if (!reason) return err("반려 사유를 입력하세요");
  const req = await deps.requests.get(input.requestId);
  if (!req.ok) return req;
  if (!req.data) return err("요청을 찾을 수 없습니다");
  if (req.data.status !== "pending") return err("이미 처리되었거나 철회된 요청입니다");
  const r = await deps.requests.review(input.requestId, {
    status: "rejected",
    reviewerId: a.data.id,
    reviewedAt: deps.clock.now().toISOString(),
    reason: reason.slice(0, PUBLISH_REASON_MAX),
    publishedSetId: null,
  });
  if (!r.ok) return r;
  return r.data ? ok(undefined) : err("이미 처리된 요청입니다");
}

/** 철회(소유자) */
export async function withdrawPublish(deps: PublishDeps, input: { requestId: string }): Promise<Result<void>> {
  const u = need(deps, false);
  if (!u.ok) return u;
  const r = await deps.requests.withdraw(input.requestId, u.data.id);
  if (!r.ok) return r;
  return r.data ? ok(undefined) : err("철회할 수 있는 대기 요청이 없습니다");
}

/** 관리자 승인 큐: 대기 요청 목록 */
export async function listPendingPublish(deps: PublishDeps): Promise<Result<PublishRequest[]>> {
  const a = need(deps, true);
  if (!a.ok) return a;
  return deps.requests.listPending();
}
