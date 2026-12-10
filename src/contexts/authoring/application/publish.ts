/**
 * 공개 요청·승인·반려·철회 use case (조각 21). 공개 과목에 문항이 들어가는 길은 관리자 승인 하나뿐이다(UG4).
 * 자동 승인은 없다. 승인은 PublicImportPort(catalog apply_import 경유)로만 쓰고 saveQuestionSet 을 직접 부르지 않는다.
 */
import { createHash } from "node:crypto";
import { err, ok, type Result } from "@/shared/result";
import { checkPublishable } from "../domain/publish-rules";
import type { PublishDeps, PublishQuestion, PublishRequest } from "./ports";

export const PUBLISH_TITLE_MAX = 100;
export const PUBLISH_REASON_MAX = 500;
export const NOTIFY_TITLE_MAX = 80;
export const NOTIFY_WAIT_MS = 3500;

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
  passage_set: "지문형 문항이 든 세트는 공개할 수 없습니다",
};

/** 요청(소유자). 지문형·원문 인용 세트는 거부(UG5, 서버 판정). 알림은 한 번, 실패해도 요청은 성공 */
export async function requestPublish(deps: PublishDeps, input: { setId: string }): Promise<Result<PublishRequest>> {
  const u = need(deps, false);
  if (!u.ok) return u;
  if (typeof input !== "object" || input === null || !isId(input.setId)) return err("세트가 올바르지 않습니다");
  const set = await deps.sets.ownSet(input.setId);
  if (!set.ok) return set;
  if (!set.data) return err("내 개인 세트만 공개 요청할 수 있습니다");
  const check = checkPublishable(set.data.questions);
  if (!check.ok) return err(check.error);
  const created = await deps.requests.create(input.setId, u.data.id);
  if (!created.ok) return err(CREATE_ERRORS[created.error] ?? created.error);
  // 알림은 한 번, 느리거나 실패해도 요청은 성공(어댑터 제한 3초에 맞춰 기다림도 자른다)
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      deps.notifier.publishRequested({
        setId: input.setId,
        ownerIdHash: hashId(u.data.id),
        title: Array.from(clean(set.data.title)).slice(0, NOTIFY_TITLE_MAX).join(""),
      }),
      new Promise<void>((resolve) => { timer = setTimeout(resolve, NOTIFY_WAIT_MS); }),
    ]);
  } catch {
    /* 알림 실패는 요청에 영향 없음 */
  } finally {
    clearTimeout(timer);
  }
  return created;
}

export type ApprovePublishInput = {
  requestId: string;
  /** 공개 과목(대상). 개인·모의고사 전용 과목은 거부 */
  subjectId: string;
  /** 대상 단원 경로(없으면 만든다). 1~2단계(개인 문항 쓰기와 같은 깊이) */
  unitPath: string[];
  /** 공개본 세트 이름 */
  title: string;
  /** 미리보기(previewPublish)에서 본 내용 해시. 세트가 그 뒤 바뀌었으면 승인하지 않는다(content_changed) */
  contentHash: string;
  memo?: string;
};
export type ApprovePublishOutput = { publishedSetId: string; inserted: number; held: number };

export const UNIT_PATH_MAX_DEPTH = 2;
export const UNIT_TITLE_MAX = 200;

const APPROVE_ERRORS: Record<string, string> = {
  admin_only: "관리자만 할 수 있습니다",
  already_reviewed: "이미 처리되었거나 철회된 요청입니다",
  request_not_found: "요청을 찾을 수 없습니다",
  subject_not_found: "대상 과목을 찾을 수 없습니다",
  subject_personal: "개인 과목에는 공개할 수 없습니다",
  subject_exam_only: "모의고사 전용 과목에는 공개할 수 없습니다",
  passage_set: "지문형 문항이 든 세트는 공개할 수 없습니다",
  source_quote_set: "원문 인용이 든 문항이 있는 세트는 공개할 수 없습니다",
  all_held: "모든 문항이 대상 과목에 이미 있어 승인하지 않았습니다 (보류). 반려하거나 다른 과목을 고르세요",
  empty_set: "승인할 문항이 없습니다",
  invalid_title: "공개 세트 이름이 올바르지 않습니다",
  invalid_unit_path: "단원 경로가 올바르지 않습니다",
  invalid_memo: "메모가 너무 깁니다",
  content_changed: "요청한 뒤 세트 내용이 바뀌었습니다. 소유자가 요청을 철회하고 다시 요청해야 합니다",
};

const isId = (v: unknown): v is string => typeof v === "string" && v.trim() !== "" && v.length <= 64;

/**
 * 승인(관리자). 재검사·중복 보류(UG6)·단원 만들기·apply_import(UG4)·승인 기록은 DB 함수 한 번(한 트랜잭션)이 한다.
 * 실패하면 문항도 요청 상태도 바뀌지 않고, 동시 승인은 한쪽만 성공한다.
 */
export async function approvePublish(deps: PublishDeps, input: ApprovePublishInput): Promise<Result<ApprovePublishOutput>> {
  const a = need(deps, true);
  if (!a.ok) return a;
  if (typeof input !== "object" || input === null) return err("요청 값이 올바르지 않습니다");
  if (!isId(input.requestId) || !isId(input.subjectId)) return err("요청 또는 과목이 올바르지 않습니다");
  if (typeof input.contentHash !== "string" || input.contentHash === "" || input.contentHash.length > 64) return err("미리보기를 다시 불러오세요");
  if (typeof input.title !== "string") return err("공개 세트 이름을 입력하세요");
  const title = clean(input.title);
  if (!title) return err("공개 세트 이름을 입력하세요");
  if (Array.from(title).length > PUBLISH_TITLE_MAX) return err(`세트 이름은 ${PUBLISH_TITLE_MAX}자 이하여야 합니다`);
  if (!Array.isArray(input.unitPath) || input.unitPath.some((t) => typeof t !== "string")) return err("단원 경로가 올바르지 않습니다");
  const unitPath = input.unitPath.map(clean).filter(Boolean);
  if (unitPath.length === 0) return err("대상 과목과 단원을 고르세요");
  if (unitPath.length > UNIT_PATH_MAX_DEPTH) return err(`단원은 ${UNIT_PATH_MAX_DEPTH}단계까지 고를 수 있습니다`);
  if (unitPath.some((t) => Array.from(t).length > UNIT_TITLE_MAX)) return err(`단원 이름은 ${UNIT_TITLE_MAX}자 이하여야 합니다`);
  if (input.memo !== undefined && typeof input.memo !== "string") return err("메모가 올바르지 않습니다");
  const memo = input.memo ? clean(input.memo).slice(0, PUBLISH_REASON_MAX) : null;

  const r = await deps.approval.approve({ requestId: input.requestId, subjectId: input.subjectId, unitPath, title, contentHash: input.contentHash, memo });
  if (!r.ok) return err(APPROVE_ERRORS[r.error] ?? r.error);
  return r;
}

/** 반려(관리자). 사유 필수 */
export async function rejectPublish(deps: PublishDeps, input: { requestId: string; reason: string }): Promise<Result<void>> {
  const a = need(deps, true);
  if (!a.ok) return a;
  if (typeof input !== "object" || input === null || !isId(input.requestId) || typeof input.reason !== "string") return err("요청 값이 올바르지 않습니다");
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
  if (typeof input !== "object" || input === null || !isId(input.requestId)) return err("요청이 올바르지 않습니다");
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

/** 승인 전 미리보기(관리자): 문항과 요청 시점 내용 해시. 승인 때 이 해시를 contentHash 로 넘긴다 */
export async function previewPublish(deps: PublishDeps, input: { requestId: string }): Promise<Result<{ contentHash: string; questions: PublishQuestion[] }>> {
  const a = need(deps, true);
  if (!a.ok) return a;
  if (typeof input !== "object" || input === null || !isId(input.requestId)) return err("요청이 올바르지 않습니다");
  const p = await deps.sets.pendingPreview(input.requestId);
  if (!p.ok) return p;
  if (p.data.questions.length === 0 || !p.data.contentHash) return err("대기 중인 요청이 아니거나 읽을 수 없습니다");
  return ok({ contentHash: p.data.contentHash, questions: p.data.questions });
}
