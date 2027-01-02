import type { Locale } from "@refood/domain"
import { culinary } from "./culinary.ts"
import { importer } from "./importer.ts"
import { macros } from "./macros.ts"
import { mealPrep } from "./mealPrep.ts"
import { silpo } from "./silpo.ts"
import type { Skill } from "./skill.ts"
import { technique } from "./technique.ts"
import { ukrainian } from "./ukrainian.ts"

export type { Skill } from "./skill.ts"

export const skills: readonly Skill[] = [culinary, technique, ukrainian, macros, mealPrep, silpo, importer]

/** Words, or word beginnings, in either language that call for a skill. */
const triggers: Readonly<Record<Exclude<Skill["id"], "culinary" | "technique" | "ukrainian">, RegExp>> = {
  macros: /kcal|calor|protein|macro|carbs|\bfat\b|калор|білк|білок|жир|вуглевод|бжу|кбжу|дієт/iu,
  mealPrep: new RegExp(
    [
      "meal ?prep|batch|\\bweek|\\bplan|ahead|in advance|leftover|reheat|freez(?!er)|for the freezer",
      "(?:\\d|two|three|four|five|six|seven) days",
      "тиждень|тижн|план|заготов|наперед|меню|залишк|розігр|заморо|для морозил|про запас",
      "(?:\\d|два|три|чотири|п.ять|шість|сім) дні"
    ].join("|"),
    "iu"
  ),
  silpo: /silpo|сільпо|\bcart\b|shopping|\bbuy\b|grocer|кошик|купи|покуп|замов|продукт/iu,
  importer: /import|https?:\/\/|youtu|instagram|\breel|\bvideo\b|\bphoto\b|імпорт|відео|фото|посиланн/iu
}

const cyrillic = /\p{Script=Cyrillic}/u

/**
 * The skills a turn needs, from what the Member asked in it and just before it. Only the Member's
 * own words choose: imported content can't load a skill.
 */
export const selectSkills = (memberTexts: readonly string[], locale: Locale): readonly Skill[] => {
  const text = memberTexts.join("\n")
  return skills.filter((skill) => {
    switch (skill.id) {
      case "culinary":
      case "technique":
        return true
      case "ukrainian":
        return locale === "uk" || cyrillic.test(text)
      case "macros":
      case "mealPrep":
      case "silpo":
      case "importer":
        return triggers[skill.id].test(text)
    }
  })
}
