import { Schema } from "effect"

const entities: Readonly<Record<string, string>> = {
  "&nbsp;": " ",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&amp;": "&"
}

const cueText = (line: string): string =>
  line
    .replace(/<[^>]*>/gu, "")
    .replace(/&(?:nbsp|lt|gt|quot|amp|#39);/gu, (entity) => entities[entity] ?? entity)
    .trim()

/**
 * The spoken lines of a WebVTT file: only what follows a cue's timing line, without tags, and
 * without the repeats of rolling auto-captions. Headers, notes and cue numbers are not text.
 */
export const vttText = (vtt: string): string => {
  const lines: string[] = []
  let inCue = false
  for (const line of vtt.split(/\r\n|\n|\r/u)) {
    if (line === "") {
      inCue = false
    } else if (line.includes("-->")) {
      inCue = true
    } else if (inCue) {
      const text = cueText(line)
      if (text !== "" && text !== lines.at(-1)) {
        lines.push(text)
      }
    }
  }
  return lines.join("\n")
}

/** The part of `yt-dlp --write-comments` output that is read. */
export const CommentsInfo = Schema.fromJsonString(
  Schema.Struct({
    comments: Schema.optionalKey(
      Schema.NullOr(
        Schema.Array(
          Schema.Struct({
            text: Schema.optionalKey(Schema.NullOr(Schema.String)),
            author_is_uploader: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
            is_pinned: Schema.optionalKey(Schema.NullOr(Schema.Boolean))
          })
        )
      )
    )
  })
)
export type CommentsInfo = typeof CommentsInfo.Type

export interface AuthorComment {
  readonly pinned: boolean
  readonly text: string
}

const maxComments = 5

/** The uploader's own comments, pinned ones first, without repeats. Viewers' comments are not evidence. */
export const authorComments = (info: CommentsInfo): readonly AuthorComment[] => {
  const own = (info.comments ?? [])
    .filter((comment) => comment.author_is_uploader === true)
    .map((comment) => ({ pinned: comment.is_pinned === true, text: (comment.text ?? "").trim() }))
    .filter((comment) => comment.text !== "")
  const ordered = [...own.filter((comment) => comment.pinned), ...own.filter((comment) => !comment.pinned)]
  return ordered
    .filter((comment, index) => ordered.findIndex((other) => other.text === comment.text) === index)
    .slice(0, maxComments)
}
