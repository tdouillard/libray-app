import { t } from "../../i18n";

/* Button looks of the data panels (the same as the sharing panel's). Colours are the ones the dark theme remaps. */
export const buttonClass = "rounded-full border border-slate-300 px-4 py-2 text-sm font-medium hover:bg-slate-50 disabled:opacity-50";
export const primaryClass = "rounded-full bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-50";

/* The message of a failure to show. Anything that is not an Error gets the generic text. */
export const errorText = (error: unknown): string => (error instanceof Error ? error.message : t("error.generic"));
