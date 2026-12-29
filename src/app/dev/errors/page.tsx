import Link from "next/link";
import { notFound } from "next/navigation";
import { ErrorPreview } from "./ErrorPreview";
import { PREVIEW_KINDS, type PreviewKind } from "./kinds";

/** 요청마다 그린다 — 운영 빌드에 미리 만든 HTML 로 남지 않게. 운영에서는 아래 가드로 404 */
export const dynamic = "force-dynamic";

/**
 * 개발 서버 전용 오류 화면 미리보기: /dev/errors?kind=404|401|403|500|503|503-offline|504.
 * 실제 화면과 같은 ErrorScene·같은 문구 함수(error-scene/scenes)를 쓴다. 타이머·새로고침·덮개는 돌리지 않는 멈춘 모습이다.
 */
export default async function ErrorPreviewPage({ searchParams }: { searchParams: Promise<{ kind?: string }> }) {
  if (process.env.NODE_ENV === "production") notFound();
  const { kind } = await searchParams;
  if (kind && (PREVIEW_KINDS as readonly string[]).includes(kind)) return <ErrorPreview kind={kind as PreviewKind} />;
  return (
    <section className="flex flex-col gap-3">
      <h1 className="text-xl font-bold">오류 화면 미리보기 (개발 서버 전용)</h1>
      <ul className="flex flex-wrap gap-2">
        {PREVIEW_KINDS.map((k) => (
          <li key={k}>
            <Link href={`/dev/errors?kind=${k}`} className="btn-secondary">
              {k}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
