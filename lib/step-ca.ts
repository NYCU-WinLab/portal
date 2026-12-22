import { randomUUID } from "node:crypto"
import { request } from "node:https"

import { importJWK, type JWK, SignJWT } from "jose"

// The lab CA (step-ca at ca.winlab.tw), for one thing: a short SSH user
// certificate for an agent (issue 826). The portal signs a one-time token
// with the private key of the CA's portal-agents provisioner; before
// signing, the CA asks /api/ssh-ca/agents/authorize whether the portal
// really made this request, so the key alone gets nobody a certificate.

const PROVISIONER = "portal-agents"
const TIMEOUT_MS = 20_000

/** The lab's root (NYCU-WinLab/pki public/root_ca.crt): the CA's own TLS
 * certificate comes from it, not from a public authority. */
const ROOT = `-----BEGIN CERTIFICATE-----
MIIBlzCCAT2gAwIBAgIQc9zhfrJbQ15dFZv3Ia1UcTAKBggqhkjOPQQDAjAqMQ8w
DQYDVQQKEwZXaW5MYWIxFzAVBgNVBAMTDldpbkxhYiBSb290IENBMB4XDTI2MTEx
NzExNTEzNVoXDTM2MTExNDExNTEzNVowKjEPMA0GA1UEChMGV2luTGFiMRcwFQYD
VQQDEw5XaW5MYWIgUm9vdCBDQTBZMBMGByqGSM49AgEGCCqGSM49AwEHA0IABDaF
kGHYBJ2ShZTE+2TRpHQLPMuVe2Wkw4MNd2MVPjGWovQ9tBwGDySF02n33w+wUHPs
0mGvsuUMvY0OF8seUfKjRTBDMA4GA1UdDwEB/wQEAwIBBjASBgNVHRMBAf8ECDAG
AQH/AgEBMB0GA1UdDgQWBBTpc3BEELNL22hsZLwum+m4bTs6izAKBggqhkjOPQQD
AgNIADBFAiBkhS0NSsCJkosjd39+mZXLweX4OyEa+vgCZ3hqiif4UwIhAIeh9EJP
l26mv3/YO7UuXNk9Y4p3zChxupHniHFq9aOI
-----END CERTIFICATE-----
`

/** Off until the provisioner's key is set, and off again without it. */
export const agentCaReady = () => !!process.env.SSH_AGENT_CA_KEY

export type AgentCertificate = {
  keyId: string
  principals: string[]
  /** Unix seconds. */
  validAfter: number
  validBefore: number
  /** CIDR networks; empty for anywhere. */
  sourceAddresses: string[]
}

/** The certificate as one line of an OpenSSH -cert.pub file. */
export async function signAgentCertificate(
  key: { type: string; blob: string },
  cert: AgentCertificate
): Promise<string> {
  const jwk = JSON.parse(process.env.SSH_AGENT_CA_KEY ?? "") as JWK
  const url = new URL(
    "/1.0/ssh/sign",
    process.env.SSH_AGENT_CA_URL || "https://ca.winlab.tw"
  )
  const iso = (seconds: number) => new Date(seconds * 1000).toISOString()
  const ott = await new SignJWT({
    step: {
      ssh: {
        certType: "user",
        keyID: cert.keyId,
        principals: cert.principals,
        validAfter: iso(cert.validAfter),
        validBefore: iso(cert.validBefore),
      },
    },
    ...(cert.sourceAddresses.length > 0 && {
      sourceAddress: cert.sourceAddresses.join(","),
    }),
  })
    .setProtectedHeader({ alg: "ES256", kid: jwk.kid, typ: "JWT" })
    .setIssuer(PROVISIONER)
    .setSubject(cert.keyId)
    // step-ca names itself without a port.
    .setAudience(`https://${url.hostname}${url.pathname}`)
    .setIssuedAt()
    .setNotBefore("0s")
    .setExpirationTime("1m")
    .setJti(randomUUID())
    .sign(await importJWK(jwk, "ES256"))
  const answer = await post(url, JSON.stringify({ publicKey: key.blob, ott }))
  const { crt } = JSON.parse(answer) as { crt?: unknown }
  if (typeof crt !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(crt))
    throw new Error("lab CA answered without a certificate")
  // The wire form opens with its own type as a length-prefixed string.
  const bytes = Buffer.from(crt, "base64")
  const type = bytes.subarray(4, 4 + bytes.readUInt32BE(0)).toString("latin1")
  if (type !== `${key.type}-cert-v01@openssh.com`)
    throw new Error("lab CA answered with another kind of certificate")
  return `${type} ${crt}`
}

function post(url: URL, body: string) {
  return new Promise<string>((resolve, reject) => {
    const call = request(
      url,
      {
        method: "POST",
        ca: process.env.SSH_AGENT_CA_ROOT || ROOT,
        headers: {
          "content-type": "application/json",
          "content-length": Buffer.byteLength(body),
        },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      },
      (response) => {
        let text = ""
        response.setEncoding("utf8")
        response.on("data", (chunk: string) => (text += chunk))
        response.on("error", reject)
        response.on("end", () =>
          response.statusCode === 201
            ? resolve(text)
            : // The CA's own words: they name a rule, never the token.
              reject(
                new Error(
                  `lab CA ${response.statusCode}: ${text.slice(0, 200)}`
                )
              )
        )
      }
    )
    call.on("error", reject)
    call.end(body)
  })
}
