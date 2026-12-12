import type { Db } from "@/shared/db/types";
import type { ImageRepo } from "../../application/ports";
import { IMAGE_BUCKET } from "../../domain/lesson-images";

/** 비공개 버킷 lesson-images. 세션 클라이언트라 storage 정책(RLS)이 읽기·쓰기 권한을 정한다 */
export function imageRepo(db: Db): ImageRepo {
  const bucket = () => db.storage.from(IMAGE_BUCKET);
  return {
    async createUploadUrl(path) {
      const { data, error } = await bucket().createSignedUploadUrl(path);
      // 정책 거부(편집자 아님)는 null, 그 밖의 실패는 호출자가 Result 로 바꾸도록 던진다
      if (error) {
        if (/row-level security|unauthorized|not allowed|403/i.test(error.message)) return null;
        throw new Error(error.message);
      }
      return { path: data.path, token: data.token };
    },
    async signedUrls(paths, expiresInSeconds) {
      const { data, error } = await bucket().createSignedUrls(paths, expiresInSeconds);
      if (error) throw new Error(error.message);
      const out: Record<string, string> = {};
      for (const row of data) if (row.path && row.signedUrl && !row.error) out[row.path] = row.signedUrl;
      return out;
    },
  };
}
