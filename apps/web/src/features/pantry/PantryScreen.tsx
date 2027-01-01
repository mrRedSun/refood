import { useLayout } from "../../app/layout.tsx"
import { PantryDesktop } from "./PantryDesktop.tsx"
import { PantryPhone } from "./PantryPhone.tsx"
import { usePantryView } from "./usePantryView.ts"

export const PantryScreen = () => {
  const view = usePantryView()
  return useLayout() === "desktop" ? <PantryDesktop view={view} /> : <PantryPhone view={view} />
}
