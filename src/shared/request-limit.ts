import "server-only";
import { cache } from "react";
import { createLimiter, DB_CONCURRENCY } from "./async";

/**
 * 요청 하나의 DB 읽기 실행기: 같은 요청의 화면 로더(여러 컨텍스트)가 이 상한 하나를 나눠 쓴다 (2026-12-26 결정, 동시 DB_CONCURRENCY 개).
 * 수명은 요청 하나(React cache). 넘기는 함수는 실행기를 다시 거치지 않는 원래 조회만 부른다(중첩하면 자리가 모자라 멈출 수 있다).
 */
export const requestLimiter = cache(() => createLimiter(DB_CONCURRENCY));
