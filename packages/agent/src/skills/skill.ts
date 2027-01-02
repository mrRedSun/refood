/** A prompt module the agent adds to a turn that needs it. */
export interface Skill {
  readonly id: "culinary" | "technique" | "ukrainian" | "macros" | "mealPrep" | "silpo" | "importer"
  readonly instructions: string
}
