import type { Db } from "@/shared/db/types";
import type { AddressRepo } from "../../application/ports";
import { isUuid } from "../../domain/address";
import { check, must } from "./mappers";

/** 값 하나를 돌려주는 함수: 못 찾으면 data 가 null 이다(must 는 null 을 오류로 본다) */
const scalar = (res: { data: string | null; error: { message: string } | null }): string | null => {
  check(res);
  return res.data ?? null;
};

/**
 * 주소 해석 포트 (주소 2/4). 로그인: 세션 클라이언트로 과목(+대분류 키워드)을 한 번에 읽고 옛 키워드는 catalog.resolve_old_slug — 모두 RLS 를 탄다.
 * 게스트: anon 은 대분류 표·옛 키워드 기록을 못 읽으므로 공개 과목만 다루는 정의자 함수(guest_subject_address·guest_resolve_old_slug)를 부른다.
 */
export function addressRepo(db: Db, opts: { guest: boolean }): AddressRepo {
  const catalog = () => db.schema("catalog");
  if (opts.guest) {
    return {
      async subject(segment) {
        const [r] = must(await catalog().rpc("guest_subject_address", { p_segment: segment }));
        if (!r) return null;
        return { id: r.subject_id, slug: r.subject_slug ?? null, categoryId: r.category_id ?? null, categorySlug: r.category_slug ?? null, personal: false, examOnly: r.exam_only };
      },
      async oldSlug(kind, slug, scope) {
        const res = await catalog().rpc("guest_resolve_old_slug", { p_kind: kind, p_slug: slug, ...(scope ? { p_scope: scope } : {}) });
        return scalar(res);
      },
    };
  }
  return {
    async subject(segment) {
      const q = catalog().from("subjects").select("id, slug, category_id, owner_id, visibility, exam_only, categories(slug)");
      const [r] = must(await (isUuid(segment) ? q.eq("id", segment) : q.eq("slug", segment)).limit(1));
      if (!r) return null;
      const personal = r.owner_id !== null || r.visibility === "personal";
      return { id: r.id, slug: r.slug, categoryId: r.category_id, categorySlug: r.categories?.slug ?? null, personal, examOnly: r.exam_only };
    },
    async oldSlug(kind, slug, scope) {
      const res = await catalog().rpc("resolve_old_slug", { p_kind: kind, p_slug: slug, ...(scope ? { p_scope: scope } : {}) });
      return scalar(res);
    },
  };
}
