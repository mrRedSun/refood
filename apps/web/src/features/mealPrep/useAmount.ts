import { type PantryAmount, pantryDisplayAmount } from "@refood/domain"
import { useI18n } from "../../i18n/I18n.tsx"
import { formatAmount } from "../recipes/model/amounts.ts"

/** "1.6 kg", how much of a food is made. */
export const useAmount = (): ((amount: PantryAmount) => string) => {
  const { t, locale } = useI18n()
  return (amount) => formatAmount(t, locale, pantryDisplayAmount(amount))
}
