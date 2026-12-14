const ARABIC_INDIC = '٠١٢٣٤٥٦٧٨٩'

export const numberingSystemOf = (locale: string) => (locale === 'ar' ? 'arab' : 'latn')

export const localDigits = (text: string | number, locale: string) => {
  const s = String(text)
  return locale === 'ar' ? s.replace(/[0-9]/g, (d) => ARABIC_INDIC.charAt(Number(d))) : s
}

/**
 * The direction a time range like 17:00–21:00 is held in. Western digits need
 * left to right on an Arabic page, or it reads 21:00–17:00; Arabic-Indic digits
 * are Arabic numbers to the bidi algorithm and read right only in the page's
 * own flow, start time first, so they get none.
 */
export const timeDir = (locale: string) => (locale === 'ar' ? undefined : 'ltr')

/** `text` with Arabic-Indic (and Persian) digits written as Western ones, for search and parsing. */
export const latinDigits = (text: string) =>
  text
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
