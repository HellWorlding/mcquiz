// curriculum 서버 진입점: 인프라 조립. 서버 컴포넌트·액션·로더·스크립트·통합 테스트만 import 한다. 클라이언트 컴포넌트에서는 금지.
export { makeCurriculumDeps, makeCurriculumApi, makeContentDeps, makeImageDeps, makeLessonAddressDeps } from "./infrastructure/make-deps";
export { LESSON_META_COLUMNS } from "./infrastructure/supabase/curriculum.repo";
