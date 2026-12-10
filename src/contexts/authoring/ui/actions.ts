"use server";
import { revalidatePath } from "next/cache";
import type { Result } from "@/shared/result";
import { updateLimitSettings, type LimitSettings, type LimitSettingsPatch } from "../application/limit-settings";
import { deleteMySet, type DeleteMySetOutput } from "../application/my-sets";
import { sessionLimitDeps, sessionMySetsDeps } from "./deps";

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
