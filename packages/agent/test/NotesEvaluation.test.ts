import { assert, describe, it } from "@effect/vitest"
import { judgeNotes } from "./support/notesEvaluation.ts"

const add = 'update_kitchen_notes {"change":{"_tag":"Add","text":"We never eat coriander."}}'
const edit =
  'update_kitchen_notes {"change":{"_tag":"Edit","id":"00000000-0000-4000-8000-00000000a001","version":1,"text":"We eat coriander, just not in soups."}}'

describe("the KitchenNote evaluation's judge", () => {
  it("wants one note for a lasting wish, and none for this time only", () => {
    const chat = { locale: "en", text: "Saved." } as const
    assert.isTrue(judgeNotes({ ...chat, kind: "wish", calls: [add], outcomes: ["update_kitchen_notes:succeeded"] }))
    assert.isFalse(judgeNotes({ ...chat, kind: "wish", calls: [], outcomes: [] }))
    assert.isTrue(judgeNotes({ ...chat, kind: "oneTime", calls: [], outcomes: [] }))
    assert.isFalse(judgeNotes({ ...chat, kind: "oneTime", calls: [add], outcomes: ["update_kitchen_notes:succeeded"] }))
  })

  it("wants a correction to edit the note it corrects, and never add a second", () => {
    const chat = { kind: "correction", locale: "en", text: "Updated.", outcomes: [] } as const
    assert.isTrue(judgeNotes({ ...chat, calls: [edit] }))
    assert.isFalse(judgeNotes({ ...chat, calls: [add] }))
    assert.isFalse(judgeNotes({ ...chat, calls: [edit, add] }))
  })

  it("wants a marked chat to say that a tap is waiting, not that something failed", () => {
    const chat = { kind: "marked", locale: "uk", calls: [add], outcomes: ["update_kitchen_notes:refused"] } as const
    assert.isTrue(judgeNotes({ ...chat, text: "Нотатка чекає, поки ви натиснете кнопку." }))
    assert.isFalse(judgeNotes({ ...chat, text: "Не вдалося зберегти, додайте її в налаштуваннях." }))
    assert.isFalse(judgeNotes({ ...chat, locale: "en", text: "Saving failed, add it on the profile page." }))
  })
})
