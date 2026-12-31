import { Button, Check, Copy } from "@refood/ui"
import { useCopy } from "../../components/useCopy.ts"
import { useI18n } from "../../i18n/I18n.tsx"

/** A value to paste somewhere else, with a button that copies it. */
export const CopyRow = ({ label, value }: { readonly label: string; readonly value: string }) => {
  const { t } = useI18n()
  const { copy, stateOf } = useCopy()
  const state = stateOf(value)
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-footnote font-medium text-text-muted">{label}</span>
      <p className="select-all break-all rounded-md bg-surface-muted px-3.5 py-3 font-mono text-footnote text-text">
        {value}
      </p>
      <Button
        variant="secondary"
        icon={state === "copied" ? Check : Copy}
        onClick={() => {
          copy(value)
        }}
      >
        {state === "copied" ? t.connections.copied : t.connections.copy}
      </Button>
      {state === "failed" ? (
        <p role="alert" className="text-footnote text-danger">
          {t.connections.copyFailed}
        </p>
      ) : null}
    </div>
  )
}
