// What can be said about pasted key text without parsing it. The page runs
// this in the browser, so a private key picked by mistake never leaves the
// member's computer; the server runs it again for MCP. No imports: it must
// stay small enough for the page.

/** An armored OpenPGP key with a photo and many signatures fits; a paste
 * larger than this is no public key. */
export const MAX_KEY_TEXT = 256 * 1024

export const TOO_LONG = "內容超過 256 KB，請只貼公鑰"

/** Why this text cannot be read at all, or null when it may hold keys. */
export function refuseKeyText(text: string): string | null {
  if (/^PuTTY-User-Key-File-\d/m.test(text))
    return "這是 PuTTY 私鑰檔(.ppk)，請不要傳給任何人。用 PuTTYgen 開啟它，複製上方「Public key for pasting」的整段文字"
  if (/BEGIN PGP PRIVATE KEY BLOCK/.test(text))
    return "這是 PGP 私鑰，請不要傳給任何人。執行 gpg --armor --export <信箱>，貼上它印出的公鑰"
  if (/BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY/.test(text))
    return "這是私鑰，請不要傳給任何人。改貼同名 .pub 檔的內容，沒有的話執行 ssh-keygen -y -f <私鑰檔>"
  if (text.length > MAX_KEY_TEXT) return TOO_LONG
  // A binary file read as text: gpg --export without --armor, a DER key.
  if (/[\u0000-\u0008\ufffd]/.test(text))
    return "這是二進位檔，請改用文字格式。PGP 公鑰執行 gpg --armor --export <信箱>"
  return null
}
