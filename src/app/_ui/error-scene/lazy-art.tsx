"use client";
import dynamic from "next/dynamic";

/** 그림 자리(280×200 비율). 그림이 오는 동안·받지 못했을 때 같은 크기로 비워 둔다 */
const Placeholder = () => <div aria-hidden="true" className="aspect-[7/5] w-full max-w-[280px] md:max-w-none" />;

/**
 * 404·403·401 의 그림. 이 화면들은 Next 가 모든 페이지의 RSC 에 미리 그려 실으므로 그림(SVG)은 화면이 실제로 뜬 뒤에 받는다.
 * 받지 못하면(연결 끊김) 오류 경계로 번지지 않게 빈 자리로 둔다.
 */
export const LazySceneArt = dynamic(
  () =>
    import("./art")
      .then((m) => m.SceneArt)
      .catch(() => Placeholder),
  { ssr: false, loading: Placeholder },
);
