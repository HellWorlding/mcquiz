import { UploadForm, loadUploadFormInfo } from "@/contexts/authoring/ui";
import { getT } from "@/shared/i18n/server";

export async function generateMetadata() {
  return { title: (await getT())("authoring.upload.title") };
}

export default async function AuthoringUploadPage() {
  const [t, info] = await Promise.all([getT(), loadUploadFormInfo()]);
  if (!info.enabled) {
    return (
      <div className="flex flex-col gap-3">
        <h1 className="text-2xl font-bold">{t("authoring.upload.title")}</h1>
        <p role="status" className="break-words text-muted">{t("authoring.upload.err.unavailable")}</p>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <h1 className="text-2xl font-bold">{t("authoring.upload.title")}</h1>
      <p className="break-words text-muted">{t("authoring.upload.intro")}</p>
      <UploadForm info={info} />
    </div>
  );
}
