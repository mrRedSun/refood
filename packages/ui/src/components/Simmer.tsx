import { cx } from "../cx.ts"

/*
 * One stretch of the line, drawn by hand so no two crests match. It starts and ends level at the same
 * height, so copies laid end to end scroll without a seam.
 */
const stretch = "c2 0 3-4.6 5.6-4.4s3.2 8.2 6.2 8.4 3-6.8 5.4-6.6 2.600 4.400 4.600 4.600 2.800-2 6.200-2"

/** A thin wavy line that simmers like steam over a pot. Decoration: say what is happening beside it. */
export const Simmer = ({ onPhoto = false }: { readonly onPhoto?: boolean }) => (
  <span
    aria-hidden="true"
    data-simmer=""
    className={cx("simmer-window block h-5 w-10 shrink-0 overflow-hidden", onPhoto ? "text-on-photo" : "text-accent")}
  >
    <span className="block animate-simmer-swell motion-reduce:animate-none">
      <svg
        width="84"
        height="20"
        viewBox="0 0 84 20"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="block max-w-none animate-simmer-drift motion-reduce:animate-none"
      >
        <path d={`M0 10${stretch}${stretch}${stretch}`} />
      </svg>
    </span>
  </span>
)
