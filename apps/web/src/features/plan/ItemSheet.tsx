import { Amount, Unit } from "@refood/domain"
import { Button, Sheet, TextField } from "@refood/ui"
import { Option, Schema } from "effect"
import { useState } from "react"
import type { ShoppingListItem } from "../../api/planContract.ts"
import { useI18n } from "../../i18n/I18n.tsx"
import { SelectField } from "./Fields.tsx"

export interface ItemEdit {
  readonly name: string
  readonly amount: Amount | null
}

const decodeAmount = Schema.decodeUnknownOption(Amount)

/** The amount a Member typed, with a comma or a point: none for an empty box, invalid otherwise. */
export const parseAmount = (quantity: string, unit: Unit): Option.Option<Amount | null> =>
  quantity.trim() === ""
    ? Option.some(null)
    : decodeAmount({ quantity: Number(quantity.trim().replace(",", ".")), unit })

const ItemForm = ({
  item,
  saving,
  onSave,
  onRemove
}: {
  readonly item: ShoppingListItem
  readonly saving: boolean
  readonly onSave: (edit: ItemEdit) => void
  readonly onRemove: () => void
}) => {
  const { t, locale } = useI18n()
  const amount = Option.getOrUndefined(item.amount)
  const [name, setName] = useState<string>(item.name)
  const [quantity, setQuantity] = useState(
    amount === undefined ? "" : new Intl.NumberFormat(locale, { useGrouping: false }).format(amount.quantity)
  )
  const [unit, setUnit] = useState<Unit>(amount?.unit ?? "piece")
  const parsed = parseAmount(quantity, unit)
  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (name.trim() !== "" && Option.isSome(parsed)) onSave({ name: name.trim(), amount: parsed.value })
      }}
    >
      <TextField label={t.shopping.itemName} value={name} onValueChange={setName} maxLength={200} />
      <div className="flex gap-3">
        <TextField
          className="min-w-0 flex-1"
          label={t.shopping.quantity}
          inputMode="decimal"
          value={quantity}
          onValueChange={setQuantity}
        />
        <SelectField
          label={t.shopping.unit}
          value={unit}
          options={Unit.literals.map((value) => ({ value, label: t.shopping.units[value] }))}
          onChange={setUnit}
        />
      </div>
      <Button type="submit" size="lg" fullWidth disabled={saving || name.trim() === "" || Option.isNone(parsed)}>
        {t.shopping.save}
      </Button>
      <Button variant="danger" fullWidth disabled={saving} onClick={onRemove}>
        {t.shopping.remove}
      </Button>
    </form>
  )
}

export const ItemSheet = ({
  item,
  onClose,
  ...props
}: {
  readonly item: ShoppingListItem | undefined
  readonly saving: boolean
  readonly onSave: (edit: ItemEdit) => void
  readonly onRemove: () => void
  readonly onClose: () => void
}) => {
  const { t } = useI18n()
  return (
    <Sheet open={item !== undefined} onClose={onClose} title={t.shopping.editTitle} closeLabel={t.close}>
      {item === undefined ? null : <ItemForm key={item.id} item={item} {...props} />}
    </Sheet>
  )
}
