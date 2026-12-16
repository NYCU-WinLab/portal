"use client"

import * as React from "react"
import { Document, Page, pdfjs } from "react-pdf"

pdfjs.GlobalWorkerOptions.workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.min.mjs",
  import.meta.url
).toString()

// The first page of a PDF across its container, for a preview; what does not
// fit below is cut by the container. Nothing is fetched until it is near the
// screen: a long conversation may hold many.
export function PdfFirstPage({
  file,
  onPages,
}: {
  file: string
  onPages?: (count: number) => void
}) {
  const box = React.useRef<HTMLSpanElement>(null)
  const [width, setWidth] = React.useState(0)
  React.useEffect(() => {
    const el = box.current
    if (!el) return
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return
        setWidth(Math.floor(el.clientWidth))
        observer.disconnect()
      },
      { rootMargin: "200px" }
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  return (
    <span ref={box} className="block h-full w-4/5 pt-4">
      {width > 0 && (
        <Document
          file={file}
          loading={null}
          error={null}
          noData={null}
          onLoadSuccess={({ numPages }) => onPages?.(numPages)}
        >
          <Page
            pageNumber={1}
            width={width}
            loading={null}
            error={null}
            renderTextLayer={false}
            renderAnnotationLayer={false}
          />
        </Document>
      )}
    </span>
  )
}
