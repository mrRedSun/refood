import { vi } from "vitest"

/** The test DOM decodes no images and draws nothing, so both are stood in for. */
export const fakeBrowserImaging = (decode: () => Promise<void> = () => Promise.resolve()) => {
  vi.stubGlobal(
    "Image",
    class {
      src = ""
      naturalWidth = 400
      naturalHeight = 300
      decode = decode
    }
  )
  URL.createObjectURL = () => "blob:photo"
  URL.revokeObjectURL = () => undefined
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null)
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((done) => {
    done(new Blob(["jpeg bytes"], { type: "image/jpeg" }))
  })
}
