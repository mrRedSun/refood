import { type ChatCardId, costOfLine, RefoodApi, type ProposedLine } from "@refood/domain"
import { cx, Icon, Image } from "@refood/ui"
import { Option } from "effect"
import { HttpApiClient } from "effect/http-api"
import { useState } from "react"
import { useI18n } from "../../../i18n/I18n.tsx"
import { formatMoney } from "../../../i18n/plural.ts"
import {
  amountText,
  bundleTexts,
  groupedLines,
  moneyText,
  stockWarning,
  totalText,
  unitPriceText
} from "./cartLines.ts"

// The products of a proposed cart change. The card lists them small; its sheet says everything known.

/** Paths of the api on the app's own origin, built from the contract. */
const paths = HttpApiClient.urlBuilder(RefoodApi)

const photoSource = (cardId: Option.Option<ChatCardId>, line: ProposedLine): Option.Option<string> =>
  Option.flatMap(cardId, (id) =>
    Option.flatMap(line.offer, ({ image }) =>
      image === undefined
        ? Option.none()
        : Option.some(paths.chat.proposalPhoto({ params: { cardId: id, productId: line.productId } }))
    )
  )

/** A product's photo, or a plain square where there is none: a picture is never stood in for. */
const Photo = ({ source, large }: { readonly source: Option.Option<string>; readonly large: boolean }) => {
  const { t } = useI18n()
  const [failed, setFailed] = useState(false)
  const box = cx(
    "shrink-0 border border-border bg-surface-muted",
    large ? "size-16 rounded-tall" : "size-10 rounded-control"
  )
  if (Option.isNone(source) || failed) {
    return (
      <span className={cx(box, "flex items-center justify-center text-text-muted")} title={t.chat.cart.noPhoto}>
        <Icon icon={Image} size={large ? 24 : 18} />
      </span>
    )
  }
  return (
    <img
      src={source.value}
      alt=""
      loading="lazy"
      decoding="async"
      className={cx(box, "object-contain")}
      onError={() => {
        setFailed(true)
      }}
    />
  )
}

/** What the sheet says of a product under its name: pack, price, discount, bundles and stock. */
const Details = ({ line }: { readonly line: ProposedLine }) => {
  const words = useI18n()
  const { t, locale } = words
  const warning = stockWarning(line, words)
  return (
    <>
      {Option.match(line.offer, {
        onNone: () => <p className="text-footnote text-text-muted">{t.chat.cart.noPrice}</p>,
        onSome: (offer) => (
          <>
            <p className="text-footnote text-text-muted tabular-nums">
              {offer.size === undefined ? null : `${offer.size} · `}
              {offer.price > 0 ? unitPriceText(offer.price, offer.weighted, words) : t.chat.cart.noPrice}
              {offer.oldPrice === undefined ? null : (
                <>
                  <span className="sr-only">{t.chat.cart.oldPrice(formatMoney(locale, offer.oldPrice))}</span>
                  <s aria-hidden="true" className="ml-2">
                    {formatMoney(locale, offer.oldPrice)}
                  </s>
                </>
              )}
            </p>
            {bundleTexts(offer, words).map((text) => (
              <p key={text} className="text-footnote text-text-muted">
                {text}
              </p>
            ))}
          </>
        )
      })}
      {Option.match(warning, {
        onNone: () => null,
        onSome: (text) => <p className="text-footnote font-semibold text-danger">{text}</p>
      })}
    </>
  )
}

const Row = ({
  line,
  cardId,
  detailed
}: {
  readonly line: ProposedLine
  readonly cardId: Option.Option<ChatCardId>
  readonly detailed: boolean
}) => {
  const words = useI18n()
  const { locale } = words
  const amount = amountText(line, words)
  const total = costOfLine(line)
  const gone = line.effect._tag === "Removed"
  const warning = stockWarning(line, words)
  return (
    <li className="flex items-start gap-3 border-t border-border py-2">
      <span className={cx(gone && "opacity-60")}>
        <Photo source={photoSource(cardId, line)} large={detailed} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-callout break-words text-text">{line.title}</p>
        {detailed ? <Details line={line} /> : null}
        {!detailed && amount !== "" ? <p className="text-footnote text-text-muted tabular-nums">{amount}</p> : null}
        {!detailed && Option.isSome(warning) ? (
          <p className="text-footnote font-semibold text-danger">{warning.value}</p>
        ) : null}
      </div>
      <div className="shrink-0 text-right tabular-nums">
        {Option.match(total, {
          onNone: () => null,
          onSome: ({ kopiykas }) => (
            <p className="text-callout font-semibold text-text">{moneyText(kopiykas, locale)}</p>
          )
        })}
        {detailed && amount !== "" ? <p className="max-w-32 text-footnote text-text-muted">{amount}</p> : null}
      </div>
    </li>
  )
}

/** Every product by name, in groups: what is removed, added or changed. */
export const CartProposalLines = ({
  lines,
  cardId,
  detailed = false
}: {
  readonly lines: readonly ProposedLine[]
  readonly cardId: Option.Option<ChatCardId>
  readonly detailed?: boolean
}) => {
  const { t } = useI18n()
  return (
    <div className="flex flex-col gap-3">
      <p className="text-footnote text-text-muted">{t.chat.cart.products(lines.length)}</p>
      {groupedLines(lines).map((group) => (
        <div key={group.kind}>
          <h4
            className={cx("pb-1 text-footnote font-semibold", group.kind === "Removed" ? "text-danger" : "text-text")}
          >
            {t.chat.cart.groups[group.kind]}
          </h4>
          <ul>
            {group.lines.map((line) => (
              <Row key={line.productId} line={line} cardId={cardId} detailed={detailed} />
            ))}
          </ul>
        </div>
      ))}
    </div>
  )
}

/** The estimate for the listed products, said to be one and dated to the proposal. */
export const CartProposalTotal = ({ lines }: { readonly lines: readonly ProposedLine[] }) => {
  const words = useI18n()
  const { t } = words
  return Option.match(totalText(lines, words), {
    onNone: () => null,
    onSome: ({ short, sum }) => (
      <div className="flex flex-col">
        <p className="flex items-baseline justify-between gap-3">
          <span className="text-callout text-text">{t.chat.cart.total}</span>
          <span className="text-headline text-text tabular-nums">
            {Option.getOrElse(sum, () => t.chat.cart.noPrice)}
          </span>
        </p>
        {Option.match(short, {
          onNone: () => null,
          onSome: (text) => <p className="text-footnote text-text-muted">{text}</p>
        })}
      </div>
    )
  })
}
