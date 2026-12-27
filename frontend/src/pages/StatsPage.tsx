import { useI18n } from "../i18n/I18nContext";

export function StatsPage() {
  const { t } = useI18n();
  return <h2>{t("stats.title")}</h2>;
}
