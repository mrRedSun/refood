import { CreatedInvite, HouseholdView, SignedInMember, SilpoStatusView } from "@refood/domain"
import { Schema } from "effect"

/** Invented people and ids, in the shapes the api sends them. */
export const ids = {
  marta: "7b6f3a52-0c1e-4b8a-9d2f-1a3c5e7f9b01",
  taras: "2c4e6a8b-1d3f-4a5c-8e7b-9f0a1b2c3d4e",
  household: "5d7f9b1c-3e5a-4c7e-9a1b-2c3d4e5f6a7b",
  invite: "9e1a3c5e-7b9d-4f1a-8c2e-4a6b8c0d2e4f"
} as const

export const martaJson = {
  id: ids.marta,
  displayName: "Marta Koval",
  locale: "en",
  householdId: ids.household
} as const

export const householdJson = {
  household: { id: ids.household, name: "Koval kitchen", version: 3 },
  members: [
    {
      id: ids.taras,
      householdId: ids.household,
      displayName: "Taras Melnyk",
      locale: "uk",
      theme: "dark",
      food: { allergies: [], dislikes: [] },
      dailyKcalTarget: null
    },
    {
      id: ids.marta,
      householdId: ids.household,
      displayName: "Marta Koval",
      locale: "en",
      theme: "light",
      food: { allergies: [], dislikes: [] },
      dailyKcalTarget: null
    }
  ]
} as const

export const inviteJson = {
  invite: {
    id: ids.invite,
    householdId: ids.household,
    invitedBy: ids.marta,
    createdAt: "2027-01-04T09:00:00.000Z",
    expiresAt: "2027-01-07T09:00:00.000Z",
    status: "Open"
  },
  url: "https://refood.example.org/invite/test-token-not-real"
} as const

export const marta = Schema.decodeUnknownSync(SignedInMember)(martaJson)
export const martaWithoutHousehold = Schema.decodeUnknownSync(SignedInMember)({ ...martaJson, householdId: null })
export const household = Schema.decodeUnknownSync(HouseholdView)(householdJson)
export const createdInvite = Schema.decodeUnknownSync(CreatedInvite)(inviteJson)

export const silpoConnectionJson = {
  id: "6a7b8c9d-0e1f-4a2b-9c3d-4e5f6a7b8c9d",
  memberId: ids.marta,
  householdId: ids.household,
  sharedWithHousehold: false,
  status: "Connected"
} as const

export const silpoStatus = (json: unknown): SilpoStatusView => Schema.decodeUnknownSync(SilpoStatusView)(json)

/** Marta's own cart, connected and not shared. */
export const connectedStatus = silpoStatus({ configured: true, own: silpoConnectionJson, householdShared: null })
