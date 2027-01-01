// Which build a page is: the hashed files its HTML names. The api serves `index.html` uncached and
// its files under `/assets/` for good (apps/api WebApp.ts), so a deploy that changes the web app
// changes this, and nothing else does.

const named = 'script[type="module"][src^="/assets/"], link[rel="stylesheet"][href^="/assets/"]'

/** Empty for a page that names none, such as the development server's or a proxy's error page. */
export const buildOf = (page: ParentNode): string =>
  [...page.querySelectorAll(named)]
    .map((element) => element.getAttribute("src") ?? element.getAttribute("href") ?? "")
    .toSorted()
    .join(" ")

/** Whether `html`, the page the server serves now, is another build than `running`. */
export const isNewerBuild = (running: string, html: string): boolean => {
  const live = buildOf(new DOMParser().parseFromString(html, "text/html"))
  return running !== "" && live !== "" && live !== running
}
