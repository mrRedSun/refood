/**
 * For each tool, how many of its calls were not carried out, out of all it was asked for. A call is
 * given as `name:outcome`, where anything but `succeeded` counts.
 */
export const refusedByTool = (calls: readonly string[]): string => {
  const tools = new Map<string, { asked: number; refused: number }>()
  for (const call of calls) {
    const [name = "", outcome] = call.split(":")
    const seen = tools.get(name) ?? { asked: 0, refused: 0 }
    tools.set(name, { asked: seen.asked + 1, refused: seen.refused + (outcome === "succeeded" ? 0 : 1) })
  }
  const counted = [...tools]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([name, { asked, refused }]) => `${name} ${String(refused)} of ${String(asked)}`)
  return `refused calls: ${counted.join(", ") || "no calls"}`
}
