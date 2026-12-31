import { avatarPath, type AvatarId, type MemberId } from "@refood/domain"
import { Avatar, type AvatarSize } from "@refood/ui"
import { createContext, use, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { useCall } from "../../api/useCall.ts"
import { calls } from "../../api/WebApi.ts"
import type { Outcome } from "../../api/remote.ts"

type Failure<Call> = Call extends import("effect").Effect.Effect<unknown, infer E, unknown> ? E : never

export interface Pictures {
  readonly of: ReadonlyMap<MemberId, AvatarId>
  /** Reads them again, for a Member who changed theirs elsewhere. */
  readonly refresh: () => void
  readonly upload: (bytes: Uint8Array) => Promise<Outcome<unknown, Failure<ReturnType<typeof calls.uploadPicture>>>>
  readonly remove: (me: MemberId) => Promise<Outcome<void, Failure<typeof calls.removePicture>>>
}

const PicturesContext = createContext<Pictures | undefined>(undefined)

/**
 * The profile pictures the Member may see, one set for the whole app, so a new one shows everywhere
 * without a reload. While they cannot be read, Members show their initials.
 */
export const PicturesProvider = ({ children }: { readonly children: ReactNode }) => {
  // Writes made here outlive the screen that asked for them.
  const call = useCall()
  const [of, setOf] = useState<ReadonlyMap<MemberId, AvatarId>>(new Map())
  // Counts the writes, so a read that started before one does not put an older picture back.
  const written = useRef(0)

  const refresh = useCallback(() => {
    const before = written.current
    void call(calls.pictures).then((outcome) => {
      if (outcome._tag !== "Ok" || written.current !== before) return
      setOf(new Map(outcome.value.map((picture) => [picture.memberId, picture.avatarId])))
    })
  }, [call])

  useEffect(refresh, [refresh])

  const upload = useCallback<Pictures["upload"]>(
    (bytes) =>
      call(calls.uploadPicture(bytes)).then((outcome) => {
        if (outcome._tag === "Ok") {
          written.current += 1
          const { avatarId, memberId } = outcome.value
          setOf((current) => new Map(current).set(memberId, avatarId))
        }
        return outcome
      }),
    [call]
  )

  const remove = useCallback<Pictures["remove"]>(
    (me) =>
      call(calls.removePicture).then((outcome) => {
        if (outcome._tag === "Ok") {
          written.current += 1
          setOf((current) => new Map([...current].filter(([member]) => member !== me)))
        }
        return outcome
      }),
    [call]
  )

  const value = useMemo(() => ({ of, refresh, upload, remove }), [of, refresh, upload, remove])
  return <PicturesContext value={value}>{children}</PicturesContext>
}

export const usePictures = (): Pictures => {
  const pictures = use(PicturesContext)
  // A view rendered outside the provider is a wiring mistake, not a runtime state.
  if (pictures === undefined) throw new Error("usePictures needs a PicturesProvider above it")
  return pictures
}

/** `src` for an `Avatar`, when the Member has a picture. */
export const usePictureSrc = (member: MemberId | undefined): { readonly src?: string } => {
  const { of } = usePictures()
  const picture = member === undefined ? undefined : of.get(member)
  return picture === undefined ? {} : { src: avatarPath(picture) }
}

export const MemberAvatar = ({
  id,
  name,
  size
}: {
  readonly id: MemberId
  readonly name: string
  readonly size: AvatarSize
}) => <Avatar name={name} size={size} {...usePictureSrc(id)} />
