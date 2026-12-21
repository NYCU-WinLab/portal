import { PageHeader, SectionHeader } from "@/components/page-header"
import { PortalShell } from "@/components/portal-shell"

import { english, sections } from "./content"

// What the lab's cloud promises its members (issue 728); the text lives in
// ./content so a test can hold it to how the portal runs.

export const metadata = { title: "服務說明" }

export default function ServicePage() {
  return (
    <PortalShell>
      <div className="flex flex-col gap-12">
        <PageHeader title="服務說明" />
        {sections.map((section) => (
          <section key={section.title} className="flex flex-col gap-2">
            <SectionHeader title={section.title} />
            <ul className="flex flex-col gap-2">
              {section.items.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </section>
        ))}
        <section lang="en" className="flex flex-col gap-2">
          <SectionHeader title="Service (English)" />
          <ul className="flex flex-col gap-2">
            {english.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </section>
      </div>
    </PortalShell>
  )
}
