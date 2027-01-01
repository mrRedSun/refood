// The messages typed and not sent yet, one per chat. Their words are kept in this browser for its
// Member; their photos last as long as the page.
import type { ChatThreadId, MemberId } from "@refood/domain"
import type { DraftPhoto } from "./photos.ts"

/** The chat a message is typed in: a thread, or the one not started yet. */
export type DraftKey = ChatThreadId | "new"

/** A message back in the field, before anything typed since, so neither is lost. */
export const returnedToDraft = (draft: string, message: string): string => {
  if (draft.trim() === "" || draft.trim() === message) return message
  return draft.startsWith(`${message}\n`) ? draft : `${message}\n${draft}`
}

/** What is left of a draft once `message` is on its way: a starter or an import takes nothing from it. */
export const takenFromDraft = (draft: string, message: string): string => {
  if (draft.trim() === message) return ""
  return draft.startsWith(`${message}\n`) ? draft.slice(message.length + 1) : draft
}

export interface DraftStore {
  readonly read: (key: DraftKey) => string
  readonly write: (key: DraftKey, draft: string) => void
  /** The draft's photos: the same list until they change. */
  readonly photos: (key: DraftKey) => readonly DraftPhoto[]
  readonly setPhotos: (key: DraftKey, photos: readonly DraftPhoto[]) => void
  /** A key for a photo being added, unlike any other of this store. */
  readonly newPhotoKey: () => number
  /** Puts `next` where the photo of `photoKey` is, in whichever draft holds it; takes it out without one. */
  readonly settlePhoto: (photoKey: number, next: DraftPhoto | undefined) => void
  /** Calls `onChange` after every write, until the function it returns is called. */
  readonly subscribe: (onChange: () => void) => () => void
  /** Forgets the drafts of every thread but these. The new chat's stays. */
  readonly keepOnly: (threads: ReadonlySet<ChatThreadId>) => void
  /** Removes all of the Member's drafts, and writes no more: they have signed out. */
  readonly forget: () => void
}

const prefix = (member: MemberId): string => `refood.chatDraft.${member}.`

// A browser that refuses storage (private modes, full quota) throws. Drafts then last as long as the
// page, which is no error.
const attempt = <A>(touch: () => A, refused: A): A => {
  try {
    return touch()
  } catch {
    return refused
  }
}

/** Every draft stored for `member`, by the name of its chat. */
const stored = (member: MemberId): readonly string[] =>
  attempt(() => {
    const start = prefix(member)
    const storage = window.localStorage
    return Array.from({ length: storage.length }, (_, index) => storage.key(index))
      .filter((key) => key?.startsWith(start) === true)
      .map((key) => String(key).slice(start.length))
  }, [])

const noPhotos: readonly DraftPhoto[] = []

export const createDraftStore = (member: MemberId): DraftStore => {
  // What this page knows, which is all there is when storage refuses.
  const drafts = new Map<string, string>()
  const listeners = new Set<() => void>()
  const pictures = new Map<string, readonly DraftPhoto[]>()
  let closed = false
  let lastPhoto = 0

  const read = (key: string): string => {
    const known = drafts.get(key)
    if (known !== undefined) return known
    const found = attempt(() => window.localStorage.getItem(prefix(member) + key), null) ?? ""
    drafts.set(key, found)
    return found
  }

  const put = (key: string, draft: string): void => {
    drafts.set(key, draft)
    attempt(() => {
      if (draft === "") window.localStorage.removeItem(prefix(member) + key)
      else window.localStorage.setItem(prefix(member) + key, draft)
    }, undefined)
  }

  const changed = (): void => {
    for (const listener of listeners) listener()
  }

  const drop = (kept: (key: string) => boolean): void => {
    for (const key of new Set([...drafts.keys(), ...stored(member)])) {
      if (!kept(key)) put(key, "")
    }
    for (const key of pictures.keys()) {
      if (!kept(key)) pictures.delete(key)
    }
    changed()
  }

  return {
    read,
    write: (key, draft) => {
      if (closed || read(key) === draft) return
      put(key, draft)
      changed()
    },
    photos: (key) => pictures.get(key) ?? noPhotos,
    newPhotoKey: () => {
      lastPhoto += 1
      return lastPhoto
    },
    setPhotos: (key, photos) => {
      if (closed) return
      pictures.set(key, photos)
      changed()
    },
    settlePhoto: (photoKey, next) => {
      for (const [key, photos] of pictures) {
        if (!photos.some((photo) => photo.key === photoKey)) continue
        pictures.set(
          key,
          photos.flatMap((photo) => (photo.key !== photoKey ? [photo] : next === undefined ? [] : [next]))
        )
        changed()
      }
    },
    subscribe: (onChange) => {
      listeners.add(onChange)
      return () => {
        listeners.delete(onChange)
      }
    },
    keepOnly: (threads) => {
      const names: ReadonlySet<string> = threads
      drop((key) => key === "new" || names.has(key))
    },
    forget: () => {
      drop(() => false)
      closed = true
    }
  }
}
