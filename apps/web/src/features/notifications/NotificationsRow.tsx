import { Bell, ListGroup, ListRow, Toggle } from "@refood/ui"
import { useI18n } from "../../i18n/I18n.tsx"
import { useNotifications } from "./NotificationsContext.tsx"

/** Notifications on this device, in Profile: the switch, or why there is none. */
export const NotificationsRow = () => {
  const { t } = useI18n()
  const { state, turn } = useNotifications()
  const words = t.notifications
  const row = (on: boolean) => (
    <ListGroup>
      <ListRow
        icon={Bell}
        title={words.title}
        description={words.row}
        trailing={<Toggle checked={on} onChange={turn} label={words.title} />}
      />
    </ListGroup>
  )
  const reason = (text: string) => (
    <ListGroup>
      <ListRow icon={Bell} title={words.title} description={text} />
    </ListGroup>
  )
  switch (state._tag) {
    case "Hidden":
      return null
    case "NeedsHomeScreen":
      return reason(words.needsHomeScreen)
    case "Blocked":
      return reason(words.blocked)
    case "Off":
      return row(false)
    case "Turning":
      return row(state.to)
    case "On":
      return row(true)
  }
}
