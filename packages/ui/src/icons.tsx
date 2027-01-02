import type { LucideIcon } from "lucide-react"

/**
 * refood's one icon family is Lucide, drawn at one stroke weight. Interface chrome uses these icons
 * where an emoji might be tempting. Import icons from here so the family stays single.
 */
export {
  ArrowDown,
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  ArrowUp,
  Bell,
  BookOpen,
  Bookmark,
  CakeSlice,
  CalendarDays,
  Camera,
  Carrot,
  Check,
  ChefHat,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CircleDashed,
  Clock,
  CloudOff,
  Contrast,
  CookingPot,
  Copy,
  Croissant,
  Download,
  EggFried,
  Ellipsis,
  Fish,
  Flame,
  History,
  Image,
  Info,
  Languages,
  Leaf,
  Link,
  LogOut,
  MessageCircle,
  Mic,
  Minus,
  NotebookPen,
  Palette,
  Pause,
  PenLine,
  Play,
  Plug,
  Plus,
  Refrigerator,
  RotateCcw,
  Salad,
  Search,
  Send,
  ShoppingBasket,
  Snowflake,
  Soup,
  Sparkles,
  Square,
  SquarePen,
  Timer,
  Trash2,
  TriangleAlert,
  Undo2,
  Upload,
  User,
  UserMinus,
  Users,
  Wheat,
  X
} from "lucide-react"

export type IconGlyph = LucideIcon

/** The family's single stroke weight. */
export const iconStrokeWidth = 1.75

export interface IconProps {
  readonly icon: IconGlyph
  /** Size in CSS pixels; 20 for controls, 24 for the tab bar. */
  readonly size?: number
  readonly className?: string | undefined
}

/** A decorative icon. Controls name themselves; the glyph stays hidden from assistive technology. */
export const Icon = ({ icon: Glyph, size = 20, className }: IconProps) => (
  <Glyph aria-hidden="true" focusable="false" size={size} strokeWidth={iconStrokeWidth} className={className} />
)
