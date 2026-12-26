"use server";
import { revalidatePath } from "next/cache";
import type { Result } from "@/shared/result";
import { updateLimitSettings, type LimitSettings, type LimitSettingsPatch } from "../application/limit-settings";
import { deleteMySet, type DeleteMySetOutput } from "../application/my-sets";
import type { CreateVariantsInput } from "../application/create-variants";
import { sessionLimitDeps, sessionMySetsDeps, sessionVariantDeps } from "./deps";
import { checkActionInput, type VariantActionResult } from "./variant-view";

export async function updateLimitSettingsAction(input: LimitSettingsPatch): Promise<Result<LimitSettings>> {
  const r = await updateLimitSettings(await sessionLimitDeps(), input);
  if (r.ok) revalidatePath("/admin/limits");
  return r;
}

export async function deleteMySetAction(input: { setId: string }): Promise<Result<DeleteMySetOutput>> {
  const r = await deleteMySet(await sessionMySetsDeps(), input);
  if (r.ok) revalidatePath("/account/sets");
  return r;
}

/** 변형 문항 만들기. requestId 는 화면이 요청마다 새로 만든다(멱등키) */
export async function createVariantsAction(input: CreateVariantsInput): Promise<VariantActionResult> {
  const checked = checkActionInput(input);
  if (!checked.ok) return checked;
  // 변형 만들기 use case(마크다운 검사기 포함)는 이 버튼을 눌렀을 때만 불러온다
  const [deps, { createVariants }] = await Promise.all([sessionVariantDeps(), import("../application/create-variants")]);
  if (!deps) return { ok: false, code: "unavailable", error: "unavailable" };
  return createVariants(deps, checked.data);
}
