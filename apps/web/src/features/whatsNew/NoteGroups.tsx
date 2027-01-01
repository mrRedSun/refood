import { useI18n } from "../../i18n/I18n.tsx"
import type { NoteKind, ReleaseNote } from "./notes.ts"

export const noteKinds: readonly NoteKind[] = ["new", "better", "fixed"]

/** One kind of change under its name: the name said once, then the sentences. */
export const NoteGroup = ({
  kind,
  notes,
  heading
}: {
  readonly kind: NoteKind
  readonly notes: readonly ReleaseNote[]
  readonly heading: "h2" | "h3"
}) => {
  const { t, locale } = useI18n()
  const Heading = heading
  return (
    <div className="flex flex-col gap-2">
      <Heading className="text-footnote font-semibold text-text-muted">{t.whatsNew.kinds[kind]}</Heading>
      <ul className="flex flex-col gap-3">
        {notes.map((note) => (
          <li key={note.id} className="max-w-[68ch] text-body text-pretty text-text dense:text-callout">
            {note.text[locale]}
          </li>
        ))}
      </ul>
    </div>
  )
}

/** The notes by kind, new things first. Within a kind they keep the list's order. */
export const byKind = (notes: readonly ReleaseNote[]) =>
  noteKinds.flatMap((kind) => {
    const ofKind = notes.filter((note) => note.kind === kind)
    return ofKind.length === 0 ? [] : [{ kind, notes: ofKind }]
  })
