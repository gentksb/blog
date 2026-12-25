// 語全体へ NFKC を掛けると ℃ や ㎜ が ° + C や mm に分かれ、これらを含む本文に一致しなくなる
const WIDTH_VARIANTS = /[！-～｡-ﾟ]+/g

export const normalizeSearchTerm = (term: string): string =>
  term.replace(WIDTH_VARIANTS, (chars) => chars.normalize("NFKC"))
