export const NICKNAME_MAX = 20

/** A nickname as kept: one line, without control or direction characters,
 * which could reorder the text around it. */
export const cleanNickname = (text: string) =>
  text
    .normalize("NFC")
    .replace(/\s+/g, " ")
    .replace(/[\p{Cc}​‎‏‪-‮⁠-⁩﻿]/gu, "")
    .trim()

/** What 2 names are compared by: width, case, spaces and characters that
 * draw nothing do not tell them apart. */
export const nameKey = (text: string) =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s\p{C}\p{Default_Ignorable_Code_Point}]/gu, "")
