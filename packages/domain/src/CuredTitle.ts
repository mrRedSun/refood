// A shop marks smoked, boiled and dry-cured meat and fish with short forms in the title, which a
// reader who does not know them takes for the fresh food.

const standsAlone = (pattern: string): RegExp => new RegExp(String.raw`(?<!\p{L})(?:${pattern})(?!\p{L})`, "iu")

/** в/к boiled and smoked, с/к raw smoked, х/к and г/к cold and hot smoked, с/в dry-cured. */
const curedMarker = standsAlone(String.raw`[всхг]\/к|с\/в`)

/** A line that asks for such a form, by naming it or by naming a food that is sold that way. */
const asksForCured = [
  curedMarker,
  /копч|в['’ʼ]ял|балик|бекон|шинк|ковбас|салям|прошут|хамон|чоризо|панчет/iu,
  /smoked|cured|jerky|sausage|salami|bacon|prosciutto|chorizo|pancetta|kielbasa/iu,
  standsAlone("ham")
]

/** Whether a product's title says it is smoked or cured and the line does not ask for that. */
export const isUnaskedCured = (line: string, title: string): boolean =>
  curedMarker.test(title) && !asksForCured.some((asks) => asks.test(line))
