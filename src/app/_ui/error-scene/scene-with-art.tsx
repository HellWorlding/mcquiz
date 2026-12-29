import { SceneArt } from "./art";
import { ErrorScene } from "./ErrorScene";
import type { SceneProps } from "./scenes";

/**
 * 그림까지 바로 그리는 오류 화면. 오프라인에서도 떠야 하는 오류 경계(error·global-error, client.tsx)와 504 덮개·미리보기가 쓴다.
 * 모두 이 한 경로로 들여와 장면·그림 묶음이 한 벌로 나뉘게 한다(다른 파일로 다시 내보내지 않는다)
 */
export function SceneWithArt(props: SceneProps) {
  return <ErrorScene {...props} art={<SceneArt kind={props.kind} />} />;
}
