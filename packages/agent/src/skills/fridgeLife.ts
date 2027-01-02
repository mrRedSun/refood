/**
 * How many days cooked food keeps at 4 °C, counted from the day it was cooked, by kind. The chef is
 * told these, and the evaluation of MealPreps holds it to them.
 */
export const fridgeDays = {
  /** Breaded, marinated or minced, and cooked on its day. */
  raw: 1,
  fish: 2,
  /** Meat, poultry, soups, stews and sauces. */
  meatAndSoups: 3,
  /** Cooked grains, legumes and vegetables, and washed or cut raw ones. */
  plants: 4,
  eggsInShell: 7
} as const
