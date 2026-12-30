"use client";
import Link from "next/link";
import { SceneWithArt } from "@/app/_ui/error-scene/scene-with-art";
import { RequestedPath, ReturnPathField } from "@/app/_ui/error-scene/path";
import { maskEmail } from "@/app/_ui/error-scene/logic";
import type { PreviewKind } from "./kinds";
import { useT } from "@/shared/i18n/client";
import { forbiddenScene, notFoundScene, serverErrorScene, stallScene, unauthorizedScene, unavailableScene, type SceneProps, type SceneT } from "@/app/_ui/error-scene/scenes";

/** 미리보기에서는 버튼이 아무것도 하지 않는다 */
const noop = () => {};

/** 실제 화면과 같은 문구 함수에 견본 값만 넣는다 (계정·오류 코드·남은 초는 지어낸 값) */
function sceneOf(t: SceneT, kind: PreviewKind): SceneProps {
  switch (kind) {
    case "404":
      return notFoundScene(t, <RequestedPath />);
    case "401":
      return unauthorizedScene(t, <ReturnPathField />);
    case "403":
      return forbiddenScene(t, maskEmail("someone@example.com"), noop, <ReturnPathField />);
    case "500":
      return serverErrorScene(t, "3f9a21c0", noop, noop);
    case "503":
      return unavailableScene(t, { online: true, auto: true, left: 7 }, noop);
    case "503-offline":
      return unavailableScene(t, { online: false, auto: false, left: 12 }, noop);
    case "504":
      return stallScene(t, noop);
  }
}

export function ErrorPreview({ kind }: { kind: PreviewKind }) {
  const t = useT();
  return (
    <div className="flex flex-col gap-2">
      <Link href="/dev/errors" className="self-start text-sm text-accent">
        ‹ 미리보기 목록
      </Link>
      <SceneWithArt {...sceneOf(t, kind)} />
    </div>
  );
}
