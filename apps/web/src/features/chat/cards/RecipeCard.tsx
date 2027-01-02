import { type ChatCardId, type RecipeContent, type ToolCard, energyFigure, uncountedLines } from "@refood/domain"
import { ArrowRight, Bookmark, CalendarDays, PhotoFoot, FloatingButton, Simmer } from "@refood/ui"
import { useNavigate, useRouter } from "@tanstack/react-router"
import { Option } from "effect"
import { useId, useRef, useState, type ReactNode } from "react"
import { useKept } from "../../../app/transitions/kept.tsx"
import { leaveFrom, travelMark } from "../../../app/transitions/travel.ts"
import { useI18n } from "../../../i18n/I18n.tsx"
import { AddToPlanSheet, type Planned } from "../../plan/AddToPlanSheet.tsx"
import { toPhoto, type RecipePhoto } from "../../recipes/api/RecipeApi.ts"
import { useFoods } from "../../foods/Foods.tsx"
import { perServing } from "../../recipes/model/library.ts"
import { useMinutesText } from "../../recipes/parts/Facts.tsx"
import { HeroPhoto } from "../../recipes/parts/HeroPhoto.tsx"
import { PhotoCreditLine } from "../../recipes/views/shared.tsx"
import { UndoableCard } from "../../undo/UndoableCard.tsx"
import { useChatSession } from "../ChatSession.tsx"
import type { Recorded } from "../model/turn.ts"
import { useSaveFirst } from "../useSaveFirst.ts"

export type RecipeToolCard = Extract<ToolCard, { readonly _tag: "Suggestion" | "Recipe" }>

/** A sentence of its own, continued after a dot. */
const lowerFirst = (text: string, locale: string): string => text.charAt(0).toLocaleLowerCase(locale) + text.slice(1)

const energyStyle = "text-footnote tabular-nums opacity-90 @xs:text-callout"

/** What a serving holds, and how many ingredients that leaves out, on a line across the card. */
const ServingEnergy = ({ content }: { readonly content: RecipeContent }) => {
  const { t, locale } = useI18n()
  const foods = useFoods()
  return Option.match(perServing(content, foods), {
    onNone: () => null,
    onSome: (serving) => (
      <p className={energyStyle}>
        {Option.match(energyFigure(locale, serving), {
          onNone: () => (uncountedLines(serving) === 0 ? null : t.kitchen.facts.notCounted(uncountedLines(serving))),
          onSome: (figure) =>
            [
              `${figure}\u00a0${t.kitchen.facts.kcalPerPerson}`,
              ...(uncountedLines(serving) === 0
                ? []
                : [lowerFirst(t.kitchen.facts.notCounted(uncountedLines(serving)), locale)])
            ].join(" · ")
        })}
      </p>
    )
  })
}

/** How long it takes, and how much of that is work. */
const Times = ({ content }: { readonly content: RecipeContent }) => {
  const { t } = useI18n()
  const minutes = useMinutesText()
  return (
    <p className="min-w-0 text-footnote font-medium tabular-nums @xs:text-callout">
      {content.totalMinutes === undefined ? null : <span className="block">{minutes(content.totalMinutes)}</span>}
      {content.prepMinutes === undefined ? null : (
        <span className="block font-normal opacity-90">
          {minutes(content.prepMinutes)} {t.kitchen.cards.handsOnLabel}
        </span>
      )}
    </p>
  )
}

/** The face of a card: the dish's colour or photo, with `children` standing at its foot. */
const Face = ({
  title,
  photo,
  children
}: {
  readonly title: string
  readonly photo: Option.Option<RecipePhoto>
  readonly children: ReactNode
}) => (
  <div className="@container relative isolate flex h-80 flex-col justify-end overflow-hidden rounded-sheet text-on-photo [clip-path:inset(0_round_var(--rf-radius-sheet))] lg:h-93">
    <HeroPhoto title={title} photo={photo} shaded className="-z-20" />
    <PhotoFoot shaded={Option.isSome(photo)} className="flex flex-col gap-3 px-3.5 pb-3.5 @xs:px-4.5 @xs:pb-4.5">
      {children}
    </PhotoFoot>
  </div>
)

const titleStyle = "shrink-0 pr-3 text-section break-words"

/** The card of a Recipe still being written: its title, and the simmering line where its times will stand. */
export const WritingCard = ({ title }: { readonly title: string }) => {
  const { t } = useI18n()
  const titleId = useId()
  return (
    <article aria-labelledby={titleId} aria-busy="true" data-writing="" className="min-w-0 self-start">
      <div className="rounded-sheet shadow-floating">
        <Face title={title} photo={Option.none()}>
          <h3 id={titleId} className={titleStyle}>
            {/* A box of its own, as the finished card's button is, so the title stands where it will. */}
            <span className="inline-block">
              <span className="line-clamp-3">{title}</span>
            </span>
          </h3>
          {/* As tall as the energy, times and buttons of the finished card, so its title does not move. */}
          <div className="flex flex-col gap-1">
            <p aria-hidden="true" className={energyStyle}>
              {"\u00a0"}
            </p>
            <div className="flex h-11 items-center">
              <Simmer onPhoto />
              <span role="status" className="sr-only">
                {t.chat.thinking.tools.recipeSuggest}
              </span>
            </div>
          </div>
        </Face>
      </div>
    </article>
  )
}

/**
 * A Recipe in the chat, suggested or saved: its photo with the title set into its foot. Pressing it
 * opens its page; its buttons plan it, save it and open it.
 */
export const ChatRecipeCard = ({
  turnKey,
  cardId,
  card,
  saved,
  newer = false
}: {
  readonly turnKey: number
  readonly cardId: ChatCardId
  readonly card: RecipeToolCard
  /** The checkpoint of a save made here, with where its Undo stands. */
  readonly saved: Option.Option<Recorded>
  /** Whether a later suggestion of the chat replaced this one. */
  readonly newer?: boolean
}) => {
  const { t } = useI18n()
  const words = t.kitchen.cards
  const navigate = useNavigate()
  const { undo, threadId } = useChatSession()
  const { recipeId, withRecipe, busy, failed } = useSaveFirst(turnKey, cardId, card)
  const [planned, setPlanned] = useState<Option.Option<Planned>>(Option.none())
  const titleId = useId()
  const article = useRef<HTMLElement>(null)
  const router = useRouter()
  const kept = useKept()
  const { content } = card
  const photo = Option.map(card.photo, toPhoto)

  /** A suggestion opens from its chat, so its page survives a reload before it is saved. */
  const open = () => {
    const element = article.current
    const suggestion = card._tag === "Suggestion" && threadId !== undefined
    if (element !== null) {
      const saved =
        !suggestion && threadId !== undefined && Option.isSome(recipeId)
          ? { recipeId: recipeId.value, threadId }
          : undefined
      leaveFrom(cardId, router.state.location.href, element, saved)
    }
    Option.map(recipeId, (id) => kept?.previews.set(id, { content, photo }))
    if (suggestion) {
      void navigate({ to: "/chat/suggestions/$threadId/$cardId", params: { threadId, cardId } })
    } else {
      Option.map(recipeId, (id) => navigate({ to: "/recipes/$recipeId", params: { recipeId: id } }))
    }
  }

  return (
    <article
      ref={article}
      data-travel={travelMark(cardId)}
      aria-labelledby={titleId}
      className="flex min-w-0 flex-col gap-2 self-start"
    >
      <div className="rounded-sheet shadow-floating transition-transform duration-200 has-[h3_button:active]:scale-[0.98] motion-reduce:has-[h3_button:active]:scale-100">
        <Face title={content.title} photo={photo}>
          <h3 id={titleId} data-hero="title" lang={content.locale} className={titleStyle}>
            {/* Its touch area is the whole card; the round buttons lie above it. */}
            <button type="button" className="cursor-pointer text-left after:absolute after:inset-0" onClick={open}>
              <span className="line-clamp-3">{content.title}</span>
            </button>
          </h3>
          <div className="flex flex-col gap-1">
            <ServingEnergy content={content} />
            <div data-hero="row" className="flex items-end justify-between gap-2 @xs:gap-3">
              <Times content={content} />
              <div className="relative z-10 flex shrink-0 gap-1.5 @xs:gap-2">
                <FloatingButton
                  tone="photo"
                  icon={CalendarDays}
                  label={words.addToPlan}
                  disabled={busy}
                  onClick={() => {
                    withRecipe((id) => {
                      setPlanned(Option.some({ recipeId: id, title: content.title, servings: content.servings }))
                    })
                  }}
                />
                <FloatingButton
                  tone="photo"
                  icon={Bookmark}
                  filled={Option.isSome(recipeId)}
                  label={Option.isSome(recipeId) ? words.savedShort : words.save}
                  aria-pressed={Option.isSome(recipeId)}
                  disabled={busy}
                  onClick={() => {
                    withRecipe(() => undefined)
                  }}
                />
                <FloatingButton tone="photoAction" icon={ArrowRight} label={words.open(content.title)} onClick={open} />
              </div>
            </div>
          </div>
        </Face>
      </div>
      {/* Pixabay asks to be named wherever a photo found there is shown. */}
      {Option.match(photo, {
        onNone: () => null,
        onSome: (found) => (found.license === "Pixabay" ? <PhotoCreditLine photo={found} /> : null)
      })}
      {newer ? <p className="text-footnote text-text-muted">{t.chatCards.replaced.newer}</p> : null}
      {failed ? (
        <p role="alert" className="text-footnote text-danger">
          {t.chat.saveFailed}
        </p>
      ) : null}
      {Option.match(saved, {
        onNone: () => null,
        onSome: (recorded) => (
          <UndoableCard
            title={t.chat.savedRecipe}
            changes={[{ kind: "added", text: content.title }]}
            state={recorded.undo}
            onUndo={() => {
              undo(turnKey, recorded.checkpointId)
            }}
          />
        )
      })}
      <AddToPlanSheet
        planned={planned}
        onClose={() => {
          setPlanned(Option.none())
        }}
      />
    </article>
  )
}

/**
 * A suggestion the chef replaced by a newer one, and that nobody saved: one quiet line with its title,
 * which opens it again.
 */
export const ReplacedSuggestion = (props: {
  readonly turnKey: number
  readonly cardId: ChatCardId
  readonly card: RecipeToolCard
  readonly saved: Option.Option<Recorded>
}) => {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  if (open) {
    return <ChatRecipeCard {...props} newer />
  }
  return (
    <button
      type="button"
      aria-expanded={false}
      aria-label={t.chatCards.replaced.show(props.card.content.title)}
      className="flex min-h-11 min-w-0 cursor-pointer items-center justify-between gap-3 self-start rounded-tag bg-surface-muted px-3 text-left text-footnote text-text-muted @lg:col-span-full"
      onClick={() => {
        setOpen(true)
      }}
    >
      <span lang={props.card.content.locale} className="truncate">
        {props.card.content.title}
      </span>
      <span className="shrink-0">{t.chatCards.replaced.label}</span>
    </button>
  )
}
