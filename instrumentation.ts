import { OTLPLogExporter } from "@opentelemetry/exporter-logs-otlp-http"
import { BatchLogRecordProcessor } from "@opentelemetry/sdk-logs"
import { OTLPHttpJsonTraceExporter, registerOTel } from "@vercel/otel"

import { emitErrorLog } from "@/lib/otel"

// Traces and error logs go to Sensorium (sensorium.winlab.tw) over OTLP/HTTP
// JSON, only when OTEL_EXPORTER_OTLP_ENDPOINT is set. spanProcessors: []
// stops @vercel/otel from also starting its own protobuf exporter from the
// same env, which would send every span twice.
export async function register() {
  // Mail queued in mail_outbox goes out from the Node server process.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startMailSender } = await import("@/lib/actions/mail")
    await startMailSender()
    const { startRoomsScheduler } = await import("@/lib/actions/rooms-series")
    startRoomsScheduler()
    const { startMeetingMailScheduler } =
      await import("@/lib/actions/meetings-mail")
    startMeetingMailScheduler()
    const { startDoorCardsScheduler } = await import("@/lib/actions/door-cards")
    startDoorCardsScheduler()
    const { startDoorVoiceJob } = await import("@/lib/actions/door-voice")
    startDoorVoiceJob()
    const { startApplicationProvisioner, startApplicationRetention } =
      await import("@/lib/actions/applications/container")
    startApplicationProvisioner()
    startApplicationRetention()
    const { startCalendarSync } = await import("@/lib/actions/calendar")
    startCalendarSync()
    // Album photos get their search vectors and faces here, only when
    // GALLERY_EMBED_URL names the embed service.
    const { startEmbedder } = await import("@/lib/actions/gallery-vectors")
    startEmbedder()
    const { startFaceFinder } = await import("@/lib/actions/gallery-faces")
    startFaceFinder()
    const { startLabeler } = await import("@/lib/actions/gallery-labels")
    startLabeler()
    // Inbox events go out to members' webhooks from here too.
    const { startInboxWebhookSender } =
      await import("@/lib/actions/inbox-events")
    await startInboxWebhookSender()
    // Pushes to members' devices, only when the VAPID key is set.
    const { startPushSender } = await import("@/lib/actions/push")
    await startPushSender()
    // The iOS app's widgets hear when what they show changed.
    const { startWidgetSender } = await import("@/lib/actions/widget-push")
    await startWidgetSender()
    const { startInboxDigest } = await import("@/lib/actions/inbox-mail")
    startInboxDigest()
    // A member's own SSH CA about to expire, once by mail.
    const { startSshCaReminder } = await import("@/lib/actions/ssh-cas")
    startSshCaReminder()
    const { startMemberSweep } = await import("@/lib/auth/member")
    startMemberSweep()
    // Every Keycloak project group gets a chat channel that follows it.
    const { startProjectChannelSync } =
      await import("@/lib/actions/project-channels")
    startProjectChannelSync()
    // Calls in chat follow LiveKit even when its webhooks were lost.
    const { startCallReconcile } = await import("@/lib/actions/call-cards")
    startCallReconcile()
    // The cloud's old trash and unfinished uploads, when it is set up.
    const { startFileSweep } = await import("@/lib/actions/files")
    startFileSweep()
    // The words inside cloud files, for search (issue 785).
    const { startTextIndexer } = await import("@/lib/actions/files-text")
    startTextIndexer()
  }

  const endpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT?.replace(/\/+$/, "")
  if (!endpoint) return
  const headers = Object.fromEntries(
    (process.env.OTEL_EXPORTER_OTLP_HEADERS ?? "")
      .split(",")
      .map((pair) => pair.split("=").map((part) => part.trim()))
      .filter(([key, value]) => key && value)
  )

  // KeycloakAdmin looks applicants up by email or username in the query
  // (/users?email=…); a fetch span would record the full URL. Its own
  // `keycloak GET /users` span carries the path only. Only these two lookups
  // are ignored, so the member directory (/users?max=…) keeps its span.
  const keycloakUsers = process.env.KEYCLOAK_ISSUER?.replace(
    "/realms/",
    "/admin/realms/"
  ).concat("/users?")
  // The set-password mail's query carries the portal URL and client id; the
  // provisioner's `keycloak PUT …/execute-actions-email` span already covers it.
  const keycloakLookups = keycloakUsers
    ? [
        `${keycloakUsers}email=`,
        `${keycloakUsers}username=`,
        `${keycloakUsers}q=`,
        /\/admin\/realms\/[^/]+\/users\/[^/?]+\/execute-actions-email\?/,
      ]
    : []

  // A member's Nextcloud requests carry their file paths in the URL.
  const nextcloudFiles = process.env.NEXTCLOUD_URL
    ? [`${process.env.NEXTCLOUD_URL.replace(/\/$/, "")}/remote.php/dav/`]
    : []

  // Reads from the file service carry their ticket in the URL.
  const fileService = [
    process.env.FILES_INTERNAL_URL,
    process.env.FILES_URL,
  ].flatMap((url) => (url ? [url.replace(/\/+$/, "") + "/"] : []))

  registerOTel({
    serviceName: process.env.OTEL_SERVICE_NAME ?? "portal",
    // LRCLIB answers 503 now and then and lrclib.ts retries it, so each failed
    // try would be an error span and an alert for a call that recovers.
    instrumentationConfig: {
      fetch: {
        ignoreUrls: [
          /^https:\/\/lrclib\.net\//,
          ...keycloakLookups,
          ...nextcloudFiles,
          ...fileService,
        ],
      },
    },
    spanProcessors: [],
    traceExporter: new OTLPHttpJsonTraceExporter({
      url: `${endpoint}/v1/traces`,
      headers,
    }),
    logRecordProcessors: [
      new BatchLogRecordProcessor({
        exporter: new OTLPLogExporter({ url: `${endpoint}/v1/logs`, headers }),
      }),
    ],
  })
}

// Every server error (render, route handler, server action) as a log record.
export async function onRequestError(
  error: unknown,
  request: Readonly<{ path: string; method: string }>,
  context: Readonly<{ routeType: string; routePath: string }>
) {
  emitErrorLog(error, {
    "http.route": context.routePath,
    "url.path": request.path,
    "http.request.method": request.method,
    "next.route_type": context.routeType,
  })
}
