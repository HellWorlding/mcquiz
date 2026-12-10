"use server";
import { revalidatePath } from "next/cache";
import type { Result } from "@/shared/result";
import { updateLimitSettings, type LimitSettings, type LimitSettingsPatch } from "../application/limit-settings";
import { sessionLimitDeps } from "./deps";

export async function updateLimitSettingsAction(input: LimitSettingsPatch): Promise<Result<LimitSettings>> {
  const r = await updateLimitSettings(await sessionLimitDeps(), input);
  if (r.ok) revalidatePath("/admin/limits");
  return r;
}
