import type { Result } from "@/shared/result";
import { addressOf, childBySegment, isUuid, sameSegments, unitSegments, type AddressedSubject, type SubjectAddress } from "../domain/address";
import type { Unit } from "../domain/types";
import { attempt } from "./guards";
import type { AddressRepo, UnitRepo } from "./ports";

export type AddressDeps = { addresses: AddressRepo; units: Pick<UnitRepo, "list"> };

/** 과목 칸 → 과목: 지금 키워드·id 로 먼저, 없으면 옛 키워드 기록으로 (uuid 모양 칸은 id 뿐이라 기록을 보지 않는다) */
async function subjectBySegment(deps: AddressDeps, segment: string): Promise<AddressedSubject | null> {
  const now = await deps.addresses.subject(segment);
  if (now || isUuid(segment)) return now;
  const old = await deps.addresses.oldSlug("subject", segment, null);
  return old ? deps.addresses.subject(old) : null;
}

/** 부모 아래 칸 하나 → 단원: 지금 키워드·id, 없으면 그 범위(부모 단원, 최상위는 과목)의 옛 키워드 */
async function unitBySegment(deps: AddressDeps, subjectId: string, units: Unit[], parentId: string | null, segment: string): Promise<Unit | null> {
  const now = childBySegment(units, parentId, segment);
  if (now || isUuid(segment)) return now;
  const old = await deps.addresses.oldSlug("unit", segment, parentId ?? subjectId);
  return (old && units.find((u) => u.id === old)) || null;
}

export type SubjectLocation = {
  subject: AddressedSubject;
  address: SubjectAddress;
  /** 단원 칸을 풀었을 때만 읽은 과목의 단원 목록 (아니면 null). 화면이 다시 읽지 않게 돌려준다 */
  units: Unit[] | null;
  /** 마지막 단원 칸이 가리키는 단원 (단원 칸이 없으면 null) */
  unitId: string | null;
  /** 지금 주소의 칸 [대분류, 과목, …단원] */
  segments: string[];
  /** 받은 칸이 지금 주소와 같은가. 다르면(id 칸·옛 키워드·옮긴 대분류·단원) 화면은 지금 주소로 넘긴다(308) */
  exact: boolean;
};

/**
 * 키워드 주소 `<대분류>/<과목>[/<단원>…]` → 과목·단원. 못 찾으면 ok(null) — 화면은 404 (읽을 수 없는 과목도 같다).
 * 과목 키워드는 공개·제한 과목끼리 전체에서 고유하고 개인 과목(my-)은 주인만 읽으므로, 대분류 칸으로 찾지 않는다:
 * 대분류 칸이 틀리거나 옛 키워드면 과목을 찾은 뒤 지금 주소로 넘긴다.
 */
export async function resolveSubjectPath(deps: AddressDeps, input: { category: string; subject: string; units?: readonly string[] }): Promise<Result<SubjectLocation | null>> {
  return attempt(async () => {
    const subject = await subjectBySegment(deps, input.subject);
    if (!subject) return null;
    const address = addressOf(subject);
    const segs = input.units ?? [];
    let units: Unit[] | null = null;
    let unitId: string | null = null;
    if (segs.length > 0) {
      const list = await deps.units.list(subject.id);
      for (const seg of segs) {
        const u = await unitBySegment(deps, subject.id, list, unitId, seg);
        if (!u) return null;
        unitId = u.id;
      }
      units = list;
    }
    const segments = [address.category, address.subject, ...(units ? unitSegments(units, unitId) : [])];
    return { subject, address, units, unitId, segments, exact: sameSegments(segments, [input.category, input.subject, ...segs]) };
  });
}

/** 옛 대분류 키워드 → 대분류 id (모드 목록의 대분류 칸을 못 찾았을 때). 없거나 읽을 수 없으면 null */
export async function resolveOldCategory(deps: Pick<AddressDeps, "addresses">, segment: string): Promise<Result<string | null>> {
  return attempt(() => deps.addresses.oldSlug("category", segment, null));
}
