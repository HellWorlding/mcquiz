import type { ComponentType } from "react";

/**
 * 고른 문항으로 "비슷한 문제 만들기" 를 여는 슬롯. learning 은 authoring 을 모르고, src/app 이 클라이언트 컴포넌트를 꽂는다.
 * (클라이언트 컴포넌트 참조는 서버 → 클라이언트 props 로 넘길 수 있다.)
 */
export type VariantSlot = ComponentType<{ subjectId: string; questionIds: string[] }>;
