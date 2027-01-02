import { useEffect, useRef, useState } from "react"
import {
  Plus,
  AssistantMessage,
  ChangesAppliedCard,
  Composer,
  IconButton,
  Palette,
  RecipeMessageCard,
  SquarePen,
  TopBar,
  UserMessage
} from "../../src/index.ts"
import { openingChat, recipeById, type ChatEntry } from "../data.ts"
import { dictionaries, type Localized } from "../i18n.ts"
import type { ScreenProps } from "../shared.tsx"

interface Entry {
  readonly id: number
  readonly entry: ChatEntry
}

const suggestions: readonly Localized[] = [
  { uk: "Сплануйте вечері на будні до 40 хвилин", en: "Plan weeknight dinners under 40 minutes" },
  { uk: "Що зробити з буряком, який лишився?", en: "What can I do with leftover beetroot?" },
  { uk: "Імпортуйте рецепт із посилання", en: "Import a recipe from a link" }
]

const reply: Localized = { uk: dictionaries.uk.chat.cannedReply, en: dictionaries.en.chat.cannedReply }

/** Characters of `text` up to `progress` (0 to 1), cut at a whole grapheme. */
const revealed = (text: string, progress: number): string => {
  const graphemes = [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text)].map(
    (part) => part.segment
  )
  return graphemes.slice(0, Math.round(graphemes.length * progress)).join("")
}

export interface ChatScreenProps extends ScreenProps {
  readonly onOpenAppearance: () => void
}

export const ChatScreen = ({ t, locale, notify, openRecipe, onOpenAppearance }: ChatScreenProps) => {
  const [entries, setEntries] = useState<readonly Entry[]>(() => openingChat.map((entry, id) => ({ id, entry })))
  const [undone, setUndone] = useState<ReadonlySet<number>>(new Set())
  const [draft, setDraft] = useState("")
  const [streaming, setStreaming] = useState(false)
  const [progress, setProgress] = useState(0)
  const end = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!streaming) return
    let shown = 0
    const interval = window.setInterval(() => {
      shown += 0.025
      if (shown >= 1) {
        window.clearInterval(interval)
        setEntries((current) => [...current, { id: current.length, entry: { _tag: "Assistant", text: reply } }])
        setStreaming(false)
        setProgress(0)
      } else {
        setProgress(shown)
      }
    }, 40)
    return () => {
      window.clearInterval(interval)
    }
  }, [streaming])

  const send = (text: string) => {
    setEntries((current) => [...current, { id: current.length, entry: { _tag: "User", text: { uk: text, en: text } } }])
    setDraft("")
    setProgress(0)
    setStreaming(true)
    window.requestAnimationFrame(() => {
      end.current?.scrollIntoView({ block: "end" })
    })
  }

  const stop = () => {
    const partial = revealed(reply[locale], progress)
    setStreaming(false)
    setProgress(0)
    setEntries((current) => [
      ...current,
      { id: current.length, entry: { _tag: "Assistant", text: { uk: partial, en: partial } } }
    ])
  }

  const undo = (id: number) => {
    setUndone((current) => new Set([...current, id]))
    notify({ message: t.chat.undoneToast })
  }

  return (
    <div className="flex min-h-[calc(100dvh-3.5rem)] flex-col">
      <TopBar
        title={t.chat.title}
        leading={
          <IconButton
            icon={SquarePen}
            label={t.chat.newChat}
            onClick={() => {
              setEntries([])
              setStreaming(false)
            }}
          />
        }
        trailing={<IconButton icon={Palette} label={t.appearance.open} onClick={onOpenAppearance} />}
      />

      {entries.length === 0 && !streaming ? (
        <div className="flex flex-1 flex-col justify-end gap-2 px-4 pb-32">
          <p className="pb-4 text-center text-title text-text">{t.chat.emptyTitle}</p>
          {suggestions.map((suggestion) => (
            <button
              key={suggestion.en}
              type="button"
              onClick={() => {
                send(suggestion[locale])
              }}
              className="min-h-12 rounded-lg border border-border px-4 py-3 text-left text-callout text-text transition-colors hover:bg-surface-muted active:bg-surface-pressed"
            >
              {suggestion[locale]}
            </button>
          ))}
        </div>
      ) : (
        <div className="flex flex-col gap-6 px-4 pb-36 pt-2">
          {entries.map(({ id, entry }) => {
            switch (entry._tag) {
              case "User":
                return <UserMessage key={id} text={entry.text[locale]} />
              case "Assistant": {
                const recipe = entry.recipeId === undefined ? undefined : recipeById(entry.recipeId)
                return (
                  <AssistantMessage key={id} text={entry.text[locale]}>
                    {recipe === undefined ? null : (
                      <RecipeMessageCard
                        title={recipe.title[locale]}
                        icon={recipe.icon}
                        details={[t.recipes.minutes(recipe.minutes), t.recipes.servings(recipe.servings)]}
                        onOpen={() => {
                          openRecipe(recipe.id)
                        }}
                      />
                    )}
                  </AssistantMessage>
                )
              }
              case "Changes":
                return (
                  <AssistantMessage key={id} text={entry.text[locale]}>
                    <ChangesAppliedCard
                      title={entry.title[locale]}
                      changes={entry.changes.map((change) => ({ kind: change.kind, text: change.text[locale] }))}
                      kindLabels={t.chat.changeKinds}
                      undoLabel={t.chat.undo}
                      undoneLabel={t.chat.undone}
                      undone={undone.has(id)}
                      onUndo={() => {
                        undo(id)
                      }}
                    />
                  </AssistantMessage>
                )
            }
          })}
          {streaming ? <AssistantMessage text={revealed(reply[locale], progress)} streaming /> : null}
          <div ref={end} />
        </div>
      )}

      <div className="fixed inset-x-0 bottom-[calc(3.5rem+1px+env(safe-area-inset-bottom))] z-20 mx-auto max-w-lg bg-bg px-3 pb-2 pt-1">
        <Composer
          value={draft}
          onValueChange={setDraft}
          onSend={send}
          label={t.chat.composerLabel}
          placeholder={t.chat.placeholder}
          sendLabel={t.chat.send}
          attachLabel={t.chat.attach}
          attachments={[{ label: t.chat.attach, icon: Plus, onSelect: () => undefined }]}
          streaming={streaming}
          stopLabel={t.chat.stop}
          onStop={stop}
        />
      </div>
    </div>
  )
}
