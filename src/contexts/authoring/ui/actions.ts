"use server";
import { revalidatePath } from "next/cache";
import type { Result } from "@/shared/result";
import { updateLimitSettings, type LimitSettings, type LimitSettingsPatch } from "../application/limit-settings";
import { createVariants, type CreateVariantsInput } from "../application/create-variants";
import { sessionLimitDeps, sessionVariantDeps } from "./deps";
import { checkActionInput, type VariantActionResult } from "./variant-view";

export async function updateLimitSettingsAction(input: LimitSettingsPatch): Promise<Result<LimitSettings>> {
  const r = await updateLimitSettings(await sessionLimitDeps(), input);
  if (r.ok) revalidatePath("/admin/limits");
  return r;
}

/** 변형 문항 만들기. requestId 는 화면이 요청마다 새로 만든다(멱등키) */
export async function createVariantsAction(input: CreateVariantsInput): Promise<VariantActionResult> {
  const checked = checkActionInput(input);
  if (!checked.ok) return checked;
  const deps = await sessionVariantDeps();
  if (!deps) return { ok: false, code: "unavailable", error: "unavailable" };
  return createVariants(deps, checked.data);
}
