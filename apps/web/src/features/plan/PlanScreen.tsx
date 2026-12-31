import { useLayout } from "../../app/layout.tsx"
import { CopySheet } from "./CopySheet.tsx"
import { PlanDesktop } from "./PlanDesktop.tsx"
import { PlanPhone } from "./PlanPhone.tsx"
import { usePlanView } from "./usePlanView.ts"

export const PlanScreen = () => {
  const plan = usePlanView()
  const layout = useLayout()
  return (
    <>
      {layout === "desktop" ? <PlanDesktop plan={plan} /> : <PlanPhone plan={plan} />}
      <CopySheet
        open={plan.copying}
        week={plan.week}
        onClose={() => {
          plan.setCopying(false)
        }}
        onCopied={plan.copied}
      />
    </>
  )
}
