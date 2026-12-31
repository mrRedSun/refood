import { dishColors } from "../theme/tokens.ts"

/** Which of the dish colours a name takes, from 0. The same name always takes the same one. */
export const dishTone = (name: string): number => {
  let hash = 0
  for (const letter of name.trim().toLowerCase()) {
    hash = (hash * 31 + (letter.codePointAt(0) ?? 0)) % 1_000_003
  }
  return hash % dishColors.length
}
