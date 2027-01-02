import liquidGlass from "liquid-glass-react"
import { createElement, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { cx } from "../cx.ts"

type LiquidGlassComponent = typeof liquidGlass.default

/**
 * The package's types are CommonJS over an ES build: TypeScript reads its default import as the
 * module, while Vite hands over the component itself. Either way, this is the component.
 */
const isComponent = (value: unknown): value is LiquidGlassComponent => typeof value === "function"
const LiquidGlass: LiquidGlassComponent = isComponent(liquidGlass) ? liquidGlass : liquidGlass.default

export interface LiquidPanelProps {
  readonly children: ReactNode
  /**
   * The element that holds the children; `innerClassName` lays them out and sets its corner. Without
   * it the one child is that element, and must be positioned (`relative`) to lie over the glass.
   */
  readonly as?: "div" | "ul"
  readonly innerClassName?: string
  /** Where the panel sits: position, width, margins, shadow. Its corner comes from the inner element. */
  readonly className?: string
  /** How far the edges bend what lies behind, in the library's units. */
  readonly refraction?: number
  readonly [data: `data-${string}`]: string | undefined
}

interface Shape {
  readonly width: number
  readonly height: number
  readonly radius: number
}

const sameShape = (a: Shape | undefined, b: Shape): boolean =>
  a?.width === b.width && a.height === b.height && a.radius === b.radius

/**
 * Liquid glass for the few layers that float: the tab dock, the composer, a page's dock and the
 * desktop pane. liquid-glass-react draws the refraction as layers sized to their content and centred
 * on a point, so the panel lays them behind its own content at its measured size, and draws them again
 * when that size changes. The corner is the inner element's own (`nest-*`), so whatever is nested
 * inside keeps a parallel corner. The tint, the rim and the solid fallbacks are in `styles.css`.
 */
export const LiquidPanel = ({
  children,
  as,
  innerClassName,
  className,
  refraction = 60,
  ...data
}: LiquidPanelProps) => {
  const outer = useRef<HTMLDivElement>(null)
  const [shape, setShape] = useState<Shape | undefined>(undefined)

  useLayoutEffect(() => {
    const element = outer.current
    const inner = element?.lastElementChild
    if (element === null || !(inner instanceof HTMLElement)) return
    const measure = () => {
      const next = {
        width: Math.round(element.offsetWidth),
        height: Math.round(element.offsetHeight),
        radius: Number.parseFloat(getComputedStyle(inner).borderTopLeftRadius) || 0
      }
      setShape((current) => (sameShape(current, next) ? current : next))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => {
      observer.disconnect()
    }
  }, [])

  const drawn = shape !== undefined && shape.width > 0 && shape.height > 0
  return (
    <div
      ref={outer}
      className={cx(/\b(fixed|absolute|sticky)\b/.test(className ?? "") ? undefined : "relative", className)}
      style={drawn ? { borderRadius: shape.radius } : undefined}
    >
      {drawn ? (
        <div aria-hidden="true" data-liquid="" className="liquid-layer pointer-events-none absolute inset-0">
          <LiquidGlass
            key={`${String(shape.width)}x${String(shape.height)}x${String(shape.radius)}`}
            cornerRadius={shape.radius}
            padding="0px"
            displacementScale={refraction}
            blurAmount={0.1}
            saturation={160}
            aberrationIntensity={1.5}
            elasticity={0}
            style={{ position: "absolute", top: "50%", left: "50%" }}
          >
            <div style={{ width: shape.width, height: shape.height }} />
          </LiquidGlass>
        </div>
      ) : null}
      {as === undefined
        ? children
        : createElement(as, { className: cx("relative", innerClassName), ...data }, children)}
    </div>
  )
}
