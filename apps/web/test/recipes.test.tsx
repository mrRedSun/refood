// @vitest-environment happy-dom
import { AggregateVersion, FoodKey, OpenverseImageId, PixabayPhotoId, RevisionConflict } from "@refood/domain"
import { fireEvent, screen, waitFor, within } from "@testing-library/react"
import { userEvent } from "@testing-library/user-event"
import { Effect, Option } from "effect"
import { describe, expect, it, vi } from "vitest"
import { TranslationLimited, type RecipeApiShape } from "../src/features/recipes/api/RecipeApi.ts"
import { ApiUnavailable } from "../src/api/WebApi.ts"
import { fakeApi, renderApp } from "./harness.tsx"
import { setupViewTests } from "./setup.ts"
import {
  borshch,
  content,
  fakeKitchen,
  recipeIds,
  stage,
  syrnyky,
  syrnykyContent,
  type FakeKitchen
} from "./kitchen.ts"

setupViewTests()

const open = (path: string, kitchen: FakeKitchen = {}) => {
  const user = userEvent.setup()
  const { router } = renderApp(path, { kitchen: fakeKitchen(kitchen) })
  return { user, router }
}

const detail = `/recipes/${recipeIds.syrnyky}`

/** Picks one of the things the page keeps under More. */
const fromMore = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
  await user.click(await screen.findByRole("button", { name: "More" }))
  await user.click(await screen.findByRole("button", { name }))
}
const inUkrainian = "Recipe language: Українська"

describe("the nutrition of a Recipe", () => {
  it("is one person's, and stays so at any number of servings", async () => {
    const { user } = open(detail)
    const figure = () => screen.getByText("kcal per person").closest("li")?.textContent
    await screen.findByText("kcal per person")
    const written = figure()
    await user.click(screen.getByRole("button", { name: "More servings" }))
    await user.click(screen.getByRole("button", { name: "More servings" }))
    await user.click(screen.getByRole("button", { name: "More servings" }))
    expect(figure()).toBe(written)
  })
})

describe("the library", () => {
  it("lists recipes with tabular facts and filters them", async () => {
    const list = vi.fn<RecipeApiShape["list"]>((query) => Effect.succeed(query === "borsch" ? [] : [syrnyky]))
    const { user, router } = open("/recipes", { recipes: { list } })
    expect(await screen.findByRole("button", { name: /Syrnyky/ })).toBeDefined()
    // The sugar has no figures of its own, so the food's are taken, weighed by the spoon.
    expect(screen.getByRole("button", { name: /Syrnyky/ }).textContent).toContain("≈\u00a0399 kcal per person")
    await user.type(screen.getByRole("searchbox", { name: "Search recipes" }), "syr")
    await waitFor(() => {
      expect(list).toHaveBeenLastCalledWith("syr")
    })
    await user.click(screen.getByRole("button", { name: "Under 500 kcal" }))
    expect(screen.getByRole("button", { name: /Syrnyky/ })).toBeDefined()
    await user.clear(screen.getByRole("searchbox", { name: "Search recipes" }))
    await user.type(screen.getByRole("searchbox", { name: "Search recipes" }), "borsch")
    expect(await screen.findByText("Nothing matches")).toBeDefined()
    await user.click(screen.getByRole("button", { name: "Clear search and filters" }))
    expect(await screen.findByRole("button", { name: /Syrnyky/ })).toBeDefined()
    expect(router.state.location.search).toEqual({})
  })

  it("never shows one search's list under another on the next visit", async () => {
    // The unfiltered list arrives; the search stays on its way.
    const list: RecipeApiShape["list"] = (query) => (query === "" ? Effect.succeed([syrnyky]) : Effect.never)
    const { user, router } = open("/recipes", { recipes: { list } })
    await screen.findByRole("button", { name: /Syrnyky/ })
    await user.type(screen.getByRole("searchbox", { name: "Search recipes" }), "z")
    await waitFor(() => {
      expect(router.state.location.search).toEqual({ q: "z" })
    })
    await user.click(screen.getByRole("button", { name: "Plan" }))
    await screen.findByText("Nothing planned yet")

    router.history.back()

    expect(await screen.findByRole("searchbox", { name: "Search recipes" })).toBeDefined()
    expect(screen.queryByRole("button", { name: /Syrnyky/ })).toBeNull()
  })

  it("says so when the server can't be reached, with a way to try again", async () => {
    const list = () => Effect.fail(new ApiUnavailable({ cause: "offline" }))
    renderApp("/recipes", { kitchen: fakeKitchen({ recipes: { list } }) })
    expect(await screen.findByText("Couldn't reach refood. Check your connection and try again.")).toBeDefined()
    expect(screen.getByRole("button", { name: "Try again" })).toBeDefined()
  })

  it("restores a deleted recipe from the trash", async () => {
    const undelete = vi.fn<RecipeApiShape["undelete"]>(() => Effect.succeed(syrnyky))
    const { user } = open("/recipes?view=trash", {
      recipes: { listDeleted: Effect.succeed([syrnyky]), undelete }
    })
    await user.click(await screen.findByRole("button", { name: "Restore Syrnyky" }))
    expect(undelete).toHaveBeenCalledWith(syrnyky.id, syrnyky.version)
    expect(await screen.findByText("Recipe restored")).toBeDefined()
  })

  it("follows an import, reconnects after a lost connection and cancels it", async () => {
    let attempts = 0
    const followImport: RecipeApiShape["followImport"] = (_id, onProgress) =>
      Effect.suspend(() => {
        attempts += 1
        onProgress({ stage: stage("Downloading"), recipeId: Option.none() })
        return attempts === 1 ? Effect.die("connection dropped") : Effect.never
      })
    const startImport = vi.fn<RecipeApiShape["startImport"]>(() => Effect.succeed(recipeIds.job))
    const cancelImport = vi.fn<RecipeApiShape["cancelImport"]>(() => Effect.void)
    const { user, router } = open("/recipes", { recipes: { startImport, followImport, cancelImport } })
    await user.click(await screen.findByRole("button", { name: "Add recipe" }))
    const sheet = await screen.findByRole("dialog", { name: "Add a recipe" })
    await user.click(within(sheet).getByRole("radio", { name: "Video" }))
    await user.type(within(sheet).getByLabelText("YouTube or Instagram Reel link"), "https://youtu.be/abc")
    await user.click(within(sheet).getByRole("button", { name: "Import" }))
    expect(startImport).toHaveBeenCalledWith({ _tag: "Video", url: "https://youtu.be/abc" })
    expect(router.state.location.search).toEqual({ job: recipeIds.job })
    await user.click(await within(sheet).findByRole("button", { name: "Reconnect" }))
    expect(within(sheet).getByRole("status").textContent).toContain("Downloading the video")
    await user.click(within(sheet).getByRole("button", { name: "Cancel import" }))
    expect(cancelImport).toHaveBeenCalledWith(recipeIds.job)
    expect(await within(sheet).findByRole("button", { name: "Import" })).toBeDefined()
  })

  it("resumes the job named in the URL and opens its recipe", async () => {
    const followImport: RecipeApiShape["followImport"] = (_id, onProgress) =>
      Effect.sync(() => {
        onProgress({ stage: stage("Completed"), recipeId: Option.some(recipeIds.syrnyky) })
      })
    const { user, router } = open(`/recipes?job=${recipeIds.job}`, { recipes: { followImport } })
    const sheet = await screen.findByRole("dialog", { name: "Add a recipe" })
    expect(await within(sheet).findByText("Your recipe is ready")).toBeDefined()
    await user.click(within(sheet).getByRole("button", { name: "Open recipe" }))
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(detail)
    })
  })

  it("creates a recipe typed by hand", async () => {
    const create = vi.fn<RecipeApiShape["create"]>(() => Effect.succeed(syrnyky))
    const { user, router } = open("/recipes", { recipes: { create } })
    await user.click(await screen.findByRole("button", { name: "Add recipe" }))
    const sheet = await screen.findByRole("dialog")
    await user.click(within(sheet).getByRole("radio", { name: "Type" }))
    await user.click(within(sheet).getByRole("button", { name: "Save recipe" }))
    expect(within(sheet).getByRole("alert").textContent).toContain("title")
    await user.type(within(sheet).getByLabelText("Title"), "Toast")
    await user.click(within(sheet).getByRole("button", { name: "Save recipe" }))
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ title: "Toast", ingredients: [], steps: [] }))
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(detail)
    })
  })
})

describe("a recipe", () => {
  it("counts a food the list lacks with its estimate, and says it is one", async () => {
    const user = userEvent.setup()
    const recipe = {
      ...syrnyky,
      content: content({
        title: "Natto bowl",
        locale: "en",
        servings: 1,
        ingredients: [
          { name: "natto", amount: { quantity: 100, unit: "g" }, confidence: null, grams: null, nutrition: null }
        ],
        steps: [{ text: "Serve.", timerSeconds: null }]
      })
    }
    const figures = {
      per100g: { kcal: 210, proteinG: 18, fatG: 11, carbsG: 13 },
      gramsPerPiece: null,
      gramsPerMl: null,
      negligible: false
    }
    renderApp(detail, {
      kitchen: fakeKitchen({ recipes: { get: () => Effect.succeed(recipe) } }),
      api: fakeApi({
        foodEstimates: Effect.succeed([{ key: FoodKey.make("natto"), name: "natto", figures }])
      })
    })
    await waitFor(() => {
      expect(document.body.textContent).toContain("≈\u00a0210")
    })
    await user.click(screen.getByRole("button", { name: /natto/ }))
    expect(screen.getByText("Approximate: the chef’s estimate, not from a reference table")).toBeDefined()
    expect(screen.getByText("Figures: the chef’s estimate")).toBeDefined()
  })

  it("scales amounts with the servings and marks how far each can be trusted", async () => {
    const { user } = open(detail)
    expect(await screen.findByRole("button", { name: /^400 g curd cheese/ })).toBeDefined()
    expect(screen.getByText("Unverified: read from a video frame")).toBeDefined()
    // A sourced or estimated amount says so under the chosen ingredient; an unverified one always does.
    await user.click(screen.getByRole("button", { name: /sugar/ }))
    expect(screen.getByText("Estimated")).toBeDefined()
    expect(screen.getByText("Photo by Olena Test")).toBeDefined()
    expect(screen.getByText("CC-BY")).toBeDefined()
    await user.click(screen.getByRole("button", { name: "More servings" }))
    expect(screen.getByRole("button", { name: /^600 g curd cheese/ })).toBeDefined()
    expect(screen.getByText("3 servings")).toBeDefined()
  })

  it("translates once per language and shows the original on request", async () => {
    const translate = vi.fn<RecipeApiShape["translate"]>(() => Effect.succeed({ ...syrnykyContent, title: "Сирники" }))
    const { user } = open(detail, { recipes: { translate } })
    await screen.findByRole("heading", { name: "Syrnyky" })
    await fromMore(user, inUkrainian)
    expect(await screen.findByRole("heading", { name: "Сирники" })).toBeDefined()
    expect(screen.getByText("Translated")).toBeDefined()
    await user.click(screen.getByRole("button", { name: "Show the original" }))
    expect(screen.getByRole("heading", { name: "Syrnyky" })).toBeDefined()
    await fromMore(user, inUkrainian)
    expect(screen.getByRole("heading", { name: "Сирники" })).toBeDefined()
    expect(translate).toHaveBeenCalledTimes(1)
  })

  it("offers the latest version after an edit conflict", async () => {
    const revise = () => Effect.fail(new RevisionConflict({ kind: "Recipe", current: AggregateVersion.make(3) }))
    const { user } = open(detail, { recipes: { revise } })
    await fromMore(user, "Edit recipe")
    const sheet = await screen.findByRole("dialog", { name: "Edit recipe" })
    await user.click(within(sheet).getByRole("button", { name: "Save recipe" }))
    expect(await within(sheet).findByText(/Someone changed this recipe/)).toBeDefined()
    expect(within(sheet).getByRole("button", { name: "Discard my edit and load the latest" })).toBeDefined()
  })

  it("shows what an older version changed, restores it and undoes the restore", async () => {
    const older = content({
      title: "Cheese pancakes",
      locale: "en",
      servings: 2,
      ingredients: [],
      steps: []
    })
    const restored = { ...syrnyky, revisionId: recipeIds.first, content: older }
    const restore = vi.fn<RecipeApiShape["restore"]>(() => Effect.succeed(restored))
    const history = () =>
      Effect.succeed([
        {
          id: recipeIds.second,
          number: 2,
          content: Option.some(syrnykyContent),
          photo: syrnyky.photo,
          createdAt: new Date(0)
        },
        { id: recipeIds.first, number: 1, content: Option.some(older), photo: Option.none(), createdAt: new Date(0) }
      ])
    const { user } = open(detail, { recipes: { history, restore } })
    await fromMore(user, "Version history")
    const sheet = await screen.findByRole("dialog", { name: "Version history" })
    await user.click(await within(sheet).findByRole("button", { name: "Compare version 1 with the current one" }))
    expect(within(sheet).getByText("Title: Cheese pancakes")).toBeDefined()
    expect(within(sheet).getByText("Title: Syrnyky")).toBeDefined()
    expect(within(sheet).getByText("The photo changed")).toBeDefined()
    expect(within(sheet).getByRole("img", { name: "Photo of the dish" }).getAttribute("src")).toBe("/media/thumb")
    expect(within(sheet).getByText("No photo")).toBeDefined()
    await user.click(within(sheet).getByRole("button", { name: "Restore version 1" }))
    expect(restore).toHaveBeenCalledWith(syrnyky.id, recipeIds.first, recipeIds.second)
    expect(await within(sheet).findByText("Restored version 1")).toBeDefined()
    expect(within(sheet).getByText("The photo changed")).toBeDefined()
    await user.click(within(sheet).getByRole("button", { name: "Undo" }))
    expect(restore).toHaveBeenLastCalledWith(syrnyky.id, recipeIds.second, recipeIds.first)
    expect(await within(sheet).findByText("Undone")).toBeDefined()
  })

  it("keeps the original readable when translation fails, and asks again next time", async () => {
    let attempts = 0
    const translate: RecipeApiShape["translate"] = () =>
      Effect.suspend(() => {
        attempts += 1
        return attempts === 1 ? Effect.die("model down") : Effect.succeed({ ...syrnykyContent, title: "Сирники" })
      })
    const { user } = open(detail, { recipes: { translate } })
    await fromMore(user, inUkrainian)
    expect(await screen.findByText("Couldn't translate. Showing the original.")).toBeDefined()
    expect(screen.getByRole("heading", { name: "Syrnyky" })).toBeDefined()
    await fromMore(user, "Recipe language: English")
    await fromMore(user, inUkrainian)
    expect(await screen.findByRole("heading", { name: "Сирники" })).toBeDefined()
  })

  it("says when to ask again once the translation limit is reached", async () => {
    const translate: RecipeApiShape["translate"] = () => Effect.fail(new TranslationLimited({ retryAfterSeconds: 130 }))
    const { user } = open(detail, { recipes: { translate } })
    await fromMore(user, inUkrainian)
    expect(await screen.findByText("Too many translations for now. Try again in 3 minutes.")).toBeDefined()
    expect(screen.getByRole("heading", { name: "Syrnyky" })).toBeDefined()
  })

  it("deletes a recipe and offers Undo", async () => {
    const undelete = vi.fn<RecipeApiShape["undelete"]>(() => Effect.succeed(syrnyky))
    const { user, router } = open(detail, { recipes: { undelete } })
    await fromMore(user, "Delete recipe")
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/recipes")
    })
    await user.click(await screen.findByRole("button", { name: "Undo" }))
    expect(undelete).toHaveBeenCalledWith(syrnyky.id, AggregateVersion.make(3))
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(detail)
    })
  })
})

describe("a Recipe opened without a photo", () => {
  it("asks for one once, without waiting, and shows the one that comes", async () => {
    const lookForPhoto = vi.fn<RecipeApiShape["lookForPhoto"]>(() =>
      Effect.succeed(Option.some({ ...borshch, photo: syrnyky.photo }))
    )
    open(`/recipes/${recipeIds.borshch}`, { recipes: { lookForPhoto } })
    expect(await screen.findByRole("heading", { name: "Борщ" })).toBeDefined()
    await waitFor(() => {
      expect(document.querySelector('img[src="/media/full"]')).not.toBeNull()
    })
    expect(lookForPhoto).toHaveBeenCalledTimes(1)
    expect(lookForPhoto).toHaveBeenCalledWith(recipeIds.borshch)
  })

  it("asks nothing for a Recipe that has its photo", async () => {
    const lookForPhoto = vi.fn<RecipeApiShape["lookForPhoto"]>(() => Effect.succeed(Option.none()))
    open(detail, { recipes: { lookForPhoto } })
    expect(await screen.findByRole("heading", { name: "Syrnyky" })).toBeDefined()
    expect(lookForPhoto).not.toHaveBeenCalled()
  })
})

describe("choosing a photo", () => {
  const offer = (id: string, title: string) => ({
    ref: { _tag: "Openverse" as const, imageId: OpenverseImageId.make(`${id}-0d1e-4f2a-8b3c-4d5e6f7a8b9c`) },
    title,
    photo: {
      ...Option.getOrThrow(syrnyky.photo),
      url: `/offer/${id}`,
      thumbnailUrl: `/preview/${id}`,
      author: Option.some("Ivan Test")
    }
  })
  const fried = offer("6f7a8b9c", "Fried syrnyky")
  const baked = offer("7a8b9c0d", "Baked syrnyky")

  const openSheet = async (recipes: Partial<RecipeApiShape>) => {
    const { user } = open(detail, { recipes })
    await fromMore(user, "Change photo")
    return { user, sheet: await screen.findByRole("dialog", { name: "Choose a photo" }) }
  }
  const tile = (sheet: HTMLElement, title: string) => within(sheet).findByRole("button", { name: `Use photo ${title}` })
  const preview = (button: HTMLElement) => {
    const image = button.querySelector("img")
    if (image === null) throw new Error("No preview")
    return image
  }

  it("picks a found photo, with its author, license and source on show", async () => {
    const choosePhoto = vi.fn<RecipeApiShape["choosePhoto"]>(() => Effect.succeed(syrnyky))
    const { user, sheet } = await openSheet({
      findPhotos: () => Effect.succeed({ offers: [fried], unavailable: [], englishOnly: [] }),
      choosePhoto
    })
    expect(await within(sheet).findByText("Photo by Ivan Test")).toBeDefined()
    expect(within(sheet).getByText("CC-BY")).toBeDefined()
    expect(within(sheet).getByRole("link", { name: "Source" }).getAttribute("href")).toBe(
      Option.getOrThrow(fried.photo.sourceUrl)
    )
    await user.type(within(sheet).getByLabelText("Image link"), "nope")
    await user.click(within(sheet).getByRole("button", { name: "Use link" }))
    expect(within(sheet).getByText("Enter a full https link to an image.")).toBeDefined()
    await user.click(await tile(sheet, "Fried syrnyky"))
    expect(choosePhoto).toHaveBeenCalledWith(syrnyky.id, syrnyky.revisionId, { _tag: "Found", ref: fried.ref })
    expect(await screen.findByText("Photo updated")).toBeDefined()
  })

  it("credits a Pixabay photo with its photographer and a link named Pixabay, and links to Pixabay", async () => {
    const page = "https://pixabay.com/photos/invented-11/"
    const found = {
      ref: { _tag: "Pixabay" as const, photoId: PixabayPhotoId.make(11) },
      title: "Syrnyky on a plate",
      photo: {
        url: "/offer/pixabay",
        thumbnailUrl: "/preview/pixabay",
        license: "Pixabay" as const,
        author: Option.some("Invented Photographer"),
        sourceUrl: Option.some(page)
      }
    }
    const { sheet } = await openSheet({
      findPhotos: () => Effect.succeed({ offers: [found], unavailable: ["pixabay"], englishOnly: [] })
    })
    expect(await within(sheet).findByText("Photo by Invented Photographer")).toBeDefined()
    expect(within(sheet).getByRole("link", { name: "Pixabay" }).getAttribute("href")).toBe(page)
    expect(within(sheet).queryByRole("link", { name: "Source" })).toBeNull()
    expect(within(sheet).getByRole("link", { name: "Photos provided by Pixabay" }).getAttribute("href")).toBe(
      "https://pixabay.com"
    )
  })

  it("says under the results that Pixabay is searched in English only", async () => {
    const { sheet } = await openSheet({
      findPhotos: () => Effect.succeed({ offers: [fried], unavailable: [], englishOnly: ["pixabay"] })
    })
    expect(await within(sheet).findByText("Pixabay is searched in English only.")).toBeDefined()
  })

  it("names Pixabay only where it has photos on show", async () => {
    const { sheet } = await openSheet({
      findPhotos: () => Effect.succeed({ offers: [fried], unavailable: [], englishOnly: [] })
    })
    await tile(sheet, "Fried syrnyky")
    expect(within(sheet).queryByRole("link", { name: "Photos provided by Pixabay" })).toBeNull()
  })

  it("holds a place for each preview, and takes out a photo whose preview fails", async () => {
    const { sheet } = await openSheet({
      findPhotos: () => Effect.succeed({ offers: [fried, baked], unavailable: [], englishOnly: [] })
    })
    const loading = await tile(sheet, "Fried syrnyky")
    expect(loading.querySelector("[data-skeleton]")).not.toBeNull()
    fireEvent.load(preview(loading))
    expect(loading.querySelector("[data-skeleton]")).toBeNull()

    fireEvent.error(preview(await tile(sheet, "Baked syrnyky")))
    expect(within(sheet).queryByRole("button", { name: "Use photo Baked syrnyky" })).toBeNull()
    expect(within(sheet).getAllByText("Photo by Ivan Test")).toHaveLength(1)
  })

  it("says so when no preview loads, and searches again on request", async () => {
    const findPhotos = vi.fn<RecipeApiShape["findPhotos"]>(() =>
      Effect.succeed({ offers: [fried], unavailable: [], englishOnly: [] })
    )
    const { user, sheet } = await openSheet({ findPhotos })
    fireEvent.error(preview(await tile(sheet, "Fried syrnyky")))
    expect(within(sheet).getByText("The photos didn't load.")).toBeDefined()
    await user.click(within(sheet).getByRole("button", { name: "Try again" }))
    expect(await tile(sheet, "Fried syrnyky")).toBeDefined()
    expect(findPhotos).toHaveBeenCalledTimes(2)
  })

  const silent = { _tag: "Silent" as const }
  const unanswered = "The photo service isn't answering right now. Try again in a few minutes."

  it("says nothing of a source that did not answer while there are photos to choose from", async () => {
    const { sheet } = await openSheet({
      findPhotos: () => Effect.succeed({ offers: [fried], unavailable: ["pixabay"], outage: silent, englishOnly: [] })
    })
    await tile(sheet, "Fried syrnyky")
    expect(within(sheet).queryByText(unanswered)).toBeNull()
    expect(within(sheet).queryByRole("button", { name: "Try again" })).toBeNull()
  })

  it("says once why there are no photos when sources did not answer, and searches again", async () => {
    let asked = 0
    const { user, sheet } = await openSheet({
      findPhotos: () =>
        Effect.suspend(() => {
          asked += 1
          return Effect.succeed(
            asked === 1
              ? { offers: [], unavailable: ["pixabay", "openverse"], outage: silent, englishOnly: [] }
              : { offers: [fried], unavailable: [], englishOnly: [] }
          )
        })
    })
    expect(await within(sheet).findByText(unanswered)).toBeDefined()
    expect(within(sheet).queryByText(/No freely licensed photos/)).toBeNull()
    await user.click(within(sheet).getByRole("button", { name: "Try again" }))
    expect(await tile(sheet, "Fried syrnyky")).toBeDefined()
  })

  it("offers no retry for a fault of refood's own", async () => {
    const { sheet } = await openSheet({
      findPhotos: () =>
        Effect.succeed({ offers: [], unavailable: ["pixabay"], outage: { _tag: "Refused" }, englishOnly: [] })
    })
    expect(await within(sheet).findByText(/because of a fault on our side/)).toBeDefined()
    expect(within(sheet).queryByRole("button", { name: "Try again" })).toBeNull()
  })

  it("searches for the Recipe's title until the Member types something else", async () => {
    const findPhotos = vi.fn<RecipeApiShape["findPhotos"]>((_id, search) =>
      Effect.succeed({ offers: Option.isSome(search) ? [baked] : [fried], unavailable: [], englishOnly: [] })
    )
    const { user, sheet } = await openSheet({ findPhotos })
    expect(await tile(sheet, "Fried syrnyky")).toBeDefined()
    expect(findPhotos).toHaveBeenLastCalledWith(syrnyky.id, Option.none())
    const field = within(sheet).getByRole("searchbox", { name: "Search for photos of" })
    expect(field).toHaveProperty("value", syrnyky.content.title)
    await user.clear(field)
    expect(within(sheet).getByRole("button", { name: "Search" })).toHaveProperty("disabled", true)
    await user.type(field, "  cheese pancakes {Enter}")
    expect(await tile(sheet, "Baked syrnyky")).toBeDefined()
    expect(findPhotos).toHaveBeenLastCalledWith(syrnyky.id, Option.some("cheese pancakes"))
  })
})
