export const SUPPORTED_LOCALES = Object.freeze(["en", "pt-BR"] as const);

export type SupportedLocale = typeof SUPPORTED_LOCALES[number];

// Nested message tree; leaves are strings or plural objects such as
// { one: "...", other: "..." }, which this shape also covers.
export type MessageCatalog = {
  [key: string]: string | MessageCatalog;
};

export type MessageValues = Record<string, unknown>;

export function normalizeLocale(value: unknown): SupportedLocale | null {
  if (typeof value !== "string" || !value.trim()) return null;
  let canonical: string;
  try {
    [canonical] = Intl.getCanonicalLocales(value.trim());
  } catch {
    return null;
  }
  const [language] = canonical.split("-");
  if (language === "en") return "en";
  if (language === "pt") return "pt-BR";
  return null;
}

export function resolveLocale(preferences: unknown, {
  supportedLocales = SUPPORTED_LOCALES,
  fallbackLocale = "pt-BR"
}: {
  supportedLocales?: readonly string[];
  fallbackLocale?: string;
} = {}): string {
  const supported = new Set(supportedLocales);
  const candidates: unknown[] = Array.isArray(preferences) ? preferences : [preferences];
  for (const candidate of candidates) {
    const locale = normalizeLocale(candidate);
    if (locale && supported.has(locale)) return locale;
  }
  return supported.has(fallbackLocale) ? fallbackLocale : supportedLocales[0];
}

function readMessage(messages: MessageCatalog | undefined, key: string): unknown {
  return key.split(".").reduce<unknown>((value, segment) => (value as Record<string, unknown> | null | undefined)?.[segment], messages);
}

function selectPlural(message: unknown, count: unknown, locale: string): unknown {
  if (!message || typeof message !== "object" || Array.isArray(message)) return message;
  const category = new Intl.PluralRules(locale).select(Number(count));
  return (message as Record<string, unknown>)[category] ?? (message as Record<string, unknown>).other;
}

function interpolate(message: unknown, values: MessageValues): string {
  return String(message).replace(/\{([\w.]+)\}/g, (placeholder, key) => {
    const value = values[key];
    return value === undefined || value === null ? placeholder : String(value);
  });
}

export type CommBurnErrorParams = Record<string, unknown>;
export type CommBurnErrorOptions = ErrorOptions & { message?: string };

// Errors carry a stable message code plus interpolation params, so the UI can
// render them in the active locale through formatError. The fields are
// declared, not defined, so the emitted classes stay exactly as before.
export class CommBurnError extends Error {
  declare code: string;
  declare params: Readonly<CommBurnErrorParams>;

  constructor(code: string, params: CommBurnErrorParams = {}, options: CommBurnErrorOptions = {}) {
    super(options.message ?? code, options);
    this.name = "CommBurnError";
    this.code = code;
    this.params = Object.freeze({ ...params });
  }
}

export class CommBurnTypeError extends TypeError {
  declare code: string;
  declare params: Readonly<CommBurnErrorParams>;

  constructor(code: string, params: CommBurnErrorParams = {}, options: CommBurnErrorOptions = {}) {
    super(options.message ?? code, options);
    this.name = "TypeError";
    this.code = code;
    this.params = Object.freeze({ ...params });
  }
}

export class CommBurnRangeError extends RangeError {
  declare code: string;
  declare params: Readonly<CommBurnErrorParams>;

  constructor(code: string, params: CommBurnErrorParams = {}, options: CommBurnErrorOptions = {}) {
    super(options.message ?? code, options);
    this.name = "RangeError";
    this.code = code;
    this.params = Object.freeze({ ...params });
  }
}

export type LocaleChangeListener = (locale: string, previousLocale: string) => void;

export type I18nOptions = {
  locale?: string | readonly string[];
  catalogs?: Record<string, MessageCatalog>;
  fallbackLocale?: string;
  supportedLocales?: readonly string[];
  onMissing?: (info: { key: string; locale: string }) => void;
};

export type I18n = {
  readonly locale: string;
  readonly supportedLocales: string[];
  setLocale(nextLocale: string | readonly string[]): string;
  t(key: string, values?: MessageValues): string;
  formatNumber(value: number, options?: Intl.NumberFormatOptions): string;
  formatError(error: unknown): string;
  onLocaleChange(listener: LocaleChangeListener): () => boolean;
};

export function createI18n({
  locale,
  catalogs,
  fallbackLocale = "en",
  supportedLocales = Object.keys(catalogs ?? {}),
  onMissing
}: I18nOptions = {}): I18n {
  if (!catalogs || typeof catalogs !== "object") throw new TypeError("Localization catalogs are required");
  const supported = [...new Set(supportedLocales)];
  if (!supported.length || supported.some((item) => !catalogs[item])) {
    throw new TypeError("Every supported locale must have a catalog");
  }
  const fallback = resolveLocale(fallbackLocale, { supportedLocales: supported, fallbackLocale: supported[0] });
  const listeners = new Set<LocaleChangeListener>();
  let activeLocale = resolveLocale(locale, { supportedLocales: supported, fallbackLocale });

  function t(key: string, values: MessageValues = {}): string {
    let message = readMessage(catalogs[activeLocale], key);
    if (message === undefined) message = readMessage(catalogs[fallback], key);
    if (message === undefined) {
      onMissing?.({ key, locale: activeLocale });
      return key;
    }
    message = selectPlural(message, values.count, activeLocale);
    return interpolate(message, values);
  }

  function setLocale(nextLocale: string | readonly string[]): string {
    const resolved = resolveLocale(nextLocale, { supportedLocales: supported, fallbackLocale });
    if (resolved === activeLocale) return activeLocale;
    const previousLocale = activeLocale;
    activeLocale = resolved;
    for (const listener of listeners) listener(activeLocale, previousLocale);
    return activeLocale;
  }

  return Object.freeze({
    get locale() { return activeLocale; },
    get supportedLocales() { return [...supported]; },
    setLocale,
    t,
    formatNumber(value: number, options?: Intl.NumberFormatOptions) {
      return new Intl.NumberFormat(activeLocale, options).format(value);
    },
    formatError(error: unknown) {
      const candidate = error as { code?: unknown; params?: MessageValues } | null | undefined;
      if (candidate?.code && typeof candidate.code === "string") {
        const key = `errors.${candidate.code}`;
        if (readMessage(catalogs[activeLocale], key) !== undefined || readMessage(catalogs[fallback], key) !== undefined) {
          return t(key, candidate.params ?? {});
        }
      }
      return t("errors.unexpected");
    },
    onLocaleChange(listener: LocaleChangeListener) {
      if (typeof listener !== "function") throw new TypeError("Locale listener must be a function");
      listeners.add(listener);
      return () => listeners.delete(listener);
    }
  });
}
