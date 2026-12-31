import type { RecipeContent } from "@refood/domain"
import { useI18n } from "../../../i18n/I18n.tsx"

export const hasExtras = (content: RecipeContent): boolean =>
  (content.tips?.length ?? 0) > 0 || (content.equipment?.length ?? 0) > 0 || content.storage !== undefined

/** Tips, equipment and storage, each only when the Recipe has it. */
export const Extras = ({ content }: { readonly content: RecipeContent }) => {
  const { t } = useI18n()
  const words = t.kitchen.history.details
  if (!hasExtras(content)) return null
  const lists = [
    [words.tips, content.tips ?? []],
    [words.equipment, content.equipment ?? []]
  ] as const
  return (
    <div className="grid gap-4 @2xl:grid-cols-3">
      {lists.map(([title, lines]) =>
        lines.length === 0 ? null : (
          <section key={title} className="flex flex-col gap-1">
            <h3 className="text-headline text-text">{title}</h3>
            <ul className="flex list-disc flex-col gap-1 pl-5 text-callout break-words text-text marker:text-text-muted">
              {lines.map((line, index) => (
                <li key={index} lang={content.locale}>
                  {line}
                </li>
              ))}
            </ul>
          </section>
        )
      )}
      {content.storage === undefined ? null : (
        <section className="flex flex-col gap-1">
          <h3 className="text-headline text-text">{words.storage}</h3>
          <p lang={content.locale} className="text-callout break-words text-text">
            {content.storage}
          </p>
        </section>
      )}
    </div>
  )
}
