import { useId, useState } from "react";
import type { MessageKey } from "../i18n";
import { useI18n } from "../i18n/I18nContext";
import { updateAiSettings, useAiSettings, type AiSettings } from "../aiSettings";
import { AiError, testOwnKey } from "../services/shelfAi";
import { AiConsentDialog } from "./AiConsentDialog";

/* The AI reader's section of the settings page: the switch, the key (shared or the user's own) and the model. The key is
   kept in this browser only and is never shown in full. */

const key = (name: string) => name as MessageKey;
const inputClass = "mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm";
const buttonClass = "rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium hover:bg-slate-50 disabled:opacity-50";
const primaryClass = "rounded-lg bg-slate-900 px-3 py-2 text-sm font-medium text-white disabled:opacity-50";

/* "sk-ant-…abcd": the start of an Anthropic key and its last four characters, never more. */
export const maskKey = (value: string) => `${value.startsWith("sk-ant-") ? "sk-ant-" : ""}…${value.slice(-4)}`;

interface Status {
  ok: string;
  error: string;
}

export function AiSettingsPanel() {
  const { t } = useI18n();
  const settings: AiSettings = useAiSettings();
  const radioName = useId();
  const [consentOpen, setConsentOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState(false);
  const [testing, setTesting] = useState(false);
  const [status, setStatus] = useState<Status>({ ok: "", error: "" });

  function toggle() {
    if (settings.enabled) updateAiSettings({ enabled: false });
    else if (settings.consent) updateAiSettings({ enabled: true });
    else setConsentOpen(true);
  }

  function accept() {
    updateAiSettings({ consent: true, enabled: true });
    setConsentOpen(false);
  }

  function saveKey() {
    const value = draft.trim();
    if (!value) return;
    updateAiSettings({ ownKey: value });
    setDraft("");
    setEditing(false);
    setStatus({ ok: t("ai.key.stored"), error: "" });
  }

  function deleteKey() {
    updateAiSettings({ ownKey: "" });
    setDraft("");
    setEditing(false);
    setStatus({ ok: t("ai.key.deleted"), error: "" });
  }

  // Tests what is typed, or else the saved key; nothing is saved by the test.
  async function testKey() {
    const value = draft.trim() || settings.ownKey;
    setTesting(true);
    setStatus({ ok: "", error: "" });
    try {
      await testOwnKey(value);
      setStatus({ ok: t("ai.key.testOk"), error: "" });
    } catch (error) {
      setStatus({ ok: "", error: error instanceof AiError ? t(key(`ai.error.${error.code}`)) : t("error.generic") });
    } finally {
      setTesting(false);
    }
  }

  function withdraw() {
    updateAiSettings({ enabled: false, consent: false, source: "shared", ownKey: "" });
    setDraft("");
    setEditing(false);
    setStatus({ ok: t("ai.withdrawn"), error: "" });
  }

  const showKeyForm = !settings.ownKey || editing;
  const hasKey = Boolean(draft.trim() || settings.ownKey);

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm font-medium text-slate-900">{t("ai.toggle")}</span>
        <button
          type="button"
          role="switch"
          aria-checked={settings.enabled}
          aria-label={t("ai.toggle")}
          onClick={toggle}
          className={`relative h-6 w-11 shrink-0 rounded-full p-0 transition-colors ${settings.enabled ? "bg-slate-900" : "bg-slate-300"}`}
        >
          <span className={`absolute left-0 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${settings.enabled ? "translate-x-5" : "translate-x-0.5"}`} />
        </button>
      </div>
      <p className="text-sm text-slate-600">{t("ai.sent")}</p>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium text-slate-900">{t("ai.source.legend")}</legend>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="radio"
            name={`${radioName}-source`}
            value="shared"
            checked={settings.source === "shared"}
            onChange={() => updateAiSettings({ source: "shared" })}
            className="mt-1"
          />
          <span>
            <span className="block font-medium text-slate-900">{t("ai.source.shared")}</span>
            <span className="block text-xs text-slate-500">{t("ai.source.sharedHint")}</span>
          </span>
        </label>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="radio"
            name={`${radioName}-source`}
            value="own"
            checked={settings.source === "own"}
            onChange={() => updateAiSettings({ source: "own" })}
            className="mt-1"
          />
          <span className="font-medium text-slate-900">{t("ai.source.own")}</span>
        </label>
      </fieldset>

      {settings.source === "own" && (
        <div className="space-y-3 rounded-xl border border-slate-200 p-4">
          {showKeyForm ? (
            <div>
              <label className="block text-sm font-medium text-slate-900" htmlFor={`${radioName}-key`}>
                {t("ai.key.label")}
              </label>
              <input
                id={`${radioName}-key`}
                type="password"
                autoComplete="off"
                spellCheck={false}
                placeholder={t("ai.key.placeholder")}
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                className={inputClass}
              />
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" onClick={saveKey} disabled={!draft.trim()} className={primaryClass}>
                  {t("common.save")}
                </button>
                <button type="button" onClick={() => void testKey()} disabled={!hasKey || testing} className={buttonClass}>
                  {t("ai.key.test")}
                </button>
                {editing && (
                  <button
                    type="button"
                    onClick={() => {
                      setDraft("");
                      setEditing(false);
                    }}
                    className={buttonClass}
                  >
                    {t("common.cancel")}
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              <p className="font-mono text-sm text-slate-800">{t("ai.key.saved", { masked: maskKey(settings.ownKey) })}</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => setEditing(true)} className={buttonClass}>
                  {t("ai.key.replace")}
                </button>
                <button type="button" onClick={() => void testKey()} disabled={testing} className={buttonClass}>
                  {t("ai.key.test")}
                </button>
                <button type="button" onClick={deleteKey} className="rounded-lg border border-red-200 px-3 py-2 text-sm font-medium text-red-600 hover:bg-red-50">
                  {t("ai.key.delete")}
                </button>
              </div>
            </div>
          )}

          <p className="text-xs text-slate-500">{t("ai.key.note")}</p>
          <a href="https://platform.claude.com/settings/keys" target="_blank" rel="noopener noreferrer" className="text-sm font-medium text-slate-900 underline">
            {t("ai.key.create")}
          </a>

          <fieldset className="space-y-2 pt-2">
            <legend className="text-sm font-medium text-slate-900">{t("ai.model.legend")}</legend>
            <label className="flex items-center gap-2 text-sm">
              <input type="radio" name={`${radioName}-model`} value="haiku" checked={settings.model === "haiku"} onChange={() => updateAiSettings({ model: "haiku" })} />
              {t("ai.model.haiku")}
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="radio" name={`${radioName}-model`} value="sonnet" checked={settings.model === "sonnet"} onChange={() => updateAiSettings({ model: "sonnet" })} />
              {t("ai.model.sonnet")}
            </label>
          </fieldset>
        </div>
      )}

      {settings.consent && (
        <button type="button" onClick={withdraw} className="rounded-lg border border-red-200 px-3 py-2 text-sm font-medium text-red-600 hover:bg-red-50">
          {t("ai.withdraw")}
        </button>
      )}

      {status.ok && <p role="status" className="text-sm text-emerald-700">{status.ok}</p>}
      {status.error && <p role="alert" className="text-sm text-red-600">{status.error}</p>}

      <AiConsentDialog open={consentOpen} onAccept={accept} onCancel={() => setConsentOpen(false)} />
    </div>
  );
}
