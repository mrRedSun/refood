import { assert, describe, it } from "@effect/vitest"
import { isPushServiceAddress } from "../src/index.ts"

describe("push service addresses", () => {
  it("take the services of Google, Mozilla, Apple and Microsoft", () => {
    for (const address of [
      "https://fcm.googleapis.com/fcm/send/abc:def",
      "https://updates.push.services.mozilla.com/wpush/v2/abc",
      "https://web.push.apple.com/abc",
      "https://wns2-par02p.notify.windows.com/w/?token=abc"
    ]) {
      assert.isTrue(isPushServiceAddress(address), address)
    }
  })

  it("refuse every other address, however like one it looks", () => {
    for (const address of [
      "",
      "fcm.googleapis.com/abc",
      "http://fcm.googleapis.com/abc",
      "https://fcm.googleapis.com:8443/abc",
      "https://someone@fcm.googleapis.com/abc",
      "https://fcm.googleapis.com@elsewhere.example/abc",
      "https://fcm.googleapis.com.elsewhere.example/abc",
      "https://notfcm.googleapis.com/abc",
      "https://evilpush.apple.com/abc",
      "https://storage.googleapis.com/abc",
      "https://elsewhere.example/fcm.googleapis.com",
      "https://elsewhere.example\\.push.apple.com/abc",
      "https://elsewhere.example#.push.apple.com",
      "https://fcm.googleapis.com/a\nb",
      "https://fcm.googleapis.com",
      "https://localhost/abc",
      "https://127.0.0.1/abc",
      "https://[::1]/abc",
      "https://169.254.169.254/latest",
      "file:///etc/passwd"
    ]) {
      assert.isFalse(isPushServiceAddress(address), address)
    }
  })
})
