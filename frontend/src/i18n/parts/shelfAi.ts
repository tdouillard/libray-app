/* Messages of the AI shelf reader (Claude reads the photo instead of the device): the switch, the consent, the settings
   section and the errors. Keys start with "ai.". fr and de must define every en key (the type enforces it). */
export const en = {
  "ai.toggle": "Read with AI (Claude)",
  "ai.sent": "The photo is sent to Anthropic.",
  "ai.settingsLink": "AI settings",

  "ai.settings.title": "AI reading (Claude)",
  "ai.settings.hint": "Off by default. When on, shelf photos are sent to Anthropic to read the titles, instead of being read on this device.",

  "ai.consent.title": "Send your photo to Claude?",
  "ai.consent.text": "Your photo will leave this device and be sent to Anthropic (Claude) to read the titles. Anthropic says it doesn't use it for training, but may keep it for a limited time. Treat it as public: don't include faces, documents or anything private.",
  "ai.consent.location": "Location data is removed and the photo is made smaller first. The books themselves are still looked up in the BnF and Open Library catalogues.",
  "ai.consent.privacy": "Anthropic privacy policy",
  "ai.consent.check": "I understand that my photos leave this device",
  "ai.consent.accept": "Turn on",

  "ai.source.legend": "Key",
  "ai.source.shared": "Shared key",
  "ai.source.sharedHint": "Provided by this library, limited number of photos per day.",
  "ai.source.own": "My own key",

  "ai.key.label": "Anthropic API key",
  "ai.key.placeholder": "sk-ant-…",
  "ai.key.test": "Test the key",
  "ai.key.testOk": "The key works.",
  "ai.key.replace": "Replace",
  "ai.key.delete": "Delete",
  "ai.key.saved": "Saved key: {masked}",
  "ai.key.stored": "Key saved in this browser.",
  "ai.key.deleted": "Key deleted.",
  "ai.key.create": "Create a key",
  "ai.key.note": "The key is stored only in this browser: anyone who uses this browser profile can use it. Set a spending limit in the Claude Console.",

  "ai.model.legend": "Model",
  "ai.model.haiku": "Haiku (fast, cheapest)",
  "ai.model.sonnet": "Sonnet (more accurate, costs more)",

  "ai.withdraw": "Withdraw consent",
  "ai.withdrawn": "AI reading is off and your key is removed.",

  "ai.error.no_key": "Add your Anthropic key in AI settings, or use the shared key.",
  "ai.error.bad_key": "Claude refused this key. Check it in AI settings, or create a new one.",
  "ai.error.no_credit": "The Anthropic account of this key has no credit left. Add credit in the Claude Console, or use the shared key.",
  "ai.error.quota": "The shared key has reached its daily limit of photos. Try again tomorrow, or use your own key.",
  "ai.error.not_configured": "AI reading is not available on this library yet. Read the photo on this device instead.",
  "ai.error.no_access": "The shared key is only for signed-in users with access. Sign in again, or use your own key.",
  "ai.error.busy": "Claude is busy right now. Wait a minute and try again.",
  "ai.error.refused": "Claude could not read this photo. Try another photo, or read it on this device.",
  "ai.error.too_long": "The photo is too large to read. Crop it to the shelf and try again.",
  "ai.error.bad_answer": "Claude's answer could not be read. Try again, or read the photo on this device.",
  "ai.error.network": "No connection to Anthropic. Check your connection and try again.",
};

export const fr: Record<keyof typeof en, string> = {
  "ai.toggle": "Lire avec l'IA (Claude)",
  "ai.sent": "La photo est envoyée à Anthropic.",
  "ai.settingsLink": "Réglages IA",

  "ai.settings.title": "Lecture par IA (Claude)",
  "ai.settings.hint": "Désactivée par défaut. Si elle est activée, les photos de rayonnages sont envoyées à Anthropic pour lire les titres, au lieu d'être lues sur cet appareil.",

  "ai.consent.title": "Envoyer votre photo à Claude ?",
  "ai.consent.text": "Votre photo quittera cet appareil et sera envoyée à Anthropic (Claude) pour lire les titres. Anthropic indique ne pas l'utiliser pour l'entraînement, mais peut la conserver pendant une durée limitée. Considérez-la comme publique : ne montrez ni visages, ni documents, ni rien de privé.",
  "ai.consent.location": "Les données de localisation sont supprimées et la photo est réduite avant l'envoi. Les livres eux-mêmes sont toujours recherchés dans les catalogues de la BnF et d'Open Library.",
  "ai.consent.privacy": "Politique de confidentialité d'Anthropic",
  "ai.consent.check": "Je comprends que mes photos quittent cet appareil",
  "ai.consent.accept": "Activer",

  "ai.source.legend": "Clé",
  "ai.source.shared": "Clé partagée",
  "ai.source.sharedHint": "Fournie par cette bibliothèque, nombre de photos limité par jour.",
  "ai.source.own": "Ma propre clé",

  "ai.key.label": "Clé d'API Anthropic",
  "ai.key.placeholder": "sk-ant-…",
  "ai.key.test": "Tester la clé",
  "ai.key.testOk": "La clé fonctionne.",
  "ai.key.replace": "Remplacer",
  "ai.key.delete": "Supprimer",
  "ai.key.saved": "Clé enregistrée : {masked}",
  "ai.key.stored": "Clé enregistrée dans ce navigateur.",
  "ai.key.deleted": "Clé supprimée.",
  "ai.key.create": "Créer une clé",
  "ai.key.note": "La clé n'est stockée que dans ce navigateur : toute personne qui utilise ce profil de navigateur peut s'en servir. Définissez une limite de dépenses dans la console Claude.",

  "ai.model.legend": "Modèle",
  "ai.model.haiku": "Haiku (rapide, le moins cher)",
  "ai.model.sonnet": "Sonnet (plus précis, plus cher)",

  "ai.withdraw": "Retirer mon consentement",
  "ai.withdrawn": "La lecture par IA est désactivée et votre clé est supprimée.",

  "ai.error.no_key": "Ajoutez votre clé Anthropic dans les réglages IA, ou utilisez la clé partagée.",
  "ai.error.bad_key": "Claude refuse cette clé. Vérifiez-la dans les réglages IA, ou créez-en une nouvelle.",
  "ai.error.no_credit": "Le compte Anthropic de cette clé n'a plus de crédit. Ajoutez du crédit dans la console Claude, ou utilisez la clé partagée.",
  "ai.error.quota": "La clé partagée a atteint sa limite quotidienne de photos. Réessayez demain, ou utilisez votre propre clé.",
  "ai.error.not_configured": "La lecture par IA n'est pas encore disponible sur cette bibliothèque. Lisez la photo sur cet appareil.",
  "ai.error.no_access": "La clé partagée est réservée aux utilisateurs connectés ayant accès. Reconnectez-vous, ou utilisez votre propre clé.",
  "ai.error.busy": "Claude est occupé pour le moment. Attendez une minute et réessayez.",
  "ai.error.refused": "Claude n'a pas pu lire cette photo. Essayez une autre photo, ou lisez-la sur cet appareil.",
  "ai.error.too_long": "La photo est trop grande pour être lue. Recadrez-la sur le rayonnage et réessayez.",
  "ai.error.bad_answer": "La réponse de Claude n'a pas pu être lue. Réessayez, ou lisez la photo sur cet appareil.",
  "ai.error.network": "Pas de connexion à Anthropic. Vérifiez votre connexion et réessayez.",
};

export const de: Record<keyof typeof en, string> = {
  "ai.toggle": "Mit KI lesen (Claude)",
  "ai.sent": "Das Foto wird an Anthropic gesendet.",
  "ai.settingsLink": "KI-Einstellungen",

  "ai.settings.title": "KI-Lesen (Claude)",
  "ai.settings.hint": "Standardmäßig aus. Wenn an, werden Regalfotos zum Lesen der Titel an Anthropic gesendet, statt auf diesem Gerät gelesen zu werden.",

  "ai.consent.title": "Foto an Claude senden?",
  "ai.consent.text": "Ihr Foto verlässt dieses Gerät und wird an Anthropic (Claude) gesendet, um die Titel zu lesen. Anthropic sagt, dass es nicht für das Training verwendet wird, kann es aber für eine begrenzte Zeit speichern. Behandeln Sie es als öffentlich: Zeigen Sie keine Gesichter, Dokumente oder Privates.",
  "ai.consent.location": "Standortdaten werden entfernt und das Foto wird vorher verkleinert. Die Bücher selbst werden weiterhin in den Katalogen der BnF und Open Library gesucht.",
  "ai.consent.privacy": "Datenschutzerklärung von Anthropic",
  "ai.consent.check": "Ich verstehe, dass meine Fotos dieses Gerät verlassen",
  "ai.consent.accept": "Einschalten",

  "ai.source.legend": "Schlüssel",
  "ai.source.shared": "Geteilter Schlüssel",
  "ai.source.sharedHint": "Von dieser Bibliothek bereitgestellt, begrenzte Anzahl Fotos pro Tag.",
  "ai.source.own": "Eigener Schlüssel",

  "ai.key.label": "Anthropic-API-Schlüssel",
  "ai.key.placeholder": "sk-ant-…",
  "ai.key.test": "Schlüssel testen",
  "ai.key.testOk": "Der Schlüssel funktioniert.",
  "ai.key.replace": "Ersetzen",
  "ai.key.delete": "Löschen",
  "ai.key.saved": "Gespeicherter Schlüssel: {masked}",
  "ai.key.stored": "Schlüssel in diesem Browser gespeichert.",
  "ai.key.deleted": "Schlüssel gelöscht.",
  "ai.key.create": "Schlüssel erstellen",
  "ai.key.note": "Der Schlüssel wird nur in diesem Browser gespeichert: Jede Person, die dieses Browserprofil nutzt, kann ihn verwenden. Legen Sie in der Claude Console ein Ausgabenlimit fest.",

  "ai.model.legend": "Modell",
  "ai.model.haiku": "Haiku (schnell, am günstigsten)",
  "ai.model.sonnet": "Sonnet (genauer, kostet mehr)",

  "ai.withdraw": "Einwilligung widerrufen",
  "ai.withdrawn": "KI-Lesen ist aus und Ihr Schlüssel wurde entfernt.",

  "ai.error.no_key": "Fügen Sie Ihren Anthropic-Schlüssel in den KI-Einstellungen hinzu oder verwenden Sie den geteilten Schlüssel.",
  "ai.error.bad_key": "Claude lehnt diesen Schlüssel ab. Prüfen Sie ihn in den KI-Einstellungen oder erstellen Sie einen neuen.",
  "ai.error.no_credit": "Das Anthropic-Konto dieses Schlüssels hat kein Guthaben mehr. Laden Sie es in der Claude Console auf oder verwenden Sie den geteilten Schlüssel.",
  "ai.error.quota": "Der geteilte Schlüssel hat das tägliche Fotolimit erreicht. Versuchen Sie es morgen erneut oder verwenden Sie Ihren eigenen Schlüssel.",
  "ai.error.not_configured": "KI-Lesen ist für diese Bibliothek noch nicht verfügbar. Lesen Sie das Foto stattdessen auf diesem Gerät.",
  "ai.error.no_access": "Der geteilte Schlüssel ist nur für angemeldete Nutzer mit Zugang. Melden Sie sich erneut an oder verwenden Sie Ihren eigenen Schlüssel.",
  "ai.error.busy": "Claude ist gerade ausgelastet. Warten Sie eine Minute und versuchen Sie es erneut.",
  "ai.error.refused": "Claude konnte dieses Foto nicht lesen. Versuchen Sie ein anderes Foto oder lesen Sie es auf diesem Gerät.",
  "ai.error.too_long": "Das Foto ist zu groß zum Lesen. Schneiden Sie es auf das Regal zu und versuchen Sie es erneut.",
  "ai.error.bad_answer": "Die Antwort von Claude konnte nicht gelesen werden. Versuchen Sie es erneut oder lesen Sie das Foto auf diesem Gerät.",
  "ai.error.network": "Keine Verbindung zu Anthropic. Prüfen Sie Ihre Verbindung und versuchen Sie es erneut.",
};
