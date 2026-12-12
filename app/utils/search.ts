export function normalizeSearchText(value: string) {
  return value
    .normalize("NFKC")
    .toLocaleLowerCase("ar")
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED]/g, "")
    .replace(/\u0640/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/[ةه]/g, "ه")
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0))
    .replace(/[\p{P}\p{S}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function matchesSearchText(text: string, search: string) {
  return matchesNormalizedSearch(
    normalizeSearchText(text),
    normalizeSearchText(search).split(" ").filter(Boolean),
  );
}

export function matchesNormalizedSearch(normalizedText: string, queryWords: string[]) {
  return queryWords.length === 0 || queryWords.every((word) => normalizedText.includes(word));
}
