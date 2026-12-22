// The app shows dates in the device's own format, so on a PC set to, say, English (Philippines)
// or (United Kingdom) the same code gives "9 Oct 2026" where the tests expect "Oct 9, 2026".
// Dates formatted without naming a locale are pinned to US English, so tests pass on every PC.
for (const method of ["toLocaleString", "toLocaleDateString", "toLocaleTimeString"] as const) {
  const original = Date.prototype[method];
  Date.prototype[method] = function (this: Date, locales?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions) {
    const none = locales === undefined || (Array.isArray(locales) && locales.length === 0);
    return original.call(this, none ? "en-US" : locales, options);
  };
}

export {};
