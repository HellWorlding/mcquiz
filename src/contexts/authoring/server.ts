// authoring 서버 진입점: 인프라 조립. 서버 컴포넌트·액션·로더·스크립트만 import 한다. 클라이언트 컴포넌트에서는 금지.
export { makeAuthoringDeps, authoringModels } from "./infrastructure/make-deps";
