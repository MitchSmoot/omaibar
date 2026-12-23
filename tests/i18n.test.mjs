// node tests/i18n.test.mjs: every catalog has only known keys and keeps the
// placeholders of the English string.
import { readdirSync, readFileSync, existsSync } from "node:fs"

const dir = new URL("../i18n/", import.meta.url)
const read = (file) => JSON.parse(readFileSync(new URL(file, dir), "utf8"))
const slots = (text) => (String(text).match(/%\d/g) || []).sort().join(" ")
const localesPath = (process.env.OMARCHY_PATH || "/usr/share/omarchy") + "/default/i18n/locales.json"
const known = existsSync(localesPath) ? readFileSync(localesPath, "utf8") : null

const en = read("en.json")
let failures = 0
const fail = (file, why) => { failures++; console.log("FAIL", file + ":", why) }

for (const file of readdirSync(dir).filter((f) => f.endsWith(".json"))) {
  const before = failures
  let catalog
  try { catalog = read(file) } catch (e) { fail(file, e.message); continue }
  if (known && !known.includes(`"${file.slice(0, -5)}"`)) fail(file, "not an Omarchy language code")
  for (const [key, value] of Object.entries(catalog)) {
    if (!(key in en)) fail(file, `unknown key ${key}`)
    else if (typeof value !== "string" || value.trim() === "") fail(file, `${key} is empty or not text`)
    else if (slots(value) !== slots(en[key])) fail(file, `${key} needs ${slots(en[key]) || "no placeholders"}`)
  }
  if (failures === before) console.log("ok  ", file, `${Object.keys(catalog).length}/${Object.keys(en).length}`)
}
process.exit(failures ? 1 : 0)
